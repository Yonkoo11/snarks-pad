import { describe, expect, test } from "bun:test";
import { DEFAULT_LIMITS, SPONSOR_TARGET_LAMPORTS, reserve, sponsorDecision, type Store } from "../src/dbc/sponsor";

const base = { enabled: true, balanceLamports: 0n, claimableZats: 1_000_000n, walletToday: 0, walletTotal: 0, spentToday: 0n, limits: DEFAULT_LIMITS };
const mem = (): Store => { const m = new Map<string, string>(); return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) }; };
const day = new Date("2026-12-01T10:00:00Z");

describe("sponsor policy", () => {
  test("tops an empty creator up to exactly the target", () => {
    expect(sponsorDecision(base)).toEqual({ ok: true, lamports: SPONSOR_TARGET_LAMPORTS });
    expect(sponsorDecision({ ...base, balanceLamports: 3_000_000n })).toEqual({ ok: true, lamports: 2_000_000n });
  });
  test("refuses when off, when the creator has enough, and when the claim is too small", () => {
    expect(sponsorDecision({ ...base, enabled: false })).toEqual({ ok: false, why: "off" });
    expect(sponsorDecision({ ...base, balanceLamports: SPONSOR_TARGET_LAMPORTS })).toEqual({ ok: false, why: "not_needed" });
    expect(sponsorDecision({ ...base, claimableZats: 99_999n })).toEqual({ ok: false, why: "claim_too_small" });
  });
  test("refuses past the per-wallet cap and past the daily budget", () => {
    expect(sponsorDecision({ ...base, walletToday: 1 })).toEqual({ ok: false, why: "wallet_limit" });
    expect(sponsorDecision({ ...base, walletTotal: 2 })).toEqual({ ok: false, why: "wallet_lifetime" });
    expect(sponsorDecision({ ...base, spentToday: DEFAULT_LIMITS.dailyBudgetLamports - 4_999_999n })).toEqual({ ok: false, why: "budget" });
    expect(sponsorDecision({ ...base, spentToday: DEFAULT_LIMITS.dailyBudgetLamports - 5_000_000n }).ok).toBe(true);
  });
});

describe("sponsor ledger", () => {
  const { walletToday: _w, walletTotal: _t, spentToday: _s, ...input } = base;
  test("two requests at the same moment for one wallet: only the first is paid", () => {
    const s = mem();
    expect(reserve(s, day, "A", input).ok).toBe(true); // both saw balance 0; the ledger counts at once
    expect(reserve(s, day, "A", input)).toEqual({ ok: false, why: "wallet_limit" });
    expect(reserve(s, day, "B", input).ok).toBe(true);
  });
  test("the next day allows one more, then the wallet's lifetime cap of two ends it", () => {
    const s = mem();
    expect(reserve(s, day, "A", input).ok).toBe(true);
    expect(reserve(s, new Date("2026-12-02T00:00:01Z"), "A", input).ok).toBe(true);
    expect(reserve(s, new Date("2026-12-03T00:00:01Z"), "A", input)).toEqual({ ok: false, why: "wallet_lifetime" });
  });
  test("a refusal records nothing, and the daily budget stops the pad as a whole", () => {
    const s = mem();
    expect(reserve(s, day, "A", { ...input, enabled: false }).ok).toBe(false);
    expect(s.get("sponsor:day:2026-12-01")).toBeNull();
    let sent = 0;
    for (let i = 0; i < 100; i++) if (reserve(s, day, `W${i}`, input).ok) sent++;
    expect(sent).toBe(Number(DEFAULT_LIMITS.dailyBudgetLamports / SPONSOR_TARGET_LAMPORTS));
  });
});
