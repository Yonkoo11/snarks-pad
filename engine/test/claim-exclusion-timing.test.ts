// Audit M3: the exclusion set must be fresh at the weight freeze, not one epoch late.
//   Before: claimOneCoin froze holder weights from recordedExcludedOwners() BEFORE claimCoin ran, and claimCoin was the
//   only thing that recorded a Squads multisig's members (dbc/squads.ts) and the keeper. So the very first Squads epoch
//   froze an empty exclusion set and paid a multisig member (or the keeper) who also held the coin a holder share.
//   Now: claimOneCoin calls deps.recordExclusions(coin) before the freeze; chainClaimDeps resolves the claimer there,
//   which records the members, so the freeze sees them. This test drives the ordering with a mock recordExclusions.
// Does NOT need the local validator: every dep is mocked, no chain tx is sent.
import { afterEach, describe, expect, test } from "bun:test";
import { Keypair } from "@solana/web3.js";
import * as db from "../src/db";
import { claimRemainingCoins, type ClaimDeps } from "../src/epoch/engine";
import { SQUADS_MEMBERS_META } from "../src/holders";

const w = () => Keypair.generate().publicKey.toBase58();

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
  db.setMeta(SQUADS_MEMBERS_META, "[]"); // the member list is global DB meta; reset it between tests
});

function draftEpoch(): string {
  const id = `epoch-excl-${crypto.randomUUID()}`;
  db.upsertEpoch({ id, at: new Date().toISOString(), coinMints: "[]", harvestedZats: "0", feeZats: "0", status: "harvesting", swapProvider: null, swapRef: null, swapState: "none", swapAmountOutZats: null, zcashTxids: "[]" });
  cleanups.push(() => db.deleteDraftEpoch(id));
  return id;
}

function launchedCoin(): db.CoinRow {
  const row: db.CoinRow = { mint: w(), name: "A", symbol: "A", imageUrl: "", description: "", creator: w(), createdAt: new Date().toISOString(), feeBps: 100, poolId: w(), mintDecimals: 6, status: "launched", configId: null };
  db.upsertCoin(row);
  cleanups.push(() => db.upsertCoin({ ...row, status: "pending" }));
  return row;
}

const confirmedTradingClaim = (epochId: string, mint: string, amount: bigint) => {
  db.recordClaimSigned({ epochId, mint, kind: "trading", sig: "sig-" + crypto.randomUUID(), rawTx: "AA==", lastValidBlockHeight: 10, phase: "single" });
  db.recordClaimConfirmed(epochId, mint, "trading", amount);
};

describe("audit M3: a Squads member is excluded from the FIRST epoch's holder shares", () => {
  test("recordExclusions records the member before the freeze, so a member who also holds the coin is not paid", async () => {
    db.setMeta(SQUADS_MEMBERS_META, "[]"); // the member list is empty at the start, as on a brand-new pad
    launchedCoin();
    const realHolder = w();
    const squadsMember = w(); // a multisig member who also happens to hold the coin
    const deps: ClaimDeps = {
      claimCoin: async (epochId, c) => { confirmedTradingClaim(epochId, c.mint, 1_000n); return 1_000n; },
      currentHolders: async () => [{ wallet: realHolder, balance: 100n }, { wallet: squadsMember, balance: 100n }],
      ensureConfig: async () => {}, // no chain in this test
      // what chainClaimDeps.recordExclusions does via claimerFor -> Squads: record the members before the freeze
      recordExclusions: async () => { db.setMeta(SQUADS_MEMBERS_META, JSON.stringify([squadsMember])); },
    };
    const draftId = draftEpoch();
    await claimRemainingCoins(draftId, deps);

    const shares = db.combineEpochCoinShares(draftId);
    expect(shares.get(squadsMember)).toBeUndefined(); // the member is excluded: not paid a holder share
    expect(shares.get(realHolder)).toBeGreaterThan(0n); // the one real holder takes the whole holder cut
  });

  test("control: WITHOUT recordExclusions (the old ordering) the member IS paid -- the bug this fix closes", async () => {
    db.setMeta(SQUADS_MEMBERS_META, "[]");
    launchedCoin();
    const realHolder = w();
    const squadsMember = w();
    const deps: ClaimDeps = {
      claimCoin: async (epochId, c) => { confirmedTradingClaim(epochId, c.mint, 1_000n); return 1_000n; },
      currentHolders: async () => [{ wallet: realHolder, balance: 100n }, { wallet: squadsMember, balance: 100n }],
      ensureConfig: async () => {}, // no chain in this test
      // no recordExclusions: the exclusion set is still empty at the freeze, exactly the pre-fix behaviour
    };
    const draftId = draftEpoch();
    await claimRemainingCoins(draftId, deps);

    const shares = db.combineEpochCoinShares(draftId);
    // The contrast with the fixed test above is the whole point: there the member is undefined (excluded); here,
    // with the pre-fix ordering, the member is paid a substantial holder share -- the leaked value M3 describes.
    const member = shares.get(squadsMember)!;
    const holder = shares.get(realHolder)!;
    expect(member).toBeGreaterThan(0n);
    expect(member).toBeGreaterThan(holder / 2n); // a near-equal cut, not a dust remainder
  });
});
