// Ticker check. The fixture is CoinGecko's real /search answer for SNARKS read on 2026-12-10.
import { beforeEach, describe, expect, test } from "bun:test";
import { buildTickerCheck, clearTickerCache, tickerCheckOf, TickerCheckUnavailable } from "../src/market/tickerCheck";
import fixture from "./fixtures/coingecko-search-snarks.json";

const ok = (body: unknown) => async () => ({ ok: true, status: 200, json: async () => body });
beforeEach(() => clearTickerCache());

describe("buildTickerCheck", () => {
  test("the real answer: one coin already uses SNARKS, with its CoinGecko page", () => {
    const v = buildTickerCheck(fixture, "SNARKS", new Date("2026-12-10T16:00:00Z"));
    expect(v.matches.length).toBe(1);
    expect(v.matches[0]).toMatchObject({ id: "snarks-launchpad", symbol: "SNARKS", url: "https://www.coingecko.com/en/coins/snarks-launchpad" });
  });
  test("only an exact ticker counts, a name that merely contains it does not", () => {
    const raw = { coins: [{ id: "a", name: "Snarks Two", symbol: "SNARKS2" }, { id: "b", name: "B", symbol: "snarks" }] };
    expect(buildTickerCheck(raw, "SNARKS", new Date()).matches.map((m) => m.id)).toEqual(["b"]);
  });
  test("a malformed answer gives no matches, not a crash", () => {
    expect(buildTickerCheck(null, "X", new Date()).matches).toEqual([]);
    expect(buildTickerCheck({ coins: "no" }, "X", new Date()).matches).toEqual([]);
  });
  test("at most 3 matches", () => {
    const coins = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, name: `C${i}`, symbol: "ABC" }));
    expect(buildTickerCheck({ coins }, "ABC", new Date()).matches.length).toBe(3);
  });
});

describe("tickerCheckOf", () => {
  test("no key: unavailable, nothing is called", async () => {
    let calls = 0;
    await expect(tickerCheckOf("ABC", { key: undefined, fetchFn: async () => { calls++; return { ok: true, status: 200, json: async () => ({}) }; } })).rejects.toBeInstanceOf(TickerCheckUnavailable);
    expect(calls).toBe(0);
  });
  test("cached for 10 minutes, asked again after", async () => {
    let calls = 0, t = 1_000_000;
    const f = async () => { calls++; return { ok: true, status: 200, json: async () => fixture }; };
    await tickerCheckOf("SNARKS", { key: "k", fetchFn: f, now: () => t });
    await tickerCheckOf("SNARKS", { key: "k", fetchFn: f, now: () => t + 9 * 60_000 });
    expect(calls).toBe(1);
    await tickerCheckOf("SNARKS", { key: "k", fetchFn: f, now: () => t + 11 * 60_000 });
    expect(calls).toBe(2);
  });
  test("a failed read is not cached and a non-200 is unavailable", async () => {
    const bad = async () => ({ ok: false, status: 429, json: async () => ({}) });
    await expect(tickerCheckOf("ABC", { key: "k", fetchFn: bad })).rejects.toBeInstanceOf(TickerCheckUnavailable);
    const v = await tickerCheckOf("ABC", { key: "k", fetchFn: ok({ coins: [] }) });
    expect(v.matches).toEqual([]);
  });
  test("hourly budget of 60 tickers stops the 61st", async () => {
    const t = 5_000_000;
    for (let i = 0; i < 60; i++) await tickerCheckOf(`T${i}`, { key: "k", fetchFn: ok({ coins: [] }), now: () => t });
    await expect(tickerCheckOf("T99", { key: "k", fetchFn: ok({ coins: [] }), now: () => t })).rejects.toBeInstanceOf(TickerCheckUnavailable);
  });
});
