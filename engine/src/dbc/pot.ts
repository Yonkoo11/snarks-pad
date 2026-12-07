// GET /api/coins/:mint/pot docs/API.md v2.6: the fee a coin's pool has accrued for the pad and nobody has claimed yet, what
// part of it is the holders', when the keeper loop next runs a round, and what the last round paid. The accrued numbers are the
// pool's own fee counters read through the Meteora SDKs and kept for POT_MAX_AGE_MS; nothing here claims, signs or pays, and it
// imports nothing from the keeper side (INV-17).
import { PublicKey } from "@solana/web3.js";
import { getUnClaimLpFee } from "@meteora-ag/cp-amm-sdk";
import { config } from "../config";
import { getDbcClient } from "../solana";
import { viewCpAmm } from "./cpAmm";
import * as db from "../db";
import type { CoinRow } from "../db";
import { splitClaim } from "../epoch/split";
import { computeAllLastPayouts, type LastPayout } from "../epoch/publicView";
import { NEXT_EPOCH_AT_META } from "../ledger";
import { makeTtlMemo } from "../util/memo";
import { expectedFeeClaimer } from "./config";
import { STATS_MAX_AGE_MS } from "./marketStats";
import { coinCreatorPct, coinTier, makeReadCache } from "./read";
import { teamShareOfClaimBps } from "./tiers";

export const POT_MAX_AGE_MS = Number(process.env.PAD_POT_MAX_AGE_MS ?? 10_000);

export interface PotView {
  accruedZats: string;
  holdersZats: string;
  teamZats: string;
  minClaimZats: string;
  nextPayoutAt: string | null;
  lastPayout: LastPayout | null;
  asOf: string;
}

export interface Accrued {
  curve: bigint;
  pool: bigint;
  readAtMs: number;
}

/** The address the coin's config names as fee claimer: the owner of the partner's locked position on the graduated pool. */
function feeClaimerOf(coin: CoinRow): PublicKey | null {
  const row = coin.configId ? db.getDbcConfig(coin.configId) : null;
  return row ? new PublicKey(row.feeClaimer) : expectedFeeClaimer();
}

/** The unclaimed ZEC fee of the partner's locked position(s) in a graduated coin's DAMM v2 pool: the same sum the keeper's claim uses. */
async function positionFeeZats(coin: CoinRow): Promise<bigint> {
  const claimer = feeClaimerOf(coin);
  if (!claimer) return 0n;
  const cp = viewCpAmm();
  const dammPool = new PublicKey(coin.dammPool!);
  const pool = await cp.fetchPoolState(dammPool);
  const positions = await cp.getUserPositionByPool(dammPool, claimer);
  const quoteIsA = pool.tokenAMint.equals(config.solana.dbc.quoteMint);
  return positions.reduce((sum, p) => {
    const fee = getUnClaimLpFee(pool, p.positionState);
    return sum + BigInt((quoteIsA ? fee.feeTokenA : fee.feeTokenB).toString());
  }, 0n);
}

async function readAccrued(coin: CoinRow): Promise<Accrued> {
  const { current } = await getDbcClient().state.getPoolFeeMetrics(coin.poolId!);
  const curve = BigInt(current.partnerQuoteFee.toString()); // QuoteToken fee mode: the partner's fee accrues in ZEC
  const pool = coin.dammPool ? await positionFeeZats(coin) : 0n;
  return { curve, pool, readAtMs: Date.now() };
}

/** A coin's accrued, unclaimed partner fee, read at most once per window per coin; a failed read is not kept. */
export const accruedFees = makeReadCache(readAccrued, (c: CoinRow) => `${c.mint}:${c.poolId}:${c.dammPool ?? ""}`, POT_MAX_AGE_MS);

/** The newest paying epoch of every coin, worked out for all coins in one pass and kept as long as the other public totals. */
const lastPayouts = makeTtlMemo(() => computeAllLastPayouts(), STATS_MAX_AGE_MS);

/** For tests: forget the kept last payouts. */
export function clearPotCaches(): void {
  lastPayouts.clear();
}

/** The pot view from what was read: the accrued fee split the way an epoch splits what it claims, the next round's time and the last payout. */
export function buildPot(accrued: Accrued, tierBps: number, nextPayoutAt: string | null, lastPayout: LastPayout | null, creatorPct?: number): PotView {
  const total = accrued.curve + accrued.pool;
  const { holders, team } = splitClaim(total, teamShareOfClaimBps(tierBps, config.epoch.team.shareBps, creatorPct));
  return {
    accruedZats: total.toString(),
    holdersZats: holders.toString(),
    teamZats: team.toString(),
    minClaimZats: config.epoch.minClaimZats.toString(),
    nextPayoutAt,
    lastPayout,
    asOf: new Date(accrued.readAtMs).toISOString(),
  };
}

export async function potOf(coin: CoinRow): Promise<PotView> {
  return buildPot(await accruedFees(coin), coinTier(coin), db.getMeta(NEXT_EPOCH_AT_META), lastPayouts.get().get(coin.mint) ?? null, coinCreatorPct(coin));
}

/** GET /api/pot: the pots of every coin the board lists, added up: what is waiting for holders across the pad right now. */
export interface PadPotView {
  accruedZats: string;
  holdersZats: string;
  teamZats: string;
  /** Coins whose pot was read and is in the sum. */
  coins: number;
  /** Coins whose pool could not be read this time; their pots are not in the sum. */
  unread: number;
  nextPayoutAt: string | null;
  asOf: string;
}

/** The pad's pot is one read for everyone who asks within this window: one home-page poll should not cost one chain read per coin per visitor. */
export const PAD_POT_MAX_AGE_MS = Number(process.env.PAD_PAD_POT_MAX_AGE_MS ?? 30_000);

/** The sum of what was read; the oldest read dates it. Every coin unread is counted, never guessed. All unread = nothing to show, so the caller answers 503. */
export function buildPadPot(read: Array<Accrued & { tierBps: number; creatorPct?: number }>, unread: number, nextPayoutAt: string | null, nowMs: number = Date.now()): PadPotView {
  if (read.length === 0 && unread > 0) throw new Error(`the pad's pot: none of ${unread} coins could be read`);
  // Each coin is split at its own tier's team share, then added up (the shares differ by tier).
  let total = 0n, holders = 0n, team = 0n;
  for (const a of read) {
    const coinTotal = a.curve + a.pool;
    const split = splitClaim(coinTotal, teamShareOfClaimBps(a.tierBps, config.epoch.team.shareBps, a.creatorPct));
    total += coinTotal; holders += split.holders; team += split.team;
  }
  const oldest = read.reduce((t, a) => Math.min(t, a.readAtMs), nowMs);
  return { accruedZats: total.toString(), holdersZats: holders.toString(), teamZats: team.toString(), coins: read.length, unread, nextPayoutAt, asOf: new Date(oldest).toISOString() };
}

/** A coin refused as `paced` (the shared RPC queue was full of other reads at that moment, nothing wrong with the chain) is asked again after a short wait,
 * so a burst elsewhere no longer leaves most of the pot unread (2026-11-20: 18 of 42 coins unread on the live page, 42 failing at once at 14:56, 15:25, 17:05). */
export const PACED_RETRIES = 3;
export const PACED_RETRY_WAIT_MS = 1_500;
export async function readWhenPaced<T>(read: () => Promise<T>, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
    } catch (e) {
      if (attempt >= PACED_RETRIES || !/\(paced\)/.test((e as Error)?.message ?? "")) throw e;
      await sleep(PACED_RETRY_WAIT_MS);
    }
  }
}

async function readPadPot(coins: CoinRow[]): Promise<PadPotView> {
  // One coin at a time: all coins at once overran the RPC pacer's queue, so pot reads failed as `paced` and starved launches of their chain turns.
  const results: PromiseSettledResult<Accrued>[] = [];
  for (const c of coins) results.push(...(await Promise.allSettled([readWhenPaced(() => accruedFees(c))])));
  const read: Array<Accrued & { tierBps: number; creatorPct: number }> = [];
  for (const [i, r] of results.entries()) {
    try {
      if (r.status === "rejected") throw r.reason;
      read.push({ ...r.value, tierBps: coinTier(coins[i]!), creatorPct: coinCreatorPct(coins[i]!) }); // throws when the coin's setup is not recorded: that coin is unread, not the whole pot
    } catch (e) {
      console.error(`[pot] ${coins[i]!.mint} not read: ${(e as Error)?.message ?? e}`);
    }
  }
  return buildPadPot(read, results.length - read.length, db.getMeta(NEXT_EPOCH_AT_META));
}

let padPotKept: { atMs: number; coins: string; value: Promise<PadPotView> } | null = null;

/** The last pot that was read in full, for the same coin list: served while a fresh read runs or fails (2026-10-28: /api/pot was a 503 for good once the
 * per-coin reads, one at a time, outgrew the route's 4 s deadline on a slow RPC). */
let padPotLastGood: { coins: string; value: PadPotView; atMs: number } | null = null;

/** How old the last good pot may be and still be served while a fresh read runs. Older than this, the caller waits for the fresh read (or gets its error): 2026-11-19 the first visitor after a quiet spell was shown a pot from 18 hours before, with 25 of 42 coins missing. */
export const PAD_POT_STALE_MAX_MS = Number(process.env.PAD_PAD_POT_STALE_MAX_MS ?? 600_000);

/** The pad's pot for `coins` (the board's launched coins), read at most once per PAD_POT_MAX_AGE_MS for the same list. Once a read has succeeded, a later
 * one that is due runs in the background and the last good pot is served meanwhile; a failed read is not kept. */
export function padPotOf(coins: CoinRow[], now: number = Date.now()): Promise<PadPotView> {
  const key = coins.map((c) => c.mint).join(",");
  if (padPotKept && padPotKept.coins === key && now - padPotKept.atMs < PAD_POT_MAX_AGE_MS && now >= padPotKept.atMs) return padPotKept.value;
  const value = readPadPot(coins);
  const kept = { atMs: now, coins: key, value };
  padPotKept = kept;
  value.then(
    (v) => {
      padPotLastGood = { coins: key, value: v, atMs: now };
    },
    () => {
      if (padPotKept === kept) padPotKept = null;
    },
  );
  if (padPotLastGood && padPotLastGood.coins === key && now - padPotLastGood.atMs < PAD_POT_STALE_MAX_MS) return Promise.resolve(padPotLastGood.value);
  return value;
}

/** For tests: forget the kept pad pot. */
export function clearPadPot(): void {
  padPotKept = null;
  padPotLastGood = null;
}
