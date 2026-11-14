// Regression: a signed Solana batch is marked pending atomically, so a crash can never split a batch into
// "some rows recorded, some fresh" and double-pay on resume (fixed 2026-10-31, markBatchPending). Stubs: the
// Solana send/policy module and resolvePendingTx; real engine + real sqlite.
//   P1  a write error part-way through the batch's pending marks must leave no wallet credited twice after resume
//       (the whole batch shares one signed rawTx; resume resends it AND would re-sign any fresh tail).
//   P2  a run that lost the lock (stale takeover) must not carry deferred rows a second time (carryAndClosePayout
//       is now fenced and increments carry only when it actually closes the row).
import { describe, expect, mock, test } from "bun:test";
import * as db from "../src/db";
import { config } from "../src/config";

const real = await import("../src/solana");
const realPayout = await import("../src/epoch/solanaPayout");
const ledger: string[] = []; // every wallet credit that "hit the chain"
const landed = new Set<string>();
const batches = new Map<string, string[]>();
let n = 0;
let deferAll = false;
let gate: Promise<void> | null = null;

const credit = (sig: string) => {
  if (landed.has(sig)) return;
  landed.add(sig);
  ledger.push(...batches.get(sig)!);
};
mock.module("../src/solana", () => ({
  ...real,
  isSignatureLanded: async (sig: string) => landed.has(sig),
  resolvePendingTx: async (sig: string) => { credit(sig); return "landed"; },
}));
mock.module("../src/epoch/solanaPayout", () => ({
  ...realPayout,
  applyAccountPolicy: async (shares: { wallet: string; amount: bigint }[]) => {
    if (gate) { const g = gate; gate = null; await g; }
    return deferAll
      ? { payable: [], deferred: shares.map((s) => ({ ...s, reason: "new_account_below_rent" })), newAccounts: new Map() }
      : { payable: shares, deferred: [], newAccounts: new Map() };
  },
  sendSolanaZecPayouts: async (shares: { wallet: string; amount: bigint }[], hooks: any) => {
    for (let i = 0; i < shares.length; i += 8) {
      const wallets = shares.slice(i, i + 8).map((s) => s.wallet);
      const sig = `sig-${++n}`;
      batches.set(sig, wallets);
      await hooks.onPending(wallets, sig, { rawTx: Buffer.from(sig).toString("base64"), lastValidBlockHeight: 10 });
      credit(sig); // broadcast
      await hooks.onSent(wallets, sig);
    }
    return { sentSigsByWallet: new Map(), skipped: [] };
  },
}));
const { runEpoch } = await import("../src/epoch/engine");
const noClaims = async () => {};
const noSwap: any = { provider: "simulated", quote: async () => ({ outZats: 0n }), submit: async () => { throw new Error("none"); }, status: async () => ({ status: "pending" }) };

function epochPaying(wallets: string[], amount = 50_000n): string {
  db.getDb().query("DELETE FROM epochs WHERE status = 'harvesting'").run();
  db.getDb().query("UPDATE payouts SET sentAt = 'set-aside', sig = COALESCE(sig, 'set-aside') WHERE sentAt IS NULL").run();
  db.getDb().query("DELETE FROM carry").run();
  db.getDb().query("DELETE FROM locks").run();
  const id = `epoch-probe-${crypto.randomUUID()}`;
  db.upsertEpoch({ id, at: new Date().toISOString(), coinMints: "[]", harvestedZats: "0", feeZats: "0", status: "ok", swapProvider: null, swapRef: null, swapState: "none", swapAmountOutZats: null, zcashTxids: "[]" });
  for (const w of wallets) db.planPayout({ epochId: id, wallet: w, kind: "solana", amountZats: amount.toString() });
  return id;
}

describe("double-pay probes", () => {
  test("P1: partial onPending marks (write error mid-loop) -> no wallet is credited twice", async () => {
    deferAll = false; ledger.length = 0;
    const wallets = Array.from({ length: 6 }, (_, i) => `w${i}-${crypto.randomUUID().slice(0, 6)}`);
    epochPaying(wallets);
    // a write error on the 4th wallet's pending mark (stand-in for SQLITE_BUSY / disk error / kill between two writes)
    db.getDb().exec(`CREATE TRIGGER probe_fail BEFORE UPDATE OF sig ON payouts WHEN NEW.wallet = '${wallets[3]}' AND NEW.sig LIKE 'sig-%' BEGIN SELECT RAISE(ABORT,'probe disk error'); END;`);
    await expect(runEpoch(noSwap, noClaims)).rejects.toThrow();
    db.getDb().exec("DROP TRIGGER probe_fail");
    await runEpoch(noSwap, noClaims).catch(() => {});
    await runEpoch(noSwap, noClaims).catch(() => {});
    const counts = new Map<string, number>();
    for (const w of ledger) counts.set(w, (counts.get(w) ?? 0) + 1);
    console.log("P1 credits", JSON.stringify([...counts]));
    for (const w of wallets) expect(counts.get(w) ?? 0).toBeLessThanOrEqual(1);
  });

  test("P2: a run that lost the lock does not carry deferred rows a second time", async () => {
    deferAll = true;
    const w = `wd-${crypto.randomUUID().slice(0, 6)}`;
    epochPaying([w], 10_000n);
    (config.epoch as { lockStaleMs: number }).lockStaleMs = 100;
    let release!: () => void;
    gate = new Promise<void>((r) => { release = r; });
    const runA = runEpoch(noSwap, noClaims).catch((e) => e); // stalls inside applyAccountPolicy holding a lock it stops refreshing
    await Bun.sleep(300);
    await runEpoch(noSwap, noClaims).catch(() => {}); // B: takes the stale lock, carries w
    expect(db.getCarry(w, "solana")).toBe(10_000n);
    release();
    await runA;
    expect(db.getCarry(w, "solana")).toBe(10_000n); // owed once
  });
});
