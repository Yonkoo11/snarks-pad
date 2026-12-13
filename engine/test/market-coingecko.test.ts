// CoinGecko market check. The fixture holds the real numbers CoinGecko returned for SNARKS on 2026-12-10
// (pad pool DTTjGdeW..., plus three look-alike SNARKS/SOL pools and one empty pool).
import { beforeEach, describe, expect, test } from "bun:test";
import { buildMarket, clearMarketCache, marketOf, MarketUnavailable } from "../src/market/coingecko";

const MINT = "ABnpAh5jdjD78iAuzsSgT6y57m3hUKpxEKBeeYaddNvJ";
const PAD = "DTTjGdeW1GFK3cvMngcHhUPimUoHbDospeb9MW7FMKki";
const pool = (addr: string, dex: string, name: string, usd: string, liq: string, vol: string, buys: number, sells: number, quote = "779.64") => ({
  id: `solana_${addr}`, relationships: { dex: { data: { id: dex } } },
  attributes: { address: addr, name, base_token_price_usd: usd, quote_token_price_usd: quote, reserve_in_usd: liq, volume_usd: { h24: vol }, transactions: { h24: { buys, sells, unique_traders: buys + sells ? 16 : null } } },
});
const RAW = [
  pool(PAD, "meteora-damm-v2", "SNARKS / ZEC", "0.00001457179603", "10030.7828", "1318.24", 14, 8),
  pool("AqxBjoB9aaaa", "hadron", "SNARKS / SOL", "0.0001816370034", "667.0924", "0.0", 0, 0),
  pool("27bXhYgiaaaa", "orca", "SNARKS / SOL", "0.00009347913244", "46.658", "0.0", 0, 0),
  pool("5yEdquR7aaaa", "meteora-damm-v2", "SNARKS / USDC", "0.00001479509042", "0.0000189992368863172", "0.0", 0, 0),
];

describe("buildMarket", () => {
  test("pad pool price in zats agrees with the pad's own read within 2% (measured 1.869 vs 1.894 on 2026-12-10)", () => {
    const m = buildMarket(RAW, PAD, 1.894, 779.64, new Date("2026-12-10T10:00:00Z"));
    expect(m.pad!.priceZats!).toBeCloseTo(1.869, 2);
    expect(Math.abs(m.pad!.ownGapBps!)).toBeLessThan(200);
    expect(m.pad!.trades24h).toBe(22);
    expect(m.attribution).toBe("Data by Coingecko API");
  });
  test("look-alike pools carry their price gap against the pad pool; empty pools are counted, not listed", () => {
    const m = buildMarket(RAW, PAD, 1.894, 779.64, new Date());
    expect(m.others.map((p) => p.dex)).toEqual(["hadron", "orca"]);
    expect(m.others[0]!.gapBps).toBeGreaterThan(110_000); // about 12.5x the pad pool
    expect(m.emptyPools).toBe(1);
  });
  test("no pad pool in the answer gives pad null and no gaps, never a made-up comparison", () => {
    const m = buildMarket(RAW.slice(1), PAD, 1.894, 779.64, new Date());
    expect(m.pad).toBeNull();
    expect(m.others.every((p) => p.gapBps === null)).toBe(true);
  });
  test("hostile fields (NaN, missing attributes) do not throw", () => {
    const m = buildMarket([{ id: "solana_X", attributes: { base_token_price_usd: "NaN", reserve_in_usd: null } }, {}] as never, PAD, null, null, new Date());
    expect(m.others.length).toBe(0);
  });
});

describe("marketOf", () => {
  beforeEach(clearMarketCache);
  const ok = (calls: { n: number }) => async () => { calls.n++; return { ok: true, status: 200, json: async () => ({ data: RAW }) }; };
  test("one upstream call per coin per 5 minutes, then a fresh one (was 1 minute until 2026-12-10, changed for the shared 500k monthly key)", async () => {
    const calls = { n: 0 }; let t = 1_000;
    const o = { key: "k", fetchFn: ok(calls), now: () => t };
    await marketOf(MINT, PAD, 1.894, o); await marketOf(MINT, PAD, 1.894, o);
    expect(calls.n).toBe(1);
    t += 61_000; await marketOf(MINT, PAD, 1.894, o);
    expect(calls.n).toBe(1);
    t += 5 * 60_000; await marketOf(MINT, PAD, 1.894, o);
    expect(calls.n).toBe(2);
  });
  test("a read made before the pad loaded its own price does not hide the gap for the next 5 minutes (found live 2026-12-13 right after a restart)", async () => {
    const calls = { n: 0 }; const t = 1_000;
    const o = { key: "k", fetchFn: ok(calls), now: () => t };
    const cold = await marketOf(MINT, PAD, null, o);
    expect(cold.pad!.ownGapBps).toBeNull();
    const warm = await marketOf(MINT, PAD, 1.894, o);
    expect(calls.n).toBe(1);
    expect(warm.pad!.ownPriceZats).toBe(1.894);
    expect(warm.pad!.ownGapBps).not.toBeNull();
  });
  test("no key: refuses without calling out", async () => {
    await expect(marketOf(MINT, PAD, null, { key: undefined })).rejects.toBeInstanceOf(MarketUnavailable);
  });
  test("an upstream error is surfaced, then not asked again for 30 seconds, then asked again", async () => {
    let n = 0, t = 1_000;
    const bad = async () => { n++; return { ok: false, status: 429, json: async () => ({}) }; };
    const o = { key: "k", fetchFn: bad, now: () => t };
    await expect(marketOf(MINT, PAD, null, o)).rejects.toBeInstanceOf(MarketUnavailable);
    await expect(marketOf(MINT, PAD, null, o)).rejects.toBeInstanceOf(MarketUnavailable);
    expect(n).toBe(1);
    t += 31_000;
    await expect(marketOf(MINT, PAD, null, o)).rejects.toBeInstanceOf(MarketUnavailable);
    expect(n).toBe(2);
  });
  test("every call carries a timeout signal", async () => {
    let signal: AbortSignal | undefined;
    await marketOf(MINT, PAD, null, { key: "k", fetchFn: async (_u, i) => { signal = i.signal; return { ok: true, status: 200, json: async () => ({ data: [] }) }; } });
    expect(signal).toBeInstanceOf(AbortSignal);
  });
  test("the key goes in a header, never in the URL", async () => {
    let seen = { url: "", h: {} as Record<string, string> };
    await marketOf(MINT, PAD, null, { key: "SECRET", fetchFn: async (u, i) => { seen = { url: u, h: i.headers }; return { ok: true, status: 200, json: async () => ({ data: [] }) }; } });
    expect(seen.url).not.toContain("SECRET");
    expect(seen.h["x-cg-pro-api-key"]).toBe("SECRET");
  });
});

describe("a coin CoinGecko does not index", () => {
  beforeEach(() => clearMarketCache());
  test("404 is an answer with no pools, not an outage", async () => {
    const v = await marketOf(MINT, PAD, null, { key: "k", fetchFn: async () => ({ ok: false, status: 404, json: async () => ({ errors: [{ status: "404" }] }) }) });
    expect(v.pad).toBeNull();
    expect(v.others).toEqual([]);
  });
  test("a 500 is still an outage", async () => {
    await expect(marketOf(MINT, PAD, null, { key: "k", fetchFn: async () => ({ ok: false, status: 500, json: async () => ({}) }) })).rejects.toBeInstanceOf(MarketUnavailable);
  });
});

describe("call budget", () => {
  beforeEach(() => clearMarketCache());
  test("the pad never makes more than 250 CoinGecko calls in an hour, then the card hides until the hour passes", async () => {
    let calls = 0; let t = 5_000_000;
    const f = async () => { calls++; return { ok: true, status: 200, json: async () => ({ data: [] }) }; };
    for (let i = 0; i < 250; i++) await marketOf(`mint${i}`, null, null, { key: "k", fetchFn: f, now: () => t });
    expect(calls).toBe(250);
    await expect(marketOf("mintX", null, null, { key: "k", fetchFn: f, now: () => t })).rejects.toBeInstanceOf(MarketUnavailable);
    expect(calls).toBe(250);
    t += 3_600_001;
    await marketOf("mintX2", null, null, { key: "k", fetchFn: f, now: () => t });
    expect(calls).toBe(251);
  });
  test("a coin asked about again inside 5 minutes costs no call", async () => {
    let calls = 0; let t = 5_000_000;
    const f = async () => { calls++; return { ok: true, status: 200, json: async () => ({ data: [] }) }; };
    await marketOf("m", null, null, { key: "k", fetchFn: f, now: () => t }); t += 4 * 60_000;
    await marketOf("m", null, null, { key: "k", fetchFn: f, now: () => t });
    expect(calls).toBe(1);
  });
});
