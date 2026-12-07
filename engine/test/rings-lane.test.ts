import { describe, expect, test } from "bun:test";
import { planRingsPayouts, ringsLaneEnabled, RingsRefused, sendRingsPlan, type RingsClient } from "../src/rings/lane";

const opts = { floorZats: 1000n, maxPerBatch: 2 };
const h = (wallet: string, shareZats: bigint, ringsKey: string | null = "k-" + wallet) => ({ wallet, shareZats, ringsKey });

describe("rings lane", () => {
  test("off unless RINGS_LANE=1", () => {
    expect(ringsLaneEnabled({})).toBe(false);
    expect(ringsLaneEnabled({ RINGS_LANE: "true" })).toBe(false);
    expect(ringsLaneEnabled({ RINGS_LANE: "1" })).toBe(true);
  });

  test("plan pays registered, carries the rest, never drops a share", () => {
    const rows = [h("a", 5000n), h("b", 5000n, null), h("c", 10n), h("d", 5000n), h("e", 5000n), h("a", 7000n), h("z", 0n)];
    const plan = planRingsPayouts(rows, opts);
    expect(plan.pay.map((p) => [p.wallet, p.zats])).toEqual([["a", 12000n], ["d", 5000n]]);
    expect(plan.carry.map((c) => [c.wallet, c.reason])).toEqual([["b", "not_registered"], ["c", "below_floor"], ["e", "over_batch_cap"]]);
    const total = [...plan.pay, ...plan.carry].reduce((s, x) => s + x.zats, 0n);
    expect(total).toBe(5000n + 5000n + 10n + 5000n + 5000n + 7000n); // duplicate "a" is added up, zero row ignored
  });

  test("send halts at the first failure and sends nothing after it", async () => {
    const calls: string[] = [];
    const client: RingsClient = { send: async (k) => { calls.push(k); if (k === "k-b") throw new Error("timeout"); return { sig: "s-" + k }; } };
    const plan = planRingsPayouts([h("a", 2000n), h("b", 2000n)], { floorZats: 1n, maxPerBatch: 5 });
    const r = await sendRingsPlan(plan, client);
    expect(r.sent).toEqual([{ wallet: "a", sig: "s-k-a" }]);
    expect(r.halted?.wallet).toBe("b");
    expect(calls).toEqual(["k-a", "k-b"]);
  });

  test("a wallet already marked sent is skipped on resume", async () => {
    const calls: string[] = [];
    const client: RingsClient = { send: async (k) => { calls.push(k); return { sig: "s" }; } };
    const plan = planRingsPayouts([h("a", 2000n), h("b", 2000n)], { floorZats: 1n, maxPerBatch: 5 });
    await sendRingsPlan(plan, client, { alreadySent: new Set(["a"]) });
    expect(calls).toEqual(["k-b"]);
  });

  test("a bad batch cap is an error, not an open gate", () => {
    for (const bad of [NaN, -1, 1.5, Infinity]) expect(() => planRingsPayouts([h("a", 2000n)], { floorZats: 1n, maxPerBatch: bad })).toThrow();
  });

  test("each confirmed send is reported before the next starts, and a hang halts the batch", async () => {
    const saved: string[] = [];
    const client: RingsClient = { send: (k) => (k === "k-c" ? new Promise(() => {}) : Promise.resolve({ sig: "s-" + k })) };
    const plan = planRingsPayouts([h("a", 2000n), h("b", 2000n), h("c", 2000n), h("d", 2000n)], { floorZats: 1n, maxPerBatch: 5 });
    const r = await sendRingsPlan(plan, client, { onSent: (x) => { saved.push(x.wallet); }, timeoutMs: 30 });
    expect(saved).toEqual(["a", "b"]);
    expect(r.halted?.wallet).toBe("c");
    expect(r.sent.map((x) => x.wallet)).toEqual(["a", "b"]);
  });

  test("a refusal before anything moved skips that wallet and keeps going; an unknown outcome halts", async () => {
    const client: RingsClient = { send: async (k) => { if (k === "k-b") throw new RingsRefused("not registered"); return { sig: "s-" + k }; } };
    const plan = planRingsPayouts([h("a", 2000n), h("b", 2000n), h("c", 2000n)], { floorZats: 1n, maxPerBatch: 5 });
    const r = await sendRingsPlan(plan, client);
    expect(r.sent.map((x) => x.wallet)).toEqual(["a", "c"]);
    expect(r.refused.map((x) => x.wallet)).toEqual(["b"]);
    expect(r.halted).toBeNull();
  });
});
