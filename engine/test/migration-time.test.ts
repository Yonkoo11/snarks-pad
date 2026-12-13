// "Graduated at" is when the DAMM v2 pool opened on chain, not when the pad first noticed (SNARKS showed 2026-10-12 05:29 for a migration at 2026-10-11 22:14:56).
// The two chain values below are the real activation points of the two graduated mainnet pools, read 2026-12-13.
import { afterAll, describe, expect, test } from "bun:test";
import { Keypair } from "@solana/web3.js";
import * as db from "../src/db";
import { migrationTimeOf } from "../src/dbc/graduation";

const made: string[] = [];
afterAll(() => { for (const m of made) db.getDb().query("DELETE FROM coins WHERE mint = $m").run({ $m: m }); });
function coin(): string {
  const mint = Keypair.generate().publicKey.toBase58(); made.push(mint);
  db.upsertCoin({ mint, name: "T", symbol: "T", imageUrl: "", description: "", creator: Keypair.generate().publicKey.toBase58(), createdAt: new Date().toISOString(), feeBps: 100,
    poolId: Keypair.generate().publicKey.toBase58(), mintDecimals: 6, status: "launched", configId: Keypair.generate().publicKey.toBase58(), socials: "{}", creatorWallet: null, feeSchedule: null });
  return mint;
}

describe("migrationTimeOf", () => {
  test("reads the real mainnet activation points to the second", () => {
    expect(migrationTimeOf(1, "1791756896")).toBe("2026-10-11T22:14:56.000Z");
    expect(migrationTimeOf(1, "1793214036")).toBe("2026-10-28T19:00:36.000Z");
  });
  test("a slot activation (type 0) or a nonsense value says nothing about the clock", () => {
    expect(migrationTimeOf(0, "1791756896")).toBeNull();
    expect(migrationTimeOf(1, "0")).toBeNull();
    expect(migrationTimeOf(1, "99999999999999")).toBeNull();
    expect(migrationTimeOf(1, "abc")).toBeNull();
  });
});

describe("markCoinMigrated time", () => {
  test("the chain time is stored, and it corrects a time the pad had stamped late", () => {
    const m = coin();
    db.markCoinMigrated(m, "dammA", null); // noticed hours later: stamped with the pad's clock
    const late = db.getCoin(m)!.migratedAt!;
    db.markCoinMigrated(m, "dammA", null, "2026-10-11T22:14:56.000Z");
    expect(db.getCoin(m)!.migratedAt).toBe("2026-10-11T22:14:56.000Z");
    expect(late).not.toBe("2026-10-11T22:14:56.000Z");
  });
  test("without a chain time the first stored time is kept", () => {
    const m = coin();
    db.markCoinMigrated(m, "dammB", null, "2026-10-28T19:00:36.000Z");
    db.markCoinMigrated(m, "dammB", null); // a later call with no chain read must not move it
    expect(db.getCoin(m)!.migratedAt).toBe("2026-10-28T19:00:36.000Z");
  });
});
