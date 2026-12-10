// ZEC dollar price at each payout round. Fixture points are real CoinGecko hourly values for ZEC on 2026-12-01 (measured 2026-12-10).
import { beforeEach, describe, expect, test } from "bun:test";
import { clearZecHistory, priceAtOrBefore, zecUsdByRound, type PricePoint } from "../src/market/zecHistory";
import { epochsCsv, usdOfZats } from "../src/epochsCsv";

const H = 3_600_000, T0 = Date.UTC(2026, 11, 1, 11, 0, 0);
const POINTS: PricePoint[] = [[T0, 848.5066], [T0 + H, 842.4759], [T0 + 2 * H, 853.7483]];
const ok = (points: PricePoint[], calls = { n: 0 }) => async () => { calls.n++; return { ok: true, status: 200, json: async () => ({ prices: points }) }; };

describe("priceAtOrBefore", () => {
  test("takes the last point at or before the time", () => {
    expect(priceAtOrBefore(POINTS, T0 + H + 20 * 60_000)).toBe(842.4759);
    expect(priceAtOrBefore(POINTS, T0)).toBe(848.5066);
  });
  test("no point before the time, or only a stale one, gives null rather than a guess", () => {
    expect(priceAtOrBefore(POINTS, T0 - 1)).toBeNull();
    expect(priceAtOrBefore(POINTS, T0 + 2 * H + 3 * H)).toBeNull(); // 3 hours past the last hourly point
    expect(priceAtOrBefore([[T0, 1]], T0)).toBeNull(); // one point has no spacing to judge by
  });
});

describe("zecUsdByRound", () => {
  beforeEach(clearZecHistory);
  const rounds = [{ id: "a", at: new Date(T0 + H + 5 * 60_000).toISOString() }, { id: "b", at: "2026-01-01T00:00:00.000Z" }];
  test("prices each round, null for one outside the series; one upstream call for both", async () => {
    const calls = { n: 0 };
    const m = await zecUsdByRound(rounds, { key: "k", fetchFn: ok(POINTS, calls) });
    expect(m.get("a")).toBe(842.4759);
    expect(m.get("b")).toBeNull();
    expect(calls.n).toBe(1);
  });
  test("no key or a CoinGecko failure leaves every round null and never throws", async () => {
    expect([...(await zecUsdByRound(rounds, { key: undefined })).values()]).toEqual([null, null]);
    const bad = async () => ({ ok: false, status: 429, json: async () => ({}) });
    expect([...(await zecUsdByRound(rounds, { key: "k", fetchFn: bad })).values()]).toEqual([null, null]);
  });
  test("a failed read is not asked again for two minutes", async () => {
    let n = 0, t = 1_000;
    const bad = async () => { n++; return { ok: false, status: 500, json: async () => ({}) }; };
    const o = { key: "k", fetchFn: bad, now: () => t };
    await zecUsdByRound(rounds, o); await zecUsdByRound(rounds, o);
    expect(n).toBe(1);
    t += 121_000; await zecUsdByRound(rounds, o);
    expect(n).toBe(2);
  });
  test("a malformed answer (no prices, NaN, zero) is dropped", async () => {
    const m = await zecUsdByRound(rounds, { key: "k", fetchFn: ok([[T0, 0], [T0 + H, NaN], [T0 + 2 * H, 5]] as never) });
    expect(m.get("a")).toBeNull();
  });
});

describe("usdOfZats", () => {
  test("0.1 ZEC at $842.4759 is $84.25; unknown price or a non-integer amount gives null", () => {
    expect(usdOfZats("10000000", 842.4759)).toBe("84.25");
    expect(usdOfZats("10000000", null)).toBeNull();
    expect(usdOfZats("1.5", 800)).toBeNull();
  });
  test("a csv without prices leaves the three dollar cells empty", () => {
    expect(epochsCsv([])).toContain("zecUsdAtRound,holdersUsdAtRound,teamUsdAtRound");
  });
});
