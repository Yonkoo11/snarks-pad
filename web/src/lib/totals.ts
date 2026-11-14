import type { Epoch } from './types'

export interface PayoutTotals {
  rounds: number
  /** Payments made, not people: a wallet paid in three rounds counts three times. */
  payments: number
  paidZats: bigint
  shieldedBatches: number
  firstAt: string | null
}

/** All-time sums over the rounds the engine lists. Rounds that paid nothing still count as rounds. */
export function payoutTotals(epochs: Epoch[]): PayoutTotals {
  let payments = 0
  let paidZats = 0n
  let shieldedBatches = 0
  for (const e of epochs) {
    payments += e.solanaPayouts.count + e.shielded.count
    paidZats += BigInt(e.solanaPayouts.totalZats || '0') + BigInt(e.shielded.totalZats || '0')
    if (e.shielded.count > 0 && e.shielded.zcashTxids.length > 0) shieldedBatches += 1
  }
  const first = epochs.reduce<string | null>((a, e) => (a === null || e.at < a ? e.at : a), null)
  return { rounds: epochs.length, payments, paidZats, shieldedBatches, firstAt: first }
}

export interface FeeFlow {
  claimedZats: bigint
  holdersZats: bigint
  teamZats: bigint
  /** Delivering shielded rewards, paid out of the team share. Rounds whose swap is not resolved yet count 0. */
  deliveryCostZats: bigint
  /** Each part's share of what was claimed, in basis points (10000 = all of it); 0 when nothing was claimed. */
  holdersBps: number
  teamBps: number
}

/** Where all the claimed fees went, added up over the listed rounds. */
export function feeFlow(epochs: Epoch[]): FeeFlow {
  let claimedZats = 0n
  let holdersZats = 0n
  let teamZats = 0n
  let deliveryCostZats = 0n
  for (const e of epochs) {
    claimedZats += BigInt(e.harvestedZats || '0')
    holdersZats += BigInt(e.split.holdersZats || '0')
    teamZats += BigInt(e.split.teamZats || '0')
    deliveryCostZats += BigInt(e.split.deliveryCostZats || '0')
  }
  const bps = (n: bigint): number => (claimedZats > 0n ? Number((n * 10000n) / claimedZats) : 0)
  return { claimedZats, holdersZats, teamZats, deliveryCostZats, holdersBps: bps(holdersZats), teamBps: bps(teamZats) }
}
