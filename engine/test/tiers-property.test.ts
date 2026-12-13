// Property test for the fee split in src/dbc/tiers.ts. The rules are the program's (Meteora DBC 0.2.2, release commit 91e696e, deployed 2026-10-16):
// the fee rounds up, Meteora takes floor(20%) of it, the creator takes floor(pct%) of the rest, the pad gets the remainder. Between 0.2.1 (f552f20) and 0.2.2
// the diff leaves get_excluded_fee_amount, PROTOCOL_FEE_PERCENT and split_partner_and_creator_fee untouched (only Token-2022 transfer-fee handling around the swap changed).
// Each property is checked on seeded random amounts (1 zat to 1e15) for every reviewed tier and the creator shares the pad uses; a failure prints the inputs.
import { describe, expect, test } from "bun:test";
import { TIER_MENU_BPS } from "../src/dbc/reviewed";
import { feeNumeratorOf, splitSwapFee, tradeSplit } from "../src/dbc/tiers";

function rng(seed: number): () => bigint {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const hi = BigInt(s);
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return ((hi << 32n) | BigInt(s)) % 1_000_000_000_000_000n + 1n;
  };
}
const AMOUNTS = (() => { const r = rng(2026_12_13); return [1n, 2n, 99n, 100n, 101n, 999_999_999n, ...Array.from({ length: 400 }, r)]; })();
const CREATOR_PCTS = [0, 25, 50, 68, 69, 100];

describe("fee split properties (DBC 0.2.2)", () => {
  for (const bps of TIER_MENU_BPS) {
    test(`tier ${bps} bps: every zat of the fee is accounted for, and no share exceeds its stated percent`, () => {
      const num = feeNumeratorOf(bps);
      for (const amount of AMOUNTS) {
        for (const pct of CREATOR_PCTS) {
          const s = splitSwapFee(amount, num, pct);
          const at = `amount=${amount} bps=${bps} pct=${pct}`;
          // fee = ceil(amount x numerator / 1e9)
          expect(s.fee * 1_000_000_000n >= amount * num && (s.fee - 1n) * 1_000_000_000n < amount * num, at).toBe(true);
          // the three parts add up exactly
          expect(s.meteora + s.creator + s.partner, at).toBe(s.fee);
          // Meteora = floor(20% of fee)
          expect(s.meteora * 100n <= s.fee * 20n && (s.meteora + 1n) * 100n > s.fee * 20n, at).toBe(true);
          // creator = floor(pct% of what is left): never above the stated percent, short of it by less than one zat
          const trading = s.fee - s.meteora;
          expect(s.creator * 100n <= trading * BigInt(pct) && (s.creator + 1n) * 100n > trading * BigInt(pct), at).toBe(true);
        }
      }
    });
    test(`tier ${bps} bps: the pad's claim splits into holders + team with nothing lost, and holders keep 25% of the whole fee (within rounding)`, () => {
      for (const amount of AMOUNTS) {
        const t = tradeSplit(amount, bps);
        const at = `amount=${amount} bps=${bps}`;
        expect(t.holders + t.team, at).toBe(t.partner);
        expect(t.meteora + t.creator + t.holders + t.team, at).toBe(t.fee);
        // 25% of the whole fee, to the zat on the 2/4/6/10% tiers; the 1% tier's whole-bps team share leaves holders at most 1 bp of the fee above it
        expect(t.holders * 4n >= t.fee - 8n, at).toBe(true);
        expect(t.holders * 4n <= t.fee + (t.fee * 4n) / 10_000n + 8n, at).toBe(true);
      }
    });
  }
});
