// Audit S6, product decision 1: fees of a coin nobody holds through a window are not claimed, and fees already held for such a
// coin wait 30 days for its holders, then join the next paying round (a quarter to the team, the rest pro rata to the holders
// that round pays), recorded under the orphaned mint.
//   Before: every due run claimed every launched coin; with no eligible holder the claim sat in the keeper account as orphaned
//   proceeds, and the public record showed less than the chain showed claimed. No rule ever released a bucket whose coin stayed
//   without holders. No chain here: the claim step is injected, the chain config check is a no-op.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Keypair } from "@solana/web3.js";
import { config, parseNoHolderFees } from "../src/config";
import * as db from "../src/db";
import { ORPHAN_RELEASE_TEAM_BPS, claimRemainingCoins, claimWindowStart, discardEmptyDraft, releaseStaleOrphans, type ClaimDeps } from "../src/epoch/engine";
import { getTreasuryView } from "../src/ledger";
import { devtoolPresent } from "./helpers/validator-up";

const w = () => Keypair.generate().publicKey.toBase58();
const iso = (ms: number) => new Date(ms).toISOString();
const DAY = 86_400_000;
const cleanups: (() => void)[] = [];
const clearFloor = () => db.getDb().query("DELETE FROM meta WHERE key IN ('claim_window_floor_at','claim_skipped_in_draft')").run();
beforeEach(clearFloor);
afterEach(() => {
  clearFloor();
  for (const c of cleanups.splice(0)) c();
});

function draft(at: string): string {
  const id = `epoch-orph-${crypto.randomUUID()}`;
  db.upsertEpoch({ id, at, coinMints: "[]", harvestedZats: "0", feeZats: "0", status: "harvesting", swapProvider: null, swapRef: null, swapState: "none", swapAmountOutZats: null, zcashTxids: "[]" });
  cleanups.push(() => db.deleteDraftEpoch(id));
  return id;
}

function launchedCoin(): db.CoinRow {
  const row: db.CoinRow = { mint: w(), name: "O", symbol: "O", imageUrl: "", description: "", creator: w(), createdAt: iso(Date.now()), feeBps: 100, poolId: w(), mintDecimals: 6, status: "launched", configId: null };
  db.upsertCoin(row);
  cleanups.push(() => db.upsertCoin({ ...row, status: "pending" })); // a pending coin is never claimed by other tests
  return row;
}

/** A bucket of `zats` for `mint` that has been held since `sinceAt`. */
function bucket(mint: string, zats: bigint, sinceAt: string): void {
  db.setOrphanedCoinProceeds(mint, zats);
  db.getDb().query("UPDATE coin_orphaned_zats SET sinceAt = $s WHERE mint = $m").run({ $s: sinceAt, $m: mint });
  cleanups.push(() => db.setOrphanedCoinProceeds(mint, 0n));
}

describe("no claim without an eligible holder", () => {
  test("a coin nobody holds at the payout is not claimed; the draft that skipped it moves the next window past its samples", async () => {
    (config.epoch.snapshots as { minWindowSamples: number }).minWindowSamples = 0;
    const coin = launchedCoin();
    const holder = w();
    const t1 = Date.parse("2098-03-01T00:00:00.000Z");
    db.insertHolderSample(coin.mint, iso(t1 - 2 * 3_600_000), []); // taken before anyone bought
    db.insertHolderSample(coin.mint, iso(t1 - 3_600_000), [{ wallet: holder, balance: 100n }]);
    let holdsNow = false; // owner policy 2026-10-14: the weight is the balance at the payout alone
    let claims = 0;
    // Other launched coins in the shared test database have no holder here, so the gate skips them; only this coin is ever claimed.
    const deps: ClaimDeps = {
      ensureConfig: async () => {},
      claimCoin: async (_e, c) => { if (c.mint !== coin.mint) throw new Error("another coin reached the claim"); claims += 1; return 1_000n; },
      currentHolders: async (mint) => (mint === coin.mint && holdsNow ? [{ wallet: holder, balance: 100n }] : []),
    };
    const e1 = draft(iso(t1));
    await claimRemainingCoins(e1, deps);
    expect(claims).toBe(0); // nobody holds it at the payout, nobody is eligible
    expect(db.listEpochCoinHarvests(e1)).toEqual([]);
    expect(db.getOrphanedCoinProceeds(coin.mint)).toBe(0n);
    discardEmptyDraft(e1);
    expect(claimWindowStart(iso(t1 + 3 * 3_600_000))).toBe(iso(t1)); // the window now starts at the skipped draft
    expect(db.getMeta("claim_skipped_in_draft")).toBeNull();

    db.insertHolderSample(coin.mint, iso(t1 + 3_600_000), [{ wallet: holder, balance: 100n }]);
    holdsNow = true;
    const e2 = draft(iso(t1 + 3 * 3_600_000));
    await claimRemainingCoins(e2, deps);
    expect(claims).toBe(1);
    expect(db.combineEpochCoinShares(e2).get(holder)).toBe(313n); // the whole 1,000 claim: the team 68.75% floored = 687 (policy 2026-10-31), the holder the rest
  });

  test("a coin with an eligible holder is claimed as before; a draft that skipped nothing and claimed nothing does not move the window", async () => {
    (config.epoch.snapshots as { minWindowSamples: number }).minWindowSamples = 0;
    const coin = launchedCoin();
    const holder = w();
    let claims = 0;
    const deps: ClaimDeps = {
      ensureConfig: async () => {},
      claimCoin: async (_e, c) => { if (c.mint === coin.mint) claims += 1; return 0n; },
      currentHolders: async (mint) => (mint === coin.mint ? [{ wallet: holder, balance: 5n }] : []),
    };
    const at = "2098-04-01T00:00:00.000Z";
    const before = claimWindowStart("2098-04-02T00:00:00.000Z");
    const e = draft(at);
    await claimRemainingCoins(e, deps);
    expect(claims).toBe(1);
    // claimed 0: a harvest row of 0 is recorded (the coin is done for this epoch), which moves the window as before
    expect(db.listEpochCoinHarvests(e).map((h) => h.mint)).toContain(coin.mint);
    discardEmptyDraft(e);
    expect(claimWindowStart("2098-04-02T00:00:00.000Z")).toBe(at);
    clearFloor();
    expect(claimWindowStart("2098-04-02T00:00:00.000Z")).toBe(before);
  });

  test("a coin that claims nothing this round still pays its held bucket to the holders it has now (policy 2026-11-07)", async () => {
    (config.epoch.snapshots as { minWindowSamples: number }).minWindowSamples = 0;
    const coin = launchedCoin();
    const holder = w();
    bucket(coin.mint, 1_000n, iso(Date.now() - DAY)); // one day old: far inside the 30-day release window
    const deps: ClaimDeps = {
      ensureConfig: async () => {},
      claimCoin: async (_e, c) => { if (c.mint !== coin.mint) throw new Error("another coin reached the claim"); return 0n; },
      currentHolders: async (mint) => (mint === coin.mint ? [{ wallet: holder, balance: 7n }] : []),
    };
    const e = draft("2098-04-10T00:00:00.000Z");
    await claimRemainingCoins(e, deps);
    expect(db.getOrphanedCoinProceeds(coin.mint)).toBe(0n); // the bucket is paid out, not re-held
    expect(db.combineEpochCoinShares(e).get(holder)).toBe(313n); // the policy split of the bucket: team 68.75% floored = 687, the holder the rest
    const harvest = db.listEpochCoinHarvests(e).find((h) => h.mint === coin.mint);
    expect(harvest?.soldForZatsQuote).toBe("1000");
    expect(harvest?.teamZats).toBe("687");
  });
});

// Owner rule 2026-11-16: with PAD_NO_HOLDER_FEES=team (ops/round.sh --collect-team) a coin nobody holds is claimed and the whole
// claim is the team's, recorded under its mint with no holder share. Other launched coins in the shared database have no holder
// either, so under this flag they are admitted too: their claim returns 0 here and records a 0 harvest (nothing to attribute).
describe("PAD_NO_HOLDER_FEES=team: fees of a coin nobody holds are claimed for the team", () => {
  const setMode = (mode: "pool" | "team") => { (config.epoch as { noHolderFees: "pool" | "team" }).noHolderFees = mode; };
  const metas = (epochId: string, mint: string) => [`claim_team_collect:${epochId}:${mint}`, `claim_weights:${epochId}:${mint}`];
  beforeEach(() => {
    (config.epoch.snapshots as { minWindowSamples: number }).minWindowSamples = 0;
    setMode("team");
    cleanups.push(() => setMode("pool"));
  });
  const teamDeps = (coin: db.CoinRow, claim: () => Promise<bigint>, holdersNow: () => { wallet: string; balance: bigint }[] = () => []): ClaimDeps => ({
    ensureConfig: async () => {},
    claimCoin: async (_e, c) => (c.mint === coin.mint ? claim() : 0n),
    currentHolders: async (mint) => (mint === coin.mint ? holdersNow() : []),
  });

  test("no eligible holder: one claim, the whole of it is the team's, nothing held, no skipped-draft mark, both marks gone", async () => {
    const coin = launchedCoin();
    let claims = 0;
    const e = draft("2098-05-01T00:00:00.000Z");
    cleanups.push(() => metas(e, coin.mint).forEach((k) => db.deleteMeta(k)));
    await claimRemainingCoins(e, teamDeps(coin, async () => { claims += 1; return 1_000n; }));
    expect(claims).toBe(1);
    const harvest = db.listEpochCoinHarvests(e).find((h) => h.mint === coin.mint);
    expect(harvest?.soldForZatsQuote).toBe("1000");
    expect(harvest?.teamZats).toBe("1000");
    expect(db.combineEpochCoinShares(e).size).toBe(0); // no holder share anywhere in the round
    expect(db.getOrphanedCoinProceeds(coin.mint)).toBe(0n); // nothing held for later
    expect(db.getMeta("claim_skipped_in_draft")).toBeNull(); // the coin was claimed, not skipped
    for (const k of metas(e, coin.mint)) expect(db.getMeta(k)).toBeNull();
  });

  test("a bucket held from an earlier round joins the team's claim", async () => {
    const coin = launchedCoin();
    bucket(coin.mint, 500n, iso(Date.now() - DAY));
    const e = draft("2098-05-02T00:00:00.000Z");
    cleanups.push(() => metas(e, coin.mint).forEach((k) => db.deleteMeta(k)));
    await claimRemainingCoins(e, teamDeps(coin, async () => 1_000n));
    const harvest = db.listEpochCoinHarvests(e).find((h) => h.mint === coin.mint);
    expect(harvest?.soldForZatsQuote).toBe("1500");
    expect(harvest?.teamZats).toBe("1500");
    expect(db.getOrphanedCoinProceeds(coin.mint)).toBe(0n);
  });

  test("a coin with an eligible holder splits as before under the flag (313/687 of 1,000)", async () => {
    const coin = launchedCoin();
    const holder = w();
    const e = draft("2098-05-03T00:00:00.000Z");
    cleanups.push(() => metas(e, coin.mint).forEach((k) => db.deleteMeta(k)));
    await claimRemainingCoins(e, teamDeps(coin, async () => 1_000n, () => [{ wallet: holder, balance: 100n }]));
    expect(db.combineEpochCoinShares(e).get(holder)).toBe(313n);
    expect(db.listEpochCoinHarvests(e).find((h) => h.mint === coin.mint)?.teamZats).toBe("687");
  });

  test("the decision sticks: a claim started under team and resumed under pool still pays the team", async () => {
    const coin = launchedCoin();
    const e = draft("2098-05-04T00:00:00.000Z");
    cleanups.push(() => metas(e, coin.mint).forEach((k) => db.deleteMeta(k)));
    await claimRemainingCoins(e, teamDeps(coin, async () => { throw new Error("rpc hiccup, retried next run"); }));
    expect(db.listEpochCoinHarvests(e).find((h) => h.mint === coin.mint)).toBeUndefined(); // the claim failed, nothing recorded
    expect(db.getMeta(`claim_team_collect:${e}:${coin.mint}`)).toBe("1"); // the decision was written before the claim
    setMode("pool");
    await claimRemainingCoins(e, teamDeps(coin, async () => 1_000n));
    expect(db.listEpochCoinHarvests(e).find((h) => h.mint === coin.mint)?.teamZats).toBe("1000");
    expect(db.getOrphanedCoinProceeds(coin.mint)).toBe(0n);
    for (const k of metas(e, coin.mint)) expect(db.getMeta(k)).toBeNull();
  });

  // ops/round.sh --collect-team-batch (owner choice 2026-11-16): the same rule inside a batch round, one Squads approval. The batch is
  // built from every admitted coin, so a no-holder coin's claim is in it next to a holder coin's; the engine needs no change for that.
  test("in a batch round the no-holder coin's claim is in the one batch next to a holder coin's; each is recorded by its own rule", async () => {
    const teamCoin = launchedCoin();
    const holderCoin = launchedCoin();
    const holder = w();
    const e = draft("2098-05-05T00:00:00.000Z");
    cleanups.push(() => [teamCoin, holderCoin].forEach((c) => metas(e, c.mint).forEach((k) => db.deleteMeta(k))));
    let batch: string[] = [];
    const deps: ClaimDeps = {
      ensureConfig: async () => {},
      prepareRound: async (epochId, coins) => { expect(epochId).toBe(e); batch = coins.map((c) => c.mint); },
      claimCoin: async (_e, c) => (c.mint === teamCoin.mint || c.mint === holderCoin.mint ? 1_000n : 0n),
      currentHolders: async (mint) => (mint === holderCoin.mint ? [{ wallet: holder, balance: 100n }] : []),
    };
    await claimRemainingCoins(e, deps);
    expect(batch).toContain(teamCoin.mint); // admitted under the flag, so its claim is in the batch
    expect(batch).toContain(holderCoin.mint);
    expect(db.getMeta(`claim_team_collect:${e}:${teamCoin.mint}`)).toBeNull(); // the mark was written before the batch and is gone after the harvest
    const harvests = db.listEpochCoinHarvests(e);
    expect(harvests.find((h) => h.mint === teamCoin.mint)?.teamZats).toBe("1000"); // the whole claim is the team's
    expect(harvests.find((h) => h.mint === holderCoin.mint)?.teamZats).toBe("687"); // the holder coin splits as before
    expect(db.combineEpochCoinShares(e).get(holder)).toBe(313n);
  });

  test("a batch that cannot be built pays nothing and keeps the team mark; the resume (batch flag along) pays the team", async () => {
    const coin = launchedCoin();
    const e = draft("2098-05-06T00:00:00.000Z");
    cleanups.push(() => metas(e, coin.mint).forEach((k) => db.deleteMeta(k)));
    let claims = 0;
    const deps = (prepare: () => Promise<void>): ClaimDeps => ({
      ensureConfig: async () => {},
      prepareRound: prepare,
      claimCoin: async (_e, c) => { if (c.mint === coin.mint) claims += 1; return c.mint === coin.mint ? 1_000n : 0n; },
      currentHolders: async () => [],
    });
    await claimRemainingCoins(e, deps(async () => { throw new Error("batch add still in flight"); }));
    expect(claims).toBe(0); // nothing claimed: no coin is paid when the batch is not ready
    expect(db.listEpochCoinHarvests(e)).toHaveLength(0);
    expect(db.getMeta(`claim_team_collect:${e}:${coin.mint}`)).toBe("1"); // the decision stays for the resume
    await claimRemainingCoins(e, deps(async () => {}));
    expect(claims).toBe(1);
    expect(db.listEpochCoinHarvests(e).find((h) => h.mint === coin.mint)?.teamZats).toBe("1000");
    expect(db.combineEpochCoinShares(e).size).toBe(0);
    for (const k of metas(e, coin.mint)) expect(db.getMeta(k)).toBeNull();
  });

  test("the env value is pool by default and refuses anything but pool or team", () => {
    expect(parseNoHolderFees(undefined)).toBe("pool");
    expect(parseNoHolderFees("")).toBe("pool");
    expect(parseNoHolderFees("team")).toBe("team");
    expect(() => parseNoHolderFees("Team")).toThrow(/PAD_NO_HOLDER_FEES/);
    expect(() => parseNoHolderFees("1")).toThrow(/PAD_NO_HOLDER_FEES/);
  });
});

describe("the weights are frozen when a claim starts", () => {
  test("a wallet that buys while the claim waits for approval gets nothing; the share follows who held when the claim started", async () => {
    (config.epoch.snapshots as { minWindowSamples: number }).minWindowSamples = 0;
    const coin = launchedCoin();
    const holder = w();
    const lateBuyer = w();
    let approved = false;
    let holdersNow = [{ wallet: holder, balance: 100n }];
    const deps: ClaimDeps = {
      ensureConfig: async () => {},
      claimCoin: async (e, c) => {
        if (c.mint !== coin.mint) return 0n;
        if (!approved) {
          // what the real claim does before it waits: its progress row is durable, then the proposal waits for the owner
          db.recordClaimSigned({ epochId: e, mint: c.mint, kind: "trading", sig: w(), rawTx: "", lastValidBlockHeight: 0, phase: "await" });
          throw new Error("waiting for approval");
        }
        return 1_000n;
      },
      currentHolders: async (mint) => (mint === coin.mint ? holdersNow : []),
    };
    const e = draft("2098-05-01T00:00:00.000Z");
    cleanups.push(() => db.getDb().query("DELETE FROM claim_progress WHERE epochId = $e").run({ $e: e }));
    await claimRemainingCoins(e, deps);
    expect(db.listEpochCoinHarvests(e)).toHaveLength(0);
    // the proposal is public: someone buys a large bag and the first holder sells half before the claim completes
    holdersNow = [{ wallet: holder, balance: 50n }, { wallet: lateBuyer, balance: 10_000n }];
    approved = true;
    await claimRemainingCoins(e, deps);
    const shares = db.combineEpochCoinShares(e);
    expect(shares.get(lateBuyer)).toBeUndefined();
    expect((shares.get(holder) ?? 0n) > 0n).toBe(true);
    expect(db.getMeta(`claim_weights:${e}:${coin.mint}`)).toBeNull(); // cleared once recorded
  });

  test("a proposal that was rejected or expired does not re-take the list: the replacement claim pays the list taken before the first", async () => {
    (config.epoch.snapshots as { minWindowSamples: number }).minWindowSamples = 0;
    const coin = launchedCoin();
    const holder = w();
    const lateBuyer = w();
    let step = 0;
    let holdersNow = [{ wallet: holder, balance: 100n }];
    const deps: ClaimDeps = {
      ensureConfig: async () => {},
      claimCoin: async (e, c) => {
        if (c.mint !== coin.mint) return 0n;
        step += 1;
        if (step === 1) {
          // the proposal goes on chain, then is rejected: the engine forgets the row so a fresh one can be built
          db.recordClaimSigned({ epochId: e, mint: c.mint, kind: "trading", sig: w(), rawTx: "", lastValidBlockHeight: 0, phase: "await" });
          db.clearUnlandedClaim(e, c.mint, "trading");
          throw new Error("proposal rejected");
        }
        return 1_000n;
      },
      currentHolders: async (mint) => (mint === coin.mint ? holdersNow : []),
    };
    const e = draft("2098-06-01T00:00:00.000Z");
    cleanups.push(() => db.getDb().query("DELETE FROM claim_progress WHERE epochId = $e").run({ $e: e }));
    await claimRemainingCoins(e, deps);
    holdersNow = [{ wallet: holder, balance: 100n }, { wallet: lateBuyer, balance: 10_000n }];
    await claimRemainingCoins(e, deps);
    const shares = db.combineEpochCoinShares(e);
    expect(shares.get(lateBuyer)).toBeUndefined();
    expect((shares.get(holder) ?? 0n) > 0n).toBe(true);
  });

  test("a claim started before the freeze existed falls back to the least balance across the window and now: a buy after its proposal earns nothing", async () => {
    (config.epoch.snapshots as { minWindowSamples: number }).minWindowSamples = 0;
    const coin = launchedCoin();
    const holder = w();
    const lateBuyer = w();
    const at = "2098-07-01T00:00:00.000Z";
    const e = draft(at);
    cleanups.push(() => db.getDb().query("DELETE FROM claim_progress WHERE epochId = $e").run({ $e: e }));
    db.insertHolderSample(coin.mint, "2098-06-30T12:00:00.000Z", [{ wallet: holder, balance: 100n }]);
    // what an older engine left: a claim in progress and no frozen list
    db.recordClaimSigned({ epochId: e, mint: coin.mint, kind: "trading", sig: w(), rawTx: "", lastValidBlockHeight: 0, phase: "await" });
    const deps: ClaimDeps = {
      ensureConfig: async () => {},
      claimCoin: async (_e, c) => (c.mint === coin.mint ? 1_000n : 0n),
      currentHolders: async (mint) => (mint === coin.mint ? [{ wallet: holder, balance: 100n }, { wallet: lateBuyer, balance: 10_000n }] : []),
    };
    await claimRemainingCoins(e, deps);
    const shares = db.combineEpochCoinShares(e);
    expect(shares.get(lateBuyer)).toBeUndefined();
    expect((shares.get(holder) ?? 0n) > 0n).toBe(true);
  });
});

describe("a bucket held 30 days joins the next paying round", () => {
  test("the bucket's age starts when it first holds money, stays while it holds, and clears when it empties", () => {
    const m = w();
    cleanups.push(() => db.setOrphanedCoinProceeds(m, 0n));
    db.setOrphanedCoinProceeds(m, 100n);
    const since = db.listOrphanedCoinProceeds().find((o) => o.mint === m)!.sinceAt!;
    expect(Date.now() - Date.parse(since) < 5_000).toBe(true);
    db.setOrphanedCoinProceeds(m, 250n);
    expect(db.listOrphanedCoinProceeds().find((o) => o.mint === m)).toMatchObject({ amountZats: "250", sinceAt: since });
    db.setOrphanedCoinProceeds(m, 0n);
    expect(db.listOrphanedCoinProceeds().find((o) => o.mint === m)).toBeUndefined();
    expect((db.getDb().query("SELECT sinceAt FROM coin_orphaned_zats WHERE mint = $m").get({ $m: m }) as { sinceAt: string | null }).sinceAt).toBeNull();
  });

  test("a stale bucket is recorded as a harvest under its own mint: a quarter to the team, the rest pro rata to this round's paid holders; a young one waits", () => {
    const now = Date.parse("2098-05-01T00:00:00.000Z");
    const stale = w();
    const young = w();
    bucket(stale, 4_000n, iso(now - (config.epoch.orphanReleaseDays + 1) * DAY));
    bucket(young, 9_000n, iso(now - (config.epoch.orphanReleaseDays - 1) * DAY));
    const paying = w();
    const [a, b] = [w(), w()];
    const e = draft(iso(now));
    db.recordEpochCoinHarvest(e, paying, 10_000n, [{ wallet: a, amount: 2_500n }, { wallet: b, amount: 7_500n }], 0n, 0n);

    releaseStaleOrphans(e, now);

    const released = db.listEpochCoinHarvests(e).find((h) => h.mint === stale);
    expect(released).toMatchObject({ soldForZatsQuote: "4000", teamZats: "1000" });
    expect(ORPHAN_RELEASE_TEAM_BPS).toBe(2_500);
    // The shares written under the orphaned mint (other tests leave buckets in the shared database, released here too at this far-off `now`).
    const shares = new Map(db.listEpochCoinShares(e).filter((r) => r.mint === stale).map((r) => [r.wallet, BigInt(r.amountZats)]));
    expect(shares.get(a)).toBe(750n); // 3,000 to the holders, 1:3
    expect(shares.get(b)).toBe(2_250n);
    expect(db.combineEpochCoinShares(e).get(a)! >= 2_500n + 750n).toBe(true);
    expect(db.getOrphanedCoinProceeds(stale)).toBe(0n);
    expect(db.getOrphanedCoinProceeds(young)).toBe(9_000n);
    expect(db.listEpochCoinHarvests(e).some((h) => h.mint === young)).toBe(false);
  });

  test("a round that pays nobody releases nothing: the bucket waits for one that does", () => {
    const now = Date.parse("2098-06-01T00:00:00.000Z");
    const stale = w();
    bucket(stale, 4_000n, iso(now - 40 * DAY));
    const e = draft(iso(now));
    releaseStaleOrphans(e, now);
    expect(db.getOrphanedCoinProceeds(stale)).toBe(4_000n);
    expect(db.listEpochCoinHarvests(e)).toEqual([]);
  });

  test.if(devtoolPresent())("the treasury view lists each bucket with when it started and when it is due to join a round (reads the treasury wallet)", async () => {
    const m = w();
    const since = "2098-07-01T00:00:00.000Z";
    bucket(m, 777n, since);
    const view = await getTreasuryView();
    expect(view.orphaned.find((o) => o.mint === m)).toEqual({ mint: m, amountZats: "777", sinceAt: since, releaseAt: iso(Date.parse(since) + config.epoch.orphanReleaseDays * DAY) });
    expect(BigInt(view.orphanedZats) >= 777n).toBe(true);
  });
});
