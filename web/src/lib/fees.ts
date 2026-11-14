// The fee split in one shape, whatever it came from: a coin's own tier fields (GET /coins), a tier of the launch menu
// (GET /tiers) or the published policy (GET /treasury). Every share is in bps of the whole trading fee and the four add
// up to 10000. Nothing is typed in: FeeSplit.svelte draws exactly these numbers.
import type { Coin, FeePolicy, Tier } from './types'

export interface FeeShares {
  feeBps: number
  holdersBps: number
  teamBps: number
  creatorBps: number
  meteoraBps: number
}

export function sharesOfCoin(c: Pick<Coin, 'feeBps' | 'claimedShareBps' | 'holderShareBps' | 'teamShareBps' | 'creatorShareBps'>): FeeShares {
  return {
    feeBps: c.feeBps, holdersBps: c.holderShareBps, teamBps: c.teamShareBps, creatorBps: c.creatorShareBps,
    meteoraBps: 10_000 - c.claimedShareBps - c.creatorShareBps,
  }
}

export function sharesOfTier(t: Pick<Tier, 'feeBps' | 'holderShareBps' | 'teamShareBps' | 'creatorShareBps' | 'meteoraShareBps'>): FeeShares {
  return { feeBps: t.feeBps, holdersBps: t.holderShareBps, teamBps: t.teamShareBps, creatorBps: t.creatorShareBps, meteoraBps: t.meteoraShareBps }
}

/** The published policy applied to a tier: Meteora's share comes off the top, the creator's next, and the pad splits what it claims. */
// creatorBps defaults to the live 1% tier's creator part (GET /api/tiers, 2026-11-01)
export function sharesFromPolicy(p: FeePolicy, feeBps = 100, creatorBps = 2000): FeeShares {
  const claimed = 10_000 - p.meteoraShareOfFeeBps - creatorBps
  const holders = p.holdersShareOfFeeBps ?? Math.floor((claimed * p.holdersShareOfClaimedBps) / 10_000)
  return { feeBps, holdersBps: holders, teamBps: claimed - holders, creatorBps, meteoraBps: p.meteoraShareOfFeeBps }
}

/** A share of the whole fee as a percent of the trade itself, in thousandths with trailing zeros trimmed: 6% fee x 500 bps = "0.3". Integer maths, no float noise. */
export function pctOfTrade(feeBps: number, shareBps: number): string {
  const thousandths = Math.round((feeBps * shareBps) / 1000)
  return String(thousandths / 1000)
}

/** A share of the fee as a percent of the fee: 1000 bps = "10". */
export function pctOfFee(shareBps: number): string {
  return String(Math.round(shareBps / 10) / 10)
}
