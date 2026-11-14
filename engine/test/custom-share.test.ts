// A creator types their own share (0..100%) and a config is made for that launch. The share is permanent, so the check
// that reads the config back off the chain is the only guard between a typed number and where the fees go.
import { describe, expect, test } from "bun:test";
import { PublicKey } from "@solana/web3.js";
import type { PoolConfig } from "@meteora-ag/dynamic-bonding-curve-sdk";
import BN from "bn.js";
import { config } from "../src/config";
import { buildConfigParams, verifyConfigState } from "../src/dbc/config";
import { TIER_MENU_BPS, customTier, isCreatorPercentage } from "../src/dbc/reviewed";
import { feeNumeratorOf, splitSwapFee, tierShares, tradeSplit } from "../src/dbc/tiers";

const { dbc } = config.solana;
const VAULT = new PublicKey("ANcxBq4HpuCXhZxJE2MC6QXG1gkV9NFEYMrvcttnXAcL");
const OTHER = new PublicKey("2BtiwTz7MQR6NfTgg1um2w1FqFHkbdtEPGydb1ukM7Qz");

/** The config as the chain returns it for what buildConfigParams asks for at (tier, typed share). */
function stateFor(bps: number, pct: number, over: Record<string, unknown> = {}): PoolConfig {
  const p = buildConfigParams(bps, pct);
  const vest = (v: typeof p.partnerLiquidityVestingInfo) => ({ isInitialized: 0, ...v });
  return {
    quoteMint: dbc.quoteMint, feeClaimer: VAULT, leftoverReceiver: VAULT,
    poolFees: { baseFee: { ...p.poolFees.baseFee }, dynamicFee: { initialized: 0 } },
    partnerLiquidityVestingInfo: vest(p.partnerLiquidityVestingInfo), creatorLiquidityVestingInfo: vest(p.creatorLiquidityVestingInfo),
    collectFeeMode: p.collectFeeMode, migrationOption: p.migrationOption, activationType: p.activationType, tokenDecimal: p.tokenDecimal,
    version: 0, tokenType: p.tokenType, quoteTokenFlag: 0,
    partnerPermanentLockedLiquidityPercentage: p.partnerPermanentLockedLiquidityPercentage, partnerLiquidityPercentage: p.partnerLiquidityPercentage,
    creatorPermanentLockedLiquidityPercentage: p.creatorPermanentLockedLiquidityPercentage, creatorLiquidityPercentage: p.creatorLiquidityPercentage,
    migrationFeeOption: p.migrationFeeOption, fixedTokenSupplyFlag: 1, creatorTradingFeePercentage: p.creatorTradingFeePercentage,
    tokenUpdateAuthority: p.tokenUpdateAuthority, migrationFeePercentage: 0, creatorMigrationFeePercentage: 0,
    migrationQuoteThreshold: p.migrationQuoteThreshold, lockedVestingConfig: { ...p.lockedVesting },
    preMigrationTokenSupply: p.tokenSupply!.preMigrationTokenSupply, postMigrationTokenSupply: p.tokenSupply!.postMigrationTokenSupply,
    migratedCollectFeeMode: 0, migratedDynamicFee: 0, migratedPoolFeeBps: 0, migratedPoolBaseFeeMode: 0, enableFirstSwapWithMinFee: Number(p.enableFirstSwapWithMinFee),
    migratedCompoundingFeeBps: 0, poolCreationFee: new BN(0), sqrtStartPrice: p.sqrtStartPrice,
    curve: [...p.curve, ...Array.from({ length: 20 - p.curve.length }, () => ({ sqrtPrice: new BN(0), liquidity: new BN(0) }))],
    ...over,
  } as unknown as PoolConfig;
}

describe("typed creator share: what a person may type", () => {
  test("whole percents 0..100 only", () => {
    for (const ok of [0, 1, 37, 99, 100]) expect(isCreatorPercentage(ok)).toBe(true);
    for (const bad of [101, -1, 37.5, 0.1, NaN, Infinity, "37", "", null, undefined, {}, [37], true]) expect(isCreatorPercentage(bad)).toBe(false);
  });
  test("customTier refuses a bad number before any config is built", () => {
    for (const bad of [101, -1, 37.5, NaN]) {
      expect(() => customTier(200, bad)).toThrow();
      expect(() => buildConfigParams(200, bad)).toThrow();
    }
    expect(() => customTier(250, 10)).toThrow(); // a fee rate that is not on the menu
  });
});

describe("typed creator share: the on-chain check", () => {
  test("a config made for (tier, share) is accepted for that exact pair, every tier and every whole percent", () => {
    for (const bps of TIER_MENU_BPS) for (let pct = 0; pct <= 100; pct++) {
      expect(verifyConfigState(stateFor(bps, pct), VAULT, bps, undefined, pct)).toEqual([]);
    }
  });
  test("a config is refused when the chain holds a different share than the one typed", () => {
    for (const [typed, onchain] of [[37, 38], [100, 99], [0, 1], [50, 100]] as const) {
      const problems = verifyConfigState(stateFor(200, onchain), VAULT, 200, undefined, typed);
      expect(problems.some((m) => /creator trading fee percentage/.test(m))).toBe(true);
    }
  });
  test("a config is refused when the LP split does not follow the typed share", () => {
    const bad = stateFor(200, 37, { creatorPermanentLockedLiquidityPercentage: 100, partnerPermanentLockedLiquidityPercentage: 0 });
    expect(verifyConfigState(bad, VAULT, 200, undefined, 37).some((m) => /locked LP/.test(m))).toBe(true);
    const unlocked = stateFor(200, 37, { creatorLiquidityPercentage: 10, creatorPermanentLockedLiquidityPercentage: 27 });
    expect(verifyConfigState(unlocked, VAULT, 200, undefined, 37).length).toBeGreaterThan(0);
  });
  test("a config whose fee claimer or leftover receiver is not the vault is refused, at any share", () => {
    for (const pct of [0, 37, 100]) {
      expect(verifyConfigState(stateFor(200, pct, { feeClaimer: OTHER }), VAULT, 200, undefined, pct).some((m) => /fee claimer/.test(m))).toBe(true);
      expect(verifyConfigState(stateFor(200, pct, { leftoverReceiver: OTHER }), VAULT, 200, undefined, pct).some((m) => /leftover receiver/.test(m))).toBe(true);
    }
  });
  test("a custom config is not accepted as a menu tier, and a menu config is not accepted as a custom share", () => {
    expect(verifyConfigState(stateFor(200, 37), VAULT, 200).length).toBeGreaterThan(0); // 37 is not the tier's 50
    expect(verifyConfigState(stateFor(200, 50), VAULT, 200, undefined, 37).length).toBeGreaterThan(0);
  });
  test("a different fee rate than the one asked for is refused", () => {
    expect(verifyConfigState(stateFor(400, 37), VAULT, 200, undefined, 37).length).toBeGreaterThan(0);
  });
  test("a different curve or quote mint is refused at any share", () => {
    expect(verifyConfigState(stateFor(200, 37, { quoteMint: OTHER }), VAULT, 200, undefined, 37).some((m) => /quote mint/.test(m))).toBe(true);
    expect(verifyConfigState(stateFor(200, 37, { sqrtStartPrice: new BN(1) }), VAULT, 200, undefined, 37).some((m) => /sqrt start price/.test(m))).toBe(true);
  });
});

describe("typed creator share: conservation (nothing lost, nothing made up)", () => {
  test("creator + vault + Meteora = the whole fee, for every tier, share and amount", () => {
    const amounts = [0n, 1n, 2n, 99n, 100_000_000n, 123_456_789n, 87_403_526n, 10n ** 15n];
    for (const bps of TIER_MENU_BPS) for (let pct = 0; pct <= 100; pct++) for (const a of amounts) {
      const s = splitSwapFee(a, feeNumeratorOf(bps), pct);
      expect(s.creator + s.partner + s.meteora).toBe(s.fee);
      const t = tradeSplit(a, bps, undefined, pct);
      expect(t.holders + t.team).toBe(t.partner); // the vault's part is fully divided
      expect(t.holders >= 0n && t.team >= 0n && t.partner >= 0n).toBe(true);
    }
  });
  test("holders keep the 25% floor up to 68.75% creator share; above it holders get what is left and the team nothing; at 100% both are zero", () => {
    for (let pct = 0; pct <= 100; pct++) {
      const sh = tierShares(200, undefined, pct);
      expect(sh.meteoraBps + sh.creatorBps + sh.holdersBps + sh.teamBps).toBe(10_000);
      expect(sh.holdersBps).toBeGreaterThanOrEqual(0);
      expect(sh.teamBps).toBeGreaterThanOrEqual(0);
      if (pct <= 68) expect(Math.abs(sh.holdersBps - 2500)).toBeLessThanOrEqual(1);
      else expect(sh.teamBps).toBe(0);
    }
    const all = tierShares(200, undefined, 100);
    expect([all.creatorBps, all.holdersBps, all.teamBps, all.claimedBps]).toEqual([8000, 0, 0, 0]);
  });
});
