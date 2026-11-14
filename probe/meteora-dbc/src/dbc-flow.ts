// F-036 probe: Meteora DBC end-to-end on devnet or a local validator.
//   CLUSTER=devnet bun src/dbc-flow.ts      quote = a mint we create (DBC has no quote whitelist)
//   CLUSTER=local  bun src/dbc-flow.ts      quote = cloned mainnet Solana ZEC (scripts/localnet.sh)
// Stages: config -> pool+first buy -> buy -> transfer -> claim fee (quote) -> fill curve -> migrate -> DAMM v2 trade -> claim post-migration fee.
import {
  Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createMint,
  getAccount, getAssociatedTokenAddressSync, getMint, mintTo, createTransferCheckedInstruction, getExtensionTypes,
} from "@solana/spl-token";
import BN from "bn.js";
import {
  ActivationType, BaseFeeMode, CollectFeeMode, DynamicBondingCurveClient, MigrationFeeOption, MigrationOption,
  TokenDecimal, TokenType, SwapMode, deriveDbcPoolAuthority, TokenAuthorityOption, buildCurveWithMarketCap, MigratedCollectFeeMode, DammV2DynamicFeeMode,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { CpAmm, getTokenProgram } from "@meteora-ag/cp-amm-sdk";
import { ZEC_MINT, connection, loadOrCreateKey, loadPayer, saveResult, sleep } from "./common";

const cluster = process.env.CLUSTER ?? "devnet";
const conn = connection(cluster);
const payer = loadPayer(); // partner (fee claimer) + pool creator
const buyerA = loadOrCreateKey("buyerA");
const buyerB = loadOrCreateKey("buyerB");
const DAMM_CONFIG = new PublicKey("7F6dnUcRuyM2TwR8myT1dYypFXpPSxqwKNSFNkxyNESd"); // FixedBps25, from SDK constants.ts:109
const U64_MAX = new BN("18446744073709551615");
const log: any = { cluster, at: new Date().toISOString(), payer: payer.publicKey.toBase58(), steps: [] as any[] };

async function step(name: string, tx: Transaction, signers: Keypair[], note: Record<string, unknown> = {}) {
  const before = await conn.getBalance(payer.publicKey);
  tx.feePayer = payer.publicKey;
  const all = [payer, ...signers.filter((s) => !s.publicKey.equals(payer.publicKey))];
  const sig = await sendAndConfirmTransaction(conn, tx, all, { commitment: "confirmed" });
  const after = await conn.getBalance(payer.publicKey);
  const row = { name, sig, payerLamportsDelta: after - before, ...note };
  log.steps.push(row);
  console.log(name, sig, "payer delta", after - before);
  return sig;
}

async function quoteMint(): Promise<PublicKey> {
  if (cluster === "local") return ZEC_MINT; // cloned with mint authority = payer
  const f = loadOrCreateKey("quote-mint");
  if (!(await conn.getAccountInfo(f.publicKey))) {
    await createMint(conn, payer, payer.publicKey, null, 8, f, undefined, TOKEN_PROGRAM_ID);
    log.steps.push({ name: "create devnet quote mint (8 dp, classic SPL)", mint: f.publicKey.toBase58() });
  }
  return f.publicKey;
}

async function fund(to: Keypair, sol: number) {
  if ((await conn.getBalance(to.publicKey)) >= sol * LAMPORTS_PER_SOL * 0.6) return;
  await step(`fund ${to.publicKey.toBase58().slice(0, 6)}`, new Transaction().add(
    SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: to.publicKey, lamports: sol * LAMPORTS_PER_SOL })), []);
}

async function giveQuote(mint: PublicKey, to: PublicKey, raw: bigint) {
  const ata = getAssociatedTokenAddressSync(mint, to);
  await conn.getAccountInfo(ata);
  const tx = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata, to, mint));
  await step("quote ata", tx, []);
  await mintTo(conn, payer, mint, ata, payer, raw);
}

const qbal = async (mint: PublicKey, o: PublicKey) =>
  BigInt((await getAccount(conn, getAssociatedTokenAddressSync(mint, o)).catch(() => ({ amount: 0n }))).amount);

async function migrateStage(client: DynamicBondingCurveClient, quote: PublicKey, base: PublicKey, poolAddr: PublicKey) {
  // ---- migrate (permissionless: any payer) ----
  await sleep(2000);
  const poolAuthority = deriveDbcPoolAuthority();
  log.poolAuthority = poolAuthority.toBase58();
  log.poolAuthorityLamports = await conn.getBalance(poolAuthority);
  if (cluster === "local" && log.poolAuthorityLamports < LAMPORTS_PER_SOL) // DBC flash-rents from this PDA (flash_rent.rs:12); mainnet/devnet already hold SOL
    await step("fund DBC pool authority 1 SOL (local only)", new Transaction().add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: poolAuthority, lamports: LAMPORTS_PER_SOL })), []);
  const mig = await client.migration.migrateToDammV2({ payer: payer.publicKey, pool: poolAddr, dammConfig: DAMM_CONFIG });
  await step("migrateToDammV2 (permissionless payer)", mig.transaction, [mig.firstPositionNftKeypair, mig.secondPositionNftKeypair]);
  const cp = new CpAmm(conn);
  const dammPool = (await import("@meteora-ag/dynamic-bonding-curve-sdk")).deriveDammV2PoolAddress(DAMM_CONFIG, base, quote);
  log.dammV2Pool = dammPool.toBase58();
  const ps = await cp.fetchPoolState(dammPool);
  log.dammV2 = { collectFeeMode: ps.collectFeeMode, tokenAMint: ps.tokenAMint.toBase58(), tokenBMint: ps.tokenBMint.toBase58() };

  // ---- trade on DAMM v2 and claim the position fee ----
  const { Transaction: _T } = await import("@solana/web3.js");
  const swapTx = await cp.swap2({
    payer: buyerB.publicKey, pool: dammPool, poolState: ps, swapMode: 0 as any, amountIn: new BN(2 * 100_000_000), minimumAmountOut: new BN(0),
    inputTokenMint: quote, outputTokenMint: base, tokenAMint: ps.tokenAMint, tokenBMint: ps.tokenBMint,
    tokenAVault: ps.tokenAVault, tokenBVault: ps.tokenBVault, tokenAProgram: getTokenProgram(ps.tokenAFlag), tokenBProgram: getTokenProgram(ps.tokenBFlag),
    referralTokenAccount: null, poolState_: undefined,
  } as any).catch(async (e: any) => { console.log("swap2 fallback", String(e).slice(0, 100)); return null; });
  if (swapTx) await step("DAMM v2 buy (2 ZEC-units)", await swapTx, [buyerB]);
  const positions = await cp.getUserPositionByPool(dammPool, payer.publicKey);
  log.partnerPositions = positions.length;
  if (positions.length) {
    const p = positions[0];
    const qb = await qbal(quote, payer.publicKey);
    const claimTx = await cp.claimPositionFee2({ owner: payer.publicKey, receiver: payer.publicKey, pool: dammPool, position: p.position,
      positionNftAccount: p.positionNftAccount, tokenAVault: ps.tokenAVault, tokenBVault: ps.tokenBVault, tokenAMint: ps.tokenAMint, tokenBMint: ps.tokenBMint,
      tokenAProgram: getTokenProgram(ps.tokenAFlag), tokenBProgram: getTokenProgram(ps.tokenBFlag), feePayer: payer.publicKey } as any);
    await step("DAMM v2 claimPositionFee (partner LP)", await claimTx, []);
    log.postMigrationFeeClaimedQuoteRaw = (await qbal(quote, payer.publicKey) - qb).toString();
  }
}

async function main() {
  const client = DynamicBondingCurveClient.create(conn, "confirmed");
  if (cluster === "local" && (await conn.getBalance(payer.publicKey)) < 10 * LAMPORTS_PER_SOL)
    await conn.confirmTransaction(await conn.requestAirdrop(payer.publicKey, 100 * LAMPORTS_PER_SOL), "confirmed");
  const quote = await quoteMint();
  log.quoteMint = quote.toBase58();
  if (process.env.RESUME) { // resume at migration using a stage1 result file
    const r = JSON.parse((await import("node:fs")).readFileSync(process.env.RESUME, "utf8"));
    Object.assign(log, { resumedFrom: process.env.RESUME, config: r.config, pool: r.pool, baseMint: r.baseMint, steps: r.steps, transfer: r.transfer, feeMetricsBeforeClaim: r.feeMetricsBeforeClaim, partnerFeeClaimedQuoteRaw: r.partnerFeeClaimedQuoteRaw, migrationQuoteThreshold: r.migrationQuoteThreshold, baseMintExtensions: r.baseMintExtensions, baseMintAuthority: r.baseMintAuthority, curveProgress: r.curveProgress });
    await migrateStage(client, quote, new PublicKey(r.baseMint), new PublicKey(r.pool));
    console.log("saved", saveResult(cluster === "local" ? "local" : "devnet", log)); return;
  }
  await fund(buyerA, 0.06); await fund(buyerB, 0.06);
  for (const w of [buyerA, buyerB, payer]) await giveQuote(quote, w.publicKey, 1_000n * 100_000_000n); // 1,000 ZEC-units each

  // ---- config ----
  const params = buildCurveWithMarketCap({
    token: { tokenType: TokenType.Token2022, tokenBaseDecimal: TokenDecimal.SIX, tokenQuoteDecimal: TokenDecimal.EIGHT,
      tokenAuthorityOption: TokenAuthorityOption.Immutable, totalTokenSupply: 1_000_000_000, leftover: 0 } as any,
    fee: { baseFeeParams: { baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
        feeSchedulerParam: { startingFeeBps: Number(process.env.FEE_BPS ?? 100), endingFeeBps: Number(process.env.FEE_BPS ?? 100), numberOfPeriod: 0, totalDuration: 0 } },
      dynamicFeeEnabled: false, collectFeeMode: CollectFeeMode.QuoteToken, creatorTradingFeePercentage: 0,
      poolCreationFee: 0, enableFirstSwapWithMinFee: false },
    migration: { migrationOption: MigrationOption.MET_DAMM_V2, migrationFeeOption: MigrationFeeOption.FixedBps25,
      migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
      migratedPoolFee: { collectFeeMode: MigratedCollectFeeMode.QuoteToken, dynamicFee: DammV2DynamicFeeMode.Disabled, poolFeeBps: 0 } },
    liquidityDistribution: { partnerPermanentLockedLiquidityPercentage: 100, partnerLiquidityPercentage: 0,
      creatorPermanentLockedLiquidityPercentage: 0, creatorLiquidityPercentage: 0 },
    lockedVesting: { totalLockedVestingAmount: 0, numberOfVestingPeriod: 0, cliffUnlockAmount: 0, totalVestingDuration: 0, cliffDurationFromMigrationTime: 0 },
    activationType: ActivationType.Timestamp,
    initialMarketCap: 5, migrationMarketCap: 20,
  } as any);
  const configKp = Keypair.generate();
  const cfgTx = await client.partner.createConfig({
    config: configKp.publicKey, feeClaimer: payer.publicKey, leftoverReceiver: payer.publicKey, quoteMint: quote, payer: payer.publicKey, ...params,
  } as any);
  await step("createConfig (partner = us, quote = ZEC-type mint)", cfgTx, [configKp], { config: configKp.publicKey.toBase58() });
  log.config = configKp.publicKey.toBase58();
  const cfgState = await client.state.getPoolConfig(configKp.publicKey);
  log.migrationQuoteThreshold = cfgState!.migrationQuoteThreshold.toString();
  log.tokenType = cfgState!.tokenType;

  // ---- pool + first buy (Token-2022 base) ----
  const baseKp = Keypair.generate();
  const poolTx = await client.creator.createPoolWithFirstBuy({
    createPoolParam: { name: "SNARKS probe", symbol: "SNKP", uri: "https://example.invalid/snarks.json", payer: payer.publicKey,
      poolCreator: payer.publicKey, config: configKp.publicKey, baseMint: baseKp.publicKey },
    firstBuyParam: { buyer: buyerA.publicKey, buyAmount: new BN(2 * 100_000_000), minimumAmountOut: new BN(0), referralTokenAccount: null },
  });
  const ptx = poolTx;
  await step("createPool (Token-2022 base) + first buy 2 ZEC-units", ptx, [baseKp, buyerA], { baseMint: baseKp.publicKey.toBase58() });
  const base = baseKp.publicKey;
  const progress = async () => { const vp = await client.state.getPool(poolAddr); return vp!.poolState.quoteReserve.toNumber() / Number(log.migrationQuoteThreshold); };
  log.baseMint = base.toBase58();
  const baseInfo = await getMint(conn, base, "confirmed", TOKEN_2022_PROGRAM_ID);
  log.baseMintExtensions = getExtensionTypes(baseInfo.tlvData).map((e) => e);
  log.baseMintAuthority = baseInfo.mintAuthority?.toBase58() ?? null;
    const poolAddr = (await import("@meteora-ag/dynamic-bonding-curve-sdk")).deriveDbcPoolAddress(quote, base, configKp.publicKey);
  log.pool = poolAddr.toBase58();

  // ---- buy (buyer B), transfer A -> B, more trades ----
  const buy = async (w: Keypair, amt: bigint, label: string) =>
    step(label, await client.pool.swap({ owner: w.publicKey, pool: poolAddr, amountIn: new BN(amt.toString()), minimumAmountOut: new BN(0), swapBaseForQuote: false, referralTokenAccount: null }), [w]);
  await buy(buyerB, 150_000_000n, "buy 1.5 ZEC-units (buyer B)");
  const aAta = getAssociatedTokenAddressSync(base, buyerA.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const bAta = getAssociatedTokenAddressSync(base, buyerB.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const aBal = (await getAccount(conn, aAta, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
  const bBefore = (await getAccount(conn, bAta, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
  const sendAmt = aBal / 2n;
  await step("transfer half of A's tokens to B", new Transaction().add(
    createTransferCheckedInstruction(aAta, base, bAta, buyerA.publicKey, sendAmt, 6, [], TOKEN_2022_PROGRAM_ID)), [buyerA]);
  const bAfter = (await getAccount(conn, bAta, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
  log.transfer = { sent: sendAmt.toString(), receivedDelta: (bAfter - bBefore).toString(), withheldByProtocol: (sendAmt - (bAfter - bBefore)).toString() };

  // ---- sell (base->quote), fee accrues on the quote side ----
  await step("sell 1/4 of B's tokens", await client.pool.swap({ owner: buyerB.publicKey, pool: poolAddr,
    amountIn: new BN((bAfter / 4n).toString()), minimumAmountOut: new BN(0), swapBaseForQuote: true, referralTokenAccount: null }), [buyerB]);

  // ---- claim partner trading fee (what we would pay holders) ----
  const fm = await client.state.getPoolFeeMetrics(poolAddr);
  log.feeMetricsBeforeClaim = JSON.parse(JSON.stringify(fm, (_, v) => (BN.isBN(v) ? v.toString() : v)));
  const qBefore = await qbal(quote, payer.publicKey);
  await step("claimPartnerTradingFee (quote)", await client.partner.claimPartnerTradingFee({
    feeClaimer: payer.publicKey, payer: payer.publicKey, pool: poolAddr, maxBaseAmount: U64_MAX, maxQuoteAmount: U64_MAX }), []);
  log.partnerFeeClaimedQuoteRaw = (await qbal(quote, payer.publicKey) - qBefore).toString();

  // ---- fill the curve ----
  let prog = await progress();
  for (let i = 0; i < 8 && prog < 1; i++) {
    await step(`fill curve (partial-fill buy ${i})`, await client.pool.swap2({ owner: buyerB.publicKey, pool: poolAddr, swapMode: SwapMode.PartialFill,
      amountIn: new BN(10 * 100_000_000), minimumAmountOut: new BN(0), swapBaseForQuote: false, referralTokenAccount: null }), [buyerB]);
    prog = await progress();
  }
  log.curveProgress = prog;
  saveResult(cluster === "local" ? "local-stage1" : "devnet-stage1", log);
  if (prog < 1) { console.log("curve not full"); return; }

  await migrateStage(client, quote, base, poolAddr);
  console.log("saved", saveResult(cluster === "local" ? "local" : "devnet", log));
}
main().catch((e) => { console.error(e); log.error = String(e); saveResult("error-" + cluster, log); process.exit(1); });
