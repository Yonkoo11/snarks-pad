// The Market check board: one row per launched coin, CoinGecko's read of the coin's pools next to the pad's own price, so a
// judge or a trader sees every coin on one screen instead of opening 42 pages. It never spends more of the shared CoinGecko
// budget than a coin page would: it reads through marketOf with a longer cache (BOARD_KEEP_MS), a few coins at a time, and a
// coin whose read fails (budget used up, CoinGecko down) is shown as "unavailable", never as zero.
import { MarketUnavailable, type MarketView } from "./coingecko";

export const BOARD_KEEP_MS = 15 * 60_000; // 42 coins a quarter hour is 168 calls an hour, under the 250 an hour cap with room for coin pages
const CONCURRENCY = 4;

export type BoardCoin = { mint: string; symbol: string; name: string; imageUrl: string | null; poolId: string | null; ownPriceZats: number | null };
/** ok: the pad's pool is on CoinGecko. other_pools_only: CoinGecko lists pools for the mint but not the pad's. no_pool: CoinGecko lists none. unavailable: the read failed. */
export type BoardStatus = "ok" | "other_pools_only" | "no_pool" | "unavailable";
export type BoardRow = BoardCoin & {
  status: BoardStatus; dex: string | null; priceUsd: number | null; liquidityUsd: number | null; volume24hUsd: number | null;
  trades24h: number | null; traders24h: number | null; ownGapBps: number | null; otherPools: number; asOf: string | null;
};
export type BoardRead = (coin: BoardCoin) => Promise<MarketView>;

const blank = (c: BoardCoin, status: BoardStatus): BoardRow => ({
  ...c, status, dex: null, priceUsd: null, liquidityUsd: null, volume24hUsd: null, trades24h: null, traders24h: null, ownGapBps: null, otherPools: 0, asOf: null,
});

export function rowOf(c: BoardCoin, v: MarketView): BoardRow {
  if (v.pad) {
    const p = v.pad;
    return { ...c, status: "ok", dex: p.dex, priceUsd: p.priceUsd, liquidityUsd: p.liquidityUsd, volume24hUsd: p.volume24hUsd, trades24h: p.trades24h, traders24h: p.traders24h, ownGapBps: p.ownGapBps, otherPools: v.others.length, asOf: v.asOf };
  }
  return { ...blank(c, v.others.length ? "other_pools_only" : "no_pool"), otherPools: v.others.length, asOf: v.asOf };
}

export async function marketBoard(coins: BoardCoin[], read: BoardRead): Promise<BoardRow[]> {
  const rows: BoardRow[] = new Array(coins.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < coins.length; i = next++) {
      const c = coins[i]!;
      try { rows[i] = rowOf(c, await read(c)); }
      catch (e) { if (!(e instanceof MarketUnavailable)) console.error(`[market-board] ${c.mint}: ${(e as Error).message}`); rows[i] = blank(c, "unavailable"); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, coins.length) }, worker));
  return rows;
}
