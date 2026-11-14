// Value conservation across claim -> split -> shielded policy -> settle -> carry (pure math, seeded fuzz).
import { describe, expect, test } from "bun:test";
import { applyShieldedPolicy, proRataSplit, type Share } from "../src/epoch/math";
import { deliveryReserve, settleDelivery, settleWithoutSwap, splitClaim } from "../src/epoch/split";

let seed = 12345;
const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
const big = (n: number): bigint => BigInt(rnd(n));

describe("value conservation over many epochs", () => {
  test("claimed == team + holders paid + holder shortfall + carry left, every epoch and cumulatively", () => {
    const carry = new Map<string, bigint>();
    let claimedTotal = 0n, teamGrossTotal = 0n, paidTotal = 0n, shortfallTotal = 0n;
    const wallets = Array.from({ length: 40 }, (_, i) => `w${i}`);
    for (let epoch = 0; epoch < 400; epoch++) {
      const claimed = big(5_000_000_000) + 1n;
      const teamBps = [0, 2500, 6875][rnd(3)]!;
      const { holders, team } = splitClaim(claimed, teamBps);
      expect(holders + team).toBe(claimed);
      const active = wallets.filter(() => rnd(3) > 0);
      if (active.length === 0) continue;
      const shares = proRataSplit(holders, active.map((w) => ({ wallet: w, balance: BigInt(rnd(1000) + 1) * 1_000_000n })));
      expect(shares.reduce((a, s) => a + s.amount, 0n)).toBe(holders);
      claimedTotal += claimed; teamGrossTotal += team;
      const before = [...carry.values()].reduce((a, b) => a + b, 0n);
      const carryIn = new Map(carry);
      const all: Share[] = [...new Set([...active, ...carry.keys()])].map((w) => ({ wallet: w, amount: shares.find((s) => s.wallet === w)?.amount ?? 0n }));
      const split = applyShieldedPolicy(all, carryIn, { perHolderMinZats: 100_000n, swapMinZats: 1_000_000n, swapMaxZats: rnd(2) ? 2_000_000_000n : undefined });
      const sent = split.toSend.reduce((a, s) => a + s.amount, 0n);
      // plan: toSend zeroes carry, toCarry sets it to the remainder
      for (const s of split.toSend) carry.set(s.wallet, 0n);
      for (const s of split.toCarry) carry.set(s.wallet, s.amount);
      const reserve = deliveryReserve({ teamGross: team, shieldedTotal: sent, shieldedCount: split.toSend.length, withdrawFeeZats: 32_000n, reserveBps: 100 });
      const mode = rnd(4);
      let paid = 0n, shortfall = 0n;
      if (sent > 0n) {
        const out = mode === 0 ? sent + reserve + big(10_000) : mode === 1 ? big(Number(sent / 2n) + 1) : sent + reserve - big(Number(reserve) + 1);
        const s = settleDelivery({ teamGross: team, reserve, shieldedTotal: sent, settledOut: out, networkFee: 5000n * BigInt(split.toSend.length + 1) });
        expect(s.teamSolana + s.teamNative + s.deliveryCost).toBe(team);
        expect(s.paid + s.holderShortfall).toBe(sent);
        expect(s.teamNative).toBeGreaterThanOrEqual(0n);
        paid = s.paid; shortfall = s.holderShortfall;
        const re = proRataSplit(s.paid, split.toSend.map((p) => ({ wallet: p.wallet, balance: p.amount })));
        expect(re.reduce((a, r) => a + r.amount, 0n)).toBe(s.paid);
        for (const r of re) expect(r.amount <= split.toSend.find((p) => p.wallet === r.wallet)!.amount).toBe(true);
      } else {
        const s = settleWithoutSwap(team);
        expect(s.teamSolana).toBe(team);
      }
      paidTotal += paid; shortfallTotal += shortfall;
      const carryNow = [...carry.values()].reduce((a, b) => a + b, 0n);
      // holders' value this epoch: new shares + carryIn == paid + shortfall + carry kept
      expect(holders + before).toBe(paid + shortfall + carryNow);
    }
    const carryEnd = [...carry.values()].reduce((a, b) => a + b, 0n);
    expect(claimedTotal).toBe(teamGrossTotal + paidTotal + shortfallTotal + carryEnd);
  });
});
