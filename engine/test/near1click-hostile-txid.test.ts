// Regression: hostile 1Click status payloads vs settleFromTreasury (fixed 2026-10-31).
//   - a delivery txid listed twice must not be credited twice (de-dup before the treasury receipt sum).
//   - two swaps racing on one delivery txid must settle exactly once (reuse re-checked right before the settle write).
import { describe, expect, test } from "bun:test";
import * as db from "../src/db";
import { makeNear1ClickAdapter, type Near1ClickDeps } from "../src/swap/near1click";
import type { OneClickClient, StatusResponse } from "../src/swap/near1click-api";
import type { DepositChain } from "../src/swap/near1click-chain";

const DEPOSIT = 40_000_000n;
const tx = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
function depositedSwap(): string {
  const key = `epoch-rp-${crypto.randomUUID()}`;
  const future = new Date(Date.now() + 3600_000).toISOString();
  db.insertNear1ClickQuote({ key, amountInZats: DEPOSIT.toString(), keeper: "keeper", recipient: "u1treasury", quoteJson: "{}", depositAddress: `dep-${key}`, requestDeadline: future, quoteDeadline: future });
  db.advanceNear1ClickPhase(key, ["quoted"], "signed");
  db.advanceNear1ClickPhase(key, ["signed"], "deposited");
  return key;
}
const client = (hashes: string[]): OneClickClient => ({
  quote: async () => { throw new Error("x"); }, submitDeposit: async () => {},
  status: async () => ({ kind: "ok", body: { status: "SUCCESS", swapDetails: { destinationChainTxHashes: hashes.map((hash) => ({ hash })) } } as unknown as StatusResponse }),
});
// wallet: per-txid amounts, summed like walletReceipt does (duplicates counted each time)
const adapter = (hashes: string[], perTx: Record<string, bigint>, delay = 0) =>
  makeNear1ClickAdapter("u1treasury", {
    client: client(hashes), chain: {} as DepositChain, keeperAddress: "keeper", now: () => Date.now(), sleep: async () => {},
    receivedByTreasury: async (ids) => {
      if (delay) await Bun.sleep(delay);
      const zats = ids.reduce((a, t) => a + (perTx[t] ?? 0n), 0n);
      return { zats, confirmations: 99, spendableZats: zats };
    },
    limits: { treasuryMinConfirmations: 1, pollWindowMs: 0 } as Near1ClickDeps["limits"],
  });

describe("probe", () => {
  test("duplicate txid in a hostile list must not double the credited amount", async () => {
    const key = depositedSwap(); const t = tx();
    const real = 20_000_000n; // half of deposit, below loss floor on its own
    const r = await adapter([t, t], { [t]: real }).status(key);
    expect(r.status).toBe("pending");
  });
  test("two swaps racing on one txid must not both settle", async () => {
    const a = depositedSwap(), b = depositedSwap(); const t = tx();
    const per = { [t]: 39_000_000n };
    const [ra, rb] = await Promise.all([adapter([t], per, 20).status(a), adapter([t], per, 20).status(b)]);
    expect([ra.status, rb.status].filter((s) => s === "settled").length).toBe(1);
  });
});
