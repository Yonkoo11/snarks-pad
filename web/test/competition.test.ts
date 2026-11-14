// The creator competition page never shows a blank, and says "to be announced" in words until a value is set.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { windowText } from '../src/lib/competition'

describe('creator competition', () => {
  test('no dates yet: the text says so and has no brackets', () => {
    const t = windowText({ start: null, end: null })
    expect(t).toContain('announce')
    expect(t).not.toMatch(/[\[\]]/)
  })
  test('with dates: both ends are named in UTC', () => {
    expect(windowText({ start: '2026-11-10', end: '2026-11-23' })).toBe('It runs from 10 Nov 2026 to 23 Nov 2026, UTC, 14 days.')
  })
  test('the page source has no leftover placeholder', () => {
    const src = readFileSync(fileURLToPath(new URL('../src/routes/Creators.svelte', import.meta.url)), 'utf8')
    expect(src).not.toMatch(/\[START\]|\[END\]|PRIZE WALLET|TODO|DRAFT/)
  })
})
