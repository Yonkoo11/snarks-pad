// Thin helpers around @sqds/multisig v2 (program SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf).
import {
  Connection, Keypair, PublicKey, Transaction, TransactionInstruction, TransactionMessage, sendAndConfirmTransaction,
} from "@solana/web3.js";
import * as sqds from "@sqds/multisig";

const { Permission, Permissions } = sqds.types;
export const PERM = {
  all: Permissions.all(),
  initiateExecute: Permissions.fromPermissions([Permission.Initiate, Permission.Execute]),
  initiateVoteExecute: Permissions.fromPermissions([Permission.Initiate, Permission.Vote, Permission.Execute]),
};

export type Wallets = Record<string, Keypair>;

/** Sends one transaction, records signature and every named wallet's lamport delta. */
export class Sender {
  steps: any[] = [];
  constructor(private conn: Connection, private wallets: Wallets) {}

  private async balances(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const [n, k] of Object.entries(this.wallets)) out[n] = await this.conn.getBalance(k.publicKey);
    return out;
  }

  async send(label: string, ixs: TransactionInstruction[], feePayer: Keypair, signers: Keypair[] = [], tag?: string) {
    const before = await this.balances();
    const tx = new Transaction().add(...ixs);
    tx.feePayer = feePayer.publicKey;
    const all = [feePayer, ...signers.filter((s) => !s.publicKey.equals(feePayer.publicKey))];
    const sig = await sendAndConfirmTransaction(this.conn, tx, all, { commitment: "confirmed" });
    const after = await this.balances();
    const delta: Record<string, number> = {};
    for (const n of Object.keys(before)) if (after[n] !== before[n]) delta[n] = after[n] - before[n];
    const row = { label, tag, sig, lamportDelta: delta };
    this.steps.push(row);
    console.log(label, sig.slice(0, 12), JSON.stringify(delta));
    return row;
  }

  /** Expects the transaction to be rejected; records the program error and the log line that explains it. */
  async expectFail(label: string, ixs: TransactionInstruction[], feePayer: Keypair, signers: Keypair[] = [], tag?: string) {
    try {
      const tx = new Transaction().add(...ixs);
      tx.feePayer = feePayer.publicKey;
      const all = [feePayer, ...signers.filter((s) => !s.publicKey.equals(feePayer.publicKey))];
      await sendAndConfirmTransaction(this.conn, tx, all, { commitment: "confirmed" });
    } catch (e: any) {
      const logs: string[] = e.logs ?? e.transactionLogs ?? [];
      const why = logs.filter((l) => /Error|error|failed|Unauthorized|Invalid/.test(l)).slice(-3);
      const row = { label, tag, rejected: true, message: String(e.message).slice(0, 240), logLines: why };
      this.steps.push(row);
      console.log("REJECTED", label, why.join(" | ") || row.message);
      return row;
    }
    const row = { label, tag, rejected: false, note: "UNEXPECTEDLY SUCCEEDED" };
    this.steps.push(row);
    console.log("!! UNEXPECTED SUCCESS", label);
    return row;
  }
}

export async function programTreasury(conn: Connection): Promise<PublicKey> {
  const [pda] = sqds.getProgramConfigPda({});
  return (await sqds.accounts.ProgramConfig.fromAccountAddress(conn, pda)).treasury;
}

export const nextIndex = async (conn: Connection, msPda: PublicKey): Promise<bigint> =>
  BigInt((await sqds.accounts.Multisig.fromAccountAddress(conn, msPda)).transactionIndex.toString()) + 1n;

/** Wraps instructions (vault PDA as payer/signer) into a vault transaction + proposal, both created by `creator`. */
export async function proposeVaultTx(conn: Connection, s: Sender, msPda: PublicKey, vault: PublicKey,
  inner: TransactionInstruction[], creator: Keypair, label: string, tag: string) {
  const idx = await nextIndex(conn, msPda);
  const msg = new TransactionMessage({ payerKey: vault, recentBlockhash: (await conn.getLatestBlockhash()).blockhash, instructions: inner });
  const row = await s.send(`${label}: vaultTransactionCreate + proposalCreate`, [
    sqds.instructions.vaultTransactionCreate({ multisigPda: msPda, transactionIndex: idx, creator: creator.publicKey, vaultIndex: 0, ephemeralSigners: 0, transactionMessage: msg }),
    sqds.instructions.proposalCreate({ multisigPda: msPda, transactionIndex: idx, creator: creator.publicKey }),
  ], creator, [], tag);
  return { idx, row };
}

export const approveIx = (msPda: PublicKey, idx: bigint, member: PublicKey) =>
  sqds.instructions.proposalApprove({ multisigPda: msPda, transactionIndex: idx, member });

export const executeVaultIx = async (conn: Connection, msPda: PublicKey, idx: bigint, member: PublicKey) =>
  (await sqds.instructions.vaultTransactionExecute({ connection: conn, multisigPda: msPda, transactionIndex: idx, member })).instruction;

export const proposalStatus = async (conn: Connection, msPda: PublicKey, idx: bigint): Promise<string> => {
  const [pda] = sqds.getProposalPda({ multisigPda: msPda, transactionIndex: idx });
  return (await sqds.accounts.Proposal.fromAccountAddress(conn, pda)).status.__kind;
};

export async function closeVaultTx(conn: Connection, s: Sender, msPda: PublicKey, idx: bigint, rentCollector: PublicKey, payer: Keypair, tag: string) {
  return s.send(`close vault tx + proposal #${idx} (rent back to collector)`, [
    sqds.instructions.vaultTransactionAccountsClose({ multisigPda: msPda, rentCollector, transactionIndex: idx }),
  ], payer, [], tag);
}

/** Members change (config transaction): proposed by `creator`, approved by `approvers`, executed by `executor`. */
export async function configChange(conn: Connection, s: Sender, msPda: PublicKey, actions: any[],
  creator: Keypair, approvers: Keypair[], executor: Keypair, label: string) {
  const idx = await nextIndex(conn, msPda);
  await s.send(`${label}: configTransactionCreate + proposalCreate`, [
    sqds.instructions.configTransactionCreate({ multisigPda: msPda, transactionIndex: idx, creator: creator.publicKey, actions }),
    sqds.instructions.proposalCreate({ multisigPda: msPda, transactionIndex: idx, creator: creator.publicKey }),
  ], creator, [], "config");
  for (const a of approvers) await s.send(`${label}: approve by ${a.publicKey.toBase58().slice(0, 6)}`, [approveIx(msPda, idx, a.publicKey)], a, [], "config");
  await s.send(`${label}: configTransactionExecute`, [
    sqds.instructions.configTransactionExecute({ multisigPda: msPda, transactionIndex: idx, member: executor.publicKey, rentPayer: executor.publicKey }),
  ], executor, [], "config");
  return idx;
}

export { sqds };
