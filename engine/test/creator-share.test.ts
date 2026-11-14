// The creator's share is per on-chain setup: the first 1% setup (SNARKS, ZEPE) has 0, the new one 25, every other tier 50.
import { describe, expect, test } from "bun:test";
import { acceptedCreatorPercentages, legacyCreatorPercentage, TIER_MENU_BPS } from "../src/dbc/reviewed";
import { recordedCreatorPercentage } from "../src/dbc/config";
import { coinCreatorPct, listCoinViews } from "../src/dbc/read";
import { Keypair } from "@solana/web3.js";
import * as db from "../src/db";
import { teamShareOfClaimBps, tierShares, tradeSplit } from "../src/dbc/tiers";

describe("creator share per setup", () => {
  test("only the 1% tier accepts two creator shares (0 old, 25 new); the others accept their one", () => {
    expect(acceptedCreatorPercentages(100).sort((a, b) => a - b)).toEqual([0, 25]);
    for (const bps of TIER_MENU_BPS.filter((b) => b !== 100)) expect(acceptedCreatorPercentages(bps)).toEqual([50]);
  });

  test("a row with no recorded share is the old setup: 0 at 1%, the spec elsewhere; a recorded share wins", () => {
    expect(legacyCreatorPercentage(100)).toBe(0);
    expect(legacyCreatorPercentage(200)).toBe(50);
    expect(recordedCreatorPercentage({ feeBps: 100, creatorFeePercentage: null })).toBe(0);
    expect(recordedCreatorPercentage({ feeBps: 100, creatorFeePercentage: 25 })).toBe(25);
    expect(recordedCreatorPercentage({ feeBps: 200, creatorFeePercentage: null })).toBe(50);
  });

  test("a coin with no stored setup is read as the old setup (1% creator 0)", () => {
    expect(coinCreatorPct({ feeBps: 100, configId: null })).toBe(0);
    expect(coinCreatorPct({ feeBps: 200, configId: null })).toBe(50);
  });

  test("a coin that names a config with no recorded row is refused, not split as the older setup", () => {
    expect(() => coinCreatorPct({ feeBps: 100, configId: "NoSuchConfig1111111111111111111111111111111" })).toThrow("not recorded");
  });

  test("every tier and both 1% setups: shares add to the whole fee and holders get at least 25%, at most 0.01% over", () => {
    for (const [bps, pct] of [[100, 0], [100, 25], [200, 50], [400, 50], [600, 50], [1000, 50]] as const) {
      const s = tierShares(bps, undefined, pct);
      expect(s.meteoraBps + s.creatorBps + s.holdersBps + s.teamBps).toBe(10_000);
      expect(s.holdersBps).toBeGreaterThanOrEqual(2500);
      expect(s.holdersBps).toBeLessThanOrEqual(2501);
      const t = tradeSplit(100_000_000n, bps, undefined, pct);
      expect(t.holders * 4n >= t.fee).toBe(true);
    }
  });

  test("team share of the claim: 6875 old 1%, 5833 new 1%, 3750 above", () => {
    expect(teamShareOfClaimBps(100, undefined, 0)).toBe(6875);
    expect(teamShareOfClaimBps(100, undefined, 25)).toBe(5833);
    expect(teamShareOfClaimBps(200)).toBe(3750);
  });

  test("a coin whose config row is missing is refused its split, and is left out of the list instead of failing it", async () => {
    const orphan = Keypair.generate().publicKey.toBase58();
    const configId = Keypair.generate().publicKey.toBase58();
    db.upsertCoin({ mint: orphan, name: "Orphan", symbol: "ORPH", imageUrl: "", description: "", creator: orphan, createdAt: new Date().toISOString(), feeBps: 100, poolId: Keypair.generate().publicKey.toBase58(), mintDecimals: 6, status: "launched", configId });
    expect(() => coinCreatorPct({ feeBps: 100, configId })).toThrow("not recorded");
    const realError = console.error;
    console.error = () => {};
    try {
      const views = await listCoinViews(true);
      expect(views.some((v) => v.mint === orphan)).toBe(false);
    } finally {
      console.error = realError;
      db.getDb().query("DELETE FROM coins WHERE mint = ?").run(orphan);
    }
  });
});
