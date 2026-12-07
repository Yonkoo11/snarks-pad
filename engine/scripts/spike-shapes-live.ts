#!/usr/bin/env bun
// SPIKE (not shipped): real devnet launch per curve shape. Creates the config, reads it back through verifyConfigState, launches a pool, buys and sells.
//   PAD_RPC_TIMEOUT_MS=20000 SOLANA_DEVNET_RPC=https://api.devnet.solana.com scripts/devnet.sh bun scripts/spike-shapes-live.ts [steady|rocket|wall ...]
import { readFileSync } from "node:fs";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAccount, getAssociatedTokenAddressSync, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import { deriveDbcPoolAddress } from "@meteora-ag/dynamic-bonding-curve-sdk";
import BN from "bn.js";
import bs58 from "bs58";
import { config } from "../src/config";
import { CURVE_SHAPES, buildConfigParams, verifyConfigState, type CurveShape } from "../src/dbc/config";
import { waitForWindowToClose } from "../src/dbc/windowWait";
import { loadFaucetKeypair } from "../src/faucet";
import { getConnection, getDbcClient } from "../src/solana";

if (config.mode !== "devnet") throw new Error("devnet only");
const conn = getConnection();
const client = getDbcClient();
const QUOTE = config.solana.dbc.quoteMint;
const me = Keypair.fromSecretKey(bs58.decode(JSON.parse(readFileSync("data/devnet-wallets.json", "utf8")).creator));
const vault = config.solana.dbc.feeClaimer ?? me.publicKey;
const shapes = (process.argv.slice(2).length ? process.argv.slice(2) : ["steady"]) as CurveShape[];

async function retry<T>(f: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await f(); } catch (e) { if (i >= 6 || !/429|rate/i.test(String(e))) throw e; await Bun.sleep(4000 * (i + 1)); }
  }
}
async function send(tx: Transaction, signers: Keypair[]): Promise<string> {
  tx.feePayer = me.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash("confirmed")).blockhash;
  tx.sign(...signers);
  const sig = await conn.sendRawTransaction(tx.serialize());
  await conn.confirmTransaction(sig, "confirmed");
  return sig;
}
const zec = async () => { try { return (await getAccount(conn, getAssociatedTokenAddressSync(QUOTE, me.publicKey, false, TOKEN_PROGRAM_ID), "confirmed", TOKEN_PROGRAM_ID)).amount; } catch { return 0n; } };

console.log(`payer SOL ${(await conn.getBalance(me.publicKey)) / 1e9}`);
if ((await zec()) < 300_000_000n) {
  const faucet = loadFaucetKeypair();
  const ata = (await getOrCreateAssociatedTokenAccount(conn, faucet, QUOTE, me.publicKey, false, "confirmed", undefined, TOKEN_PROGRAM_ID)).address;
  await mintTo(conn, faucet, QUOTE, ata, faucet, 500_000_000n);
}

for (const shape of shapes) {
  if (!(shape in CURVE_SHAPES)) throw new Error(`unknown shape ${shape}`);
  const params = buildConfigParams(undefined, undefined, shape);
  const cfg = Keypair.generate();
  const cfgTx = await client.partner.createConfig({ config: cfg.publicKey, feeClaimer: vault, leftoverReceiver: vault, quoteMint: QUOTE, payer: me.publicKey, ...(params as any) });
  console.log(`[${shape}] CONFIG ${cfg.publicKey.toBase58()} ${await send(cfgTx, [me, cfg])}`);
  const onchain = await client.state.getPoolConfig(cfg.publicKey);
  if (!onchain) throw new Error("config not readable after create");
  const problems = verifyConfigState(onchain, vault, undefined, undefined, undefined, shape);
  console.log(`[${shape}] read-back: ${problems.length ? "MISMATCH " + problems.join("; ") : "verifyConfigState OK"}; curve points ${onchain.curve.filter((c) => !c.sqrtPrice.isZero()).length}`);
  if (problems.length) continue;

  const mint = Keypair.generate();
  const poolTx = await client.creator.createPoolWithFirstBuy({
    createPoolParam: { name: `Shape ${shape}`, symbol: shape.slice(0, 5).toUpperCase(), uri: "https://example.invalid/m.json", payer: me.publicKey, poolCreator: me.publicKey, config: cfg.publicKey, baseMint: mint.publicKey },
    firstBuyParam: { buyer: me.publicKey, buyAmount: new BN("100000000"), minimumAmountOut: new BN(0), referralTokenAccount: null },
  });
  console.log(`[${shape}] POOL ${mint.publicKey.toBase58()} ${await send(new Transaction().add(...poolTx.instructions), [me, mint])}`);
  const pool = deriveDbcPoolAddress(QUOTE, mint.publicKey, cfg.publicKey).toBase58();
  await waitForWindowToClose(pool);
  await Bun.sleep(3000);
  const buy = await retry(() => client.pool.swap({ owner: me.publicKey, pool: new PublicKey(pool), amountIn: new BN("50000000"), minimumAmountOut: new BN(0), swapBaseForQuote: false, referralTokenAccount: null }));
  console.log(`[${shape}] BUY ${await send(buy, [me])}`);
  const held = (await getAccount(conn, getAssociatedTokenAddressSync(mint.publicKey, me.publicKey, false, TOKEN_2022_PROGRAM_ID), "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
  await Bun.sleep(3000);
  const sell = await retry(() => client.pool.swap({ owner: me.publicKey, pool: new PublicKey(pool), amountIn: new BN((held / 3n).toString()), minimumAmountOut: new BN(0), swapBaseForQuote: true, referralTokenAccount: null }));
  console.log(`[${shape}] SELL ${await send(sell, [me])} (held ${held})`);
}
console.log(`payer SOL after ${(await conn.getBalance(me.publicKey)) / 1e9}`);
