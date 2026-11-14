// The fee numbers a visitor reads (coin page and How page table, via lib/fees.ts; the README table) must equal the engine's tier numbers, the ones GET /tiers sends.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { TIER_MENU_BPS } from '../../engine/src/dbc/reviewed'
import { tierShares } from '../../engine/src/dbc/tiers'
import { pctOfFee, pctOfTrade, sharesOfTier } from '../src/lib/fees'

const README = readFileSync(fileURLToPath(new URL('../../README.md', import.meta.url)), 'utf8')

const engineTier = (bps: number) => {
  const t = tierShares(bps)
  return { feeBps: bps, meteoraShareBps: t.meteoraBps, creatorShareBps: t.creatorBps, holderShareBps: t.holdersBps, teamShareBps: t.teamBps }
}

describe('fee split display', () => {
  test('every tier: the four shares add up to the whole fee and the percent-of-trade figures add up to the fee', () => {
    for (const bps of TIER_MENU_BPS) {
      const s = sharesOfTier(engineTier(bps))
      expect(s.holdersBps + s.teamBps + s.creatorBps + s.meteoraBps).toBe(10_000)
      const sum = [s.holdersBps, s.teamBps, s.creatorBps, s.meteoraBps].reduce((a, b) => a + Number(pctOfTrade(bps, b)), 0)
      expect(Math.round(sum * 1000) / 1000).toBe(bps / 100)
    }
  })

  test('the percent figures are exact for the live numbers (holders: 0.25 / 0.5 / 1 / 1.5 / 2.5 of every trade)', () => {
    const holders = TIER_MENU_BPS.map((bps) => pctOfTrade(bps, engineTier(bps).holderShareBps))
    expect(holders).toEqual(['0.25', '0.5', '1', '1.5', '2.5'])
    expect(pctOfFee(1000)).toBe('10')
    expect(pctOfFee(500)).toBe('5')
  })

  test('the README table has one row per tier and each cell equals the engine-derived percent of the trade', () => {
    const fmt = (v: string) => (v === '0' ? '0%' : `${Number(v).toFixed(2)}%`)
    for (const bps of TIER_MENU_BPS) {
      const s = sharesOfTier(engineTier(bps))
      const row = README.split('\n').find((l) => l.startsWith(`| ${bps / 100}% |`))
      expect(row).toBeDefined()
      const cells = row!.split('|').map((c) => c.trim()).filter(Boolean)
      expect(cells.slice(1, 5)).toEqual([s.meteoraBps, s.creatorBps, s.holdersBps, s.teamBps].map((b) => fmt(pctOfTrade(bps, b))))
    }
  })
})
