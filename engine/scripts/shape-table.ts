// What each curve shape does to a buyer, from the built setup alone (no chain): share of supply a first buy gets and the price multiple along the raise. Run: PAD_MODE=local bun scripts/shape-table.ts
import { buildConfigParams, CURVE_SHAPES } from "../src/dbc/config";
const Q = 1n << 128n;
function walk(p: any, quoteIn: bigint[]) {
  let sp = BigInt(p.sqrtStartPrice.toString());
  const segs = p.curve.map((c: any) => ({ hi: BigInt(c.sqrtPrice.toString()), L: BigInt(c.liquidity.toString()) })).filter((s: any) => s.L > 0n);
  const thr = BigInt(p.migrationQuoteThreshold.toString());
  // cumulative: at quote q -> tokens sold, sqrt price
  const at = (target: bigint) => {
    let s = sp, q = 0n, base = 0n;
    for (const g of segs) {
      const full = (g.L * (g.hi - s)) / Q;
      if (q + full >= target) {
        const need = target - q;
        const ns = s + (need * Q) / g.L;
        base += (g.L * (ns - s)) / (s * ns);
        return { base, sqrt: ns };
      }
      base += (g.L * (g.hi - s)) / (s * g.hi); q += full; s = g.hi;
    }
    return { base, sqrt: s, short: target - q };
  };
  const price = (s: bigint) => (Number((s * 1_000_000n) / sp) / 1e6) ** 2;
  const p0 = 1;
  const out: any = { points: segs.length, threshold: thr.toString() };
  for (const q of quoteIn) { const r = at(q); out[`buy ${Number(q) / 1e8} ZEC`] = `${(Number(r.base) / 1e6 / 1e9 * 100).toFixed(3)}% supply, price x${(price(r.sqrt) / p0).toFixed(2)}`; }
  const end = at(thr); out.atGraduation = `${(Number(end.base) / 1e15 * 100).toFixed(2)}% sold, price x${(price(end.sqrt) / p0).toFixed(2)}${(end as any).short ? " SHORT " + (end as any).short : ""}`;
  for (const f of [25, 50, 75]) { const r = at((thr * BigInt(f)) / 100n); out[`${f}% raised`] = `${(Number(r.base) / 1e15 * 100).toFixed(1)}% sold, x${(price(r.sqrt) / p0).toFixed(2)}`; }
  return out;
}
const buys = [1_000_000n, 10_000_000n, 100_000_000n];
console.log("default", JSON.stringify(walk(buildConfigParams(100), buys), null, 1));
for (const s of Object.keys(CURVE_SHAPES)) console.log(s, JSON.stringify(walk(buildConfigParams(100, undefined, s as any), buys), null, 1));
// determinism: print the 16 points hash per shape
import { createHash } from "crypto";
for (const s of Object.keys(CURVE_SHAPES)) { const p: any = buildConfigParams(100, undefined, s as any); console.log(s, "curve sha", createHash("sha256").update(JSON.stringify(p.curve.map((c: any) => [c.sqrtPrice.toString(), c.liquidity.toString()]))).digest("hex").slice(0, 16), "leftover", p.tokenSupply ? JSON.stringify(p.tokenSupply) : "-"); }
