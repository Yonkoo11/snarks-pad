import { describe, expect, test } from 'bun:test'
// shieldedPlan imports api.ts, which reads location.href when it loads; bun test has no window
;(globalThis as { location?: unknown }).location ??= { href: 'http://localhost/', search: '', hash: '' }
const { shieldedAddrProblem, savePlan, readPlan, clearPlan } = await import('../src/lib/shieldedPlan')

describe('shielded plan', () => {
  test('accepts a unified address, empty is no problem', () => {
    expect(shieldedAddrProblem('u1abcdef')).toBeNull()
    expect(shieldedAddrProblem('  ')).toBeNull()
  })
  test('refuses transparent, Sapling-only and junk', () => {
    expect(shieldedAddrProblem('t1abc')).toContain('cannot receive shielded')
    expect(shieldedAddrProblem('zs1abc')).toContain('cannot receive shielded')
    expect(shieldedAddrProblem('hello')).toContain('not a Zcash unified')
  })
  test('without browser storage it reads nothing and does not throw', () => {
    expect(readPlan()).toBeNull()
    savePlan({ wallet: 'w', zcashAddress: 'u1x' })
    clearPlan()
  })
  test('round trip through storage', () => {
    const m = new Map<string, string>()
    ;(globalThis as any).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
    savePlan({ wallet: 'W', zcashAddress: 'u1x' })
    expect(readPlan()).toEqual({ wallet: 'W', zcashAddress: 'u1x' })
    clearPlan()
    expect(readPlan()).toBeNull()
    delete (globalThis as any).localStorage
  })
})
