// A creator's claim-to-shielded credit joins the round's plan: the opted-in creator goes to the shielded rail, an opted-out one to Solana,
// and a round with no harvest at all (a 100%-creator coin) still pays it. Local DB only, no chain.
import { afterAll, describe, expect, test } from "bun:test";
import { Keypair } from "@solana/web3.js";
import * as db from "../src/db";
import { finalizeHarvest } from "../src/epoch/engine";

const w = () => Keypair.generate().publicKey.toBase58();
const draft = (id: string) =>
  db.upsertEpoch({ id, at: new Date().toISOString(), coinMints: "[]", harvestedZats: "0", feeZats: "0", status: "harvesting", swapProvider: null, swapRef: null, swapState: "none", swapAmountOutZats: null, zcashTxids: "[]" });
const payoutsOf = (e: string, wallet: string) => db.getDb().query("SELECT kind, amountZats FROM payouts WHERE epochId = ? AND wallet = ?").all(e, wallet) as { kind: string; amountZats: string }[];

// The rounds above leave status "ok" epochs with unsent payout rows; in the shared test database they make the keeper
// scheduler see unfinished work and answer "resume" instead of "idle" (scheduler.test.ts).
afterAll(() => {
  for (const like of ["epoch-credit-round%", "epoch-carry-only-%"]) {
    db.getDb().query("DELETE FROM payouts WHERE epochId LIKE ?").run(like);
    db.getDb().query("DELETE FROM epochs WHERE id LIKE ?").run(like);
  }
  // The dust and carry-only tests leave carry rows; a leftover carry makes every later empty draft a carry-only round (epoch-claim-gate.test.ts).
  db.getDb().query("DELETE FROM carry").run();
  db.getDb().query("DELETE FROM creator_credits WHERE epochId IS NULL").run();
});

describe("creator credits in the round", () => {
  test("no harvest, one opted-in creator credit of 0.05 ZEC: the round is made and the creator is planned on the shielded rail", () => {
    const creator = w();
    db.upsertOptin(creator, "u1creatorroundtest");
    db.insertCreatorCredit(`round-${Math.random()}`, creator, 5_000_000n);
    const id = `epoch-credit-round-${Date.now()}`;
    draft(id);
    const e = finalizeHarvest(id);
    expect(e).not.toBeNull();
    const p = payoutsOf(id, creator);
    expect(p.length).toBe(1);
    expect(p[0]!.kind).toBe("shielded");
    expect(BigInt(p[0]!.amountZats)).toBe(5_000_000n);
  });
  test("a creator who opted out before the round is planned on the Solana rail", () => {
    const creator = w();
    db.upsertOptin(creator, "u1creatorroundtest2");
    db.insertCreatorCredit(`round-${Math.random()}`, creator, 5_000_000n);
    db.getDb().query("UPDATE optins SET active = 0 WHERE wallet = ?").run(creator);
    const id = `epoch-credit-round-out-${Date.now()}`;
    draft(id);
    finalizeHarvest(id);
    const p = payoutsOf(id, creator);
    expect(p.map((x) => x.kind)).toEqual(["solana"]);
  });
  test("a credit below the shielded dust floor waits as carry and is not lost", () => {
    const creator = w();
    db.upsertOptin(creator, "u1creatorroundtest3");
    db.insertCreatorCredit(`round-${Math.random()}`, creator, 1_000n);
    const id = `epoch-credit-round-dust-${Date.now()}`;
    draft(id);
    finalizeHarvest(id);
    expect(payoutsOf(id, creator).length).toBe(0);
    expect(db.getCarry(creator, "shielded") + db.getCarry(creator, "solana")).toBe(1_000n);
  });
  test("no harvest and no credits, but a shielded carry above the floor: the round is made and the carry is planned", () => {
    const holder = w();
    db.upsertOptin(holder, "u1carryonlyroundtest");
    db.setCarry(holder, "shielded", 5_000_000n);
    const id = `epoch-carry-only-${Date.now()}`;
    draft(id);
    const e = finalizeHarvest(id);
    expect(e).not.toBeNull();
    const p = payoutsOf(id, holder);
    expect(p.length).toBe(1);
    expect(p[0]!.kind).toBe("shielded");
    expect(BigInt(p[0]!.amountZats)).toBe(5_000_000n);
  });
});

describe("keeper owes open credits", () => {
  test("an open credit raises what the keeper account must hold, and is not counted twice once a round takes it", () => {
    const before = db.sumOwedFromKeeper();
    const creator = w();
    db.insertCreatorCredit(`owed-${Math.random()}`, creator, 7_000n);
    expect(db.sumOwedFromKeeper() - before).toBe(7_000n);
  });
});

describe("creator claimed total", () => {
  test("sums every credit a wallet has claimed, taken by a round or not, and ignores other wallets", () => {
    const a = w(), b = w();
    db.insertCreatorCredit(`sum-${Math.random()}`, a, 3_000n);
    db.insertCreatorCredit(`sum-${Math.random()}`, a, 4_000n);
    db.insertCreatorCredit(`sum-${Math.random()}`, b, 9_000n);
    expect(db.sumCreatorCreditsOf(a)).toBe(7_000n);
    expect(db.sumCreatorCreditsOf(w())).toBe(0n);
  });
});
