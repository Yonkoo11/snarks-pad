import { expect, test } from 'bun:test'
import { parseCreatorPct, shareOfFee, shareLine } from './creatorShare'

test('parses whole percents 0..100 only', () => {
  expect(parseCreatorPct('0')).toBe(0)
  expect(parseCreatorPct(' 100 ')).toBe(100)
  for (const bad of ['', '101', '-1', '12.5', '1e2', 'abc', '0x10', '1000']) expect(parseCreatorPct(bad)).toBeNull()
})

test('matches the engine split: 0.8X creator, holders min(25, rest), team the rest', () => {
  expect(shareOfFee(0)).toEqual({ meteora: 20, creator: 0, holders: 25, team: 55 })
  expect(shareOfFee(100)).toEqual({ meteora: 20, creator: 80, holders: 0, team: 0 })
  const s = shareOfFee(68.75)
  expect(s.holders).toBe(25); expect(s.team).toBeCloseTo(0, 9)
  expect(shareOfFee(69).holders).toBeCloseTo(24.8, 9)
  for (let p = 0; p <= 100; p++) { const x = shareOfFee(p); expect(x.meteora + x.creator + x.holders + x.team).toBeCloseTo(100, 9) }
})

test('the line says nothing for holders and team at 100%', () => {
  expect(shareLine(100)).toContain('holders nothing')
  expect(shareLine(100)).toContain('the team nothing')
})
