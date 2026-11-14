#!/usr/bin/env bun
// SPIKE (not shipped): real devnet launches on custom configs (creator 37 / LP 37 and creator 100 / LP 100). Compares what the pool accrued with the fee model.
//   PAD_RPC_TIMEOUT_MS=20000 SOLANA_DEVNET_RPC=https://api.devnet.solana.com scripts/devnet.sh bun scripts/spike-custom-live.ts
import { readFileSync } from "node:fs";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAccount, getAssociatedTokenAddressSync, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import BN from "bn.js";
import bs58 from "bs58";
import { config } from "../src/config";
import { buildConfigParams } from "../src/dbc/config";
import { waitForWindowToClose } from "../src/dbc/windowWait";
import { feeNumeratorOf, splitSwapFee } from "../src/dbc/tiers";
import { loadFaucetKeypair } from "../src/faucet";
import { getConnection, getDbcClient } from "../src/solana";

if (config.mode !== "devnet") throw new Error("devnet only");
const conn = getConnection();
const client = getDbcClient();
const QUOTE = config.solana.dbc.quoteMint;
const me = Keypair.fromSecretKey(bs58.decode(JSON.parse(readFileSync("data/devnet-wallets.json", "utf8")).creator));
const vault = config.solana.dbc.feeClaimer ?? me.publicKey;
const TIER = 200;
const num = feeNumeratorOf(TIER);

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
async function fees(pool: string) {
  const s = (await client.state.getPool(pool))!.poolState;
  return { partner: BigInt(s.partnerQuoteFee.toString()), creator: BigInt(s.creatorQuoteFee.toString()), protocol: BigInt(s.protocolQuoteFee.toString()) };
}
const eq = (d: any, m: any) => (d.partner === m.partner && d.creator === m.creator && d.protocol === m.meteora ? "EQUAL" : "DIFFERENT");

console.log(`payer SOL ${(await conn.getBalance(me.publicKey)) / 1e9}`);
if ((await zec()) < 400_000_000n) {
  const faucet = loadFaucetKeypair();
  const ata = (await getOrCreateAssociatedTokenAccount(conn, faucet, QUOTE, me.publicKey, false, "confirmed", undefined, TOKEN_PROGRAM_ID)).address;
  await mintTo(conn, faucet, QUOTE, ata, faucet, 500_000_000n);
}

for (const c of [{ pct: 37, lp: 37 }, { pct: 100, lp: 100 }]) {
  const params = buildConfigParams(TIER) as Record<string, any>;
  params.creatorTradingFeePercentage = c.pct;
  params.partnerPermanentLockedLiquidityPercentage = 100 - c.lp;
  params.creatorPermanentLockedLiquidityPercentage = c.lp;
  const cfg = Keypair.generate();
  const cfgTx = await client.partner.createConfig({ config: cfg.publicKey, feeClaimer: vault, leftoverReceiver: vault, quoteMint: QUOTE, payer: me.publicKey, ...(params as any) });
  console.log(`CONFIG creator ${c.pct} LP ${c.lp}: ${cfg.publicKey.toBase58()} ${await send(cfgTx, [me, cfg])}`);
  const onchain = await client.state.getPoolConfig(cfg.publicKey);
  if (!onchain) throw new Error(`config ${cfg.publicKey.toBase58()} not readable after create`);
  console.log(`  read back: creatorTradingFeePercentage ${onchain.creatorTradingFeePercentage}, creatorLockedLp ${onchain.creatorPermanentLockedLiquidityPercentage}, partnerLockedLp ${onchain.partnerPermanentLockedLiquidityPercentage}, feeClaimer ${onchain.feeClaimer.toBase58()}, leftoverReceiver ${onchain.leftoverReceiver.toBase58()}`);

  const mint = Keypair.generate();
  const FIRST = 100_000_000n;
  const poolTx = await client.creator.createPoolWithFirstBuy({
    createPoolParam: { name: `Spike ${c.pct}`, symbol: `SP${c.pct}`, uri: "https://example.invalid/m.json", payer: me.publicKey, poolCreator: me.publicKey, config: cfg.publicKey, baseMint: mint.publicKey },
    firstBuyParam: { buyer: me.publicKey, buyAmount: new BN(FIRST.toString()), minimumAmountOut: new BN(0), referralTokenAccount: null },
  });
  const poolIx = new Transaction().add(...poolTx.instructions);
  console.log(`POOL ${mint.publicKey.toBase58()}: ${await send(poolIx, [me, mint])}`);
  const pool = client.pool ? (await import("@meteora-ag/dynamic-bonding-curve-sdk")).deriveDbcPoolAddress(QUOTE, mint.publicKey, cfg.publicKey).toBase58() : "";
  await waitForWindowToClose(pool);
  const f1 = await fees(pool);
  const m1 = splitSwapFee(FIRST, num, c.pct);
  console.log(`  first buy ${FIRST}: partner/creator/protocol ${f1.partner}/${f1.creator}/${f1.protocol}; model ${m1.partner}/${m1.creator}/${m1.meteora}; ${eq(f1, { ...m1 })} (first buy may sit in the launch window)`);

  const B = 123_456_789n;
  await Bun.sleep(3000);
  const buy = await retry(() => client.pool.swap({ owner: me.publicKey, pool: new PublicKey(pool), amountIn: new BN(B.toString()), minimumAmountOut: new BN(0), swapBaseForQuote: false, referralTokenAccount: null }));
  await send(buy, [me]);
  const f2 = await fees(pool);
  const d2 = { partner: f2.partner - f1.partner, creator: f2.creator - f1.creator, protocol: f2.protocol - f1.protocol };
  const m2 = splitSwapFee(B, num, c.pct);
  console.log(`  buy ${B}: delta ${d2.partner}/${d2.creator}/${d2.protocol}; model ${m2.partner}/${m2.creator}/${m2.meteora}; ${eq(d2, m2)}`);

  const held = (await getAccount(conn, getAssociatedTokenAddressSync(mint.publicKey, me.publicKey, false, TOKEN_2022_PROGRAM_ID), "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
  const z0 = await zec();
  await Bun.sleep(3000);
  const sell = await retry(() => client.pool.swap({ owner: me.publicKey, pool: new PublicKey(pool), amountIn: new BN((held / 3n).toString()), minimumAmountOut: new BN(0), swapBaseForQuote: true, referralTokenAccount: null }));
  await send(sell, [me]);
  const f3 = await fees(pool);
  const d3 = { partner: f3.partner - f2.partner, creator: f3.creator - f2.creator, protocol: f3.protocol - f2.protocol };
  const gross = (await zec()) - z0 + d3.partner + d3.creator + d3.protocol;
  const m3 = splitSwapFee(gross, num, c.pct);
  console.log(`  sell (gross ${gross}): delta ${d3.partner}/${d3.creator}/${d3.protocol}; model ${m3.partner}/${m3.creator}/${m3.meteora}; ${eq(d3, m3)}`);
  const poolState = (await client.state.getPool(pool))!.poolState;
  console.log(`  pool creator on chain: ${poolState.creator.toBase58()}`);
}
console.log(`payer SOL after ${(await conn.getBalance(me.publicKey)) / 1e9}`);
