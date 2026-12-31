// VITE_CHART_SOURCE=recorded keeps every visitor's browser off GeckoTerminal: no candle, stats, trade or pool-lookup read leaves for it,
// and a graduated coin is no exception (its trading pool is looked up at the provider when the switch is not set).
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

// candleSource imports api.ts, which reads location.href when it loads; bun test has no window
;(globalThis as { location?: unknown }).location ??= { href: 'http://localhost/', search: '', hash: '' }
const { geckoCandles, loadCandles } = await import('../src/lib/candleSource')
const { poolStats, poolTrades, tradingPool } = await import('../src/lib/pool')

const env = import.meta.env as Record<string, string | undefined>
const realFetch = globalThis.fetch
const before = env.VITE_CHART_SOURCE
let asked: string[] = []

beforeEach(() => {
  asked = []
  globalThis.fetch = (async (u: unknown) => { asked.push(String(u)); return new Response('{"data":[]}', { status: 200 }) }) as unknown as typeof fetch
})
afterEach(() => {
  globalThis.fetch = realFetch
  if (before === undefined) delete env.VITE_CHART_SOURCE
  else env.VITE_CHART_SOURCE = before
})
const provider = () => asked.filter((u) => u.includes('geckoterminal'))

describe('the chart provider switch', () => {
  test('recorded: no read of any kind goes to the provider', async () => {
    env.VITE_CHART_SOURCE = 'recorded'
    await Promise.allSettled([geckoCandles('off1', '1h'), poolStats('off2'), poolTrades('off3', 'm'), loadCandles({ mint: 'm', pool: 'off4', tf: '1h', mode: 'mainnet' })])
    expect(provider()).toEqual([])
  })
  test('recorded: a graduated coin keeps the pool the pad names, without asking the provider for another', async () => {
    env.VITE_CHART_SOURCE = 'recorded'
    expect(await tradingPool('gradOff', 'curvePool', 'graduated')).toBe('curvePool')
    expect(provider()).toEqual([])
  })
  test('not set: the provider is read on mainnet, as before', async () => {
    delete env.VITE_CHART_SOURCE
    await tradingPool('gradOn', 'curvePool', 'graduated')
    expect((await loadCandles({ mint: 'm', pool: 'on1', tf: '1h', mode: 'mainnet' })).source).toBe('geckoterminal')
    expect(provider()).toHaveLength(2)
  })
})

test('the round check says its memo match does not cover who signed it', () => {
  const src = readFileSync(new URL('../src/components/VerifyRound.svelte', import.meta.url), 'utf8')
  expect(src).toContain('Who signed it is not checked here.')
  expect(src).not.toContain('The Solana memo says the same hash')
})
