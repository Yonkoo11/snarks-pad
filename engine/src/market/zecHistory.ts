// ZEC in dollars at the time of each payout round, from CoinGecko's historical chart (Analyst plan, key in the server env only).
// The rounds CSV has always shown ZEC; a holder who has to report income needs the dollar value on the day it arrived, and the live
// price at download time is the wrong number. Prices are hourly for a range under 90 days, daily above it; a round further than
// that spacing from any point gets no dollar figure instead of a guess.
const BASE = "https://pro-api.coingecko.com/api/v3";
const KEEP_MS = 6 * 3_600_000;
const FAIL_KEEP_MS = 2 * 60_000; // after a failed read, no new call to CoinGecko for this long
const TIMEOUT_MS = 5_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

export type PricePoint = readonly [atMs: number, usd: number];
type Fetch = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export async function loadZecHistory(fromMs: number, toMs: number, key: string, fetchFn: Fetch): Promise<PricePoint[]> {
  // one day of slack each side, so the first round has a point before it
  const from = Math.floor((fromMs - DAY) / 1000), to = Math.ceil((toMs + HOUR) / 1000);
  const r = await fetchFn(`${BASE}/coins/zcash/market_chart/range?vs_currency=usd&from=${from}&to=${to}`, { headers: { "x-cg-pro-api-key": key, accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`coingecko answered ${r.status}`);
  const body = (await r.json()) as { prices?: unknown };
  if (!Array.isArray(body.prices)) throw new Error("coingecko answer has no prices");
  return body.prices
    .filter((p): p is [number, number] => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] > 0)
    .sort((a, b) => a[0] - b[0]);
}

/** The last point at or before `ms`, if it is no further back than one spacing of the series (two hours for hourly points, 36 for daily). */
export function priceAtOrBefore(points: readonly PricePoint[], ms: number): number | null {
  if (points.length < 2) return null;
  const spacing = points[1]![0] - points[0]![0];
  const maxGap = spacing <= 2 * HOUR ? 2 * HOUR : 36 * HOUR;
  let best: PricePoint | null = null;
  for (const p of points) { if (p[0] <= ms) best = p; else break; }
  return best && ms - best[0] <= maxGap ? best[1] : null;
}

let kept: { atMs: number; fromMs: number; toMs: number; value: Promise<PricePoint[]> } | null = null;

/** Dollar price of ZEC at each round's time; a round with no usable point, or every round when there is no key or CoinGecko fails, maps to null. */
export async function zecUsdByRound(
  rounds: { id: string; at: string }[],
  opts: { key: string | undefined; fetchFn?: Fetch; now?: () => number },
): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>(rounds.map((r) => [r.id, null]));
  const times = rounds.map((r) => Date.parse(r.at)).filter(Number.isFinite);
  if (!opts.key || times.length === 0) return out;
  const now = opts.now ?? Date.now, key = opts.key;
  const from = Math.min(...times), to = Math.max(...times);
  if (!kept || now() - kept.atMs >= KEEP_MS || from < kept.fromMs || to > kept.toMs) {
    const value = loadZecHistory(from, to, key, opts.fetchFn ?? (fetch as unknown as Fetch));
    const mine = { atMs: now(), fromMs: from, toMs: to + HOUR, value };
    kept = mine;
    // a failed read is kept for FAIL_KEEP_MS (the entry looks that much younger than its limit), so a down CoinGecko is asked again in two minutes, not on every request
    value.catch(() => { if (kept === mine) kept = { ...mine, atMs: now() - KEEP_MS + FAIL_KEEP_MS }; });
  }
  let points: PricePoint[];
  try { points = await kept.value; } catch { return out; }
  for (const r of rounds) out.set(r.id, priceAtOrBefore(points, Date.parse(r.at)));
  return out;
}

export function clearZecHistory(): void { kept = null; }
