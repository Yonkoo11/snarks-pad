// TrueChart row. The fixture is the real answer for SNARKS read from truechartdex.com on 2026-12-10.
import { beforeEach, describe, expect, test } from "bun:test";
import { buildTrueChart, clearTrueChartCache, trueChartOf, TrueChartUnavailable } from "../src/market/truechart";
import fixture from "./fixtures/truechart-snarks.json";

const MINT = "ABnpAh5jdjD78iAuzsSgT6y57m3hUKpxEKBeeYaddNvJ";
const BASE = "https://truechartdex.com";
const ok = (body: unknown) => async () => ({ ok: true, status: 200, json: async () => body });

beforeEach(() => clearTrueChartCache());

describe("buildTrueChart", () => {
  test("the real SNARKS answer: no authorities set, 516 holders, a 0.5 SOL buy moves the price 2.53%", () => {
    const v = buildTrueChart(fixture, MINT, BASE, new Date("2026-12-10T15:00:00Z"));
    expect(v.mintAuthoritySet).toBe(false);
    expect(v.freezeAuthoritySet).toBe(false);
    expect(v.holders).toBe(516);
    expect(v.top10Pct).toBeCloseTo(28.17, 2);
    expect(v.buyImpact).toEqual({ sol: 0.5, pct: 2.53 });
    expect(v.holdersCoinGecko).toBe(516);
    expect(v.url).toBe(`${BASE}/coin/${MINT}`);
  });
  test('"Clear" is shown as "No flags", never as a safety word', () => {
    expect(buildTrueChart(fixture, MINT, BASE, new Date()).verdict).toBe("No flags");
  });
  test("Risky and Thin pass through with the reason", () => {
    const risky = buildTrueChart({ ...fixture, verdict: "Risky", why: "authority still set" }, MINT, BASE, new Date());
    expect(risky.verdict).toBe("Risky"); expect(risky.why).toBe("authority still set");
    expect(buildTrueChart({ ...fixture, verdict: "Thin" }, MINT, BASE, new Date()).verdict).toBe("Thin");
  });
  test("an authority that is set reads as set", () => {
    const f = { ...fixture, detail: { ...fixture.detail, authorities: { ...fixture.detail.authorities, mint_authority: "Abc" } } };
    expect(buildTrueChart(f, MINT, BASE, new Date()).mintAuthoritySet).toBe(true);
  });
  test("a missing field is null, not zero", () => {
    const v = buildTrueChart({ verdict: "Thin", detail: {} }, MINT, BASE, new Date());
    expect(v.holders).toBeNull(); expect(v.top10Pct).toBeNull(); expect(v.buyImpact).toBeNull(); expect(v.mintAuthoritySet).toBeNull();
  });
  test("an answer with no known verdict is refused", () => {
    expect(() => buildTrueChart({ verdict: "Maybe" }, MINT, BASE, new Date())).toThrow(TrueChartUnavailable);
    expect(() => buildTrueChart("<html>", MINT, BASE, new Date())).toThrow(TrueChartUnavailable);
  });
});

describe("trueChartOf", () => {
  test("one call per coin inside the cache window", async () => {
    let calls = 0; let t = 1_000_000;
    const f = async () => { calls++; return { ok: true, status: 200, json: async () => fixture }; };
    await trueChartOf(MINT, { fetchFn: f, now: () => t }); t += 60_000;
    await trueChartOf(MINT, { fetchFn: f, now: () => t });
    expect(calls).toBe(1);
  });
  test("a non-200 is unavailable and is not asked again for a minute", async () => {
    let calls = 0; let t = 1_000_000;
    const f = async () => { calls++; return { ok: false, status: 502, json: async () => ({}) }; };
    await expect(trueChartOf(MINT, { fetchFn: f, now: () => t })).rejects.toBeInstanceOf(TrueChartUnavailable);
    t += 10_000;
    await expect(trueChartOf(MINT, { fetchFn: f, now: () => t })).rejects.toBeInstanceOf(TrueChartUnavailable);
    expect(calls).toBe(1);
    t += 61_000;
    await expect(trueChartOf(MINT, { fetchFn: f, now: () => t })).rejects.toBeInstanceOf(TrueChartUnavailable);
    expect(calls).toBe(2);
  });
  test("a network error is unavailable, not a crash", async () => {
    const f = async () => { throw new Error("boom"); };
    await expect(trueChartOf(MINT, { fetchFn: f })).rejects.toBeInstanceOf(TrueChartUnavailable);
  });
  test("the mint is URL-encoded into the path", async () => {
    let url = "";
    await trueChartOf(MINT, { base: "http://x.test/", fetchFn: async (u) => { url = u; return ok(fixture)(); } });
    expect(url).toBe(`http://x.test/api/check/${MINT}`);
  });
});
