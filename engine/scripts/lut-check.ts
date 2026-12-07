#!/usr/bin/env bun
// Measures the launch this instance compiles today, with and without its lookup table (engine/src/dbc/lut.ts; research/PHANTOM-WARNINGS.md):
// the largest shape the site builds (first buy plus the Noir handover) on every recorded config. Read-only: signs nothing, sends nothing, writes
// nothing; the only chain traffic is the reads a launch build makes and one read of the table. Run before a paid Phantom launch so the number,
// not a guess, says the table did its job.
//   bun run lut:check
// Exit 1 when LAUNCH_LUT is set but the compiled launch names no table, or when a launch exceeds Solana's 1,232-byte limit.
import { Keypair, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { config } from "../src/config";
import * as db from "../src/db";
import { launchInstructions } from "../src/dbc/launch";
import { launchTables } from "../src/dbc/lut";
import { metadataUrl } from "../src/publicFiles/paths";

const LIMIT = 1232; // Solana packet size, every byte of the signed transaction
const MARGIN = 1000; // our own margin (research/PHANTOM-WARNINGS.md), not a Phantom number

const configs = db.listDbcConfigs();
if (configs.length === 0) {
  console.error(`no DBC config recorded on ${config.mode}; create one first (bun run config:create)`);
  process.exit(2);
}

const tables = await launchTables();
const wanted = config.solana.dbc.launchLut?.toBase58() ?? null;
console.log(`LAUNCH_LUT: ${wanted ?? "unset"}; table read: ${tables.length ? `${tables[0]!.key.toBase58()} with ${tables[0]!.state.addresses.length} addresses` : "none"}`);

/** Signed-transaction size: one signature slot per required signer (the creator, the mint, and the pad's launch signer), all 64 bytes, zero-filled. */
function sizeOf(message: ReturnType<TransactionMessage["compileToV0Message"]>): number {
  return new VersionedTransaction(message).serialize().length;
}

let failed = false;
for (const cfg of configs) {
  const creator = Keypair.generate().publicKey;
  const mint = Keypair.generate().publicKey;
  const receiver = Keypair.generate().publicKey.toBase58();
  const ixs = await launchInstructions({ creator: creator.toBase58(), name: "sample", symbol: "SMPL", initialBuyZats: "1" }, cfg, mint, metadataUrl(mint.toBase58()), receiver);
  const blockhash = bs58.encode(Keypair.generate().publicKey.toBytes()); // the size does not depend on which blockhash
  const msg = (t: typeof tables) => new TransactionMessage({ payerKey: creator, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message(t);
  const plain = msg([]);
  const withTable = msg(tables);
  const used = withTable.addressTableLookups.reduce((n, l) => n + l.writableIndexes.length + l.readonlyIndexes.length, 0);
  const bytes = sizeOf(withTable);
  console.log(
    `config ${cfg.configId}: ${ixs.length} instructions, ${plain.staticAccountKeys.length} accounts; without table ${sizeOf(plain)} bytes; ` +
      `with table ${bytes} bytes (${withTable.addressTableLookups.length} table(s), ${used} accounts looked up, ${withTable.staticAccountKeys.length} static); limit ${LIMIT}, margin ${MARGIN}`,
  );
  if (bytes > LIMIT) { console.log(`  FAIL: over the ${LIMIT}-byte limit`); failed = true; }
  else if (bytes > MARGIN) console.log(`  note: inside the limit, above our ${MARGIN}-byte margin`);
  if (wanted && withTable.addressTableLookups.length === 0) { console.log("  FAIL: LAUNCH_LUT is set but this launch names no table (unreadable or no shared key)"); failed = true; }
}
console.log(failed ? "\nCHECK FAILED" : "\nOK: nothing was signed or sent");
process.exit(failed ? 1 : 0);
