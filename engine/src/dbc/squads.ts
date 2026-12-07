// Custody Option B (plan 4, F-037): the DBC config's `fee_claimer` (and the
// DAMM v2 partner position's owner) is a Squads v4 VAULT. The keeper can never
// claim by itself: it proposes a vault transaction, a second member (the
// owner's phone) approves it, then the keeper executes it. This file is the
// FeeClaimer for that setup.
//
// Per claim, three stages, each resumable from claim_progress:
//   propose  keeper tx: vaultTransactionCreate (the claim instruction, wrapped)
//            + proposalCreate. Signed, persisted, then broadcast.
//   await    nothing in flight. The keeper votes (it holds Vote), then waits
//            for the owner. Each run re-reads the proposal.
//   execute  keeper tx: vaultTransactionExecute, only after the proposal is
//            Approved AND the stored message is exactly what the keeper wrote.
//            Signed, persisted, then broadcast; its signature is what the
//            claim amount is measured from.
// The receiver of the ZEC is inside the approved message (F-037 4b: swapping it
// at execute fails with InvalidAccount), so approval binds it. `describeProposal`
// decodes the STORED message (not the keeper's intention) so the owner sees the
// real receiver before approving.
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction, TransactionInstruction, TransactionMessage, VersionedTransaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, unpackAccount } from "@solana/spl-token";
import * as sqds from "@sqds/multisig";
import { createHash } from "node:crypto";
import { config } from "../config";
import { getConnection, isSignatureLanded, broadcastAndConfirm } from "../solana";
import { readAccountsInfo } from "../multiAccounts";
import { loadKeeperKeypair } from "../keeper";
import { SQUADS_MEMBERS_META } from "../holders";
import * as db from "../db";
import { REVIEWED_MULTISIG } from "./reviewed";
import { isExpiredAndUnlanded, signAndPersist, signWithKeeper, type Advance, type ClaimBuilder, type ClaimId, type FeeClaimer, type RoundItem } from "./claim";

const { Permission, Permissions } = sqds.types;

/** The search for a proposal's executing transaction reads its signature history in pages of this size, at most this many per call. */
export const EXECUTION_SEARCH_PAGE = 100;
export const EXECUTION_SEARCH_MAX_SIGNATURES = 1_000;

/** Initiate + Vote + Execute: what the keeper needs so that a claim is keeper + one more approval (F-037 4d). */
export const KEEPER_PERMISSIONS = Permissions.fromPermissions([Permission.Initiate, Permission.Vote, Permission.Execute]);
const KEEPER_MASK = KEEPER_PERMISSIONS.mask;

export const vaultOf = (multisigPda: PublicKey, index = 0): PublicKey => sqds.getVaultPda({ multisigPda, index })[0];

// ---- decoding what a stored proposal would really do ----

export interface ResolvedIx {
  programId: PublicKey;
  accounts: PublicKey[];
  data: Buffer;
}

const anchorDisc = (name: string): string => createHash("sha256").update(`global:${name}`).digest().subarray(0, 8).toString("hex");

/**
 * The claim instructions this pad ever wraps, with the positions of the token
 * accounts that RECEIVE money (from each program's account struct: DBC
 * ix_claim_partner_trading_fee.rs / ix_withdraw_partner_surplus.rs, DAMM
 * ix_claim_position_fee.rs). test/squads.test.ts decodes real SDK-built
 * instructions to prove these positions.
 */
const CLAIM_SHAPES: { name: string; program: () => PublicKey; disc: string; receivers: number[] }[] = [
  { name: "dbc claim_trading_fee", program: () => config.solana.dbc.programId, disc: anchorDisc("claim_trading_fee"), receivers: [3, 4] },
  { name: "dbc partner_withdraw_surplus", program: () => config.solana.dbc.programId, disc: anchorDisc("partner_withdraw_surplus"), receivers: [3] },
  { name: "damm claim_position_fee", program: () => config.solana.dbc.dammProgramId, disc: anchorDisc("claim_position_fee"), receivers: [3, 4] },
];

export interface DecodedReceiver {
  instruction: string; // e.g. "dbc claim_trading_fee"
  tokenAccount: string;
  owner: string | null; // null if the token account does not exist yet
  mint: string | null;
}

/** For every instruction, the money-receiving token accounts it names. An instruction that is not a known claim is reported as `unknown` (and must not be approved or executed). */
export function decodeClaimReceivers(ixs: ResolvedIx[]): { receivers: { instruction: string; tokenAccount: string }[]; unknown: string[] } {
  const receivers: { instruction: string; tokenAccount: string }[] = [];
  const unknown: string[] = [];
  for (const ix of ixs) {
    const shape = CLAIM_SHAPES.find((s) => s.program().equals(ix.programId) && ix.data.subarray(0, 8).toString("hex") === s.disc);
    if (!shape) {
      unknown.push(`${ix.programId.toBase58()} (${ix.data.subarray(0, 8).toString("hex")})`);
      continue;
    }
    for (const i of shape.receivers) receivers.push({ instruction: shape.name, tokenAccount: ix.accounts[i]!.toBase58() });
  }
  return { receivers, unknown };
}

/** Looks up who owns each receiving token account (an account that does not exist yet has no owner to show). */
export async function resolveReceivers(conn: Connection, receivers: { instruction: string; tokenAccount: string }[]): Promise<DecodedReceiver[]> {
  if (receivers.length === 0) return [];
  const keys = receivers.map((r) => new PublicKey(r.tokenAccount));
  const infos = await readAccountsInfo(keys, (k) => conn.getMultipleAccountsInfo(k, "confirmed"));
  return receivers.map((r, i) => {
    const info = infos[i];
    if (!info) return { ...r, owner: null, mint: null };
    const program = info.owner.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
    const acct = unpackAccount(keys[i]!, info, program);
    return { ...r, owner: acct.owner.toBase58(), mint: acct.mint.toBase58() };
  });
}

/** Canonical form of a wrapped message: per instruction, program + resolved accounts + data. Flags and ordering of the compiled message do not matter here. */
export function fingerprint(ixs: ResolvedIx[]): string {
  const canon = ixs.map((ix) => ({ p: ix.programId.toBase58(), a: ix.accounts.map((k) => k.toBase58()), d: ix.data.toString("hex") }));
  return createHash("sha256").update(JSON.stringify(canon)).digest("hex");
}

export const resolveInstructions = (ixs: TransactionInstruction[]): ResolvedIx[] =>
  ixs.map((ix) => ({ programId: ix.programId, accounts: ix.keys.map((k) => k.pubkey), data: Buffer.from(ix.data) }));

/** The instructions of a stored vault transaction, with account indexes resolved to addresses. */
export function resolveStoredMessage(msg: sqds.generated.VaultTransactionMessage): ResolvedIx[] {
  return msg.instructions.map((ix) => ({
    programId: msg.accountKeys[ix.programIdIndex]!,
    accounts: Array.from(ix.accountIndexes).map((i) => msg.accountKeys[i]!),
    data: Buffer.from(ix.data),
  }));
}

export interface InnerDescription {
  /** 1-based position in the batch: inner transactions execute strictly in this order. */
  txIndex: number;
  /** false once the inner account was closed (after it executed, or after the batch ended). */
  exists: boolean;
  receivers: DecodedReceiver[];
  unknownInstructions: string[];
  fingerprint: string;
}

export interface ProposalDescription {
  index: bigint;
  /** What the account at this index is: a single vault transaction (today's path), a batch of them, a config change, or nothing this pad knows. */
  kind: "vault" | "batch" | "config" | "unknown";
  status: string;
  approvals: string[];
  threshold: number;
  receivers: DecodedReceiver[];
  unknownInstructions: string[];
  /** A vault transaction: the fingerprint of its message. A batch: sha256 of its inner fingerprints in order. */
  fingerprint: string;
  text: string;
  /** Batch only. */
  batch?: { creator: string; size: number; executed: number; inner: InnerDescription[] };
}

const discriminatorOf = (data: Buffer): string => data.subarray(0, 8).toString("hex");
const discHex = (d: number[]): string => Buffer.from(d).toString("hex");

/** sha256 over the ordered inner fingerprints: what the owner approves when they approve a batch. */
export const batchFingerprint = (inner: string[]): string => createHash("sha256").update(JSON.stringify(inner)).digest("hex");

/** A sentence saying whether every receiver of a claim is `expectOwner`'s token account (the keeper's, in this pad), for the owner's verdict line. */
function receiverVerdict(receivers: DecodedReceiver[], unknown: string[], expectOwner: PublicKey | undefined, what: string): string {
  if (unknown.length > 0) return `  DO NOT APPROVE: ${what} contains ${unknown.length} instruction(s) this pad never makes`;
  if (receivers.length === 0) return `  DO NOT APPROVE: ${what} pays nobody this pad recognises`;
  const owners = [...new Set(receivers.map((r) => r.owner ?? "account does not exist"))];
  if (expectOwner && owners.some((o) => o !== expectOwner.toBase58())) return `  DO NOT APPROVE: ${what} pays token accounts owned by ${owners.join(", ")}, not only the keeper ${expectOwner.toBase58()}`;
  return `  every claim in ${what} pays token accounts owned by ${owners.join(", ")}${expectOwner ? " (the keeper)" : ""}`;
}

/**
 * Reads what sits at a proposal index and says in plain words who gets paid. This is what the owner must read before approving.
 * The account is told apart by its discriminator: a single vault transaction (one claim), a Batch (one approval for a whole round,
 * every inner transaction decoded from its STORED message), a config change, or something this pad does not know (never approve).
 * `expectReceiverOwner` (the keeper) adds the verdict line the owner's tool and the devnet co-signer act on.
 */
export async function describeProposal(conn: Connection, multisigPda: PublicKey, index: bigint, expectReceiverOwner?: PublicKey): Promise<ProposalDescription> {
  const ms = await sqds.accounts.Multisig.fromAccountAddress(conn, multisigPda);
  const [txPda] = sqds.getTransactionPda({ multisigPda, index });
  const [proposalPda] = sqds.getProposalPda({ multisigPda, transactionIndex: index });
  const [txInfo, proposalInfo] = await conn.getMultipleAccountsInfo([txPda, proposalPda], "confirmed");
  if (!txInfo) throw new Error(`Unable to find transaction account ${txPda.toBase58()} at index ${index}`);
  if (!proposalInfo) throw new Error(`Unable to find proposal account ${proposalPda.toBase58()} at index ${index}`);
  const [proposal] = sqds.accounts.Proposal.fromAccountInfo(proposalInfo);
  const status = proposal.status.__kind;
  const approvals = proposal.approved.map((k) => k.toBase58());
  const head = `Squads proposal #${index} (${status}), approvals ${approvals.length} of ${ms.threshold}`;
  const disc = discriminatorOf(txInfo.data);
  const base = { index, status, approvals, threshold: ms.threshold };

  if (disc === discHex(sqds.accounts.vaultTransactionDiscriminator)) {
    const [vaultTx] = sqds.accounts.VaultTransaction.fromAccountInfo(txInfo);
    const ixs = resolveStoredMessage(vaultTx.message);
    const { receivers: raw, unknown } = decodeClaimReceivers(ixs);
    const receivers = await resolveReceivers(conn, raw);
    const lines = [
      head,
      ...receivers.map((r) => `  ${r.instruction}: pays token account ${r.tokenAccount} (owner ${r.owner ?? "account does not exist"}, mint ${r.mint ?? "-"})`),
      ...unknown.map((u) => `  WARNING: unknown instruction ${u}: do not approve`),
      ...(expectReceiverOwner ? [receiverVerdict(receivers, unknown, expectReceiverOwner, "this proposal")] : []),
    ];
    return { ...base, kind: "vault", receivers, unknownInstructions: unknown, fingerprint: fingerprint(ixs), text: lines.join("\n") };
  }

  if (disc === discHex(sqds.accounts.batchDiscriminator)) {
    const [batch] = sqds.accounts.Batch.fromAccountInfo(txInfo);
    const size = batch.size;
    const executed = batch.executedTransactionIndex;
    const innerPdas = Array.from({ length: size }, (_, i) => sqds.getBatchTransactionPda({ multisigPda, batchIndex: index, transactionIndex: i + 1 })[0]);
    const innerInfos = size > 0 ? await readAccountsInfo(innerPdas, (k) => conn.getMultipleAccountsInfo(k, "confirmed")) : [];
    const inner: InnerDescription[] = [];
    for (let i = 0; i < size; i++) {
      const info = innerInfos[i];
      if (!info) {
        inner.push({ txIndex: i + 1, exists: false, receivers: [], unknownInstructions: [], fingerprint: "" });
        continue;
      }
      const [vbt] = sqds.accounts.VaultBatchTransaction.fromAccountInfo(info);
      const ixs = resolveStoredMessage(vbt.message);
      const { receivers: raw, unknown } = decodeClaimReceivers(ixs);
      inner.push({ txIndex: i + 1, exists: true, receivers: await resolveReceivers(conn, raw), unknownInstructions: unknown, fingerprint: fingerprint(ixs) });
    }
    const receivers = inner.flatMap((x) => x.receivers);
    const unknown = inner.flatMap((x) => x.unknownInstructions.map((u) => `inner ${x.txIndex}: ${u}`));
    const fp = batchFingerprint(inner.map((x) => x.fingerprint));
    const lines = [
      head,
      `  BATCH of ${size} claim${size === 1 ? "" : "s"}, created by ${batch.creator.toBase58()}, ${executed} of ${size} executed, fingerprint ${fp.slice(0, 12)}`,
      ...inner.flatMap((x) =>
        !x.exists
          ? [`  ${x.txIndex}. (account closed${x.txIndex <= executed ? ", executed" : ""})`]
          : [
              ...x.receivers.map((r, j) => `  ${j === 0 ? `${x.txIndex}.` : " ".repeat(String(x.txIndex).length + 1)} ${r.instruction}: pays token account ${r.tokenAccount} (owner ${r.owner ?? "account does not exist"}, mint ${r.mint ?? "-"})`),
              ...x.unknownInstructions.map((u) => `  ${x.txIndex}. WARNING: unknown instruction ${u}: do not approve`),
              ...(x.receivers.length === 0 && x.unknownInstructions.length === 0 ? [`  ${x.txIndex}. WARNING: an empty inner transaction: do not approve`] : []),
            ],
      ),
    ];
    if (size === 0) lines.push("  WARNING: the batch is empty: do not approve");
    else if (expectReceiverOwner) {
      const open = inner.filter((x) => x.exists);
      const emptyInner = open.some((x) => x.receivers.length === 0 && x.unknownInstructions.length === 0);
      lines.push(emptyInner ? "  DO NOT APPROVE: an inner transaction pays nobody this pad recognises" : receiverVerdict(receivers, unknown, expectReceiverOwner, `this batch of ${size}`));
    }
    return {
      ...base, kind: "batch", receivers, unknownInstructions: unknown, fingerprint: fp, text: lines.join("\n"),
      batch: { creator: batch.creator.toBase58(), size, executed, inner },
    };
  }

  if (disc === discHex(sqds.accounts.configTransactionDiscriminator)) {
    const d = await describeConfigProposal(conn, multisigPda, index, ms.threshold);
    if (d) return d;
  }
  const text = [head, `  UNKNOWN account type (discriminator ${disc}) at this index: not a claim this pad made. Do NOT approve.`].join("\n");
  return { ...base, kind: "unknown", receivers: [], unknownInstructions: [`unknown account type ${disc}`], fingerprint: "", text };
}

/** Proposals still waiting for approval (Active) with their decoded receivers: the owner's work list. */
export async function listActiveProposals(conn: Connection, multisigPda: PublicKey, expectReceiverOwner?: PublicKey): Promise<ProposalDescription[]> {
  const ms = await sqds.accounts.Multisig.fromAccountAddress(conn, multisigPda);
  const out: ProposalDescription[] = [];
  const last = BigInt(ms.transactionIndex.toString());
  const stale = BigInt(ms.staleTransactionIndex.toString());
  for (let i = last; i > stale && i > last - 20n; i--) {
    // A closed index has no accounts: nothing to list. Any OTHER failure (RPC, a decode this code cannot handle) must
    // not hide the index from the owner: it is listed as unknown with the error, so it is looked at by hand, never skipped.
    let d: ProposalDescription | null;
    try {
      d = await describeProposal(conn, multisigPda, i, expectReceiverOwner);
    } catch (err) {
      if (/Unable to find .* account/.test((err as Error)?.message ?? "")) continue;
      d = {
        index: i, kind: "unknown", status: "Active", approvals: [], threshold: ms.threshold, receivers: [], unknownInstructions: [], fingerprint: "",
        text: `proposal #${i}: COULD NOT BE READ (${(err as Error)?.message ?? err}). Do NOT approve it before it is read by hand.`,
      };
    }
    if (d.status === "Active") out.push(d);
  }
  return out.reverse();
}

/**
 * A CONFIG proposal (members, threshold, time lock, spending limit, rent collector). With threshold 2 and a
 * keeper that holds Vote, keeper + owner can pass one, so it must be shown, never hidden (audit/CONFIG-REVIEW.md
 * S1-M2). It is reported with an `unknownInstructions` entry so nothing in this pad treats it as a claim.
 * Returns null when the index holds neither kind of transaction.
 */
export async function describeConfigProposal(conn: Connection, multisigPda: PublicKey, index: bigint, threshold: number): Promise<ProposalDescription | null> {
  const [txPda] = sqds.getTransactionPda({ multisigPda, index });
  const [proposalPda] = sqds.getProposalPda({ multisigPda, transactionIndex: index });
  const cfg = await sqds.accounts.ConfigTransaction.fromAccountAddress(conn, txPda).catch(() => null);
  const proposal = await sqds.accounts.Proposal.fromAccountAddress(conn, proposalPda).catch(() => null);
  if (!cfg || !proposal) return null;
  const actions = cfg.actions.map((a) => JSON.stringify(a, (_k, v) => (v instanceof PublicKey ? v.toBase58() : typeof v === "bigint" || (v && v.constructor?.name === "BN") ? v.toString() : v)));
  const approvals = proposal.approved.map((k) => k.toBase58());
  const status = proposal.status.__kind;
  const text = [
    `Squads proposal #${index} (${status}), approvals ${approvals.length} of ${threshold}`,
    `  CONFIG CHANGE, not a fee claim. Created by ${cfg.creator.toBase58()}.`,
    ...actions.map((a) => `  action: ${a}`),
    "  Do NOT approve unless you started this change yourself.",
  ].join("\n");
  return { index, kind: "config", status, approvals, threshold, receivers: [], unknownInstructions: actions.map((a) => `config change ${a}`), fingerprint: "", text };
}

/** The owner's action: approve one proposal with `member`. Prints nothing and decides nothing: read `describeProposal` first. */
export async function approveProposal(conn: Connection, multisigPda: PublicKey, index: bigint, member: Keypair): Promise<string> {
  const tx = new Transaction().add(sqds.instructions.proposalApprove({ multisigPda, transactionIndex: index, member: member.publicKey }));
  return sendAndConfirmTransaction(conn, tx, [member], { commitment: "confirmed" });
}

/** The parts of a multisig's setup this pad relies on (audit/CONFIG-REVIEW.md, Squads section); empty = acceptable. */
export function multisigShapeProblems(
  ms: Pick<sqds.accounts.Multisig, "members" | "threshold" | "configAuthority" | "rentCollector">,
  keeper: PublicKey,
): string[] {
  const problems: string[] = [];
  const me = ms.members.find((m) => m.key.equals(keeper));
  if (!me || (me.permissions.mask & KEEPER_MASK) !== KEEPER_MASK) problems.push(`the keeper ${keeper.toBase58()} is not a member with Initiate+Vote+Execute`);
  if (ms.threshold < 2) problems.push("the threshold is below 2: the keeper alone could claim");
  // A "controlled" multisig: that one key could change members and threshold with no vote (SQ state/multisig.rs:14-24).
  if (!ms.configAuthority.equals(PublicKey.default)) problems.push(`config authority is ${ms.configAuthority.toBase58()}; it must be none (autonomous)`);
  // Proposal rent is refunded to the rent collector; anyone else means the keeper pays it for every claim (PORT-ASSUMPTIONS Q5).
  // After a keeper rotation, change the rent collector to the new keeper too.
  if (!ms.rentCollector || !ms.rentCollector.equals(keeper)) problems.push(`rent collector is ${ms.rentCollector?.toBase58() ?? "none"}; it must be the keeper ${keeper.toBase58()}`);
  return problems;
}

/**
 * What a multisig must be before it may become the PERMANENT fee owner of a config (creation tools only):
 * the claim-time shape above plus the exact reviewed membership (CONFIG-REVIEW section 5): three members
 * who can all vote, threshold 2, no time lock. `people` (known when this pad creates the multisig) also
 * pins who the members are; every member must be able to sign (an off-curve key never can).
 */
export function multisigReviewedProblems(
  ms: Pick<sqds.accounts.Multisig, "members" | "threshold" | "configAuthority" | "rentCollector" | "timeLock">,
  keeper: PublicKey,
  people?: { owner: PublicKey; backup: PublicKey },
): string[] {
  const problems = multisigShapeProblems(ms, keeper);
  if (ms.members.length !== REVIEWED_MULTISIG.memberCount) problems.push(`the multisig has ${ms.members.length} members; the review requires ${REVIEWED_MULTISIG.memberCount} (owner, backup, keeper)`);
  if (ms.threshold !== REVIEWED_MULTISIG.threshold) problems.push(`the threshold is ${ms.threshold}; the review requires ${REVIEWED_MULTISIG.threshold}`);
  if (ms.timeLock !== REVIEWED_MULTISIG.timeLock) problems.push(`the time lock is ${ms.timeLock}; the review requires ${REVIEWED_MULTISIG.timeLock}`);
  for (const m of ms.members) {
    if (m.permissions.mask !== Permissions.all().mask) problems.push(`member ${m.key.toBase58()} has permission mask ${m.permissions.mask}; every member needs Initiate+Vote+Execute (7)`);
    if (!PublicKey.isOnCurve(m.key.toBytes())) problems.push(`member ${m.key.toBase58()} is not a normal wallet key (off the ed25519 curve): it could never sign`);
  }
  if (people) {
    const keys = new Set(ms.members.map((m) => m.key.toBase58()));
    for (const [role, key] of [["owner", people.owner], ["backup", people.backup], ["keeper", keeper]] as const) {
      if (!keys.has(key.toBase58())) problems.push(`the ${role} ${key.toBase58()} is not a member`);
    }
  }
  return problems;
}

// ---- the claimer ----

interface SquadsRef {
  txIndex: string;
  fingerprint: string;
}

/** A claim inside a batch round: the batch's proposal index, the inner transaction's 1-based position, and the fingerprint of its message. */
interface BatchRef {
  batchIndex: string;
  txIndex: string;
  fingerprint: string;
}
const isBatchRef = (ref: SquadsRef | BatchRef): ref is BatchRef => "batchIndex" in ref;

/** The one batch an epoch's round uses, kept in meta so a crash between its create and its first add resumes the same one. */
interface BatchMeta {
  batchIndex: string;
  createSig: string;
  /** The signed create transaction, so an unlanded create is rebroadcast instead of a second batch being made. */
  createRaw: string;
  lastValidBlockHeight: number;
  /** Set when the batch was activated: sha256 of the inner fingerprints in order. */
  batchFingerprint?: string;
}
export const batchMetaKey = (epochId: string): string => `squads_batch:${epochId}`;

/** Compute-unit cap for one inner execute (a Meteora claim + Squads bookkeeping measured under 200k; the default 200k per instruction count is tight). */
const BATCH_EXECUTE_CU = 400_000;
/** Inner accounts closed per keeper transaction when a finished batch is cleaned up. */
const CLOSE_PER_TX = 6;

export interface SquadsClaimerOptions {
  multisigPda: PublicKey;
  keeper: Keypair;
  vaultIndex?: number;
  /**
   * Test network only (config.devnetCoSignerKeypair): the multisig's second member, whose approval the keeper adds itself after decoding the STORED
   * message exactly as the owner's tool does, so a devnet round needs no person. null on mainnet: the owner approves from their phone.
   */
  coSigner?: Keypair | null;
  /**
   * PAD_CLAIM_BATCH=1: one Squads Batch per round holds every claim, so the owner approves once (F-037 follow-up, 2026-10-30).
   * Off: one proposal per claim, as before. A row made under either setting finishes on its own path (told apart by its ref).
   */
  batch?: boolean;
}

export class SquadsVaultFeeClaimer implements FeeClaimer {
  readonly publicKey: PublicKey;
  /** Present only in batch mode: `claimCoinFees` reads their presence to know it must not start per-coin proposals. */
  prepareRound?: (epochId: string, items: RoundItem[]) => Promise<void>;
  finishRound?: (epochId: string) => Promise<void>;
  private constructor(private opts: Required<SquadsClaimerOptions>, private conn: Connection) {
    this.publicKey = vaultOf(opts.multisigPda, opts.vaultIndex);
    if (opts.batch) {
      this.prepareRound = (epochId, items) => this.prepareBatchRound(epochId, items);
      this.finishRound = (epochId) => this.finishBatchRounds(epochId);
    }
  }

  /** Reads the multisig, checks the keeper is a member with Initiate+Vote+Execute, and records the member list for the holder exclusion. */
  static async create(opts: SquadsClaimerOptions): Promise<SquadsVaultFeeClaimer> {
    const conn = getConnection();
    const ms = await sqds.accounts.Multisig.fromAccountAddress(conn, opts.multisigPda);
    const problems = multisigShapeProblems(ms, opts.keeper.publicKey);
    if (problems.length > 0) throw new Error(`Squads multisig ${opts.multisigPda.toBase58()} is not set up as reviewed:\n  ${problems.join("\n  ")}`);
    if (opts.coSigner) {
      const co = ms.members.find((m) => m.key.equals(opts.coSigner!.publicKey));
      if (!co || (co.permissions.mask & Permission.Vote) !== Permission.Vote) throw new Error(`the co-signer ${opts.coSigner.publicKey.toBase58()} is not a member of ${opts.multisigPda.toBase58()} with Vote`);
      if (opts.coSigner.publicKey.equals(opts.keeper.publicKey)) throw new Error("the co-signer is the keeper itself: a claim would need no second member");
    }
    db.setMeta(SQUADS_MEMBERS_META, JSON.stringify(ms.members.map((m) => m.key.toBase58())));
    return new SquadsVaultFeeClaimer({ vaultIndex: 0, coSigner: null, batch: false, ...opts }, conn);
  }

  /** Tests only: a claimer on a stand-in connection, with none of create()'s on-chain checks. */
  static withConnection(opts: SquadsClaimerOptions, conn: Connection): SquadsVaultFeeClaimer {
    return new SquadsVaultFeeClaimer({ vaultIndex: 0, coSigner: null, batch: false, ...opts }, conn);
  }

  /** `isSignatureLanded` on THIS claimer's connection (the same node that answered the account reads it is compared with). */
  private async landedHere(sig: string): Promise<boolean> {
    const { value } = await this.conn.getSignatureStatuses([sig], { searchTransactionHistory: true });
    const st = value[0];
    return !!st && !st.err && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized");
  }

  /**
   * The proposal account, or "absent" when the node says there is no account there. Any other failure (a timeout, a
   * rate limit, a network error) is thrown: it says nothing about the proposal, and a claim row must never be forgotten
   * on it (audit S6-A2: that forgot a live proposal and proposed a second one; an approval of the first then landed ZEC
   * with no row to attribute it to).
   */
  private async readProposal(proposalPda: PublicKey): Promise<sqds.accounts.Proposal | "absent"> {
    try {
      return await sqds.accounts.Proposal.fromAccountAddress(this.conn, proposalPda);
    } catch (err) {
      if (/Unable to find .* account/.test(String((err as Error)?.message ?? err))) return "absent";
      throw err;
    }
  }

  /** The Batch account at a proposal index, or "absent"; any other failure is thrown (the same rule as readProposal). */
  private async readBatch(batchIndex: bigint): Promise<sqds.accounts.Batch | "absent"> {
    const [pda] = sqds.getTransactionPda({ multisigPda: this.multisigPda, index: batchIndex });
    try {
      return await sqds.accounts.Batch.fromAccountAddress(this.conn, pda);
    } catch (err) {
      if (/Unable to find .* account/.test(String((err as Error)?.message ?? err))) return "absent";
      throw err;
    }
  }

  /** One inner transaction of a batch, or "absent"; any other failure is thrown. */
  private async readInner(batchIndex: bigint, txIndex: number): Promise<sqds.accounts.VaultBatchTransaction | "absent"> {
    const [pda] = sqds.getBatchTransactionPda({ multisigPda: this.multisigPda, batchIndex, transactionIndex: txIndex });
    try {
      return await sqds.accounts.VaultBatchTransaction.fromAccountAddress(this.conn, pda);
    } catch (err) {
      if (/Unable to find .* account/.test(String((err as Error)?.message ?? err))) return "absent";
      throw err;
    }
  }

  private get multisigPda() {
    return this.opts.multisigPda;
  }

  private async sendKeeper(ixs: TransactionInstruction[]): Promise<string> {
    return sendAndConfirmTransaction(this.conn, new Transaction().add(...ixs), [this.opts.keeper], { commitment: "confirmed" });
  }

  async advance(id: ClaimId, build: ClaimBuilder): Promise<Advance> {
    for (;;) {
      const row = db.getClaimProgress(id.epochId, id.mint, id.kind);
      if (!row) {
        // A batch round never proposes one claim at a time: an item prepareRound left out (not viable, or found after the
        // batch was activated) waits for the next round. claimCoinFees skips these before calling; this is the backstop.
        if (this.opts.batch) return { pending: "not in this round's batch; a batch round never proposes one claim at a time" };
        await this.propose(id, build);
        continue;
      }
      if (row.ref && isBatchRef(JSON.parse(row.ref))) return this.advanceBatch(id, row, build);
      if (row.phase === "propose") {
        if (!(await this.settleInFlight(id, row))) return { pending: "the proposal transaction did not land yet; the next run resumes it" };
        db.setClaimPhase(id.epochId, id.mint, id.kind, "await");
        continue;
      }
      if (row.phase === "execute") {
        if (await this.settleInFlight(id, row)) return { sig: row.sig };
        db.setClaimPhase(id.epochId, id.mint, id.kind, "await"); // the executing tx expired unlanded: look at the proposal again
        continue;
      }
      const next = await this.awaitApproval(id, row, build);
      if (next) return next;
    }
  }

  /**
   * A signed transaction in flight (propose or execute): true once it landed;
   * false while it may still land; if it can never land (blockhash expired),
   * a propose is forgotten (nothing happened on chain) and an execute falls back to `await`.
   */
  private async settleInFlight(id: ClaimId, row: db.ClaimProgressRow): Promise<boolean> {
    if (await isSignatureLanded(row.sig)) return true;
    try {
      await broadcastAndConfirm(new Uint8Array(Buffer.from(row.rawTx, "base64")), row.sig);
      return true;
    } catch (err) {
      if (!(await isExpiredAndUnlanded(row.sig, row.lastValidBlockHeight))) throw err;
      if (row.phase === "propose") db.clearUnlandedClaim(id.epochId, id.mint, id.kind);
      return false;
    }
  }

  private async propose(id: ClaimId, build: ClaimBuilder): Promise<void> {
    const { keeper, vaultIndex } = this.opts;
    const parts = await build();
    if (parts.setupIxs.length > 0) await this.sendKeeper(parts.setupIxs); // the receiver's token accounts: idempotent, keeper-paid
    const ms = await sqds.accounts.Multisig.fromAccountAddress(this.conn, this.multisigPda);
    const index = BigInt(ms.transactionIndex.toString()) + 1n;
    const message = new TransactionMessage({
      payerKey: this.publicKey,
      recentBlockhash: (await this.conn.getLatestBlockhash("confirmed")).blockhash,
      instructions: parts.claimIxs,
    });
    const resolved = resolveInstructions(parts.claimIxs);
    const { receivers: raw } = decodeClaimReceivers(resolved);
    const decoded = await resolveReceivers(this.conn, raw);
    const memo = `snarks pad claim ${id.kind}: pays ${decoded.map((r) => `${r.tokenAccount} (owner ${r.owner})`).join(", ")}`.slice(0, 250);
    const tx = new Transaction().add(
      sqds.instructions.vaultTransactionCreate({
        multisigPda: this.multisigPda, transactionIndex: index, creator: keeper.publicKey, vaultIndex,
        ephemeralSigners: 0, transactionMessage: message, memo,
      }),
      sqds.instructions.proposalCreate({ multisigPda: this.multisigPda, transactionIndex: index, creator: keeper.publicKey }),
    );
    const ref: SquadsRef = { txIndex: index.toString(), fingerprint: fingerprint(resolved) };
    const { sig, raw: bytes } = await signAndPersist(id, tx, [], "propose", JSON.stringify(ref), "insert"); // durable, BEFORE broadcasting
    await broadcastAndConfirm(bytes, sig); // if this throws, the next advance() resumes the same signed bytes (or forgets them once they can never land)
  }

  private async awaitApproval(id: ClaimId, row: db.ClaimProgressRow, build: ClaimBuilder): Promise<Advance | null> {
    const ref = JSON.parse(row.ref ?? "{}") as SquadsRef;
    const index = BigInt(ref.txIndex);
    const { keeper } = this.opts;
    const ms = await sqds.accounts.Multisig.fromAccountAddress(this.conn, this.multisigPda);
    const [proposalPda] = sqds.getProposalPda({ multisigPda: this.multisigPda, transactionIndex: index });
    const forget = async (why: string): Promise<Advance> => {
      db.clearUnlandedClaim(id.epochId, id.mint, id.kind); // no ZEC moved: a fresh proposal is made on the next run
      if (why === "was rejected" || why === "was cancelled") await this.closeFinished(index).catch(() => {}); // recover its rent
      return { pending: `proposal #${index} ${why}; a new one is made on the next run` };
    };
    if (index <= BigInt(ms.staleTransactionIndex.toString())) return forget("went stale after a member change");

    const read = await this.readProposal(proposalPda);
    if (read === "absent") {
      // No account there. Three cases, told apart by what else this same node knows (audit S6-A2):
      //   executed by another member and then closed for its rent: its executing transaction is in the proposal's history, measure it;
      //   rejected or cancelled and then closed: the propose transaction landed and nothing executed, so a fresh one is made;
      //   a node that is behind (it has neither the account nor the propose transaction that created it): wait, never forget.
      const executed = await this.findExecutionSig(proposalPda);
      if (executed.sig) return { sig: executed.sig };
      if (!executed.complete) return { pending: `proposal #${index} has no account and a history longer than ${EXECUTION_SEARCH_MAX_SIGNATURES} signatures; not forgotten, the next run looks again` };
      if (await this.landedHere(row.sig)) return forget("does not exist (closed after a rejection or a cancel)");
      return { pending: `proposal #${index} is not visible on this RPC node yet (neither the account nor its creating transaction); the next run looks again` };
    }
    let proposal = read;
    let kind = proposal.status.__kind;
    if (kind === "Rejected" || kind === "Cancelled") return forget(`was ${kind.toLowerCase()}`);
    if (kind === "Executed") {
      const executed = await this.findExecutionSig(proposalPda);
      if (executed.sig) return { sig: executed.sig };
      if (!executed.complete) return { pending: `proposal #${index} is Executed but its history is longer than ${EXECUTION_SEARCH_MAX_SIGNATURES} signatures; the next run looks again` };
      throw new Error(`proposal ${proposalPda.toBase58()} is Executed but no transaction executing it is in its history`);
    }
    if (kind === "Executing") return { pending: `proposal #${index} is executing` };

    if (kind === "Active" && !proposal.approved.some((k) => k.equals(keeper.publicKey))) {
      await this.sendKeeper([sqds.instructions.proposalApprove({ multisigPda: this.multisigPda, transactionIndex: index, member: keeper.publicKey })]);
      proposal = await sqds.accounts.Proposal.fromAccountAddress(this.conn, proposalPda);
      kind = proposal.status.__kind;
    }
    const co = this.opts.coSigner;
    if (kind === "Active" && co && !proposal.approved.some((k) => k.equals(co.publicKey))) {
      // the test network's stand-in owner: approve only what the owner's tool would approve, read from the STORED message
      const d = await describeProposal(this.conn, this.multisigPda, index);
      const paysKeeper = d.receivers.length > 0 && d.receivers.every((r) => r.owner === keeper.publicKey.toBase58());
      if (d.unknownInstructions.length > 0 || !paysKeeper) return { pending: `not co-signed: the stored message is not a claim paying the keeper.\n${d.text}` };
      await approveProposal(this.conn, this.multisigPda, index, co);
      proposal = await sqds.accounts.Proposal.fromAccountAddress(this.conn, proposalPda);
      kind = proposal.status.__kind;
    }
    if (kind !== "Approved") {
      const d = await describeProposal(this.conn, this.multisigPda, index);
      return { pending: `awaiting owner approval.\n${d.text}` };
    }
    return this.execute(id, ref, index, build);
  }

  private async execute(id: ClaimId, ref: SquadsRef, index: bigint, build: ClaimBuilder): Promise<Advance | null> {
    // The owner approved a message. Execute only if it is exactly what the keeper wrote and still what it would write now.
    const stored = await describeProposal(this.conn, this.multisigPda, index);
    const now = fingerprint(resolveInstructions((await build()).claimIxs));
    if (stored.fingerprint !== ref.fingerprint || stored.fingerprint !== now || stored.unknownInstructions.length > 0) {
      throw new Error(`proposal #${index} was approved but its message is not the one this keeper proposed (stored ${stored.fingerprint.slice(0, 12)}, proposed ${ref.fingerprint.slice(0, 12)}, current ${now.slice(0, 12)}); refusing to execute`);
    }
    const { instruction } = await sqds.instructions.vaultTransactionExecute({
      connection: this.conn, multisigPda: this.multisigPda, transactionIndex: index, member: this.opts.keeper.publicKey,
    });
    const { sig, raw } = await signAndPersist(id, new Transaction().add(instruction), [], "execute", null, "replace"); // durable, BEFORE broadcasting
    await broadcastAndConfirm(raw, sig);
    return { sig };
  }

  /**
   * A finished proposal (Executed, Rejected, Cancelled) still holds about
   * 0.0062 SOL of rent in its vault-transaction and proposal accounts. Anyone
   * can close them; the lamports go to the multisig's rent collector (set it to
   * the keeper when the multisig is created, or the keeper pays that rent for
   * every claim for good: F-037 "Cost per claim").
   */
  private async closeFinished(index: bigint): Promise<void> {
    const ms = await sqds.accounts.Multisig.fromAccountAddress(this.conn, this.multisigPda);
    await this.sendKeeper([sqds.instructions.vaultTransactionAccountsClose({ multisigPda: this.multisigPda, rentCollector: ms.rentCollector!, transactionIndex: index })]);
  }

  async settle(id: ClaimId): Promise<void> {
    const row = db.getClaimProgress(id.epochId, id.mint, id.kind);
    if (!row?.ref) return;
    const ref = JSON.parse(row.ref) as SquadsRef | BatchRef;
    if (isBatchRef(ref)) return; // a batch's accounts close together in finishRound, once every inner is done
    await this.closeFinished(BigInt(ref.txIndex));
  }

  // ---- the batch path: one proposal per round ----

  /**
   * Puts every due claim of the round into ONE Squads Batch (draft) and activates it with the keeper's vote, so the
   * owner approves once. Each step is persisted BEFORE its transaction is broadcast and confirmed before the next
   * is signed; a crash anywhere resumes from the chain and the rows (nothing is ever created twice).
   */
  private async prepareBatchRound(epochId: string, items: RoundItem[]): Promise<void> {
    const { keeper, vaultIndex } = this.opts;
    const key = batchMetaKey(epochId);
    let meta = this.readBatchMeta(epochId);

    if (meta) {
      // A create that is still in flight: land it or forget it, never make a second batch next to it.
      const batchIndex = BigInt(meta.batchIndex);
      const batch = await this.readBatch(batchIndex);
      if (batch === "absent") {
        if (await this.landedHere(meta.createSig)) throw new Error(`batch #${batchIndex} for ${epochId}: its create landed but no Batch account is at that index (closed by someone, or this node is behind); not creating another, the next run looks again`);
        try {
          await broadcastAndConfirm(new Uint8Array(Buffer.from(meta.createRaw, "base64")), meta.createSig);
        } catch (err) {
          if (!(await isExpiredAndUnlanded(meta.createSig, meta.lastValidBlockHeight))) throw err;
          console.error(`batch create for ${epochId} expired unlanded; a fresh batch is made`);
          db.deleteMeta(key);
          meta = null;
        }
      }
    }

    if (meta) {
      const batchIndex = BigInt(meta.batchIndex);
      const batch = await this.readBatch(batchIndex);
      if (batch === "absent") throw new Error(`batch #${batchIndex} for ${epochId} is not visible yet; the next run resumes it`);
      if (!batch.creator.equals(keeper.publicKey) || batch.vaultIndex !== vaultIndex) {
        throw new Error(`batch #${batchIndex} for ${epochId} was created by ${batch.creator.toBase58()} for vault ${batch.vaultIndex}, not by this keeper for vault ${vaultIndex}; refusing the round`);
      }
      const [proposalPda] = sqds.getProposalPda({ multisigPda: this.multisigPda, transactionIndex: batchIndex });
      const proposal = await this.readProposal(proposalPda);
      if (proposal === "absent") throw new Error(`batch #${batchIndex} for ${epochId} has no proposal account; refusing to add to it`);
      if (proposal.status.__kind !== "Draft") return; // activated (or finished) already: nothing more goes in; the coin loop resumes its rows, finishRound closes it
    }

    // Rows of this epoch's batch still in flight ("propose" = an add not yet seen landed): settle them before any new index is taken.
    if (meta) {
      const batchIndex = BigInt(meta.batchIndex);
      for (const row of this.batchRows(epochId, batchIndex)) {
        if (row.phase !== "propose") continue;
        const id: ClaimId = { epochId: row.epochId, mint: row.mint, kind: row.kind };
        // Still in flight: the round stops here (a throw, not a return: the engine must not pay the coins that have no row yet
        // as "nothing to claim"); the next run settles the add, then adds the rest.
        if (!(await this.settleBatchAdd(id, row, JSON.parse(row.ref!) as BatchRef))) throw new Error(`batch ${epochId}: the add of ${row.kind} for ${row.mint} (inner ${(JSON.parse(row.ref!) as BatchRef).txIndex}) is not seen landed yet; the round resumes on the next run`);
      }
    }

    // Candidates: items with no row. Setup (keeper-paid token accounts) runs now; the claim itself is simulated as the vault
    // first, because one failing inner transaction blocks every later one in the batch.
    const existing = new Set(this.batchRows(epochId, meta ? BigInt(meta.batchIndex) : null).map((r) => `${r.mint}:${r.kind}`));
    const viable: { item: RoundItem; claimIxs: TransactionInstruction[] }[] = [];
    for (const item of items) {
      if (existing.has(`${item.id.mint}:${item.id.kind}`) || db.getClaimProgress(item.id.epochId, item.id.mint, item.id.kind)) continue;
      const parts = await item.build();
      if (parts.setupIxs.length > 0) await this.sendKeeper(parts.setupIxs);
      const sim = await this.simulateAsVault(parts.claimIxs);
      if (sim) {
        console.error(`batch ${epochId}: leaving out ${item.id.kind} of ${item.id.mint}, its claim would fail: ${sim}`);
        continue;
      }
      viable.push({ item, claimIxs: parts.claimIxs });
    }

    if (!meta) {
      if (viable.length === 0) return; // never an empty batch
      meta = await this.createBatch(epochId);
    }
    const batchIndex = BigInt(meta.batchIndex);

    for (const { item, claimIxs } of viable) {
      const batch = await this.readBatch(batchIndex);
      if (batch === "absent") throw new Error(`batch #${batchIndex} disappeared while adding to it`);
      const txIndex = batch.size + 1;
      const message = new TransactionMessage({
        payerKey: this.publicKey,
        recentBlockhash: (await this.conn.getLatestBlockhash("confirmed")).blockhash,
        instructions: claimIxs,
      });
      const ref: BatchRef = { batchIndex: meta.batchIndex, txIndex: String(txIndex), fingerprint: fingerprint(resolveInstructions(claimIxs)) };
      const tx = new Transaction().add(
        sqds.instructions.batchAddTransaction({
          multisigPda: this.multisigPda, member: keeper.publicKey, vaultIndex, batchIndex, transactionIndex: txIndex, ephemeralSigners: 0, transactionMessage: message,
        }),
      );
      const { sig, raw } = await signAndPersist(item.id, tx, [], "propose", JSON.stringify(ref), "insert"); // durable, BEFORE broadcasting
      await broadcastAndConfirm(raw, sig); // if this throws, the next run's settleBatchAdd lands or forgets it
      db.setClaimPhase(item.id.epochId, item.id.mint, item.id.kind, "await");
      const after = await this.readBatch(batchIndex);
      if (after === "absent" || after.size !== txIndex) throw new Error(`batch #${batchIndex}: after adding inner ${txIndex} the batch size is ${after === "absent" ? "absent" : after.size}; stopping the round for a look`);
    }

    await this.activateBatch(epochId, meta);
  }

  /** One keeper transaction: batchCreate + a DRAFT proposal, persisted in meta before it is broadcast. */
  private async createBatch(epochId: string): Promise<BatchMeta> {
    const { keeper, vaultIndex } = this.opts;
    const ms = await sqds.accounts.Multisig.fromAccountAddress(this.conn, this.multisigPda);
    const batchIndex = BigInt(ms.transactionIndex.toString()) + 1n;
    const tx = new Transaction().add(
      sqds.instructions.batchCreate({ multisigPda: this.multisigPda, creator: keeper.publicKey, batchIndex, vaultIndex, memo: `snarks pad payout round ${epochId}: one approval for every claim`.slice(0, 250) }),
      sqds.instructions.proposalCreate({ multisigPda: this.multisigPda, transactionIndex: batchIndex, creator: keeper.publicKey, isDraft: true }),
    );
    const { sig, raw, lastValidBlockHeight } = await signWithKeeper(tx);
    const meta: BatchMeta = { batchIndex: batchIndex.toString(), createSig: sig, createRaw: raw.toString("base64"), lastValidBlockHeight };
    db.setMeta(batchMetaKey(epochId), JSON.stringify(meta)); // durable, BEFORE broadcasting
    await broadcastAndConfirm(raw, sig);
    return meta;
  }

  /**
   * Pre-activation check, then activate + the keeper's vote in one transaction. Refuses when the chain and the rows disagree
   * (an inner transaction with no row, a row with no inner, a fingerprint that differs, a duplicate): an owner must never be
   * asked to approve a batch this keeper cannot account for.
   */
  private async activateBatch(epochId: string, meta: BatchMeta): Promise<void> {
    const { keeper } = this.opts;
    const batchIndex = BigInt(meta.batchIndex);
    const batch = await this.readBatch(batchIndex);
    if (batch === "absent") throw new Error(`batch #${batchIndex} is not visible; the next run looks again`);
    const rows = this.batchRows(epochId, batchIndex);
    if (batch.size === 0) {
      console.error(`batch #${batchIndex} for ${epochId} holds no inner transaction; left as a draft (finishRound closes it next round)`);
      return;
    }
    const problems: string[] = [];
    if (rows.some((r) => r.phase === "propose")) problems.push("a row is still in flight");
    if (rows.length !== batch.size) problems.push(`the batch holds ${batch.size} inner transactions but ${rows.length} rows point at it`);
    const fps: string[] = [];
    for (let i = 1; i <= batch.size; i++) {
      const mine = rows.filter((r) => Number((JSON.parse(r.ref!) as BatchRef).txIndex) === i);
      if (mine.length !== 1) {
        problems.push(`inner ${i} has ${mine.length} rows`);
        continue;
      }
      const inner = await this.readInner(batchIndex, i);
      if (inner === "absent") {
        problems.push(`inner ${i} has no account`);
        continue;
      }
      const stored = fingerprint(resolveStoredMessage(inner.message));
      const ref = JSON.parse(mine[0]!.ref!) as BatchRef;
      if (stored !== ref.fingerprint) problems.push(`inner ${i}: stored ${stored.slice(0, 12)} differs from the row's ${ref.fingerprint.slice(0, 12)}`);
      if (fps.includes(stored)) problems.push(`inner ${i} repeats an earlier claim`);
      fps.push(stored);
    }
    if (problems.length > 0) throw new Error(`batch #${batchIndex} for ${epochId}: refusing to activate: ${problems.join("; ")}`);
    db.setMeta(batchMetaKey(epochId), JSON.stringify({ ...meta, batchFingerprint: batchFingerprint(fps) } satisfies BatchMeta));
    const [proposalPda] = sqds.getProposalPda({ multisigPda: this.multisigPda, transactionIndex: batchIndex });
    const proposal = await this.readProposal(proposalPda);
    if (proposal === "absent") throw new Error(`batch #${batchIndex} has no proposal account`);
    if (proposal.status.__kind === "Draft") {
      await this.sendKeeper([
        sqds.instructions.proposalActivate({ multisigPda: this.multisigPda, transactionIndex: batchIndex, member: keeper.publicKey }),
        sqds.instructions.proposalApprove({ multisigPda: this.multisigPda, transactionIndex: batchIndex, member: keeper.publicKey }),
      ]);
    } else if (proposal.status.__kind === "Active" && !proposal.approved.some((k) => k.equals(keeper.publicKey))) {
      await this.sendKeeper([sqds.instructions.proposalApprove({ multisigPda: this.multisigPda, transactionIndex: batchIndex, member: keeper.publicKey })]);
    }
  }

  /**
   * The claim instructions run as the vault would run them (signatures off, so the vault needs none); null when they pass,
   * else the failure and the last log lines. The keeper is the fee payer of the simulation: the vault holds no SOL, and a
   * payer with none fails every simulation with "AccountNotFound" before the claim is even looked at.
   */
  private async simulateAsVault(claimIxs: TransactionInstruction[]): Promise<string | null> {
    const message = new TransactionMessage({ payerKey: this.opts.keeper.publicKey, recentBlockhash: PublicKey.default.toBase58(), instructions: claimIxs }).compileToV0Message();
    const res = await this.conn.simulateTransaction(new VersionedTransaction(message), { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
    if (!res.value.err) return null;
    return `${JSON.stringify(res.value.err)} ${(res.value.logs ?? []).slice(-4).join(" | ")}`;
  }

  private readBatchMeta(epochId: string): BatchMeta | null {
    const raw = db.getMeta(batchMetaKey(epochId));
    return raw ? (JSON.parse(raw) as BatchMeta) : null;
  }

  /** The epoch's rows that belong to a batch (all of them, or those of one batch index). */
  private batchRows(epochId: string, batchIndex: bigint | null): db.ClaimProgressRow[] {
    return db.listClaimProgressForEpoch(epochId).filter((r) => {
      if (!r.ref) return false;
      const ref = JSON.parse(r.ref) as SquadsRef | BatchRef;
      return isBatchRef(ref) && (batchIndex === null || ref.batchIndex === batchIndex.toString());
    });
  }

  /**
   * An add in flight: true once it landed. If it can never land, the row is forgotten, UNLESS the inner account at its
   * index already holds this row's message (a lagging node called a landed add expired): then the row is kept.
   */
  private async settleBatchAdd(id: ClaimId, row: db.ClaimProgressRow, ref: BatchRef): Promise<boolean> {
    if (await isSignatureLanded(row.sig)) return true;
    try {
      await broadcastAndConfirm(new Uint8Array(Buffer.from(row.rawTx, "base64")), row.sig);
      return true;
    } catch (err) {
      if (!(await isExpiredAndUnlanded(row.sig, row.lastValidBlockHeight))) throw err;
      const inner = await this.readInner(BigInt(ref.batchIndex), Number(ref.txIndex));
      if (inner !== "absent" && fingerprint(resolveStoredMessage(inner.message)) === ref.fingerprint) return true;
      db.clearUnlandedClaim(id.epochId, id.mint, id.kind);
      return false;
    }
  }

  private async advanceBatch(id: ClaimId, first: db.ClaimProgressRow, build: ClaimBuilder): Promise<Advance> {
    let row: db.ClaimProgressRow | null = first;
    for (;;) {
      if (!row) return { pending: "not in this round's batch any more; it is re-batched on the next run" };
      const ref = JSON.parse(row.ref!) as BatchRef;
      if (row.phase === "propose") {
        if (!(await this.settleBatchAdd(id, row, ref))) return { pending: `inner ${ref.txIndex} of batch #${ref.batchIndex} was not added yet; the next run resumes it` };
        db.setClaimPhase(id.epochId, id.mint, id.kind, "await");
      } else if (row.phase === "execute") {
        if (await this.settleInFlight(id, row)) return { sig: row.sig };
        db.setClaimPhase(id.epochId, id.mint, id.kind, "await"); // the executing tx expired unlanded: look at the batch again
      } else {
        const next = await this.awaitBatch(id, row, ref, build);
        if (next) return next;
      }
      row = db.getClaimProgress(id.epochId, id.mint, id.kind);
    }
  }

  private async awaitBatch(id: ClaimId, row: db.ClaimProgressRow, ref: BatchRef, build: ClaimBuilder): Promise<Advance | null> {
    const { keeper } = this.opts;
    const batchIndex = BigInt(ref.batchIndex);
    const txIndex = Number(ref.txIndex);
    const ms = await sqds.accounts.Multisig.fromAccountAddress(this.conn, this.multisigPda);
    const [proposalPda] = sqds.getProposalPda({ multisigPda: this.multisigPda, transactionIndex: batchIndex });
    const [innerPda] = sqds.getBatchTransactionPda({ multisigPda: this.multisigPda, batchIndex, transactionIndex: txIndex });
    const forget = (why: string): Advance => {
      db.clearUnlandedClaim(id.epochId, id.mint, id.kind); // no ZEC moved for this inner: it is re-batched next round
      return { pending: `batch #${batchIndex} ${why}; this claim is re-batched on the next run` };
    };
    const dropMeta = () => {
      const meta = this.readBatchMeta(id.epochId);
      if (meta && meta.batchIndex === ref.batchIndex) db.deleteMeta(batchMetaKey(id.epochId));
    };
    /** This inner's own execution, whoever sent it (a two-execute transaction cannot be measured per coin and is refused). */
    const resolveExecuted = async (): Promise<Advance | null> => {
      const found = await this.findExecutionSig(innerPda, "batch_execute_transaction", [this.multisigPda, proposalPda, innerPda]);
      if (found.multiple) throw new Error(`inner ${txIndex} of batch #${batchIndex} was executed in a transaction that also executed another inner transaction; its ZEC cannot be attributed to one coin: measure ${found.sig} by hand`);
      if (found.sig) return { sig: found.sig };
      if (!found.complete) return { pending: `inner ${txIndex} of batch #${batchIndex} has a history longer than ${EXECUTION_SEARCH_MAX_SIGNATURES} signatures; the next run looks again` };
      return null;
    };

    const proposal = await this.readProposal(proposalPda);
    const batch = await this.readBatch(batchIndex);
    if (proposal === "absent" || batch === "absent") {
      // Closed (after it finished) or a node that is behind (audit S6-A2): told apart by this inner's history and the add's own signature.
      const done = await resolveExecuted();
      if (done) return done;
      if (await this.landedHere(row.sig)) {
        dropMeta();
        return forget("does not exist any more (closed after it ended) and this claim did not execute");
      }
      return { pending: `batch #${batchIndex} is not visible on this RPC node yet; the next run looks again` };
    }
    const executed = batch.executedTransactionIndex;
    let kind = proposal.status.__kind;
    const stale = batchIndex <= BigInt(ms.staleTransactionIndex.toString()) && kind !== "Approved" && kind !== "Executing" && kind !== "Executed";
    if (kind === "Rejected" || kind === "Cancelled" || stale) {
      if (txIndex <= executed) {
        const done = await resolveExecuted();
        if (done) return done;
        throw new Error(`inner ${txIndex} of batch #${batchIndex} is marked executed but no transaction executing it is in its history`);
      }
      dropMeta();
      return forget(stale ? "went stale after a member change" : `was ${kind.toLowerCase()}`);
    }
    if (txIndex <= executed) {
      const done = await resolveExecuted();
      if (done) return done;
      throw new Error(`inner ${txIndex} of batch #${batchIndex} is marked executed but no transaction executing it is in its history`);
    }
    if (kind === "Draft") return { pending: `batch #${batchIndex} is not activated yet; the next run finishes the round's setup` };
    if (kind === "Executing") return { pending: `batch #${batchIndex} is executing` };
    if (kind === "Executed") throw new Error(`batch #${batchIndex} is Executed but inner ${txIndex} (of ${batch.size}, ${executed} executed) did not run`);

    if (kind === "Active" && !proposal.approved.some((k) => k.equals(keeper.publicKey))) {
      await this.sendKeeper([sqds.instructions.proposalApprove({ multisigPda: this.multisigPda, transactionIndex: batchIndex, member: keeper.publicKey })]);
      kind = (await sqds.accounts.Proposal.fromAccountAddress(this.conn, proposalPda)).status.__kind;
    }
    const co = this.opts.coSigner;
    if (kind === "Active" && co) {
      const fresh = await sqds.accounts.Proposal.fromAccountAddress(this.conn, proposalPda);
      if (!fresh.approved.some((k) => k.equals(co.publicKey))) {
        // the test network's stand-in owner: approve only what the owner's tool would, read from every STORED inner message
        const d = await describeProposal(this.conn, this.multisigPda, batchIndex, keeper.publicKey);
        const ok = d.kind === "batch" && d.batch!.creator === keeper.publicKey.toBase58() && d.batch!.size > 0 && d.unknownInstructions.length === 0
          && d.batch!.inner.every((x) => !x.exists || (x.receivers.length > 0 && x.receivers.every((r) => r.owner === keeper.publicKey.toBase58())));
        if (!ok) return { pending: `not co-signed: the batch is not a set of claims paying the keeper.
${d.text}` };
        await approveProposal(this.conn, this.multisigPda, batchIndex, co);
        kind = (await sqds.accounts.Proposal.fromAccountAddress(this.conn, proposalPda)).status.__kind;
      }
    }
    if (kind !== "Approved") {
      const d = await describeProposal(this.conn, this.multisigPda, batchIndex, keeper.publicKey);
      return { pending: `awaiting owner approval.
${d.text}` };
    }
    if (executed !== txIndex - 1) {
      const blocking = this.batchRows(id.epochId, batchIndex).find((r) => Number((JSON.parse(r.ref!) as BatchRef).txIndex) === executed + 1);
      return { pending: `inner ${executed + 1} of batch #${batchIndex} (${blocking ? `${blocking.kind} of ${blocking.mint}` : "no row"}) must execute first; this is inner ${txIndex}` };
    }
    return this.executeBatchInner(id, ref, build);
  }

  private async executeBatchInner(id: ClaimId, ref: BatchRef, build: ClaimBuilder): Promise<Advance> {
    const batchIndex = BigInt(ref.batchIndex);
    const txIndex = Number(ref.txIndex);
    const inner = await this.readInner(batchIndex, txIndex);
    if (inner === "absent") throw new Error(`inner ${txIndex} of batch #${batchIndex} has no account although the batch is approved and it is next`);
    const ixs = resolveStoredMessage(inner.message);
    const stored = fingerprint(ixs);
    const now = fingerprint(resolveInstructions((await build()).claimIxs));
    const { unknown } = decodeClaimReceivers(ixs);
    if (stored !== ref.fingerprint || stored !== now || unknown.length > 0) {
      throw new Error(`inner ${txIndex} of batch #${batchIndex} was approved but its message is not the one this keeper added (stored ${stored.slice(0, 12)}, added ${ref.fingerprint.slice(0, 12)}, current ${now.slice(0, 12)}); refusing to execute`);
    }
    if (inner.message.addressTableLookups.length > 0 || inner.ephemeralSignerBumps.length > 0) throw new Error(`inner ${txIndex} of batch #${batchIndex} uses address lookups or ephemeral signers, which this pad never adds; refusing to execute`);
    const { instruction, lookupTableAccounts } = await sqds.instructions.batchExecuteTransaction({
      connection: this.conn, multisigPda: this.multisigPda, member: this.opts.keeper.publicKey, batchIndex, transactionIndex: txIndex,
    });
    if (lookupTableAccounts.length > 0) throw new Error(`inner ${txIndex} of batch #${batchIndex} needs lookup tables; refusing to execute`);
    const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: BATCH_EXECUTE_CU }), instruction);
    const { sig, raw } = await signAndPersist(id, tx, [], "execute", null, "replace"); // durable, BEFORE broadcasting
    await broadcastAndConfirm(raw, sig);
    return { sig };
  }

  /**
   * After the coin loop, once per run: the current round's batch first, then every other round's batch still in meta. The
   * engine only ever names the current epoch, so a batch whose close failed on a past run was never looked at again
   * (Squads #63, #66 and #67 kept their rent locked that way, 2026-11-17). Each batch is tried on its own; the first failure
   * is rethrown after the rest so the engine logs it and the next run tries again.
   */
  private async finishBatchRounds(epochId: string): Promise<void> {
    const prefix = batchMetaKey("");
    const others = db.listMetaKeys(prefix).map((k) => k.slice(prefix.length)).filter((id) => id !== epochId);
    let failure: { err: unknown } | undefined;
    for (const id of [epochId, ...others]) {
      try {
        await this.finishBatchRound(id);
      } catch (err) {
        console.error(`closing the batch accounts of ${id} failed:`, (err as Error)?.message ?? err);
        failure ??= { err };
      }
    }
    if (failure) throw failure.err;
  }

  /**
   * Once a round's batch is over (Executed, Rejected, Cancelled, or stale and never approved), closes its inner accounts from
   * the last to the first (the program's order) and then the batch and proposal accounts, rent to the multisig's rent
   * collector (the keeper). Needs no rows. A batch still Active or Approved is left alone.
   */
  private async finishBatchRound(epochId: string): Promise<void> {
    const meta = this.readBatchMeta(epochId);
    if (!meta) return;
    const batchIndex = BigInt(meta.batchIndex);
    const [proposalPda] = sqds.getProposalPda({ multisigPda: this.multisigPda, transactionIndex: batchIndex });
    const proposal = await this.readProposal(proposalPda);
    const batch = await this.readBatch(batchIndex);
    if (proposal === "absent" && batch === "absent") {
      if (await this.landedHere(meta.createSig)) db.deleteMeta(batchMetaKey(epochId)); // closed already (by anyone); a behind node keeps the meta
      return;
    }
    if (proposal === "absent" || batch === "absent") return;
    const ms = await sqds.accounts.Multisig.fromAccountAddress(this.conn, this.multisigPda);
    const kind = proposal.status.__kind;
    const stale = batchIndex <= BigInt(ms.staleTransactionIndex.toString()) && kind !== "Approved" && kind !== "Executing" && kind !== "Executed";
    const draftEmpty = kind === "Draft" && batch.size === 0;
    if (!(kind === "Executed" || kind === "Rejected" || kind === "Cancelled" || stale || draftEmpty)) return;
    if (draftEmpty && !stale) {
      // an empty draft cannot be closed while it is Draft and current (the program allows only finished or stale ones): the next member change makes it stale
      console.error(`batch #${batchIndex} for ${epochId} is an empty draft; it closes once stale`);
      return;
    }
    const rentCollector = ms.rentCollector!;
    // The program closes an inner account only at index == batch.size (which then falls by one), so the inner accounts still
    // open are exactly 1..size, and the batch closes only at size 0. The batch close rides in the SAME transaction as the
    // lowest inner closes: sent on its own right after them, its preflight ran on a node that had not yet seen those closes
    // and failed with BatchNotEmpty (Squads #67, 2026-11-17). A batch already at size 0 (that failure's retry) gets it alone.
    const groups: TransactionInstruction[][] = [];
    for (let hi = batch.size; hi >= 1; hi -= CLOSE_PER_TX) {
      groups.push(Array.from({ length: Math.min(CLOSE_PER_TX, hi) }, (_, k) =>
        sqds.instructions.vaultBatchTransactionAccountClose({ multisigPda: this.multisigPda, rentCollector, batchIndex, transactionIndex: hi - k })));
    }
    if (groups.length === 0) groups.push([]);
    groups[groups.length - 1]!.push(sqds.instructions.batchAccountsClose({ multisigPda: this.multisigPda, rentCollector, batchIndex }));
    for (const ixs of groups) await this.sendKeeper(ixs);
    db.deleteMeta(batchMetaKey(epochId));
  }

  /**
   * The transaction that executed this proposal (the one carrying a VaultTransactionExecute of THIS multisig and THIS
   * proposal), so its ZEC is measured whoever sent it: the keeper's own execute that a lagging node once called expired,
   * or another member's. null when none landed. Any transaction that merely names the proposal, or executes some other
   * multisig's transaction while naming it, is not it (audit S6-A3).
   */
  private async findExecutionSig(
    address: PublicKey, discName = "vault_transaction_execute", mustName: PublicKey[] = [this.multisigPda, address],
  ): Promise<{ sig: string | null; complete: boolean; multiple?: boolean }> {
    const executeDisc = createHash("sha256").update(`global:${discName}`).digest().subarray(0, 8);
    // The whole history, newest first, a page at a time (the hostile review of S6-A2: anyone can send transactions that
    // merely name the PDA; one page of 25 let a few of them hide the execute). `complete` says the history was read to its
    // end; a history longer than the cap is never a reason to forget a claim.
    let before: string | undefined;
    let scanned = 0;
    while (scanned < EXECUTION_SEARCH_MAX_SIGNATURES) {
      const sigs = await this.conn.getSignaturesForAddress(address, { before, limit: EXECUTION_SEARCH_PAGE }, "confirmed");
      for (const s of sigs) {
        if (s.err) continue;
        const tx = await this.conn.getTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
        if (!tx) continue;
        const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses });
        const all = keys.staticAccountKeys.concat(keys.accountKeysFromLookups?.writable ?? [], keys.accountKeysFromLookups?.readonly ?? []);
        const executes = tx.transaction.message.compiledInstructions.filter((ix) => all[ix.programIdIndex]?.equals(sqds.PROGRAM_ID) && Buffer.from(ix.data).subarray(0, 8).equals(executeDisc));
        const hit = executes.some((ix) => {
          const named = ix.accountKeyIndexes.map((i) => all[i]);
          return mustName.every((m) => named.some((k) => k?.equals(m)));
        });
        if (hit) {
          // every execute of this kind in the transaction must be THIS one: a transaction executing two inner transactions of the
          // same batch moves two coins' ZEC, and getTokenBalanceDelta measures the whole transaction
          const multiple = executes.length > 1 && executes.some((ix) => !ix.accountKeyIndexes.map((i) => all[i]).some((k) => k?.equals(address)));
          return { sig: s.signature, complete: true, multiple };
        }
      }
      scanned += sigs.length;
      if (sigs.length < EXECUTION_SEARCH_PAGE) return { sig: null, complete: true };
      before = sigs[sigs.length - 1]!.signature;
    }
    return { sig: null, complete: false };
  }
}

/** Builds the Squads claimer for the configured multisig from the keeper key. Keeper-side only. */
export async function loadSquadsFeeClaimer(): Promise<SquadsVaultFeeClaimer> {
  const multisigPda = config.solana.dbc.squadsMultisig;
  if (!multisigPda) throw new Error("SQUADS_MULTISIG is not set: this config's fee claimer is a Squads vault but no multisig is configured");
  return SquadsVaultFeeClaimer.create({ multisigPda, keeper: loadKeeperKeypair() });
}
