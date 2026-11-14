#!/usr/bin/env bun
// Devnet only: the claim half of devnet-custom.ts for an already launched coin. scripts/devnet.sh bun scripts/devnet-custom-claim.ts <mint>
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { config } from "../src/config";
import { buildCreatorClaimTx, readCreatorFees } from "../src/dbc/creatorClaim";
import { getConnection } from "../src/solana";
if (config.mode !== "devnet") throw new Error("devnet only");
const mint = process.argv[2]!;
const creator = Keypair.fromSecretKey(bs58.decode(JSON.parse(readFileSync(join(config.paths.dataDir, "devnet-wallets.json"), "utf8")).creator));
const retry = async <T>(f: () => Promise<T>): Promise<T> => { for (let i = 0; ; i++) { try { return await f(); } catch (e) { if (i >= 4) throw e; await new Promise((r) => setTimeout(r, 3000)); } } };
console.log(`waiting ${(await retry(() => readCreatorFees(mint))).curveZats} zats`);
const stranger = await retry(() => buildCreatorClaimTx(mint, Keypair.generate().publicKey.toBase58()).then(() => "BUILT (bad)", (e: { code?: string; message?: string }) => { if (!e.code) throw e; return e.code; }));
console.log(`stranger -> ${stranger}`);
const c = await retry(() => buildCreatorClaimTx(mint, creator.publicKey.toBase58()));
const tx = VersionedTransaction.deserialize(Buffer.from(c.txBase64, "base64")); tx.sign([creator]);
const conn = getConnection(); const sig = await conn.sendRawTransaction(tx.serialize()); const r = await conn.confirmTransaction(sig, "confirmed");
console.log(`CLAIM ${r.value.err ? "FAILED " + JSON.stringify(r.value.err) : "ok"} ${sig}; left ${(await retry(() => readCreatorFees(mint))).curveZats}`);
