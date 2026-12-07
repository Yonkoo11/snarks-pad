#!/usr/bin/env bun
// Creates (or extends) this instance's launch lookup table (engine/src/dbc/lut.ts; research/PHANTOM-WARNINGS.md 2026-11-13).
//   bun run lut:create
//       DRY RUN (the default): builds two sample launches, prints the keys they share and what the table would cost, signs nothing.
//   bun run lut:create -- --i-understand-this-creates-a-lookup-table
//       REAL RUN: the keeper creates the table and adds the keys in chunks, then the table is read back and every key checked.
//   bun run lut:create -- --lut <address> [--i-understand-this-creates-a-lookup-table]
//       the same against an existing table of the keeper's (after a new config was added): only the missing keys are sent.
// Needs the instance's database (its configs) and RPC. The keeper key path is KEEPER_KEYPAIR_PATH; no secret is printed.
import { Keypair, PublicKey } from "@solana/web3.js";
import { config } from "../src/config";
import * as db from "../src/db";
import { launchInstructions } from "../src/dbc/launch";
import { LUT_CREATE_FLAG, runLutCreate } from "../src/dbc/lutCreate";
import { metadataUrl } from "../src/publicFiles/paths";

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

const lutArg = arg("--lut");
const lut = lutArg ? new PublicKey(lutArg) : config.solana.dbc.launchLut;
const execute = process.argv.includes(LUT_CREATE_FLAG);

const configs = db.listDbcConfigs();
if (configs.length === 0) {
  console.error(`no DBC config recorded on ${config.mode}; create one first (bun run config:create)`);
  process.exit(2);
}

/** A sample launch: a random creator, mint and receiver, with a first buy and a handover, on every recorded config. What varies drops out of the shared keys.
 * One config at a time: a launch build is a burst of reads, and the paced mainnet RPC (PAD_RPC_MAX_PER_SECOND, 2.5 s timeout) refuses every config's
 * burst at once as `paced` (first mainnet dry run, 2026-11-13). The site builds one launch at a time, which fits. */
async function sample(): Promise<ReturnType<typeof launchInstructions>> {
  const creator = Keypair.generate().publicKey.toBase58();
  const mint = Keypair.generate().publicKey;
  const receiver = Keypair.generate().publicKey.toBase58();
  const all: Awaited<ReturnType<typeof launchInstructions>> = [];
  for (const cfg of configs) all.push(...(await launchInstructions({ creator, name: "sample", symbol: "SMPL", initialBuyZats: "1" }, cfg, mint, metadataUrl(mint.toBase58()), receiver)));
  return all;
}

const samples = [await sample(), await sample()];
console.log(`Sample launches built on ${configs.length} config(s): ${samples.map((s) => `${s.length} instructions`).join(", ")}.`);
const result = await runLutCreate({ samples, execute, lut });
for (const line of result.lines) console.log(line);
if (result.problems.length > 0) {
  console.log("\nREFUSED:");
  for (const p of result.problems) console.log(`  - ${p}`);
  process.exit(1);
}
console.log(execute ? "\nDONE" : `\nDRY RUN: nothing was signed or sent. To create it, add ${LUT_CREATE_FLAG}`);
