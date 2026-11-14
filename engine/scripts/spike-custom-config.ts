#!/usr/bin/env bun
// SPIKE (not shipped): does the DBC program accept a creator share of any whole percent, a matching LP split, and a custom post-graduation fee?
// Simulation only, devnet only. Also prints the config account's size and rent from the simulated post-state.
//   scripts/devnet.sh bun scripts/spike-custom-config.ts
import { Keypair } from "@solana/web3.js";
import { MigrationFeeOption } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { config } from "../src/config";
import { buildConfigParams } from "../src/dbc/config";
import { getConnection, getDbcClient } from "../src/solana";

if (config.mode === "mainnet") throw new Error("devnet only");
import bs58 from "bs58";
const payer = Keypair.fromSecretKey(bs58.decode(JSON.parse(readFileSync("data/devnet-wallets.json", "utf8")).creator));
const vault = config.solana.dbc.feeClaimer ?? payer.publicKey;
const conn = getConnection();

type Case = { name: string; tier: number; creatorPct: number; creatorLp: number; custom?: number };
const cases: Case[] = [
  { name: "reviewed 2% as is", tier: 200, creatorPct: 50, creatorLp: 50 },
  { name: "creator 37, LP 37/63", tier: 200, creatorPct: 37, creatorLp: 37 },
  { name: "creator 100, LP 100/0", tier: 200, creatorPct: 100, creatorLp: 100 },
  { name: "creator 0, LP 0/100", tier: 200, creatorPct: 0, creatorLp: 0 },
  { name: "creator 100, LP 100/0, custom post-grad fee 300 bps", tier: 200, creatorPct: 100, creatorLp: 100, custom: 300 },
];

for (const c of cases) {
  const params = buildConfigParams(c.tier) as Record<string, any>;
  params.creatorTradingFeePercentage = c.creatorPct;
  params.partnerPermanentLockedLiquidityPercentage = 100 - c.creatorLp;
  params.creatorPermanentLockedLiquidityPercentage = c.creatorLp;
  if (c.custom !== undefined) {
    params.migrationFeeOption = MigrationFeeOption.Customizable;
    params.migratedPoolFee = { ...params.migratedPoolFee, poolFeeBps: c.custom };
  }
  const cfg = Keypair.generate();
  const tx = await getDbcClient().partner.createConfig({
    config: cfg.publicKey, feeClaimer: vault, leftoverReceiver: vault, quoteMint: config.solana.dbc.quoteMint, payer: payer.publicKey, ...(params as any),
  });
  tx.recentBlockhash = (await conn.getLatestBlockhash("confirmed")).blockhash;
  tx.feePayer = payer.publicKey;
  const sim = await conn.simulateTransaction(tx, [payer, cfg], [cfg.publicKey]);
  const acc: any = (sim.value as any).accounts?.[0];
  const size = acc?.data?.[0] ? Buffer.from(acc.data[0], "base64").length : null;
  const rent = size ? await conn.getMinimumBalanceForRentExemption(size) : null;
  const log = (sim.value.logs ?? []).find((l) => /Error Code|Error Number|failed/.test(l)) ?? "";
  console.log(`${sim.value.err ? "REFUSED " : "ACCEPTED"} | ${c.name} | size ${size} B, rent ${rent ? rent / 1e9 : "?"} SOL ${sim.value.err ? `| ${JSON.stringify(sim.value.err)} ${log}` : ""}`);
}
