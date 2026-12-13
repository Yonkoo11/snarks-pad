import { describe, expect, test } from "bun:test";
import { earlyBuyers } from "../src/market/earlyBuyers";
import * as db from "../src/db";
import type { TradeRow } from "../src/db";
import { Keypair } from "@solana/web3.js";

const T = (s: number, side: "buy" | "sell", wallet: string, zec: string): TradeRow =>
  ({ sig: `s${s}${wallet}`, mint: "M", side, wallet, amountToken: "1", amountZec: zec, at: new Date(Date.UTC(2026, 11, 1, 0, 0, s)).toISOString() });
const creators = new Set(["C"]);

describe("earlyBuyers", () => {
  test("counts only non-creator buyers inside 2s and their share of the first minute's buying", () => {
    const r = earlyBuyers([T(0, "buy", "C", "300"), T(1, "buy", "A", "100"), T(2, "buy", "B", "100"), T(3, "buy", "D", "500"), T(30, "buy", "A", "0")], creators)!;
    expect(r.buyers2s).toBe(2);
    expect(r.firstMinuteShareBps).toBe(2000); // 200 of 1000
    expect(r.buyers60s).toBe(3);
  });
  test("a sell, or a buy after a minute, is not counted", () => {
    const r = earlyBuyers([T(0, "buy", "C", "100"), T(1, "sell", "A", "999"), T(61, "buy", "B", "999")], creators)!;
    expect(r.buyers2s).toBe(0);
    expect(r.buyers60s).toBe(0);
    expect(r.firstMinuteShareBps).toBe(0);
  });
  test("no trades, or an unreadable time, gives null; a zero-volume minute gives no share", () => {
    expect(earlyBuyers([], creators)).toBeNull();
    expect(earlyBuyers([{ ...T(0, "buy", "A", "1"), at: "x" }], creators)).toBeNull();
    expect(earlyBuyers([T(0, "buy", "A", "0")], creators)!.firstMinuteShareBps).toBeNull();
  });
});

describe("listFirstTrades (regression: the newest-N list gave a busy coin the wrong first trade)", () => {
  test("returns the oldest minute even when the coin has more trades than any newest-N cap", () => {
    const mint = Keypair.generate().publicKey.toBase58();
    db.upsertCoin({ mint, name: "E", symbol: "E", imageUrl: "", description: "", creator: mint, createdAt: new Date(0).toISOString(), feeBps: 100, poolId: null, mintDecimals: 6, status: "pending" });
    const base = Date.UTC(2026, 11, 1);
    db.insertTrade({ sig: `a-${mint}`, mint, side: "buy", wallet: "C", amountToken: "1", amountZec: "10", at: new Date(base).toISOString() });
    db.insertTrade({ sig: `b-${mint}`, mint, side: "buy", wallet: "A", amountToken: "1", amountZec: "10", at: new Date(base + 1000).toISOString() });
    for (let i = 0; i < 30; i++) db.insertTrade({ sig: `z${i}-${mint}`, mint, side: "buy", wallet: "Z", amountToken: "1", amountZec: "1", at: new Date(base + 3_600_000 + i * 1000).toISOString() });
    const first = db.listFirstTrades(mint, 60_000);
    expect(first.map((x) => x.wallet)).toEqual(["C", "A"]);
    expect(db.listTradesAscending(mint, 10)[0]!.wallet).toBe("Z"); // the old source: no first trade in sight
    expect(earlyBuyers(first, new Set(["C"]))!.buyers2s).toBe(1);
  });
  test("a coin with no trades gives an empty list", () => {
    expect(db.listFirstTrades(Keypair.generate().publicKey.toBase58(), 60_000)).toEqual([]);
  });
});

describe("earlyBuyers launch gap (regression: NOFACE read 1 buyer, the chain shows 8, because its trade record starts 44 h after launch)", () => {
  const launch = new Date(Date.UTC(2026, 11, 1, 0, 0, 0) - 44 * 3_600_000).toISOString();
  test("reports how long after launch the first recorded trade came", () => {
    const r = earlyBuyers([T(0, "buy", "A", "1")], creators, launch)!;
    expect(r.firstTradeAfterLaunchMs).toBe(44 * 3_600_000);
  });
  test("a trade seconds after launch has a small gap; no launch time gives null", () => {
    const soon = new Date(Date.UTC(2026, 11, 1, 0, 0, 0) - 5_000).toISOString();
    expect(earlyBuyers([T(0, "buy", "A", "1")], creators, soon)!.firstTradeAfterLaunchMs).toBe(5_000);
    expect(earlyBuyers([T(0, "buy", "A", "1")], creators)!.firstTradeAfterLaunchMs).toBeNull();
  });
});
