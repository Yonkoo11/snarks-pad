// The safety card's mock answers like the engine's GET /coins/:mint/checks: six rows, each pass or fail with a sentence, and allPass equals "every row passes".
import { describe, expect, test } from 'bun:test'

describe('safety card contract', () => {
  test('mock checks: six rows with the engine ids, a sentence each, allPass matches the rows', async () => {
    // the mock reads the page address at load time, so give it one before it is imported
    ;(globalThis as { location?: unknown }).location ??= { href: 'http://localhost/', search: '', hash: '' }
    const { api: mock } = await import('../src/lib/api')
    const coins = (await mock.coins()).coins
    const r = await mock.checks(coins[0].mint)
    expect(r.checks.map((c) => c.id)).toEqual(['mint_authority', 'freeze_authority', 'token_extensions', 'creator_share', 'top10_share', 'fee_config'])
    for (const c of r.checks) { expect(c.detail.length).toBeGreaterThan(5); expect(['pass', 'fail']).toContain(c.status) }
    expect(r.allPass).toBe(r.checks.every((c) => c.status === 'pass'))
    expect(r.limits.join(' ')).toContain('20%')
  })
})
