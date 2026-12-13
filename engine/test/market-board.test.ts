// The Market check board: one row per coin, honest about gaps. Rows come from the same view the coin page uses.
import { beforeEach, describe, expect, test } from "bun:test";
import { buildMarket, clearMarketCache, marketOf, MarketUnavailable } from "../src/market/coingecko";
import { marketBoard, rowOf, type BoardCoin } from "../src/market/board";

const PAD = "DTTjGdeW1GFK3cvMngcHhUPimUoHbDospeb9MW7FMKki";
const pool = (addr: string, dex: string, usd: string, liq: string, vol = "0", buys = 0, sells = 0) => ({
  id: `solana_${addr}`, relationships: { dex: { data: { id: dex } } },
  attributes: { address: addr, name: "X / ZEC", base_token_price_usd: usd, quote_token_price_usd: "779.64", reserve_in_usd: liq, volume_usd: { h24: vol }, transactions: { h24: { buys, sells, unique_traders: 3 } } },
});
const coin = (n: number): BoardCoin => ({ mint: `M${n}`, symbol: `C${n}`, name: `Coin ${n}`, imageUrl: null, poolId: PAD, ownPriceZats: 1.9 });
const now = new Date("2026-12-13T12:00:00Z");

describe("rowOf", () => {
  test("pad pool on CoinGecko: the row carries that pool's numbers and the gap to the pad's own price", () => {
    const v = buildMarket([pool(PAD, "meteora-damm-v2", "0.0000145", "10030", "1318", 14, 8), pool("OTHER1", "orca", "0.0001", "50")], PAD, 1.9, 779.64, now);
    expect(rowOf(coin(1), v)).toMatchObject({ status: "ok", dex: "meteora-damm-v2", liquidityUsd: 10030, volume24hUsd: 1318, trades24h: 22, otherPools: 1 });
    expect(rowOf(coin(1), v).ownGapBps).not.toBeNull();
  });
  test("only look-alike pools: other_pools_only, with no price borrowed from them", () => {
    const r = rowOf(coin(2), buildMarket([pool("OTHER1", "orca", "0.0001", "50")], PAD, 1.9, 779.64, now));
    expect(r).toMatchObject({ status: "other_pools_only", priceUsd: null, liquidityUsd: null, otherPools: 1 });
  });
  test("CoinGecko lists nothing: no_pool", () => {
    expect(rowOf(coin(3), buildMarket([], PAD, 1.9, null, now)).status).toBe("no_pool");
  });
});

describe("marketBoard", () => {
  test("keeps the coin order, marks a failed read unavailable (not zero) and never runs more than 4 reads at once", async () => {
    let live = 0, peak = 0;
    const coins = Array.from({ length: 12 }, (_, i) => coin(i));
    const rows = await marketBoard(coins, async (c) => {
      live++; peak = Math.max(peak, live);
      await new Promise((r) => setTimeout(r, 5));
      live--;
      if (c.mint === "M5") throw new MarketUnavailable("hourly coingecko call budget used up");
      return buildMarket([pool(PAD, "meteora-damm-v2", "0.00001", "1000")], PAD, 1.9, 779.64, now);
    });
    expect(rows.map((r) => r.mint)).toEqual(coins.map((c) => c.mint));
    expect(rows[5]).toMatchObject({ status: "unavailable", liquidityUsd: null, priceUsd: null });
    expect(rows.filter((r) => r.status === "ok").length).toBe(11);
    expect(peak).toBeLessThanOrEqual(4);
  });
  test("an empty coin list is an empty board", async () => { expect(await marketBoard([], async () => { throw new Error("unreachable"); })).toEqual([]); });
});

describe("the board's longer cache", () => {
  beforeEach(() => clearMarketCache());
  test("a read 6 minutes old is reused with keepMs 15 minutes and refetched with the default 5", async () => {
    let calls = 0;
    const fetchFn = async () => { calls++; return { ok: true, status: 200, json: async () => ({ data: [pool(PAD, "meteora-damm-v2", "0.00001", "1000")] }) }; };
    let t = Date.parse("2026-12-13T12:00:00Z");
    const read = (keepMs?: number) => marketOf("MBOARD", PAD, 1.9, { key: "k", fetchFn, now: () => t, keepMs });
    await read(15 * 60_000);
    t += 6 * 60_000;
    await read(15 * 60_000);
    expect(calls).toBe(1);
    await read();
    expect(calls).toBe(2);
  });
});
