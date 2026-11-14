import { describe, expect, test } from 'bun:test'
import { payoutTotals } from '../src/lib/totals'
import type { Epoch } from '../src/lib/types'

const round = (at: string, sol: [number, string], shd: [number, string, string[]]): Epoch =>
  ({
    id: at, at, coinMints: [], harvestedZats: '0',
    solanaPayouts: { count: sol[0], totalZats: sol[1], sigs: [] },
    shielded: { count: shd[0], totalZats: shd[1], swap: { provider: 'near-1click', ref: 'x' }, zcashTxids: shd[2] },
    feeZats: '0', status: 'ok',
    split: { holdersZats: '0', teamZats: '0', deliveryCostZats: null, teamNetZats: null, holderShortfallZats: '0' },
  }) as Epoch

describe('payoutTotals', () => {
  test('no rounds gives zeros and no first date', () => {
    expect(payoutTotals([])).toEqual({ rounds: 0, payments: 0, paidZats: 0n, shieldedBatches: 0, firstAt: null })
  })
  test('the three live rounds add up to 30,594,749 zats over 111 payments', () => {
    const t = payoutTotals([
      round('2026-10-13T08:50:55Z', [62, '27339512'], [0, '0', []]),
      round('2026-10-12T07:58:27Z', [47, '3073969'], [0, '0', []]),
      round('2026-10-07T13:10:54Z', [0, '0'], [2, '181268', ['tx']]),
    ])
    expect(t).toEqual({ rounds: 3, payments: 111, paidZats: 30594749n, shieldedBatches: 1, firstAt: '2026-10-07T13:10:54Z' })
  })
  test('a shielded round with no Zcash transaction id is not counted as a batch', () => {
    expect(payoutTotals([round('2026-10-07T00:00:00Z', [0, '0'], [2, '5', []])]).shieldedBatches).toBe(0)
  })
})

import { feeFlow } from '../src/lib/totals'

describe('feeFlow', () => {
  const r = (claimed: string, holders: string, team: string, cost: string | null): Epoch =>
    ({ ...round('2026-10-01T00:00:00Z', [0, '0'], [0, '0', []]), harvestedZats: claimed, split: { holdersZats: holders, teamZats: team, deliveryCostZats: cost, teamNetZats: null, holderShortfallZats: '0' } }) as Epoch
  test('no rounds is all zeros', () => {
    expect(feeFlow([])).toEqual({ claimedZats: 0n, holdersZats: 0n, teamZats: 0n, deliveryCostZats: 0n, holdersBps: 0, teamBps: 0 })
  })
  test('adds the rounds and reads a 31.25 / 68.75 split in bps; an unresolved cost counts 0', () => {
    const f = feeFlow([r('1600', '500', '1100', '5'), r('400', '125', '275', null)])
    expect(f).toEqual({ claimedZats: 2000n, holdersZats: 625n, teamZats: 1375n, deliveryCostZats: 5n, holdersBps: 3125, teamBps: 6875 })
  })
})
