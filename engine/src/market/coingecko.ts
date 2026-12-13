// An outside check on a coin's market, from CoinGecko's on-chain API (Analyst plan, key in the server env only).
// The pad already reads its own pool price from the chain; this asks an independent indexer the same question and
// shows both, so a gap is visible instead of hidden. It also lists every other pool that trades the same mint:
// anyone can open a SNARKS/SOL pool on any venue, and those pools quote prices that are not the pad's pool.
// Everything here is read only. Shown on screen as "Data by Coingecko API", linked to coingecko.com/en/api (the Long Tail Builder Kit asks for exactly "Data by Coingecko API"; the credit text is the same on every screen).

export const COINGECKO_ATTRIBUTION = "Data by Coingecko API";
const BASE = "https://pro-api.coingecko.com/api/v3";
const KEEP_MS = 5 * 60_000; // one call per coin per 5 minutes, whatever the traffic
// The Analyst key is shared with TrueChart and holds 500k calls a month. 42 coins read once a minute would be about 1.8M, so the cache is 5 minutes
// (worst case about 360k) and this caps what the whole pad may spend in any hour (250 an hour is at most about 180k a month).
const MAX_PER_HOUR = Number(process.env.COINGECKO_MAX_PER_HOUR ?? 250);
const spent: number[] = [];
function takeBudget(nowMs: number): void {
  while (spent.length && nowMs - spent[0]! >= 3_600_000) spent.shift();
  if (spent.length >= MAX_PER_HOUR) throw new MarketUnavailable("hourly coingecko call budget used up");
  spent.push(nowMs);
}
const FAIL_KEEP_MS = 30_000; // a failed read is not asked again for this long
const TIMEOUT_MS = 5_000;
const DUST_USD = 1; // below this a pool holds nothing a trade could use; counted, not listed
const ZATS_PER_ZEC = 1e8;

export type MarketPool = {
  address: string; dex: string; name: string; priceUsd: number | null; liquidityUsd: number;
  volume24hUsd: number; trades24h: number; traders24h: number | null;
  /** price against the pad's pool, in basis points (positive: dearer than the pad's pool); null when there is no pad pool to compare to */
  gapBps: number | null;
};
export type MarketView = {
  asOf: string; attribution: string;
  /** the pad's own pool as CoinGecko sees it; null when CoinGecko does not index it yet */
  pad: (MarketPool & { priceZats: number | null; ownPriceZats: number | null; ownGapBps: number | null }) | null;
  others: MarketPool[]; emptyPools: number;
};

type Fetch = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
type RawPool = { id?: string; attributes?: Record<string, unknown>; relationships?: { dex?: { data?: { id?: string } } } };

const num = (v: unknown): number | null => { const n = typeof v === "string" || typeof v === "number" ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };

export class MarketUnavailable extends Error {}

/** One page of pools for the mint (CoinGecko sorts by liquidity; the first page is the 20 deepest). */
export async function fetchPools(mint: string, key: string, fetchFn: Fetch): Promise<RawPool[]> {
  const r = await fetchFn(`${BASE}/onchain/networks/solana/tokens/${mint}/pools?page=1`, { headers: { "x-cg-pro-api-key": key, accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  // 404 is CoinGecko saying it indexes no pool for this mint (checked 2026-12-10: the same 7 curve-stage coins answer 404 at GeckoTerminal, SNARKS answers 200). That is a real answer, not an outage.
  if (r.status === 404) return [];
  if (!r.ok) throw new MarketUnavailable(`coingecko answered ${r.status}`);
  const body = (await r.json()) as { data?: unknown };
  if (!Array.isArray(body.data)) throw new MarketUnavailable("coingecko answer has no pool list");
  return body.data as RawPool[];
}

function toPool(p: RawPool): MarketPool | null {
  const a = p.attributes ?? {};
  const address = typeof a.address === "string" ? a.address : typeof p.id === "string" ? p.id.replace(/^solana_/, "") : null;
  if (!address) return null;
  const h24 = (a.transactions as { h24?: { buys?: number; sells?: number; unique_traders?: number | null } } | undefined)?.h24;
  return {
    address, dex: p.relationships?.dex?.data?.id ?? "unknown", name: typeof a.name === "string" ? a.name : "",
    priceUsd: num(a.base_token_price_usd), liquidityUsd: num(a.reserve_in_usd) ?? 0,
    volume24hUsd: num((a.volume_usd as { h24?: unknown } | undefined)?.h24) ?? 0,
    trades24h: (h24?.buys ?? 0) + (h24?.sells ?? 0), traders24h: h24?.unique_traders ?? null, gapBps: null,
  };
}

/**
 * Builds the view. `padPool` is the pool address the pad itself records for the coin (the DAMM pool once graduated, else the curve);
 * `ownPriceZats` is the pad's own chain read of the price in zats per whole token. `zecUsd` converts CoinGecko's dollar price to zats.
 */
export function buildMarket(raw: RawPool[], padPool: string | null, ownPriceZats: number | null, zecUsd: number | null, now: Date): MarketView {
  const pools = raw.map(toPool).filter((p): p is MarketPool => p !== null);
  const pad = padPool ? pools.find((p) => p.address === padPool) ?? null : null;
  const padUsd = pad?.priceUsd ?? null;
  for (const p of pools) p.gapBps = padUsd && p.priceUsd ? Math.round(((p.priceUsd - padUsd) / padUsd) * 10_000) : null;
  const priceZats = pad && padUsd && zecUsd ? (padUsd / zecUsd) * ZATS_PER_ZEC : null;
  const ownGapBps = priceZats && ownPriceZats ? Math.round(((priceZats - ownPriceZats) / ownPriceZats) * 10_000) : null;
  const rest = pools.filter((p) => p !== pad);
  return {
    asOf: now.toISOString(), attribution: COINGECKO_ATTRIBUTION,
    pad: pad ? { ...pad, priceZats, ownPriceZats, ownGapBps } : null,
    others: rest.filter((p) => p.liquidityUsd >= DUST_USD).sort((x, y) => y.liquidityUsd - x.liquidityUsd),
    emptyPools: rest.filter((p) => p.liquidityUsd < DUST_USD).length,
  };
}

const kept = new Map<string, { atMs: number; value: Promise<{ raw: RawPool[]; quoteUsd: number | null }> }>();

/** Cached read. `zecUsd` is derived from the pad pool's own quote-token price, so the dollar figure and the zat figure come from one answer. */
export function marketOf(
  mint: string, padPool: string | null, ownPriceZats: number | null,
  opts: { key: string | undefined; fetchFn?: Fetch; now?: () => number; keepMs?: number } = { key: undefined },
): Promise<MarketView> {
  const now = opts.now ?? Date.now;
  if (!opts.key) return Promise.reject(new MarketUnavailable("no coingecko key on this server"));
  const hit = kept.get(mint);
  if (hit && now() - hit.atMs < (opts.keepMs ?? KEEP_MS)) return hit.value.then(({ raw, quoteUsd }) => buildMarket(raw, padPool, ownPriceZats, quoteUsd, new Date(now())));
  const key = opts.key;
  const value = (async () => {
    takeBudget(now());
    const raw = await fetchPools(mint, key, opts.fetchFn ?? (fetch as unknown as Fetch));
    const quoteUsd = num((raw.find((p) => p.id?.endsWith(padPool ?? "\0"))?.attributes ?? {}).quote_token_price_usd);
    return { raw, quoteUsd };
  })();
  kept.set(mint, { atMs: now(), value });
  // a failed read is kept for FAIL_KEEP_MS, then asked again: a down CoinGecko is not called on every page view
  value.catch(() => { const e = kept.get(mint); if (e?.value === value) e.atMs = now() - KEEP_MS + FAIL_KEEP_MS; });
  // only CoinGecko's answer is cached; the pad's own price is applied on every call, so a read made before the pad had
  // loaded its own price (right after a restart) does not hide the gap for the next 5 minutes
  return value.then(({ raw, quoteUsd }) => buildMarket(raw, padPool, ownPriceZats, quoteUsd, new Date(now())));
}

export function clearMarketCache(): void { kept.clear(); spent.length = 0; }
