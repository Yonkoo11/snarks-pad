// Who bought first. Pump.fun published (2026-12-09) that a 1% fee in block 0 moved non-creator block-0 buys from 26.3% to 19.2% of launches;
// the pad runs a fee scheduler at launch too, and this reads the same question off its own trade table: after the coin's first trade, how many
// wallets other than the creator bought in the first 2 seconds, and what share of the first minute's buying was theirs. Trades carry a block
// time to the second, not a slot, so this is a 2-second window, not "block 0", and the card says so.
import type { TradeRow } from "../db";

export type EarlyBuyers = {
  firstTradeAt: string;
  /** wallets other than the creator that bought within 2 seconds of the first trade */
  buyers2s: number;
  /** of everything bought in the first minute, the share (bps) bought by those wallets in the first 2 seconds */
  firstMinuteShareBps: number | null;
  /** distinct wallets other than the creator that bought in the first minute */
  buyers60s: number;
  /** ms between the coin's launch and its first recorded trade; null when the launch time is not given. A long gap means the opening seconds are not in the pad's record (or nobody bought), so the card must not call this the start. */
  firstTradeAfterLaunchMs: number | null;
};

export function earlyBuyers(trades: TradeRow[], creators: ReadonlySet<string>, launchAt?: string): EarlyBuyers | null {
  const t0 = Date.parse(trades[0]?.at ?? "");
  if (!Number.isFinite(t0)) return null;
  const buys = trades.filter((t) => t.side === "buy" && Date.parse(t.at) - t0 <= 60_000);
  const early = buys.filter((t) => Date.parse(t.at) - t0 <= 2_000 && !creators.has(t.wallet));
  const sum = (xs: TradeRow[]) => xs.reduce((a, t) => a + BigInt(t.amountZec), 0n);
  const all = sum(buys);
  return {
    firstTradeAt: trades[0]!.at,
    buyers2s: new Set(early.map((t) => t.wallet)).size,
    firstMinuteShareBps: all > 0n ? Number((sum(early) * 10_000n) / all) : null,
    firstTradeAfterLaunchMs: launchAt && Number.isFinite(Date.parse(launchAt)) ? Math.max(0, t0 - Date.parse(launchAt)) : null,
    buyers60s: new Set(buys.filter((t) => !creators.has(t.wallet)).map((t) => t.wallet)).size,
  };
}
