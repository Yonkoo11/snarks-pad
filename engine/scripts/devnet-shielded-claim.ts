#!/usr/bin/env bun
// Devnet only: claim-to-shielded end to end on an already launched coin. scripts/devnet.sh bun scripts/devnet-shielded-claim.ts <mint>
// buy (makes fees) -> opt-in -> keeper account -> build claim+transfer tx -> sign/send -> registerCreatorCredit -> ledger check -> replay refused.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair, Transaction, VersionedTransaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import bs58 from "bs58";
import { config } from "../src/config";
import * as db from "../src/db";
import { buildTradeTx, recordTrade } from "../src/dbc/trade";
import { buildClaimToShieldedTx, readCreatorFees } from "../src/dbc/creatorClaim";
import { registerCreatorCredit } from "../src/dbc/creatorCredit";
import { KEEPER_PUBKEY_META } from "../src/holders";
import { getConnection } from "../src/solana";
if (config.mode !== "devnet") throw new Error("devnet only");
const mint = process.argv[2]!;
const creator = Keypair.fromSecretKey(bs58.decode(JSON.parse(readFileSync(join(config.paths.dataDir, "devnet-wallets.json"), "utf8")).creator));
const me = creator.publicKey.toBase58();
const conn = getConnection();
const retry = async <T>(f: () => Promise<T>): Promise<T> => { for (let i = 0; ; i++) { try { return await f(); } catch (e) { if (i >= 4) throw e; await new Promise((r) => setTimeout(r, 3000)); } } };
async function send(b64: string): Promise<string> {
  const raw = Buffer.from(b64, "base64"); let tx: VersionedTransaction | Transaction;
  try { tx = VersionedTransaction.deserialize(raw); (tx as VersionedTransaction).sign([creator]); } catch { tx = Transaction.from(raw); (tx as Transaction).partialSign(creator); }
  const sig = await conn.sendRawTransaction(tx.serialize());
  const r = await conn.confirmTransaction(sig, "confirmed");
  if (r.value.err) throw new Error(`failed on chain ${JSON.stringify(r.value.err)} ${sig}`);
  return sig;
}
const sol0 = await conn.getBalance(creator.publicKey);
const params = { wallet: me, mint, side: "buy" as const, amount: "20000000", slippageBps: 500 };
const t = await buildTradeTx(params); recordTrade(await send(t.txBase64), params, t.quote);
console.log(`waiting ${(await retry(() => readCreatorFees(mint))).curveZats} zats`);
// not opted in -> refused
console.log("no opt-in ->", await buildClaimToShieldedTx(mint, me).then(() => "BUILT (bad)", (e: { code?: string }) => e.code));
db.upsertOptin(me, "u1devnettestaddressnotreal");
const keeper = Keypair.generate(); db.setMeta(KEEPER_PUBKEY_META, keeper.publicKey.toBase58());
const kAta = getAssociatedTokenAddressSync(config.solana.dbc.quoteMint, keeper.publicKey);
const ktx = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(creator.publicKey, kAta, keeper.publicKey, config.solana.dbc.quoteMint));
console.log("keeper account:", await conn.sendTransaction(ktx, [creator]).then(async (s) => (await conn.confirmTransaction(s, "confirmed"), s)));
const c = await retry(() => buildClaimToShieldedTx(mint, me));
const sig = await send(c.txBase64);
console.log(`CLAIM+TRANSFER ok ${sig} claimable ${c.claimableZats}`);
const credit = await (async () => { for (let i = 0; ; i++) { try { return await registerCreatorCredit(sig, me); } catch (e) { if ((e as { code?: string }).code !== "tx_not_found" || i > 12) throw e; await new Promise((r) => setTimeout(r, 5000)); } } })();
console.log(`CREDIT ${credit} (expected ${c.claimableZats}) ${credit === BigInt(c.claimableZats) ? "MATCH" : "MISMATCH"}`);
console.log("replay ->", await registerCreatorCredit(sig, me).then(() => "CREDITED AGAIN (bad)", (e: { code?: string }) => e.code));
console.log(`keeper ATA holds ${(await conn.getTokenAccountBalance(kAta)).value.amount}; devnet SOL spent ${(sol0 - (await conn.getBalance(creator.publicKey))) / 1e9}`);
