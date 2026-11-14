// Audit O-1: the snapshot is not one predictable moment. N samples at random times inside the epoch window,
// one more at claim time. Since owner policy 2026-10-14 a holder's weight is the claim-time read alone; the samples gate the claim.
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair } from "@solana/web3.js";
import { config } from "../src/config";
import * as db from "../src/db";
import { claimRemainingCoins, type ClaimDeps } from "../src/epoch/engine";
import { validatorUp } from "./helpers/validator-up";
import { drawSnapshotTimes, ensurePlan, minimumBalanceHolders, rewardWeights, takeDueSamples, takeSamplesNow } from "../src/epoch/snapshots";

const w = () => Keypair.generate().publicKey.toBase58();
const holder = (wallet: string, balance: bigint) => ({ wallet, balance });

describe("drawSnapshotTimes", () => {
  const DAY = 24 * 3_600_000;
  test("one instant inside each of N equal slices, ascending, from the injected generator", () => {
    const calls: [number, number][] = [];
    const rand = (min: number, max: number) => {
      calls.push([min, max]);
      return max - 1; // the last millisecond of every slice
    };
    const t = drawSnapshotTimes(1_000, 1_000 + 6 * DAY, 6, rand);
    expect(t).toEqual([0, 1, 2, 3, 4, 5].map((i) => 1_000 + i * DAY + DAY - 1));
    expect(calls).toEqual(Array.from({ length: 6 }, () => [0, DAY]));
  });

  test("with the real generator every draw stays in its slice, and two draws differ", () => {
    const start = Date.now();
    const a = drawSnapshotTimes(start, start + 2 * DAY, 6);
    const b = drawSnapshotTimes(start, start + 2 * DAY, 6);
    for (const draw of [a, b]) {
      draw.forEach((t, i) => {
        expect(t).toBeGreaterThanOrEqual(start + (i * 2 * DAY) / 6 - 1);
        expect(t).toBeLessThan(start + ((i + 1) * 2 * DAY) / 6);
      });
    }
    expect(a).not.toEqual(b); // 6 draws among 2.9e7 values each: equal only if the generator is constant
  });

  test("the generator is the OS CSPRNG, never Math.random", () => {
    const src = readFileSync(join(config.paths.engineRoot, "src", "epoch", "snapshots.ts"), "utf8");
    expect(src).toContain('import { randomInt } from "node:crypto"');
    expect(src).not.toMatch(/Math\.random/);
  });

  test("a window too small for the count is refused", () => {
    expect(() => drawSnapshotTimes(0, 3, 6)).toThrow(/cannot place/);
  });
});

describe("minimumBalanceHolders", () => {
  const [a, b, c] = [w(), w(), w()];
  test("the least balance across every sample", () => {
    const out = minimumBalanceHolders([[holder(a, 100n), holder(b, 50n)], [holder(a, 80n), holder(b, 70n)], [holder(a, 120n), holder(b, 60n)]]);
    expect(new Map(out.map((h) => [h.wallet, h.balance]))).toEqual(new Map([[a, 80n], [b, 50n]]));
  });
  test("a wallet missing from any sample weighs nothing", () => {
    const out = minimumBalanceHolders([[holder(a, 100n)], [holder(a, 100n), holder(c, 999n)], [holder(a, 100n)]]);
    expect(out.map((h) => h.wallet)).toEqual([a]);
  });
  test("owners excluded now are dropped even if the samples kept them", () => {
    expect(minimumBalanceHolders([[holder(a, 5n), holder(b, 5n)]], new Set([b])).map((h) => h.wallet)).toEqual([a]);
  });
  test("no samples, no holders", () => {
    expect(minimumBalanceHolders([])).toEqual([]);
  });
});

// Owner policy 2026-10-14: the weight is the balance at claim (payout) time alone; the samples only gate the claim.
describe("rewardWeights", () => {
  const [a, b, c] = [w(), w(), w()];
  test("a buyer who holds at the payout is paid in full on what it holds then", () => {
    expect(rewardWeights([holder(a, 5_000n), holder(b, 200n)])).toEqual([holder(a, 5_000n), holder(b, 200n)]);
  });
  test("a wallet that sold before the payout is not paid, an excluded owner is not paid", () => {
    expect(rewardWeights([holder(a, 0n), holder(c, 7n)], new Set([c]))).toEqual([]);
  });
});

describe.if(await validatorUp())("a sniper that buys before the claim-time sample and sells after it earns ~0 (the claim step reads the chain: live validator)", () => {
  const original = config.epoch.snapshots.minWindowSamples;
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    (config.epoch.snapshots as { minWindowSamples: number }).minWindowSamples = original;
    // Runs even when a test fails, so no 2090-dated epoch is left behind for other test files.
    while (cleanups.length) cleanups.pop()!();
  });

  /** A launched coin with `samples` window samples (taken in the open window of a far-future epoch) and a claim of `claimed`. */
  function setup(opts: { samples: [string, bigint][][]; now: [string, bigint][]; claimed: bigint }) {
    const mint = w();
    const epochAt = "2090-01-10T00:00:00.000Z";
    const row: db.CoinRow = { mint, name: "S", symbol: "S", imageUrl: "", description: "", creator: w(), createdAt: new Date().toISOString(), feeBps: 100, poolId: w(), mintDecimals: 6, status: "launched", configId: null };
    db.upsertCoin(row);
    opts.samples.forEach((s, i) => db.insertHolderSample(mint, new Date(Date.parse(epochAt) - (opts.samples.length - i) * 3_600_000).toISOString(), s.map(([x, y]) => holder(x, y))));
    const epochId = `epoch-sample-${crypto.randomUUID()}`;
    db.upsertEpoch({ id: epochId, at: epochAt, coinMints: "[]", harvestedZats: "0", feeZats: "0", status: "harvesting", swapProvider: null, swapRef: null, swapState: "none", swapAmountOutZats: null, zcashTxids: "[]" });
    const claimedCoins: string[] = [];
    const deps: ClaimDeps = {
      claimCoin: async (_e, coin) => {
        if (coin.mint !== mint) return 0n;
        claimedCoins.push(coin.mint);
        return opts.claimed;
      },
      currentHolders: async () => opts.now.map(([x, y]) => holder(x, y)),
    };
    const run = async () => {
      await claimRemainingCoins(epochId, deps);
      return db.combineEpochCoinShares(epochId);
    };
    const cleanup = () => {
      db.deleteDraftEpoch(epochId);
      // A run that finishes leaves the epoch 'ok', which deleteDraftEpoch keeps. Its 2090 date sorts first in listEpochs,
      // so every later test file's runEpoch would pick it up. Remove the row outright.
      db.getDb().query("DELETE FROM epochs WHERE id = ?").run(epochId);
      db.upsertCoin({ ...row, status: "pending" }); // later test files must not see a launched coin that has no pool
    };
    cleanups.push(cleanup);
    return { mint, epochId, run, claimedCoins, cleanup };
  }

  // Owner policy 2026-10-31: the team keeps 68.75% of each claim, so holders split 31.25% of `claimed`.
  // Owner policy 2026-10-14 (f89a5b7): the weight is the balance at claim time alone; the samples only gate the claim.
  // So a wallet that holds at the claim is paid by its balance then. The old "sniper earns 0" expectation predates that.
  test("a holder that bought only before the claim is paid on its claim-time balance (samples gate, they do not weigh)", async () => {
    const honest = w();
    const sniper = w();
    const s = setup({
      samples: [[[honest, 100n]], [[honest, 100n]], [[honest, 100n]]],
      now: [[honest, 100n], [sniper, 1_000_000n]], // ten thousand times the honest balance, bought just now
      claimed: 1_000_000n,
    });
    (config.epoch.snapshots as { minWindowSamples: number }).minWindowSamples = 3;
    const shares = await s.run();
    // 1,000,000 claimed: team 687,500, holders 312,500, split 100 : 1,000,000 by claim-time balance
    expect(shares.get(honest)).toBe(31n);
    expect(shares.get(sniper)).toBe(312_469n);
    expect((shares.get(honest) ?? 0n) + (shares.get(sniper) ?? 0n)).toBe(312_500n);
    s.cleanup();
  });

  test("a wallet present for only some samples is still paid on its claim-time balance; a partial seller on what it kept", async () => {
    const honest = w();
    const sniper = w();
    const seller = w();
    const s = setup({
      samples: [
        [[honest, 100n], [seller, 100n]],
        [[honest, 100n], [seller, 100n], [sniper, 1_000_000n]],
        [[honest, 100n], [seller, 40n], [sniper, 1_000_000n]],
      ],
      now: [[honest, 100n], [seller, 40n], [sniper, 1_000_000n]],
      claimed: 1_400n,
    });
    (config.epoch.snapshots as { minWindowSamples: number }).minWindowSamples = 3;
    const shares = await s.run();
    // 1,400 claimed: team 962.5, holders 437.5, split 100 : 40 : 1,000,000 by claim-time balance
    const total = [honest, seller, sniper].reduce((a, x) => a + (shares.get(x) ?? 0n), 0n);
    expect(total).toBe(437n + 1n); // 438 after rounding, measured
    expect(shares.get(sniper)! > 430n).toBe(true);
    expect((shares.get(honest) ?? 0n) <= 1n).toBe(true);
    s.cleanup();
  });

  test("too few samples in the window: the coin is not claimed at all (nothing is left in the keeper unexplained)", async () => {
    const honest = w();
    const s = setup({ samples: [[[honest, 100n]], [[honest, 100n]]], now: [[honest, 100n]], claimed: 500n });
    (config.epoch.snapshots as { minWindowSamples: number }).minWindowSamples = 3;
    expect((await s.run()).size).toBe(0);
    expect(s.claimedCoins).toEqual([]);
    expect(db.listEpochCoinHarvests(s.epochId).some((h) => h.mint === s.mint)).toBe(false); // left for a later run, not recorded as done
    s.cleanup();
  });

  test("with the local default (no samples required) the claim-time sample alone decides, as before", async () => {
    const honest = w();
    const s = setup({ samples: [], now: [[honest, 100n]], claimed: 500n });
    (config.epoch.snapshots as { minWindowSamples: number }).minWindowSamples = 0;
    expect((await s.run()).get(honest)).toBe(157n); // 500 claimed: team 343 (68.75% floored), holders 157
    s.cleanup();
  });
});

describe("the sample gate by mode", () => {
  const minSamples = (mode: string) =>
    Bun.spawnSync(["bun", "-e", 'import { config } from "./src/config"; console.log(config.epoch.snapshots.minWindowSamples)'], {
      cwd: config.paths.engineRoot,
      env: { PATH: process.env.PATH!, HOME: process.env.HOME!, PAD_MODE: mode, PAD_DB_FILE: "/dev/null" },
    }).stdout.toString().trim();

  test("mainnet requires 3 samples by default; local and devnet (test money, judge flow) require none", () => {
    expect(minSamples("mainnet")).toBe("3");
    expect(minSamples("devnet")).toBe("0");
    expect(minSamples("local")).toBe("0");
  });
});

describe("the plan and the due samples", () => {
  test("a plan is kept for the same window and redrawn for a new one", () => {
    const start = Date.now();
    const p1 = ensurePlan(start, start + 48 * 3_600_000, 6);
    const p2 = ensurePlan(start, start + 48 * 3_600_000, 6);
    expect(p2.times).toEqual(p1.times);
    const p3 = ensurePlan(start + 48 * 3_600_000, start + 96 * 3_600_000, 6);
    expect(p3.times).not.toEqual(p1.times);
  });

  test("samples due at once are one stored observation, and consumed only once", async () => {
    const mint = w();
    const row: db.CoinRow = { mint, name: "P", symbol: "P", imageUrl: "", description: "", creator: w(), createdAt: new Date().toISOString(), feeBps: 100, poolId: w(), mintDecimals: 6, status: "launched", configId: null };
    db.upsertCoin(row);
    const start = Date.parse("2091-01-01T00:00:00Z");
    const plan = ensurePlan(start, start + 6 * 3_600_000, 6, (min) => min); // the first millisecond of every slice
    const reader = async () => [holder(w(), 1n)];
    const now = start + 4 * 3_600_000 + 1; // slices 0..4 are due
    expect(await takeDueSamples(now, plan, reader)).toBe(5);
    const stored = db.listHolderSamples(mint, "2090-12-31T00:00:00Z", "2091-01-02T00:00:00Z");
    expect(stored.length).toBe(1);
    expect(await takeDueSamples(now, { ...plan, taken: 5 }, reader)).toBe(0);
    expect(await takeSamplesNow(now + 1, reader)).toBeGreaterThanOrEqual(1);
    db.upsertCoin({ ...row, status: "pending" });
  });
});
