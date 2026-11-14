// Audit M2: the bridge loss cap is enforced again at SETTLEMENT, not only at quote time.
//   checkQuote rejects a quote whose minimum delivery is below the floor (deposit - withdrawFee - maxLossBps). But a
//   1Click status can report SUCCESS and still deliver far below that floor; settleFromTreasury used to accept any
//   delivery in (0, deposit]. The shortfall would be covered from the team reserve and repriced onto holders. The fix
//   re-derives the same floor from the stored deposit and HOLDS (returns pending, never settled) a delivery under it.
// Does NOT need the local validator or a Zcash wallet: the 1Click status and the treasury receipt are both stubbed,
// and the chain dep is never reached on the settle path. The swap row is seeded straight into the "deposited" phase.
// pollWindowMs:0 makes the adapter's status() retry loop return after a single pass (otherwise a pending result spins
// the loop against the real clock for the whole poll window, since the injected sleep is a no-op).
import { describe, expect, test } from "bun:test";
import * as db from "../src/db";
import { config } from "../src/config";
import { makeNear1ClickAdapter, type Near1ClickDeps, type TreasuryReceipt } from "../src/swap/near1click";
import type { OneClickClient, StatusResponse } from "../src/swap/near1click-api";
import type { DepositChain } from "../src/swap/near1click-chain";

const DEPOSIT = 40_000_000n; // 0.4 ZEC deposited
// A fresh 64-hex delivery txid per swap: the settle path refuses a destination txid already recorded as another swap's
// settlement, and the test DB persists across runs, so a fixed txid would be flagged as a double-count on the 2nd run.
const freshTxid = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
const lossFloor =
  DEPOSIT - config.epoch.team.withdrawFeeZats - (DEPOSIT * BigInt(config.near1click.maxLossBps)) / 10_000n;

/** A swap row sitting in the "deposited" phase, as it is after a confirmed on-chain deposit, awaiting delivery. */
function depositedSwap(): string {
  const key = `epoch-m2-${crypto.randomUUID()}`;
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  db.insertNear1ClickQuote({
    key, amountInZats: DEPOSIT.toString(), keeper: "keeper", recipient: "u1treasury",
    quoteJson: "{}", depositAddress: `dep-${key}`, requestDeadline: future, quoteDeadline: future,
  });
  db.advanceNear1ClickPhase(key, ["quoted"], "signed");
  db.advanceNear1ClickPhase(key, ["signed"], "deposited");
  return key;
}

/** 1Click reports SUCCESS with the given delivery txid and no embedded quote (so the payload is trusted as-is). */
const successClient = (txid: string): OneClickClient => ({
  quote: async () => { throw new Error("not used"); },
  submitDeposit: async () => {},
  status: async () => ({
    kind: "ok",
    body: { status: "SUCCESS", swapDetails: { destinationChainTxHashes: [{ hash: txid }] } } as unknown as StatusResponse,
  }),
});

/** An adapter whose only live inputs are the 1Click status and the treasury receipt; the chain dep is never reached. */
function adapterDelivering(zats: bigint, txid: string) {
  const receipt: TreasuryReceipt = { zats, confirmations: 999, spendableZats: zats };
  const overrides: Partial<Near1ClickDeps> = {
    client: successClient(txid),
    chain: {} as DepositChain, // never called on the settle path
    keeperAddress: "keeper",
    receivedByTreasury: async () => receipt,
    now: () => Date.now(),
    sleep: async () => {},
    limits: { treasuryMinConfirmations: 1, pollWindowMs: 0 } as Near1ClickDeps["limits"],
  };
  return makeNear1ClickAdapter("u1treasury", overrides);
}

describe("audit M2: a SUCCESS delivery below the loss floor is held, not settled", () => {
  test("one zat below the floor: pending, the swap does NOT settle", async () => {
    const key = depositedSwap();
    const result = await adapterDelivering(lossFloor - 1n, freshTxid()).status(key);

    expect(result.status).toBe("pending");
    expect(db.getNear1ClickSwap(key)!.phase).toBe("deposited"); // still awaiting a human, not settled
  });

  test("exactly at the floor: settles for the delivered amount", async () => {
    const key = depositedSwap();
    const result = await adapterDelivering(lossFloor, freshTxid()).status(key);

    expect(result.status).toBe("settled");
    if (result.status === "settled") expect(result.amountOutZats).toBe(lossFloor);
    const row = db.getNear1ClickSwap(key)!;
    expect(row.phase).toBe("settled");
    expect(row.amountOutZats).toBe(lossFloor.toString());
  });
});
