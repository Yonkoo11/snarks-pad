// Audit M1: a broadcast shielded payout the treasury wallet cannot see must be HELD, not resent.
//   On a settled swap, each pending shielded row carries a Zcash txid. resume asks the treasury wallet for that
//   txid's status. "unknown" means the wallet does not recognise it. On regtest that is a reset chain / lost
//   broadcast with no real money, so the row is cleared and resent. OUTSIDE regtest a txid in the DB means devtool's
//   `pay` already returned -- the payment WAS broadcast; a synced wallet that still cannot see it may have lost its own
//   history while the payment is in fact mined, and resending would pay real ZEC twice. So outside local mode "unknown"
//   holds the row pending (no clear, no resend) and opens a shielded_unknown_txid alert for a human.
// Does NOT need the local validator or a Zcash node: the chain status is injected via ctx.shieldedTxStatus.
import { afterEach, describe, expect, test } from "bun:test";
import { Keypair } from "@solana/web3.js";
import * as db from "../src/db";
import { resumePendingShieldedPayouts } from "../src/epoch/engine";
import { config } from "../src/config";
import type { ShieldedTxStatus } from "../src/epoch/engine";

const w = () => Keypair.generate().publicKey.toBase58();

const cleanups: (() => void)[] = [];
const savedIsLocal = config.isLocal;
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
  (config as { isLocal: boolean }).isLocal = savedIsLocal; // restore the real value between tests
});

/** A settled-swap epoch with one pending shielded payout row carrying a plain Zcash txid (not a zcash-intent). */
function settledEpochWithPendingShielded(txid: string): { epochId: string; wallet: string } {
  const epochId = `epoch-m1-${crypto.randomUUID()}`;
  const wallet = w();
  db.upsertEpoch({
    id: epochId, at: new Date().toISOString(), coinMints: "[]", harvestedZats: "0", feeZats: "0",
    status: "harvesting", swapProvider: "near1click", swapRef: "ref", swapState: "settled",
    swapAmountOutZats: "1000", zcashTxids: "[]",
  });
  db.planPayout({ epochId, wallet, kind: "shielded", amountZats: "1000", zcashAddress: "u1testaddress" });
  db.markPayoutPending(epochId, wallet, "shielded", txid); // broadcast recorded, sentAt still null
  cleanups.push(() => db.deleteDraftEpoch(epochId));
  return { epochId, wallet };
}

/** A RunContext with only the one field resume reads in the settled branch. */
const ctxWith = (status: ShieldedTxStatus) =>
  ({ shieldedTxStatus: async () => status }) as unknown as Parameters<typeof resumePendingShieldedPayouts>[1];

describe("audit M1: an unrecognised shielded txid outside regtest is held, not resent", () => {
  test("NOT local + unknown: row stays pending, sig not cleared, shielded_unknown_txid alert opened", async () => {
    (config as { isLocal: boolean }).isLocal = false;
    const txid = "txid-unknown-" + crypto.randomUUID();
    const { epochId } = settledEpochWithPendingShielded(txid);

    await resumePendingShieldedPayouts(epochId, ctxWith("unknown"));

    const pending = db.getPendingPayouts(epochId, "shielded");
    expect(pending.length).toBe(1); // still pending: NOT resent
    expect(pending[0]!.sig).toBe(txid); // the broadcast txid is kept, not cleared
    expect(db.getFreshUnsentPayouts(epochId, "shielded").length).toBe(0); // not reset to a fresh send
    const alerts = db.listOpenAlerts().filter((a) => a.kind === "shielded_unknown_txid" && a.epochId === epochId);
    expect(alerts.length).toBe(1); // a human is asked to confirm whether it was mined
  });

  test("local + unknown: row is cleared and resent (regtest reset, no real money)", async () => {
    (config as { isLocal: boolean }).isLocal = true;
    const txid = "txid-local-" + crypto.randomUUID();
    const { epochId } = settledEpochWithPendingShielded(txid);

    await resumePendingShieldedPayouts(epochId, ctxWith("unknown"));

    expect(db.getPendingPayouts(epochId, "shielded").length).toBe(0); // sig cleared
    expect(db.getFreshUnsentPayouts(epochId, "shielded").length).toBe(1); // picked up fresh for resend
    expect(db.listOpenAlerts().filter((a) => a.kind === "shielded_unknown_txid" && a.epochId === epochId).length).toBe(0);
  });

  test("NOT local + mined: the txid is marked sent", async () => {
    (config as { isLocal: boolean }).isLocal = false;
    const txid = "txid-mined-" + crypto.randomUUID();
    const { epochId, wallet } = settledEpochWithPendingShielded(txid);

    await resumePendingShieldedPayouts(epochId, ctxWith("mined"));

    expect(db.getPendingPayouts(epochId, "shielded").length).toBe(0);
    const row = db.getPayouts(epochId).find((r) => r.wallet === wallet && r.kind === "shielded")!;
    expect(row.sentAt).not.toBeNull(); // marked sent
    expect(row.sig).toBe(txid);
  });

  test("NOT local + expired: by ZIP 203 it can never mine, so the row is cleared and resent", async () => {
    (config as { isLocal: boolean }).isLocal = false;
    const txid = "txid-expired-" + crypto.randomUUID();
    const { epochId } = settledEpochWithPendingShielded(txid);

    await resumePendingShieldedPayouts(epochId, ctxWith("expired"));

    expect(db.getPendingPayouts(epochId, "shielded").length).toBe(0); // sig cleared
    expect(db.getFreshUnsentPayouts(epochId, "shielded").length).toBe(1); // resent
    expect(db.listOpenAlerts().filter((a) => a.kind === "shielded_unknown_txid" && a.epochId === epochId).length).toBe(0);
  });
});
