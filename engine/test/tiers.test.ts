// The creator-fee tier menu: the reviewed spec of every tier, and who gets what from one trade on each, with the
// program's exact rounding (src/dbc/tiers.ts quotes the source lines). The live proof that the CHAIN splits a real
// trade the same way is in test/tiers-live.test.ts.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "../src/config";
import BN from "bn.js";
import { DAMM_V2_MIGRATION_FEE_ADDRESS, getExcludedFeeAmount, splitFees, type PoolFeesConfig } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { DEFAULT_TIER_BPS, REVIEWED_CONFIG, REVIEWED_TIERS, TIER_MENU_BPS, reviewedTier } from "../src/dbc/reviewed";
import { feeNumeratorOf, roundTripCostBps, splitSwapFee, teamShareOfClaimBps, tierShares, tradeSplit } from "../src/dbc/tiers";

/** 100 whole ZEC in zats: "per $100" is per 100 units of the quote asset, the unit the research table uses. */
const HUNDRED = 100n * 100_000_000n;

const EXPECTED_PER_100: Record<number, { fee: bigint; meteora: bigint; creator: bigint; partner: bigint; holders: bigint; team: bigint }> = {
  // zats out of 10,000,000,000
  // new 1% setup (2026-11-01): the creator takes 25% of what is left after Meteora's 20% = 0.20% of the trade. Holders 25.002 of 100 (team share is whole bps: 5833 of the 60 claimed)
  100: { fee: 100_000_000n, meteora: 20_000_000n, creator: 20_000_000n, partner: 60_000_000n, holders: 25_002_000n, team: 34_998_000n },
  200: { fee: 200_000_000n, meteora: 40_000_000n, creator: 80_000_000n, partner: 80_000_000n, holders: 50_000_000n, team: 30_000_000n },
  // creator and vault each take half of what is left after Meteora's 20%, so the vault's share of volume grows with the fee (2026-10-28)
  400: { fee: 400_000_000n, meteora: 80_000_000n, creator: 160_000_000n, partner: 160_000_000n, holders: 100_000_000n, team: 60_000_000n },
  600: { fee: 600_000_000n, meteora: 120_000_000n, creator: 240_000_000n, partner: 240_000_000n, holders: 150_000_000n, team: 90_000_000n },
  1000: { fee: 1_000_000_000n, meteora: 200_000_000n, creator: 400_000_000n, partner: 400_000_000n, holders: 250_000_000n, team: 150_000_000n },
};

describe("the menu", () => {
  test("is exactly 1%, 2%, 4%, 6% and 10%, and tier 1% is SNARKS' config except the creator share (new setup 25, the older one 0)", () => {
    expect([...TIER_MENU_BPS]).toEqual([100, 200, 400, 600, 1000]);
    expect(DEFAULT_TIER_BPS).toBe(100);
    const t = REVIEWED_TIERS[100]!;
    expect([t.bps, t.creatorFeePercentage, t.migrationFeeOption, t.dammMigrationConfig, t.partnerLockedLpPercentage, t.creatorLockedLpPercentage]).toEqual([
      REVIEWED_CONFIG.feeBps, 25, REVIEWED_CONFIG.migrationFeeOption, REVIEWED_CONFIG.dammMigrationConfig, 100, 0,
    ]);
  });

  test("each tier names the DAMM v2 config the SDK's own table lists for its migration fee option (never hand-typed)", () => {
    for (const bps of TIER_MENU_BPS) {
      const t = REVIEWED_TIERS[bps]!;
      expect(DAMM_V2_MIGRATION_FEE_ADDRESS[t.migrationFeeOption]!.toBase58()).toBe(t.dammMigrationConfig);
    }
  });

  test("the graduated pool charges the fee the tier promises; 10% is the only tier that drops, to the 6% pool", () => {
    expect(TIER_MENU_BPS.map((b) => REVIEWED_TIERS[b]!.postGraduationFeeBps)).toEqual([100, 200, 400, 600, 600]);
    expect(REVIEWED_TIERS[1000]!.dammMigrationConfig).toBe(REVIEWED_TIERS[600]!.dammMigrationConfig);
    for (const b of TIER_MENU_BPS.filter((x) => x !== 1000)) expect(REVIEWED_TIERS[b]!.postGraduationFeeBps).toBe(b);
  });

  test("the LP of the graduated pool is the vault's and the creator's, all permanently locked, and mirrors the fee split", () => {
    for (const bps of TIER_MENU_BPS) {
      const t = REVIEWED_TIERS[bps]!;
      expect(t.partnerLockedLpPercentage + t.creatorLockedLpPercentage).toBe(100);
    }
    expect(TIER_MENU_BPS.map((b) => REVIEWED_TIERS[b]!.creatorLockedLpPercentage)).toEqual([0, 50, 50, 50, 50]);
    expect(TIER_MENU_BPS.map((b) => REVIEWED_TIERS[b]!.creatorFeePercentage)).toEqual([25, 50, 50, 50, 50]);
  });

  test("the vault earns the same share of volume after graduation as on the curve (0.40 x the fee; at 10% once it is in the 6% pool)", () => {
    for (const bps of TIER_MENU_BPS.filter((x) => x !== 100)) {
      const t = REVIEWED_TIERS[bps]!;
      const onCurve = (bps * 0.8 * (100 - t.creatorFeePercentage)) / 100; // bps of volume
      const afterGraduation = (t.postGraduationFeeBps * 0.8 * t.partnerLockedLpPercentage) / 100;
      expect(onCurve).toBeCloseTo(bps * 0.4, 6);
      // the 10% tier graduates into the 6% pool: it pays the vault what the 6% tier does (2.4%), not the 4% of its curve
      expect(afterGraduation).toBeCloseTo(bps === 1000 ? 240 : onCurve, 6);
    }
  });

  test("a fee that is not on the menu is not a tier", () => {
    for (const bad of [0, 1, 50, 150, 300, 500, 999, 1001, 10_000, -100, 100.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(reviewedTier(bad)).toBeNull();
    for (const bad of [0, 150, 700]) expect(() => tradeSplit(HUNDRED, bad)).toThrow(/not a reviewed fee tier/);
    expect(reviewedTier(Number("toString" as unknown as number))).toBeNull();
  });
});

describe("the exact split of a $100 trade, Meteora / creator / holders / team", () => {
  test.each(TIER_MENU_BPS.map((b) => [b]))("tier %d bps", (bps) => {
    const s = tradeSplit(HUNDRED, bps);
    const want = EXPECTED_PER_100[bps]!;
    expect({ fee: s.fee, meteora: s.meteora, creator: s.creator, partner: s.partner, holders: s.holders, team: s.team }).toEqual(want);
    // every zat is accounted for
    expect(s.meteora + s.creator + s.holders + s.team).toBe(s.fee);
  });

  test("holders get 25% of the WHOLE fee at every tier: 31.25% of the claim on the 1% tier, 62.5% on the rest", () => {
    for (const bps of TIER_MENU_BPS) {
      const s = tradeSplit(HUNDRED, bps);
      // the 100-ZEC trade's fees divide evenly; the 1% tier's team share is whole bps (5833 of the 60 claimed), so holders get up to 0.01% of the fee more, never less
      expect(s.holders >= s.fee / 4n && s.holders - s.fee / 4n <= s.fee / 10_000n).toBe(true);
      expect(s.meteora + s.creator + s.holders + s.team).toBe(s.fee);
      expect([2500, 2501]).toContain(tierShares(bps).holdersBps);
    }
  });
});

describe("rounding, from the program source", () => {
  test("the fee rounds UP (a 1-zat trade still pays 1 zat), Meteora rounds DOWN, the creator rounds DOWN, the pad gets the remainder", () => {
    // 1 zat at 1%: ceil(0.01) = 1; Meteora floor(0.2) = 0; creator 0; partner 1
    expect(splitSwapFee(1n, feeNumeratorOf(100), 0)).toEqual({ fee: 1n, meteora: 0n, creator: 0n, partner: 1n });
    // 999 zats at 2%: fee ceil(19.98) = 20; Meteora 4; trading 16; creator floor(16 x 50%) = 8; partner 8
    expect(splitSwapFee(999n, feeNumeratorOf(200), 50)).toEqual({ fee: 20n, meteora: 4n, creator: 8n, partner: 8n });
    // 333 zats at 6%: fee ceil(19.98) = 20; Meteora 4; trading 16; creator floor(13.28) = 13; partner 3
    expect(splitSwapFee(333n, feeNumeratorOf(600), 83)).toEqual({ fee: 20n, meteora: 4n, creator: 13n, partner: 3n });
    // 7 zats at 10%: fee ceil(0.7) = 1; Meteora 0; trading 1; creator floor(0.9) = 0; the pad gets the whole zat
    expect(splitSwapFee(7n, feeNumeratorOf(1000), 90)).toEqual({ fee: 1n, meteora: 0n, creator: 0n, partner: 1n });
    // an exact multiple does not round up: 100 zats at 1% is 1, not 2
    expect(splitSwapFee(100n, feeNumeratorOf(100), 0).fee).toBe(1n);
  });

  test("the numerator is bps x 1e5 (1% = 10,000,000 of 1e9, the reviewed cliff fee)", () => {
    expect(feeNumeratorOf(100)).toBe(10_000_000n);
    expect(TIER_MENU_BPS.map((b) => feeNumeratorOf(b))).toEqual([10_000_000n, 20_000_000n, 40_000_000n, 60_000_000n, 100_000_000n]);
  });

  test("the fee and Meteora's part equal the SDK's own getExcludedFeeAmount + splitFees for 2,000 amounts per tier; the five parts always add up", () => {
    let seed = 7;
    const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648);
    const poolFees = {} as PoolFeesConfig;
    for (const bps of TIER_MENU_BPS) {
      const tier = REVIEWED_TIERS[bps]!;
      const numerator = new BN(feeNumeratorOf(bps).toString());
      for (let i = 0; i < 2000; i++) {
        const amount = BigInt(next()) * BigInt(1 + (i % 50_000)) + BigInt(i);
        const mine = splitSwapFee(amount, feeNumeratorOf(bps), tier.creatorFeePercentage);
        const [, tradingFee] = getExcludedFeeAmount(numerator, new BN(amount.toString()));
        const [trading, protocol] = splitFees(poolFees, tradingFee, false);
        expect(mine.fee.toString()).toBe(tradingFee.toString());
        expect(mine.meteora.toString()).toBe(protocol.toString());
        expect(mine.creator + mine.partner).toBe(BigInt(trading.toString()));
        expect(mine.meteora + mine.creator + mine.partner).toBe(mine.fee);
      }
    }
  });

  test("refuses nonsense instead of guessing", () => {
    expect(() => splitSwapFee(-1n, 1n, 0)).toThrow();
    expect(() => splitSwapFee(1n, 1n, 101)).toThrow();
    expect(() => splitSwapFee(1n, 1n, 1.5)).toThrow();
  });
});

describe("shares of the whole fee, for the copy", () => {
  test("Meteora 20% at every tier; creator, holders and team fill the rest; each tier's five numbers add to 100%", () => {
    expect(TIER_MENU_BPS.map((b) => tierShares(b))).toEqual([
      { meteoraBps: 2000, creatorBps: 2000, claimedBps: 6000, holdersBps: 2501, teamBps: 3499 },
      { meteoraBps: 2000, creatorBps: 4000, claimedBps: 4000, holdersBps: 2500, teamBps: 1500 },
      { meteoraBps: 2000, creatorBps: 4000, claimedBps: 4000, holdersBps: 2500, teamBps: 1500 },
      { meteoraBps: 2000, creatorBps: 4000, claimedBps: 4000, holdersBps: 2500, teamBps: 1500 },
      { meteoraBps: 2000, creatorBps: 4000, claimedBps: 4000, holdersBps: 2500, teamBps: 1500 },
    ]);
    for (const b of TIER_MENU_BPS) {
      const s = tierShares(b);
      expect(s.meteoraBps + s.creatorBps + s.holdersBps + s.teamBps).toBe(10_000);
    }
  });

  test("the cost of buying and selling straight back (fee only): about 2%, 4%, 8%, 12% and 19%", () => {
    expect(TIER_MENU_BPS.map((b) => roundTripCostBps(b))).toEqual([199, 396, 784, 1164, 1900]);
  });
});

// The review file is internal and not in the public repo; there the comparison cannot run, so the block is skipped, not weakened.
const REVIEW_FILE = join(config.paths.repoRoot, "audit", "CONFIG-REVIEW-TIERS.md");
describe.if(existsSync(REVIEW_FILE))("dbc/reviewed.ts equals audit/CONFIG-REVIEW-TIERS.md", () => {
  const REVIEW = existsSync(REVIEW_FILE) ? readFileSync(REVIEW_FILE, "utf8") : ""; // bun still runs the block body when skipped
  const row = (label: string): string[] => {
    const line = REVIEW.split("\n").find((l) => l.startsWith(`| ${label}`));
    if (!line) throw new Error(`CONFIG-REVIEW-TIERS.md no longer has the row ${label}`);
    return line.split("|").slice(2, -1).map((c) => c.trim());
  };

  test("the first line is the sharp-edges marker and the review cites the module", () => {
    expect(REVIEW.split("\n")[0]).toBe('<!-- VERIFIED-INVOCATION: Skill(skill="sharp-edges:sharp-edges") on 2026-10-02 -->');
    expect(REVIEW).toContain("engine/src/dbc/reviewed.ts");
  });

  test("the five differing fields, per tier, are the numbers in the module", () => {
    const num = (c: string) => Number(c.replace(/,/g, "").split(" ")[0]);
    expect(row("`cliff_fee_numerator`").map(num)).toEqual(TIER_MENU_BPS.map((b) => Number(feeNumeratorOf(b))));
    expect(row("`creator_trading_fee_percentage`").map(num)).toEqual(TIER_MENU_BPS.map((b) => REVIEWED_TIERS[b]!.creatorFeePercentage));
    expect(row("`partner_permanent_locked_liquidity_percentage`").map(num)).toEqual(TIER_MENU_BPS.map((b) => REVIEWED_TIERS[b]!.partnerLockedLpPercentage));
    expect(row("`creator_permanent_locked_liquidity_percentage`").map(num)).toEqual(TIER_MENU_BPS.map((b) => REVIEWED_TIERS[b]!.creatorLockedLpPercentage));
    const mig = row("`migration_fee_option`");
    TIER_MENU_BPS.forEach((b, i) => {
      expect(mig[i]).toContain(REVIEWED_TIERS[b]!.dammMigrationConfig);
      expect(mig[i]!.startsWith(String(REVIEWED_TIERS[b]!.migrationFeeOption))).toBe(true);
    });
  });

  test("the per-100 table is the tradeSplit output", () => {
    for (const bps of TIER_MENU_BPS) {
      const s = tradeSplit(10_000_000_000n, bps);
      const line = REVIEW.split("\n").find((l) => l.startsWith(`| ${bps / 100}% | ${s.fee.toLocaleString("en-US")} |`));
      expect(line).toBeDefined();
      for (const v of [s.meteora, s.creator, s.partner, s.holders, s.team]) expect(line).toContain(v.toLocaleString("en-US"));
    }
  });
});

describe("teamShareOfClaimBps", () => {
  test("6875 on the 1% tier and 3750 above it, so holders keep 25% of the whole fee; the env ceiling only lowers it", () => {
    expect(teamShareOfClaimBps(100, undefined, 0)).toBe(6875); // a coin on the first 1% setup (creator 0)
    expect(teamShareOfClaimBps(100)).toBe(5833); // a coin on the new 1% setup (creator 25 of the 80 left after Meteora)
    expect(teamShareOfClaimBps(100, undefined, 25)).toBe(5833);
    for (const bps of [200, 400, 600, 1000]) expect(teamShareOfClaimBps(bps)).toBe(3750);
    expect(teamShareOfClaimBps(200, 2000)).toBe(2000);
    expect(teamShareOfClaimBps(200, 9000)).toBe(3750);
  });
});
