// Before a launch: which coins does CoinGecko already list under this ticker? A look-alike ticker is how buyers end up in the wrong coin.
// Read only, CoinGecko's /search (same pro key as the market card, same hourly budget idea, a smaller one). The creator is warned, never blocked.
const BASE = "https://pro-api.coingecko.com/api/v3";
const KEEP_MS = 10 * 60_000;
const MAX_PER_HOUR = Number(process.env.COINGECKO_TICKER_MAX_PER_HOUR ?? 60);
const TIMEOUT_MS = 5_000;
const spent: number[] = [];

export type TickerMatch = { id: string; name: string; symbol: string; rank: number | null; url: string };
export type TickerCheck = { asOf: string; symbol: string; matches: TickerMatch[] };
export class TickerCheckUnavailable extends Error {}
type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export function buildTickerCheck(raw: unknown, symbol: string, now: Date): TickerCheck {
  const coins = Array.isArray((raw as { coins?: unknown })?.coins) ? ((raw as { coins: Record<string, unknown>[] }).coins) : [];
  const matches = coins
    .filter((c) => typeof c.symbol === "string" && c.symbol.toUpperCase() === symbol && typeof c.id === "string" && typeof c.name === "string")
    .slice(0, 3)
    .map((c) => ({ id: String(c.id), name: String(c.name), symbol: String(c.symbol).toUpperCase(), rank: typeof c.market_cap_rank === "number" ? c.market_cap_rank : null, url: `https://www.coingecko.com/en/coins/${encodeURIComponent(String(c.id))}` }));
  return { asOf: now.toISOString(), symbol, matches };
}

const kept = new Map<string, { atMs: number; value: Promise<TickerCheck> }>();
export function tickerCheckOf(symbol: string, opts: { key: string | undefined; fetchFn?: Fetch; now?: () => number }): Promise<TickerCheck> {
  const now = opts.now ?? Date.now;
  if (!opts.key) return Promise.reject(new TickerCheckUnavailable("no coingecko key on this server"));
  const hit = kept.get(symbol);
  if (hit && now() - hit.atMs < KEEP_MS) return hit.value;
  const key = opts.key;
  const value = (async () => {
    while (spent.length && now() - spent[0]! >= 3_600_000) spent.shift();
    if (spent.length >= MAX_PER_HOUR) throw new TickerCheckUnavailable("hourly ticker budget used up");
    spent.push(now());
    const r = await (opts.fetchFn ?? (fetch as unknown as Fetch))(`${BASE}/search?query=${encodeURIComponent(symbol)}`, { headers: { "x-cg-pro-api-key": key, accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) throw new TickerCheckUnavailable(`coingecko search ${r.status}`);
    return buildTickerCheck(await r.json(), symbol, new Date(now()));
  })();
  kept.set(symbol, { atMs: now(), value });
  value.catch(() => { kept.delete(symbol); });
  return value;
}
export function clearTickerCache(): void { kept.clear(); spent.length = 0; }
