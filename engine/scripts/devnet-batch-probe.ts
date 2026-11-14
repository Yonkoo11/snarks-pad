#!/usr/bin/env bun
// Gate 0 probe for one-approval payout rounds: on DEVNET, put two real DBC partner claims into ONE Squads v4
// Batch (draft proposal), so the owner can see in app.squads.so whether a batch and its inner claims are readable.
// Keeper-only. Creates: 1 Batch, 1 draft Proposal, 2 VaultBatchTransaction accounts (rent returns on close).
//   scripts/devnet.sh bun scripts/devnet-batch-probe.ts            create the batch (refuses on mainnet)
//   scripts/devnet.sh bun scripts/devnet-batch-probe.ts activate   activate the draft + keeper vote (so the co-signer can approve in the app)
//   scripts/devnet.sh bun scripts/devnet-batch-probe.ts show       print the batch/proposal state and inner fingerprints
import { ComputeBudgetProgram, PublicKey, Transaction, TransactionMessage, sendAndConfirmTransaction } from "@solana/web3.js";
import * as sqds from "@sqds/multisig";
import { config } from "../src/config";
import { getConnection } from "../src/solana";
import { loadKeeperKeypair } from "../src/keeper";
import * as db from "../src/db";
import { tradingFeeBuilder } from "../src/dbc/claim";
import { decodeClaimReceivers, fingerprint, resolveInstructions, resolveReceivers, vaultOf } from "../src/dbc/squads";

if (config.mode !== "devnet") throw new Error("devnet only");
const multisigPda = config.solana.dbc.squadsMultisig;
if (!multisigPda) throw new Error("set SQUADS_MULTISIG");
const conn = getConnection();
const keeper = loadKeeperKeypair();
const vault = vaultOf(multisigPda, 0);
const META = "devnet_batch_probe";
const cmd = process.argv[2] ?? "create";

async function send(ixs: Parameters<Transaction["add"]>[number][], label: string) {
  const tx = new Transaction().add(...ixs);
  const sig = await sendAndConfirmTransaction(conn, tx, [keeper], { commitment: "confirmed" });
  console.log(`${label}: ${sig}`);
  return sig;
}

if (cmd === "create") {
  if (db.getMeta(META)) throw new Error(`a probe batch already exists: ${db.getMeta(META)}; run "show"`);
  const coins = db.listCoins().filter((c) => c.status === "launched" && c.poolId && !c.dammPool).slice(0, 2);
  if (coins.length < 2) throw new Error("need two launched devnet coins with DBC pools");
  const ms = await sqds.accounts.Multisig.fromAccountAddress(conn, multisigPda);
  const batchIndex = BigInt(ms.transactionIndex.toString()) + 1n;
  await send([
    sqds.instructions.batchCreate({ multisigPda, creator: keeper.publicKey, batchIndex, vaultIndex: 0, memo: "snarks pad probe: one approval per payout round" }),
    sqds.instructions.proposalCreate({ multisigPda, transactionIndex: batchIndex, creator: keeper.publicKey, isDraft: true }),
  ], `batch ${batchIndex} created (draft)`);
  db.setMeta(META, batchIndex.toString());
  let inner = 0;
  for (const coin of coins) {
    const parts = await tradingFeeBuilder(coin, { publicKey: vault } as any)();
    if (parts.setupIxs.length > 0) await send(parts.setupIxs, `setup for ${coin.symbol}`);
    const resolved = resolveInstructions(parts.claimIxs);
    const decoded = await resolveReceivers(conn, decodeClaimReceivers(resolved).receivers);
    inner += 1;
    const message = new TransactionMessage({
      payerKey: vault,
      recentBlockhash: (await conn.getLatestBlockhash("confirmed")).blockhash,
      instructions: parts.claimIxs,
    });
    await send([
      sqds.instructions.batchAddTransaction({
        multisigPda, member: keeper.publicKey, vaultIndex: 0, batchIndex, transactionIndex: inner, ephemeralSigners: 0, transactionMessage: message,
      }),
    ], `inner ${inner}: ${coin.symbol} trading-fee claim, pays ${decoded.map((r) => `${r.tokenAccount} (owner ${r.owner})`).join(", ")}, fingerprint ${fingerprint(resolved)}`);
  }
  const [proposalPda] = sqds.getProposalPda({ multisigPda, transactionIndex: batchIndex });
  console.log(`proposal ${proposalPda.toBase58()} is a DRAFT with ${inner} inner transactions; run "activate" next`);
} else if (cmd === "activate") {
  const batchIndex = BigInt(db.getMeta(META) ?? (() => { throw new Error("no probe batch; run create"); })());
  await send([
    sqds.instructions.proposalActivate({ multisigPda, transactionIndex: batchIndex, member: keeper.publicKey }),
    sqds.instructions.proposalApprove({ multisigPda, transactionIndex: batchIndex, member: keeper.publicKey }),
  ], `batch ${batchIndex} activated and keeper approved`);
} else if (cmd === "show") {
  const batchIndex = BigInt(db.getMeta(META) ?? (() => { throw new Error("no probe batch"); })());
  const [batchPda] = sqds.getTransactionPda({ multisigPda, index: batchIndex });
  const [proposalPda] = sqds.getProposalPda({ multisigPda, transactionIndex: batchIndex });
  const batch = await sqds.accounts.Batch.fromAccountAddress(conn, batchPda);
  const proposal = await sqds.accounts.Proposal.fromAccountAddress(conn, proposalPda);
  console.log({ batchIndex: batchIndex.toString(), batchPda: batchPda.toBase58(), proposalPda: proposalPda.toBase58(), size: batch.size, executed: batch.executedTransactionIndex, status: proposal.status.__kind, approved: proposal.approved.map(String) });
  for (let i = 1; i <= batch.size; i++) {
    const [pda] = sqds.getBatchTransactionPda({ multisigPda, batchIndex, transactionIndex: i });
    const vbt = await sqds.accounts.VaultBatchTransaction.fromAccountAddress(conn, pda);
    console.log(`inner ${i}: ${pda.toBase58()} ixs=${vbt.message.instructions.length}`);
  }
} else {
  throw new Error("usage: create | activate | show");
}
