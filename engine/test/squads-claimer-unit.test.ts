// Audit S6-A2 / S6-A3: the Squads claimer on a stand-in connection (no chain), the branch that used to forget a claim.
//   A2: before, any failure to read the proposal account (a timeout, a 429, a node that is behind) was taken as "the proposal
//       does not exist": the claim row was deleted and a second proposal was made on the next run, while the first stayed
//       live for the owner to approve and any member to execute, with no row to attribute its ZEC to.
//   A3: findExecutionSig skipped the row's own signature (after an execute-to-await fallback that is the keeper's own
//       execute) and accepted an execute of any multisig that merely named the proposal.
import { describe, expect, test } from "bun:test";
import { Connection, Keypair, PublicKey, TransactionInstruction, TransactionMessage } from "@solana/web3.js";
import * as sqds from "@sqds/multisig";
import { createHash } from "node:crypto";
import * as db from "../src/db";
import { SquadsVaultFeeClaimer } from "../src/dbc/squads";

const { Permissions } = sqds.types;
const keeper = Keypair.generate();
const owner = Keypair.generate();
const multisigPda = Keypair.generate().publicKey;
const INDEX = 7n;
const [proposalPda] = sqds.getProposalPda({ multisigPda, transactionIndex: INDEX });

function multisigAccount() {
  const [data] = sqds.accounts.Multisig.fromArgs({
    createKey: Keypair.generate().publicKey, configAuthority: PublicKey.default, threshold: 2, timeLock: 0,
    transactionIndex: Number(INDEX), staleTransactionIndex: 0, rentCollector: keeper.publicKey, bump: 255,
    members: [{ key: keeper.publicKey, permissions: Permissions.all() }, { key: owner.publicKey, permissions: Permissions.all() }],
  }).serialize();
  return { data, owner: sqds.PROGRAM_ID, lamports: 1, executable: false, rentEpoch: 0 };
}

function proposalAccount(kind: "Active" | "Executed") {
  const [data] = sqds.accounts.Proposal.fromArgs({
    multisig: multisigPda, transactionIndex: Number(INDEX), status: { __kind: kind, timestamp: 1 }, bump: 255,
    approved: [keeper.publicKey, owner.publicKey], rejected: [], cancelled: [],
  }).serialize();
  return { data, owner: sqds.PROGRAM_ID, lamports: 1, executable: false, rentEpoch: 0 };
}

const executeDisc = createHash("sha256").update("global:vault_transaction_execute").digest().subarray(0, 8);

/** A transaction carrying a VaultTransactionExecute that names `multisig` and `proposal`, as web3.js's getTransaction returns it. */
function executeTx(multisig: PublicKey, proposal: PublicKey) {
  const ix = new TransactionInstruction({
    programId: sqds.PROGRAM_ID,
    keys: [multisig, proposal, Keypair.generate().publicKey, keeper.publicKey].map((pubkey) => ({ pubkey, isSigner: false, isWritable: false })),
    data: Buffer.concat([executeDisc, Buffer.alloc(8)]),
  });
  const message = new TransactionMessage({ payerKey: keeper.publicKey, recentBlockhash: "11111111111111111111111111111111", instructions: [ix] }).compileToV0Message();
  return { transaction: { message }, meta: { loadedAddresses: undefined } };
}

interface Stub {
  proposal: "throw" | "absent" | "Active" | "Executed";
  landed: Set<string>;
  history: { signature: string; tx: ReturnType<typeof executeTx> }[];
}

function connection(s: Stub): Connection {
  const stub = {
    async getAccountInfo(address: PublicKey) {
      if (address.equals(multisigPda)) return multisigAccount();
      if (address.equals(proposalPda)) {
        if (s.proposal === "throw") throw new Error("fetch failed: 429 Too Many Requests");
        if (s.proposal === "absent") return null;
        return proposalAccount(s.proposal);
      }
      return null;
    },
    async getSignatureStatuses(sigs: string[]) {
      return { value: sigs.map((sig) => (s.landed.has(sig) ? { err: null, confirmationStatus: "confirmed" } : null)) };
    },
    async getSignaturesForAddress(_addr: PublicKey, opts: { before?: string; limit?: number }) {
      const start = opts.before ? s.history.findIndex((h) => h.signature === opts.before) + 1 : 0;
      return s.history.slice(start, start + (opts.limit ?? 100)).map((h) => ({ signature: h.signature, err: null }));
    },
    async getTransaction(sig: string) {
      return s.history.find((h) => h.signature === sig)?.tx ?? null;
    },
  };
  return stub as unknown as Connection;
}

function awaitingClaim(): { id: { epochId: string; mint: string; kind: "trading" }; proposeSig: string } {
  const id = { epochId: `epoch-sq-${crypto.randomUUID()}`, mint: Keypair.generate().publicKey.toBase58(), kind: "trading" as const };
  const proposeSig = "propose-" + crypto.randomUUID();
  db.recordClaimSigned({ ...id, sig: proposeSig, rawTx: "AA==", lastValidBlockHeight: 10, phase: "propose", ref: JSON.stringify({ txIndex: INDEX.toString(), fingerprint: "fp" }) });
  db.setClaimPhase(id.epochId, id.mint, id.kind, "await");
  return { id, proposeSig };
}

const neverBuild = async () => { throw new Error("the claim must not be rebuilt here"); };

describe("audit S6-A2: a proposal read that fails is not a proposal that does not exist", () => {
  test("a 429 while reading the proposal: the claim row stays in its await phase and the step reports pending", async () => {
    const { id, proposeSig } = awaitingClaim();
    const claimer = SquadsVaultFeeClaimer.withConnection({ multisigPda, keeper }, connection({ proposal: "throw", landed: new Set([proposeSig]), history: [] }));
    await expect(claimer.advance(id, neverBuild)).rejects.toThrow("429");
    expect(db.getClaimProgress(id.epochId, id.mint, id.kind)).toMatchObject({ status: "signed", phase: "await", sig: proposeSig });
    db.clearUnlandedClaim(id.epochId, id.mint, id.kind);
  });

  test("the account is absent and the node has not seen the propose transaction either (it is behind): pending, never forgotten", async () => {
    const { id, proposeSig } = awaitingClaim();
    const claimer = SquadsVaultFeeClaimer.withConnection({ multisigPda, keeper }, connection({ proposal: "absent", landed: new Set(), history: [] }));
    const step = await claimer.advance(id, neverBuild);
    expect("pending" in step && step.pending).toContain("not visible on this RPC node yet");
    expect(db.getClaimProgress(id.epochId, id.mint, id.kind)?.sig).toBe(proposeSig);
    db.clearUnlandedClaim(id.epochId, id.mint, id.kind);
  });

  test("the account is gone but its execution is in its history (executed by the owner, then closed for rent): measured, not forgotten", async () => {
    const { id, proposeSig } = awaitingClaim();
    const executeSig = "execute-" + crypto.randomUUID();
    const claimer = SquadsVaultFeeClaimer.withConnection({ multisigPda, keeper }, connection({
      proposal: "absent", landed: new Set([proposeSig, executeSig]), history: [{ signature: executeSig, tx: executeTx(multisigPda, proposalPda) }],
    }));
    expect(await claimer.advance(id, neverBuild)).toEqual({ sig: executeSig });
    db.clearUnlandedClaim(id.epochId, id.mint, id.kind);
  });

  test("the account is gone, the propose transaction landed and nothing executed (rejected, then closed): forgotten, a fresh proposal next run", async () => {
    const { id, proposeSig } = awaitingClaim();
    const claimer = SquadsVaultFeeClaimer.withConnection({ multisigPda, keeper }, connection({ proposal: "absent", landed: new Set([proposeSig]), history: [] }));
    const step = await claimer.advance(id, neverBuild);
    expect("pending" in step && step.pending).toContain("does not exist (closed after a rejection or a cancel)");
    expect(db.getClaimProgress(id.epochId, id.mint, id.kind)).toBeNull();
  });
});

describe("audit S6-A3: the executing transaction is the one that executes THIS proposal of THIS multisig", () => {
  test("an Executed proposal: the keeper's own execute is found even though it is the row's signature (after an execute-to-await fallback)", async () => {
    const { id } = awaitingClaim();
    const ownExecute = "execute-" + crypto.randomUUID();
    db.replaceClaimTx({ ...id, sig: ownExecute, rawTx: "AA==", lastValidBlockHeight: 10, phase: "await" }); // the row's sig is the keeper's execute a lagging node called expired
    const claimer = SquadsVaultFeeClaimer.withConnection({ multisigPda, keeper }, connection({
      proposal: "Executed", landed: new Set([ownExecute]), history: [{ signature: ownExecute, tx: executeTx(multisigPda, proposalPda) }],
    }));
    expect(await claimer.advance(id, neverBuild)).toEqual({ sig: ownExecute });
    db.clearUnlandedClaim(id.epochId, id.mint, id.kind);
  });

  test("the execute is found behind 130 later transactions that merely name the proposal (two pages)", async () => {
    const { id } = awaitingClaim();
    const real = "execute-" + crypto.randomUUID();
    const noise = Array.from({ length: 130 }, (_, i) => ({ signature: `memo-${i}`, tx: executeTx(Keypair.generate().publicKey, Keypair.generate().publicKey) }));
    const claimer = SquadsVaultFeeClaimer.withConnection({ multisigPda, keeper }, connection({
      proposal: "Executed", landed: new Set([real]), history: [...noise, { signature: real, tx: executeTx(multisigPda, proposalPda) }],
    }));
    expect(await claimer.advance(id, neverBuild)).toEqual({ sig: real });
    db.clearUnlandedClaim(id.epochId, id.mint, id.kind);
  });

  test("an execute of another multisig that names this proposal is not it", async () => {
    const { id } = awaitingClaim();
    const decoy = "decoy-" + crypto.randomUUID();
    const real = "execute-" + crypto.randomUUID();
    const claimer = SquadsVaultFeeClaimer.withConnection({ multisigPda, keeper }, connection({
      proposal: "Executed", landed: new Set([decoy, real]),
      history: [{ signature: decoy, tx: executeTx(Keypair.generate().publicKey, proposalPda) }, { signature: real, tx: executeTx(multisigPda, proposalPda) }],
    }));
    expect(await claimer.advance(id, neverBuild)).toEqual({ sig: real });
    db.clearUnlandedClaim(id.epochId, id.mint, id.kind);
  });
});

// ---- one approval per round: the Squads v4 batch path (PAD_CLAIM_BATCH), on the same stand-in connection ----
// Every case here reads chain state through THIS claimer's connection only (await-phase rows, finishRound, the owner's
// describe/list). Cases that need the global connection (an add or create in flight, the execute itself) run on the
// local validator in test/squads-live.test.ts.
import { ACCOUNT_SIZE, AccountLayout, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { config } from "../src/config";
import { batchMetaKey, describeProposal, fingerprint, listActiveProposals, resolveInstructions, vaultOf } from "../src/dbc/squads";

type ProposalKind = "Draft" | "Active" | "Approved" | "Executing" | "Executed" | "Rejected" | "Cancelled";
const [batchPda] = sqds.getTransactionPda({ multisigPda, index: INDEX });
const innerPda = (txIndex: number) => sqds.getBatchTransactionPda({ multisigPda, batchIndex: INDEX, transactionIndex: txIndex })[0];
const vault = vaultOf(multisigPda, 0);
const quoteMint = Keypair.generate().publicKey;
const keeperZec = Keypair.generate().publicKey; // the keeper's receiving token account
const batchExecuteDisc = createHash("sha256").update("global:batch_execute_transaction").digest().subarray(0, 8);
const claimDisc = createHash("sha256").update("global:claim_trading_fee").digest().subarray(0, 8);

/** A DBC claim_trading_fee instruction for `pool`, paying the keeper's token account (receiver positions 3 and 4, as CLAIM_SHAPES says). */
function claimIx(pool: PublicKey, receiver: PublicKey = keeperZec): TransactionInstruction {
  const keys = [pool, Keypair.generate().publicKey, Keypair.generate().publicKey, receiver, receiver, vault, TOKEN_PROGRAM_ID]
    .map((pubkey, i) => ({ pubkey, isSigner: i === 5, isWritable: i < 5 }));
  return new TransactionInstruction({ programId: config.solana.dbc.programId, keys, data: Buffer.concat([claimDisc, Buffer.alloc(8)]) });
}

/** The message the Squads program stores for an inner transaction, built from the same instructions the keeper would add. */
function storedMessage(ixs: TransactionInstruction[]): sqds.generated.VaultTransactionMessage {
  const m = new TransactionMessage({ payerKey: vault, recentBlockhash: "11111111111111111111111111111111", instructions: ixs }).compileToV0Message();
  const h = m.header;
  return {
    numSigners: h.numRequiredSignatures,
    numWritableSigners: h.numRequiredSignatures - h.numReadonlySignedAccounts,
    numWritableNonSigners: m.staticAccountKeys.length - h.numRequiredSignatures - h.numReadonlyUnsignedAccounts,
    accountKeys: m.staticAccountKeys,
    instructions: m.compiledInstructions.map((ix) => ({ programIdIndex: ix.programIdIndex, accountIndexes: Uint8Array.from(ix.accountKeyIndexes), data: ix.data })),
    addressTableLookups: [],
  };
}

const account = (data: Buffer, owner: PublicKey = sqds.PROGRAM_ID) => ({ data, owner, lamports: 1, executable: false, rentEpoch: 0 });

function tokenAccount(owner: PublicKey) {
  const data = Buffer.alloc(ACCOUNT_SIZE);
  AccountLayout.encode({
    mint: quoteMint, owner, amount: 0n, delegateOption: 0, delegate: PublicKey.default, state: 1, isNativeOption: 0, isNative: 0n,
    delegatedAmount: 0n, closeAuthorityOption: 0, closeAuthority: PublicKey.default,
  }, data);
  return account(data, TOKEN_PROGRAM_ID);
}

interface BatchStub {
  proposal: "absent" | ProposalKind;
  approved?: PublicKey[];
  batch: "absent" | { size: number; executed: number; creator?: PublicKey };
  /** inner transactions present on chain, by 1-based index */
  inners?: Record<number, TransactionInstruction[]>;
  staleIndex?: number;
  landed?: Set<string>;
  /** addresses (base58) whose read fails the way a rate-limited node fails */
  failReads?: Set<string>;
  /** per address (base58): its history, newest first */
  history?: Record<string, { signature: string; tx: ReturnType<typeof executeTx> }[]>;
  /** every keeper transaction the claimer sent, in order */
  sent: TransactionInstruction[][];
}

/** A transaction carrying one batch_execute_transaction per inner named in `inners`, each naming multisig + proposal + that inner. */
function batchExecuteTx(...inners: PublicKey[]) {
  const ixs = inners.map((inner) => new TransactionInstruction({
    programId: sqds.PROGRAM_ID,
    keys: [multisigPda, keeper.publicKey, sqds.getProposalPda({ multisigPda, transactionIndex: INDEX })[0], batchPda, inner].map((pubkey) => ({ pubkey, isSigner: false, isWritable: false })),
    data: Buffer.concat([batchExecuteDisc]),
  }));
  const message = new TransactionMessage({ payerKey: keeper.publicKey, recentBlockhash: "11111111111111111111111111111111", instructions: ixs }).compileToV0Message();
  return { transaction: { message }, meta: { loadedAddresses: undefined } };
}

function batchConnection(b: BatchStub): Connection {
  const read = (address: PublicKey) => {
    if (b.failReads?.has(address.toBase58())) throw new Error("fetch failed: 429 Too Many Requests");
    if (address.equals(multisigPda)) {
      const [data] = sqds.accounts.Multisig.fromArgs({
        createKey: Keypair.generate().publicKey, configAuthority: PublicKey.default, threshold: 2, timeLock: 0,
        transactionIndex: Number(INDEX), staleTransactionIndex: b.staleIndex ?? 0, rentCollector: keeper.publicKey, bump: 255,
        members: [{ key: keeper.publicKey, permissions: Permissions.all() }, { key: owner.publicKey, permissions: Permissions.all() }],
      }).serialize();
      return account(data);
    }
    if (address.equals(proposalPda)) {
      if (b.proposal === "absent") return null;
      const status = b.proposal === "Executing" ? { __kind: "Executing" as const } : { __kind: b.proposal, timestamp: 1 };
      const [data] = sqds.accounts.Proposal.fromArgs({
        multisig: multisigPda, transactionIndex: Number(INDEX), status: status as sqds.generated.ProposalStatus, bump: 255,
        approved: b.approved ?? [keeper.publicKey, owner.publicKey], rejected: [], cancelled: [],
      }).serialize();
      return account(data);
    }
    if (address.equals(batchPda)) {
      if (b.batch === "absent") return null;
      const [data] = sqds.accounts.Batch.fromArgs({
        multisig: multisigPda, creator: b.batch.creator ?? keeper.publicKey, index: Number(INDEX), bump: 255, vaultIndex: 0, vaultBump: 255,
        size: b.batch.size, executedTransactionIndex: b.batch.executed,
      }).serialize();
      return account(data);
    }
    for (const [i, ixs] of Object.entries(b.inners ?? {})) {
      if (address.equals(innerPda(Number(i)))) {
        const [data] = sqds.accounts.VaultBatchTransaction.fromArgs({ bump: 255, ephemeralSignerBumps: new Uint8Array(), message: storedMessage(ixs) }).serialize();
        return account(data);
      }
    }
    if (address.equals(keeperZec)) return tokenAccount(keeper.publicKey);
    return null;
  };
  const stub = {
    async getAccountInfo(address: PublicKey) { return read(address); },
    async getMultipleAccountsInfo(addresses: PublicKey[]) { return addresses.map(read); },
    async getSignatureStatuses(sigs: string[]) {
      return { value: sigs.map((sig) => (b.landed?.has(sig) ? { err: null, confirmationStatus: "confirmed" } : null)) };
    },
    async getSignaturesForAddress(addr: PublicKey, opts: { before?: string; limit?: number }) {
      const h = b.history?.[addr.toBase58()] ?? [];
      const start = opts.before ? h.findIndex((x) => x.signature === opts.before) + 1 : 0;
      return h.slice(start, start + (opts.limit ?? 100)).map((x) => ({ signature: x.signature, err: null }));
    },
    async getTransaction(sig: string) {
      for (const h of Object.values(b.history ?? {})) {
        const hit = h.find((x) => x.signature === sig);
        if (hit) return hit.tx;
      }
      return null;
    },
    // sendAndConfirmTransaction (the claimer's sendKeeper) ends here: nothing is signed or sent, but the two Squads close
    // instructions are checked the way the program checks them (an inner closes only at index == batch.size, which then falls
    // by one; the batch and proposal close only at size 0, and are gone afterwards), then the instructions are recorded
    async sendTransaction(tx: { instructions: TransactionInstruction[] }) {
      for (const ix of tx.instructions) {
        const name = instructionName(ix);
        const batch = b.batch;
        if (name === disc("vault_batch_transaction_account_close")) {
          if (batch === "absent" || !ix.keys.some((k) => k.pubkey.equals(innerPda(batch.size)))) throw new Error("InvalidTransactionIndex: an inner closes only at index == batch.size");
          delete b.inners?.[batch.size];
          batch.size--;
        } else if (name === disc("batch_accounts_close")) {
          if (batch === "absent" || batch.size !== 0) throw new Error(`BatchNotEmpty Left: ${batch === "absent" ? "?" : batch.size} / Right: 0`);
          b.batch = "absent";
          b.proposal = "absent";
        }
      }
      b.sent.push(tx.instructions);
      return "sent-" + b.sent.length;
    },
    async confirmTransaction() { return { value: { err: null } }; },
  };
  return stub as unknown as Connection;
}

/** A row in `await` for inner `txIndex` of batch INDEX, as prepareRound leaves it once the add landed. Returns its id, add signature and claim instructions. */
function batchRow(epochId: string, txIndex: number, ixs: TransactionInstruction[] = [claimIx(Keypair.generate().publicKey)], fp = fingerprint(resolveInstructions(ixs))) {
  const id = { epochId, mint: Keypair.generate().publicKey.toBase58(), kind: "trading" as const };
  const addSig = `add-${txIndex}-` + crypto.randomUUID();
  db.recordClaimSigned({ ...id, sig: addSig, rawTx: "AA==", lastValidBlockHeight: 10, phase: "propose", ref: JSON.stringify({ batchIndex: INDEX.toString(), txIndex: String(txIndex), fingerprint: fp }) });
  db.setClaimPhase(id.epochId, id.mint, id.kind, "await");
  return { id, addSig, ixs };
}

function batchEpoch(batchIndex: bigint = INDEX) {
  const epochId = `epoch-batch-${crypto.randomUUID()}`;
  const createSig = "create-" + crypto.randomUUID();
  db.setMeta(batchMetaKey(epochId), JSON.stringify({ batchIndex: batchIndex.toString(), createSig, createRaw: "AA==", lastValidBlockHeight: 10 }));
  return { epochId, createSig };
}

const batchClaimer = (conn: Connection) => SquadsVaultFeeClaimer.withConnection({ multisigPda, keeper, batch: true }, conn);
const row = (id: { epochId: string; mint: string; kind: "trading" }) => db.getClaimProgress(id.epochId, id.mint, id.kind);
const cleanup = (epochId: string, ...ids: { epochId: string; mint: string; kind: "trading" }[]) => {
  for (const id of ids) db.clearUnlandedClaim(id.epochId, id.mint, id.kind);
  db.deleteMeta(batchMetaKey(epochId));
};
const instructionName = (ix: TransactionInstruction) => Buffer.from(ix.data).subarray(0, 8).toString("hex");
const disc = (name: string) => createHash("sha256").update(`global:${name}`).digest().subarray(0, 8).toString("hex");

describe("one approval per round: the Squads batch path", () => {
  test("a coin with no row in a batch round is pending, never proposed one at a time", async () => {
    const claimer = batchClaimer(batchConnection({ proposal: "Active", batch: { size: 0, executed: 0 }, sent: [] }));
    const step = await claimer.advance({ epochId: "epoch-none", mint: Keypair.generate().publicKey.toBase58(), kind: "trading" }, neverBuild);
    expect("pending" in step && step.pending).toContain("not in this round's batch");
  });

  test("Rejected: every unexecuted row is forgotten and the round's batch meta is dropped, so the next run makes a fresh batch", async () => {
    const { epochId } = batchEpoch();
    const a = batchRow(epochId, 1);
    const b = batchRow(epochId, 2);
    const claimer = batchClaimer(batchConnection({ proposal: "Rejected", batch: { size: 2, executed: 0 }, inners: { 1: a.ixs, 2: b.ixs }, sent: [] }));
    const step = await claimer.advance(a.id, neverBuild);
    expect("pending" in step && step.pending).toContain("was rejected; this claim is re-batched on the next run");
    expect(row(a.id)).toBeNull();
    expect(db.getMeta(batchMetaKey(epochId))).toBeNull();
    const step2 = await claimer.advance(b.id, neverBuild);
    expect("pending" in step2 && step2.pending).toContain("was rejected");
    expect(row(b.id)).toBeNull();
  });

  test("stale and never approved (a member change moved staleTransactionIndex past it): forgotten", async () => {
    const { epochId } = batchEpoch();
    const a = batchRow(epochId, 1);
    const claimer = batchClaimer(batchConnection({ proposal: "Active", approved: [keeper.publicKey], batch: { size: 1, executed: 0 }, inners: { 1: a.ixs }, staleIndex: Number(INDEX), sent: [] }));
    const step = await claimer.advance(a.id, neverBuild);
    expect("pending" in step && step.pending).toContain("went stale after a member change");
    expect(row(a.id)).toBeNull();
    cleanup(epochId);
  });

  test("the batch is gone, this inner never executed and the add landed (closed after it ended): forgotten", async () => {
    const { epochId } = batchEpoch();
    const a = batchRow(epochId, 1);
    const claimer = batchClaimer(batchConnection({ proposal: "absent", batch: "absent", landed: new Set([a.addSig]), sent: [] }));
    const step = await claimer.advance(a.id, neverBuild);
    expect("pending" in step && step.pending).toContain("does not exist any more (closed after it ended) and this claim did not execute");
    expect(row(a.id)).toBeNull();
    expect(db.getMeta(batchMetaKey(epochId))).toBeNull();
  });

  test("the batch is gone and the node has not seen the add either (it is behind): pending, never forgotten (audit S6-A2)", async () => {
    const { epochId } = batchEpoch();
    const a = batchRow(epochId, 1);
    const claimer = batchClaimer(batchConnection({ proposal: "absent", batch: "absent", sent: [] }));
    const step = await claimer.advance(a.id, neverBuild);
    expect("pending" in step && step.pending).toContain("is not visible on this RPC node yet");
    expect(row(a.id)?.sig).toBe(a.addSig);
    expect(db.getMeta(batchMetaKey(epochId))).not.toBeNull();
    cleanup(epochId, a.id);
  });

  test("the batch is gone but this inner's execution is in its history (executed, then everything closed): measured from that signature", async () => {
    const { epochId } = batchEpoch();
    const a = batchRow(epochId, 1);
    const sig = "exec-" + crypto.randomUUID();
    const claimer = batchClaimer(batchConnection({
      proposal: "absent", batch: "absent", landed: new Set([a.addSig, sig]),
      history: { [innerPda(1).toBase58()]: [{ signature: sig, tx: batchExecuteTx(innerPda(1)) }] }, sent: [],
    }));
    expect(await claimer.advance(a.id, neverBuild)).toEqual({ sig });
    cleanup(epochId, a.id);
  });

  test("Cancelled after 2 of 4 executed: inner 1 and 2 resolve to their own execute signatures, inner 3 and 4 are forgotten", async () => {
    const { epochId } = batchEpoch();
    const rows = [1, 2, 3, 4].map((i) => batchRow(epochId, i));
    const sigs = [1, 2].map((i) => `exec-${i}-` + crypto.randomUUID());
    const claimer = batchClaimer(batchConnection({
      proposal: "Cancelled", batch: { size: 4, executed: 2 }, inners: Object.fromEntries(rows.map((r, i) => [i + 1, r.ixs])),
      history: { [innerPda(1).toBase58()]: [{ signature: sigs[0]!, tx: batchExecuteTx(innerPda(1)) }], [innerPda(2).toBase58()]: [{ signature: sigs[1]!, tx: batchExecuteTx(innerPda(2)) }] },
      sent: [],
    }));
    expect(await claimer.advance(rows[0]!.id, neverBuild)).toEqual({ sig: sigs[0]! });
    expect(await claimer.advance(rows[1]!.id, neverBuild)).toEqual({ sig: sigs[1]! });
    for (const r of rows.slice(2)) {
      const step = await claimer.advance(r.id, neverBuild);
      expect("pending" in step && step.pending).toContain("was cancelled");
      expect(row(r.id)).toBeNull();
    }
    expect(db.getMeta(batchMetaKey(epochId))).toBeNull();
    cleanup(epochId, rows[0]!.id, rows[1]!.id);
  });

  test("an inner marked executed whose history holds no execute of it: refused, never guessed", async () => {
    const { epochId } = batchEpoch();
    const a = batchRow(epochId, 1);
    const claimer = batchClaimer(batchConnection({ proposal: "Executed", batch: { size: 1, executed: 1 }, inners: { 1: a.ixs }, sent: [] }));
    await expect(claimer.advance(a.id, neverBuild)).rejects.toThrow("is marked executed but no transaction executing it is in its history");
    cleanup(epochId, a.id);
  });

  test("one transaction that executed two inner transactions of the batch: refused, its ZEC cannot be attributed to one coin", async () => {
    const { epochId } = batchEpoch();
    const a = batchRow(epochId, 1);
    const b = batchRow(epochId, 2);
    const sig = "exec-both-" + crypto.randomUUID();
    const both = batchExecuteTx(innerPda(1), innerPda(2));
    const claimer = batchClaimer(batchConnection({
      proposal: "Executed", batch: { size: 2, executed: 2 }, inners: { 1: a.ixs, 2: b.ixs },
      history: { [innerPda(1).toBase58()]: [{ signature: sig, tx: both }], [innerPda(2).toBase58()]: [{ signature: sig, tx: both }] }, sent: [],
    }));
    await expect(claimer.advance(a.id, neverBuild)).rejects.toThrow(`measure ${sig} by hand`);
    expect(row(a.id)).not.toBeNull();
    cleanup(epochId, a.id, b.id);
  });

  test("Approved with inner 1 executed: inner 3 waits and its message names inner 2's coin as the one that must execute first", async () => {
    const { epochId } = batchEpoch();
    const [a, b, c] = [1, 2, 3].map((i) => batchRow(epochId, i));
    const claimer = batchClaimer(batchConnection({ proposal: "Approved", batch: { size: 3, executed: 1 }, inners: { 1: a!.ixs, 2: b!.ixs, 3: c!.ixs }, sent: [] }));
    const step = await claimer.advance(c!.id, neverBuild);
    expect("pending" in step && step.pending).toBe(`inner 2 of batch #${INDEX} (trading of ${b!.id.mint}) must execute first; this is inner 3`);
    cleanup(epochId, a!.id, b!.id, c!.id);
  });

  test("Approved and next in line, but the stored message is not the one the keeper added: refuses to execute", async () => {
    const { epochId } = batchEpoch();
    const a = batchRow(epochId, 1);
    const swapped = [claimIx(Keypair.generate().publicKey, Keypair.generate().publicKey)]; // someone else's receiving account
    const claimer = batchClaimer(batchConnection({ proposal: "Approved", batch: { size: 1, executed: 0 }, inners: { 1: swapped }, sent: [] }));
    await expect(claimer.advance(a.id, async () => ({ setupIxs: [], claimIxs: a.ixs }))).rejects.toThrow("refusing to execute");
    expect(row(a.id)).toMatchObject({ phase: "await", sig: a.addSig });
    cleanup(epochId, a.id);
  });

  test("Approved and next in line, stored message matches the row but a fresh build differs (the pool changed): refuses to execute", async () => {
    const { epochId } = batchEpoch();
    const a = batchRow(epochId, 1);
    const claimer = batchClaimer(batchConnection({ proposal: "Approved", batch: { size: 1, executed: 0 }, inners: { 1: a.ixs }, sent: [] }));
    await expect(claimer.advance(a.id, async () => ({ setupIxs: [], claimIxs: [claimIx(Keypair.generate().publicKey)] }))).rejects.toThrow("refusing to execute");
    cleanup(epochId, a.id);
  });

  test("Draft: pending until the round's setup activates it", async () => {
    const { epochId } = batchEpoch();
    const a = batchRow(epochId, 1);
    const claimer = batchClaimer(batchConnection({ proposal: "Draft", approved: [], batch: { size: 1, executed: 0 }, inners: { 1: a.ixs }, sent: [] }));
    const step = await claimer.advance(a.id, neverBuild);
    expect("pending" in step && step.pending).toContain("is not activated yet");
    cleanup(epochId, a.id);
  });

  test("Executed, yet this inner did not run: refused (the chain and the rows disagree)", async () => {
    const { epochId } = batchEpoch();
    const [a, b] = [1, 2].map((i) => batchRow(epochId, i));
    const claimer = batchClaimer(batchConnection({ proposal: "Executed", batch: { size: 2, executed: 1 }, inners: { 1: a!.ixs, 2: b!.ixs }, sent: [] }));
    await expect(claimer.advance(b!.id, neverBuild)).rejects.toThrow(`is Executed but inner 2 (of 2, 1 executed) did not run`);
    cleanup(epochId, a!.id, b!.id);
  });

  test("Active without the keeper's vote: the keeper votes, then waits for the owner with the decoded batch in its message", async () => {
    const { epochId } = batchEpoch();
    const [a, b] = [1, 2].map((i) => batchRow(epochId, i));
    const stub: BatchStub = { proposal: "Active", approved: [], batch: { size: 2, executed: 0 }, inners: { 1: a!.ixs, 2: b!.ixs }, sent: [] };
    const claimer = batchClaimer(batchConnection(stub));
    const step = await claimer.advance(a!.id, neverBuild);
    expect(stub.sent.map((ixs) => ixs.map(instructionName))).toEqual([[disc("proposal_approve")]]);
    const text = "pending" in step ? step.pending : "";
    expect(text).toContain("awaiting owner approval");
    expect(text).toContain(`BATCH of 2 claims, created by ${keeper.publicKey.toBase58()}, 0 of 2 executed`);
    expect(text).toContain(`every claim in this batch of 2 pays token accounts owned by ${keeper.publicKey.toBase58()} (the keeper)`);
    expect(row(a!.id)).toMatchObject({ phase: "await" });
    cleanup(epochId, a!.id, b!.id);
  });

  test("the owner's list shows the batch as one entry of kind batch; an inner paying someone else turns the verdict into DO NOT APPROVE", async () => {
    const good = [claimIx(Keypair.generate().publicKey)];
    const bad = [claimIx(Keypair.generate().publicKey, Keypair.generate().publicKey)];
    const conn = batchConnection({ proposal: "Active", approved: [keeper.publicKey], batch: { size: 2, executed: 0 }, inners: { 1: good, 2: bad }, sent: [] });
    const list = await listActiveProposals(conn, multisigPda, keeper.publicKey);
    expect(list.map((d) => [d.kind, d.index])).toEqual([["batch", INDEX]]);
    const d = await describeProposal(conn, multisigPda, INDEX, keeper.publicKey);
    expect(d.batch).toMatchObject({ size: 2, executed: 0, creator: keeper.publicKey.toBase58() });
    expect(d.batch!.inner.map((x) => x.fingerprint)).toEqual([fingerprint(resolveInstructions(good)), fingerprint(resolveInstructions(bad))]);
    expect(d.text).toContain("DO NOT APPROVE: this batch of 2 pays token accounts owned by");
    expect(d.text).toContain("account does not exist");
  });

  test("an empty batch is listed with a do-not-approve warning", async () => {
    const d = await describeProposal(batchConnection({ proposal: "Active", batch: { size: 0, executed: 0 }, sent: [] }), multisigPda, INDEX, keeper.publicKey);
    expect(d.kind).toBe("batch");
    expect(d.text).toContain("WARNING: the batch is empty: do not approve");
  });

  const closedInner = (ixs: TransactionInstruction[]) => ixs.map((ix) => {
    expect(instructionName(ix)).toBe(disc("vault_batch_transaction_account_close"));
    return [1, 2, 3, 4, 5, 6, 7, 8].find((i) => ix.keys.some((k) => k.pubkey.equals(innerPda(i))));
  });

  test("finishRound on an Executed batch of 8: closes 8..3 in one transaction, then 2, 1 AND the batch in one transaction, then drops the meta", async () => {
    const { epochId } = batchEpoch();
    const inners = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((i) => [i, [claimIx(Keypair.generate().publicKey)]]));
    const stub: BatchStub = { proposal: "Executed", batch: { size: 8, executed: 8 }, inners, sent: [] };
    await batchClaimer(batchConnection(stub)).finishRound!(epochId);
    expect(stub.sent.length).toBe(2);
    expect(closedInner(stub.sent[0]!)).toEqual([8, 7, 6, 5, 4, 3]);
    const last = stub.sent[1]!;
    expect(closedInner(last.slice(0, 2))).toEqual([2, 1]);
    expect(last.slice(2).map(instructionName)).toEqual([disc("batch_accounts_close")]);
    expect(last[2]!.keys.some((k) => k.pubkey.equals(batchPda))).toBe(true);
    expect(stub.batch).toBe("absent");
    expect(stub.proposal).toBe("absent");
    expect(db.getMeta(batchMetaKey(epochId))).toBeNull();
  });

  test("finishRound on an Executed batch whose inner closes landed but whose batch close did not (Squads #67): the batch close goes alone, the meta is dropped", async () => {
    const { epochId } = batchEpoch();
    const stub: BatchStub = { proposal: "Executed", batch: { size: 0, executed: 3 }, sent: [] };
    await batchClaimer(batchConnection(stub)).finishRound!(epochId);
    expect(stub.sent.map((ixs) => ixs.map(instructionName))).toEqual([[disc("batch_accounts_close")]]);
    expect(stub.batch).toBe("absent");
    expect(db.getMeta(batchMetaKey(epochId))).toBeNull();
  });

  test("finishRound sweeps every other round's batch still in meta: a finished one is closed, a behind-node one is kept, a failed read is logged, finished last and rethrown", async () => {
    const current = `epoch-batch-${crypto.randomUUID()}`; // this round made no batch
    const finished = batchEpoch(); // an earlier round whose close failed: Executed, inner closes landed, batch still open
    const behind = batchEpoch(INDEX + 1n); // nothing on this node yet, create not seen: left alone
    const broken = batchEpoch(INDEX + 2n); // its proposal read fails
    const stub: BatchStub = {
      proposal: "Executed", batch: { size: 2, executed: 2 }, inners: { 1: [claimIx(Keypair.generate().publicKey)], 2: [claimIx(Keypair.generate().publicKey)] },
      failReads: new Set([sqds.getProposalPda({ multisigPda, transactionIndex: INDEX + 2n })[0].toBase58()]), sent: [],
    };
    await expect(batchClaimer(batchConnection(stub)).finishRound!(current)).rejects.toThrow("429 Too Many Requests");
    expect(stub.sent.length).toBe(1);
    expect(closedInner(stub.sent[0]!.slice(0, 2))).toEqual([2, 1]);
    expect(stub.sent[0]!.slice(2).map(instructionName)).toEqual([disc("batch_accounts_close")]);
    expect(db.getMeta(batchMetaKey(finished.epochId))).toBeNull();
    expect(db.getMeta(batchMetaKey(behind.epochId))).not.toBeNull();
    expect(db.getMeta(batchMetaKey(broken.epochId))).not.toBeNull();
    cleanup(behind.epochId);
    cleanup(broken.epochId);
  });

  test("finishRound leaves an Active or Approved batch alone", async () => {
    for (const proposal of ["Active", "Approved", "Executing"] as const) {
      const { epochId } = batchEpoch();
      const stub: BatchStub = { proposal, batch: { size: 2, executed: 0 }, inners: { 1: [claimIx(Keypair.generate().publicKey)], 2: [claimIx(Keypair.generate().publicKey)] }, sent: [] };
      await batchClaimer(batchConnection(stub)).finishRound!(epochId);
      expect(stub.sent).toEqual([]);
      expect(db.getMeta(batchMetaKey(epochId))).not.toBeNull();
      cleanup(epochId);
    }
  });

  test("finishRound when both accounts are gone: the meta goes only once this node has seen the create land", async () => {
    const behind = batchEpoch();
    const stubBehind: BatchStub = { proposal: "absent", batch: "absent", sent: [] };
    await batchClaimer(batchConnection(stubBehind)).finishRound!(behind.epochId);
    expect(db.getMeta(batchMetaKey(behind.epochId))).not.toBeNull();
    cleanup(behind.epochId);

    const closed = batchEpoch();
    const stubClosed: BatchStub = { proposal: "absent", batch: "absent", landed: new Set([closed.createSig]), sent: [] };
    await batchClaimer(batchConnection(stubClosed)).finishRound!(closed.epochId);
    expect(stubClosed.sent).toEqual([]);
    expect(db.getMeta(batchMetaKey(closed.epochId))).toBeNull();
  });

  test("an empty Draft that is not stale cannot be closed yet: finishRound sends nothing and keeps the meta", async () => {
    const { epochId } = batchEpoch();
    const stub: BatchStub = { proposal: "Draft", approved: [], batch: { size: 0, executed: 0 }, sent: [] };
    await batchClaimer(batchConnection(stub)).finishRound!(epochId);
    expect(stub.sent).toEqual([]);
    expect(db.getMeta(batchMetaKey(epochId))).not.toBeNull();
    cleanup(epochId);
  });

  test("prepareRound before activation refuses when the chain holds more inner transactions than the rows account for", async () => {
    const { epochId } = batchEpoch();
    const a = batchRow(epochId, 1);
    const stranger = [claimIx(Keypair.generate().publicKey)];
    const stub: BatchStub = { proposal: "Draft", approved: [], batch: { size: 2, executed: 0 }, inners: { 1: a.ixs, 2: stranger }, sent: [] };
    await expect(batchClaimer(batchConnection(stub)).prepareRound!(epochId, [])).rejects.toThrow("refusing to activate: the batch holds 2 inner transactions but 1 rows point at it; inner 2 has 0 rows");
    expect(stub.sent).toEqual([]);
    cleanup(epochId, a.id);
  });

  test("prepareRound before activation refuses a duplicate claim and a stored message that differs from its row", async () => {
    const { epochId } = batchEpoch();
    const a = batchRow(epochId, 1);
    const b = batchRow(epochId, 2, a.ixs); // the same claim added twice
    const c = batchRow(epochId, 3);
    const stub: BatchStub = { proposal: "Draft", approved: [], batch: { size: 3, executed: 0 }, inners: { 1: a.ixs, 2: a.ixs, 3: [claimIx(Keypair.generate().publicKey)] }, sent: [] };
    const err = await batchClaimer(batchConnection(stub)).prepareRound!(epochId, []).then(() => "", (e: Error) => e.message);
    expect(err).toContain("inner 2 repeats an earlier claim");
    expect(err).toContain("inner 3: stored");
    expect(err).toContain("differs from the row's");
    expect(stub.sent).toEqual([]);
    cleanup(epochId, a.id, b.id, c.id);
  });

  test("prepareRound with every add landed and matching: activates and votes in one transaction and stores the batch fingerprint", async () => {
    const { epochId } = batchEpoch();
    const [a, b] = [1, 2].map((i) => batchRow(epochId, i));
    const stub: BatchStub = { proposal: "Draft", approved: [], batch: { size: 2, executed: 0 }, inners: { 1: a!.ixs, 2: b!.ixs }, sent: [] };
    await batchClaimer(batchConnection(stub)).prepareRound!(epochId, []);
    expect(stub.sent.map((ixs) => ixs.map(instructionName))).toEqual([[disc("proposal_activate"), disc("proposal_approve")]]);
    const meta = JSON.parse(db.getMeta(batchMetaKey(epochId))!);
    const d = await describeProposal(batchConnection(stub), multisigPda, INDEX, keeper.publicKey);
    expect(meta.batchFingerprint).toBe(d.fingerprint);
    cleanup(epochId, a!.id, b!.id);
  });

  test("prepareRound on a batch created by someone else refuses the round", async () => {
    const { epochId } = batchEpoch();
    const stub: BatchStub = { proposal: "Draft", approved: [], batch: { size: 0, executed: 0, creator: owner.publicKey }, sent: [] };
    await expect(batchClaimer(batchConnection(stub)).prepareRound!(epochId, [])).rejects.toThrow("not by this keeper for vault 0; refusing the round");
    cleanup(epochId);
  });

  test("prepareRound on an already activated batch adds nothing more", async () => {
    const { epochId } = batchEpoch();
    const a = batchRow(epochId, 1);
    const stub: BatchStub = { proposal: "Active", batch: { size: 1, executed: 0 }, inners: { 1: a.ixs }, sent: [] };
    await batchClaimer(batchConnection(stub)).prepareRound!(epochId, [{ id: { epochId, mint: Keypair.generate().publicKey.toBase58(), kind: "trading" }, build: neverBuild }]);
    expect(stub.sent).toEqual([]);
    cleanup(epochId, a.id);
  });
});
