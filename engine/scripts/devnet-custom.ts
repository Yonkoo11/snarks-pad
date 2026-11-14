#!/usr/bin/env bun
// Devnet only: the exact sequence the Launch page runs for a typed creator share (config tx -> sign+send -> register -> launch -> buy -> claim),
// then reads the pool back and compares what it accrued with the model. Test key only (data/devnet-wallets.json). Costs devnet SOL only.
//   scripts/devnet.sh bun scripts/devnet-custom.ts [pct]      (default 100, tier 200)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair, VersionedTransaction, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { config } from "../src/config";
import * as db from "../src/db";
import { buildCustomConfigTx, registerCustomConfig } from "../src/dbc/customConfig";
import { buildLaunchTx, confirmLaunch } from "../src/dbc/launch";
import { waitForCoinWindow } from "../src/dbc/windowWait";
import { buildTradeTx, recordTrade } from "../src/dbc/trade";
import { buildCreatorClaimTx, readCreatorFees } from "../src/dbc/creatorClaim";
import { feeNumeratorOf, splitSwapFee } from "../src/dbc/tiers";
import { getConnection, getDbcClient } from "../src/solana";

if (config.mode !== "devnet") throw new Error("devnet only: run through scripts/devnet.sh");
const pct = Number(process.argv[2] ?? 100);
const TIER = 200;
const creator = Keypair.fromSecretKey(bs58.decode(JSON.parse(readFileSync(join(config.paths.dataDir, "devnet-wallets.json"), "utf8")).creator));
const conn = getConnection();

async function send(b64: string): Promise<string> {
  const raw = Buffer.from(b64, "base64");
  let tx: VersionedTransaction | Transaction;
  try { tx = VersionedTransaction.deserialize(raw); (tx as VersionedTransaction).sign([creator]); } catch { tx = Transaction.from(raw); (tx as Transaction).partialSign(creator); }
  const sig = await conn.sendRawTransaction(tx.serialize());
  const res = await conn.confirmTransaction(sig, "confirmed");
  if (res.value.err) throw new Error(`failed on chain: ${JSON.stringify(res.value.err)} ${sig}`);
  return sig;
}

const sol0 = await conn.getBalance(creator.publicKey);
console.log(`payer ${creator.publicKey.toBase58()} holds ${sol0 / 1e9} devnet SOL`);
const cfg = await buildCustomConfigTx(creator.publicKey.toBase58(), TIER, pct);
console.log(`config ${cfg.configId}: sent ${await send(cfg.txBase64)}`);
const row = await registerCustomConfig(cfg.configId, TIER, pct);
console.log(`registered: custom=${row.custom} creatorPct recorded`);
const l = await buildLaunchTx({ creator: creator.publicKey.toBase58(), name: `Share ${pct}`, symbol: `SH${pct}`, description: "typed creator share (devnet test)", imageUrl: "", feeTier: TIER, creatorPct: pct, customConfigId: cfg.configId });
const lsig = await send(l.txBase64);
await confirmLaunch(lsig, l.mint);
await waitForCoinWindow(l.mint);
const coin = db.getCoin(l.mint)!;
console.log(`LAUNCH mint ${l.mint} pool ${coin.poolId} config ${coin.configId} (${coin.configId === cfg.configId ? "the typed config" : "WRONG CONFIG"}): ${lsig}`);
const params = { wallet: creator.publicKey.toBase58(), mint: l.mint, side: "buy" as const, amount: "50000000", slippageBps: 500 };
const { txBase64, quote } = await buildTradeTx(params);
recordTrade(await send(txBase64), params, quote);
const s = (await getDbcClient().state.getPool(coin.poolId!))!.poolState;
const got = { partner: BigInt(s.partnerQuoteFee.toString()), creator: BigInt(s.creatorQuoteFee.toString()), protocol: BigInt(s.protocolQuoteFee.toString()) };
const m = splitSwapFee(50_000_000n, feeNumeratorOf(TIER), pct); // the launch-window fee may differ from the tier fee: compare shares, not amounts
console.log(`pool partner/creator/protocol = ${got.partner}/${got.creator}/${got.protocol}; tier-fee model = ${m.partner}/${m.creator}/${m.meteora}`);
const total = got.partner + got.creator + got.protocol;
console.log(`on-chain creator share of the fee = ${(Number(got.creator) / Number(total) * 100).toFixed(2)}% (expected ${(0.8 * pct).toFixed(2)}%), vault part ${(Number(got.partner) / Number(total) * 100).toFixed(2)}% (expected ${(80 - 0.8 * pct).toFixed(2)}%)`);
const owed = (await readCreatorFees(l.mint)).curveZats;
console.log(`creator fee waiting ${owed} zats`);
const stranger = await buildCreatorClaimTx(l.mint, Keypair.generate().publicKey.toBase58()).then(() => "BUILT (bad)", (e: { code?: string }) => e.code);
console.log(`a stranger asking for the claim -> ${stranger}`);
const csig = await send((await buildCreatorClaimTx(l.mint, creator.publicKey.toBase58())).txBase64);
console.log(`CLAIM by the creator: ${csig}; left in pool ${(await readCreatorFees(l.mint)).curveZats}`);
console.log(`devnet SOL spent: ${(sol0 - (await conn.getBalance(creator.publicKey))) / 1e9}`);
