#!/usr/bin/env bun
// Check a coin yourself, without our site. Same checks as GET /api/coins/:mint/checks (both call src/checks/coinChecks.ts). Read-only: no keys.
//
//   PAD_MODE=mainnet bun scripts/verify-coin.ts <mint> [--rpc <solana rpc>] [--json]
//
// Prints pass/fail for each check and exits 1 if any check fails or the coin cannot be read.
import { Connection, PublicKey } from "@solana/web3.js";
import { DynamicBondingCurveClient } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { config } from "../src/config";
import { runCoinChecks } from "../src/checks/coinChecks";

const args = process.argv.slice(2);
const flag = (n: string): string | undefined => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const mint = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--rpc");
if (!mint) { console.error("usage: PAD_MODE=mainnet bun scripts/verify-coin.ts <mint> [--rpc <url>] [--json]"); process.exit(2); }
try { new PublicKey(mint); } catch { console.error("not a Solana address"); process.exit(2); }

const conn = new Connection(flag("--rpc") ?? config.solana.rpc, "confirmed");
const view = await runCoinChecks(conn, DynamicBondingCurveClient.create(conn, "confirmed"), mint, config.solana.dbc.programId).catch((e) => {
  console.error(`could not read the chain: ${e instanceof Error ? e.message : e}`); process.exit(2);
});
if (args.includes("--json")) console.log(JSON.stringify(view, null, 2));
else {
  for (const c of view.checks) console.log(`${c.status === "pass" ? "PASS" : "FAIL"}  ${c.label}: ${c.detail}`);
  for (const n of view.notes) console.log(`note: ${n}`);
  for (const l of view.limits) console.log(`limit: ${l}`);
  console.log(view.allPass ? "ALL PASS" : "NOT ALL PASS");
}
process.exit(view.allPass ? 0 : 1);
