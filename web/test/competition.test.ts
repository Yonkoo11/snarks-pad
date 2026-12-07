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
    const end = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10)
    expect(windowText({ start: '2020-01-01', end })).toMatch(/^It runs from 1 Jan 2020 to .+, UTC, 14 days\.$/)
  })
  test('after the last day the text is in the past tense', () => {
    expect(windowText({ start: '2020-01-01', end: '2020-01-14' })).toBe('It ran from 1 Jan 2020 to 14 Jan 2020, UTC, 14 days.')
  })
  test('the page source has no leftover placeholder', () => {
    const src = readFileSync(fileURLToPath(new URL('../src/routes/Creators.svelte', import.meta.url)), 'utf8')
    expect(src).not.toMatch(/\[START\]|\[END\]|PRIZE WALLET|TODO|DRAFT/)
  })
})
