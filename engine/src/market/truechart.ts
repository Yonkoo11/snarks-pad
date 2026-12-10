// An outside check on a coin from TrueChart (truechartdex.com), the owner's own Solana coin checker.
// TrueChart reads the mint and freeze authority, the holder spread, same-funder clusters and the price a real 0.5 SOL buy would move,
// all from the chain. The pad shows those facts beside the coin and links to the full check; it does not copy TrueChart's verdict word
// when that word is "Clear": TrueChart's own 1,303-coin study found coins with no flags lose their pool at the same rate as the rest,
// so the page says "No flags" and what was read, never "safe".

export type TrueChartView = {
  asOf: string;
  /** TrueChart's verdict, with "Clear" shown as "No flags" */
  verdict: "Risky" | "Thin" | "No flags" | "Unverified";
  why: string;
  mintAuthoritySet: boolean | null;
  freezeAuthoritySet: boolean | null;
  top1Pct: number | null; top10Pct: number | null;
  holders: number | null; holdersTruncated: boolean;
  clusters: number;
  buyImpact: { sol: number; pct: number } | null;
  /** the holder count CoinGecko gave TrueChart for the same coin, when it has one */
  holdersCoinGecko: number | null;
  url: string;
};

export class TrueChartUnavailable extends Error {}

const KEEP_MS = 5 * 60_000; // TrueChart caches a verdict for 10 minutes itself; a coin is asked about at most once per 5
const FAIL_KEEP_MS = 60_000;
const TIMEOUT_MS = 20_000; // a cold coin takes 5 to 15 seconds to read (measured 2026-12-03)
const DEFAULT_BASE = "https://truechartdex.com";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const VERDICTS: Record<string, TrueChartView["verdict"]> = { Risky: "Risky", Thin: "Thin", Clear: "No flags", Unverified: "Unverified" };

export function buildTrueChart(raw: unknown, mint: string, base: string, now: Date): TrueChartView {
  const d = obj(raw);
  const verdict = VERDICTS[String(d.verdict)];
  if (!verdict) throw new TrueChartUnavailable("TrueChart answered without a verdict");
  const detail = obj(d.detail);
  const auth = obj(detail.authorities);
  const holders = obj(detail.holders);
  const exe = obj(detail.executable);
  const clusters = Array.isArray(obj(detail.clusters).clusters) ? (obj(detail.clusters).clusters as unknown[]).length : 0;
  const impact = num(exe.price_impact_pct);
  const sol = num(exe.buy_sol);
  const hasAuth = (k: string) => (k in auth ? auth[k] !== null && auth[k] !== undefined : null);
  return {
    asOf: now.toISOString(),
    verdict, why: typeof d.why === "string" ? d.why : "",
    mintAuthoritySet: hasAuth("mint_authority"), freezeAuthoritySet: hasAuth("freeze_authority"),
    top1Pct: num(holders.top1_pct), top10Pct: num(holders.top10_pct),
    holders: num(holders.holders_on_chain), holdersTruncated: holders.truncated === true,
    clusters,
    buyImpact: impact !== null && sol !== null ? { sol, pct: impact } : null,
    holdersCoinGecko: num(obj(d.second).holders),
    url: `${base}/coin/${mint}`,
  };
}

type Fetch = (url: string, init: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
const kept = new Map<string, { atMs: number; value: Promise<TrueChartView> }>();

export function trueChartOf(mint: string, opts: { base?: string; fetchFn?: Fetch; now?: () => number } = {}): Promise<TrueChartView> {
  const now = opts.now ?? Date.now;
  const base = (opts.base ?? process.env.TRUECHART_URL ?? DEFAULT_BASE).replace(/\/+$/, "");
  const hit = kept.get(mint);
  if (hit && now() - hit.atMs < KEEP_MS) return hit.value;
  const value = (async () => {
    let res;
    try {
      res = await (opts.fetchFn ?? (fetch as unknown as Fetch))(`${base}/api/check/${encodeURIComponent(mint)}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      throw new TrueChartUnavailable(`TrueChart did not answer: ${(e as Error).name}`);
    }
    if (!res.ok) throw new TrueChartUnavailable(`TrueChart answered ${res.status}`);
    return buildTrueChart(await res.json(), mint, base, new Date(now()));
  })();
  kept.set(mint, { atMs: now(), value });
  value.catch(() => { const e = kept.get(mint); if (e?.value === value) e.atMs = now() - KEEP_MS + FAIL_KEEP_MS; });
  return value;
}

export function clearTrueChartCache(): void { kept.clear(); }
