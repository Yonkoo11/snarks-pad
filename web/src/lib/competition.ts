// The creator competition's open facts, in one place. Null means "not decided yet": the page says so in words and never shows a blank.
// Fill these in (and nothing else) before the tweet goes out; test/competition.test.ts checks the page copy against them.
export const COMPETITION = {
  start: '2026-11-04' as string | null,    // 'YYYY-MM-DD', UTC, first day
  end: '2026-11-17' as string | null,    // 'YYYY-MM-DD', UTC, last day (14 days in all)
  prizeWallet: null as string | null, // the Solana wallet the prizes are paid from
  scriptUrl: 'https://gist.github.com/Yonkoo11/1da635de50e78a982ca4b1b918f62503' as string | null,  // public link to score.py
} as const

export const PRIZE_POOL = '11,000,000'
export const MIN_HOLDERS = 75
export const MIN_DAYS = 3

/** "from 4 Nov to 17 Nov 2026 (UTC)" once both dates are set, otherwise a plain sentence saying they are coming. */
export function windowText(c: { start: string | null; end: string | null } = COMPETITION): string {
  if (!c.start || !c.end) return 'The 14 days start on a date we will announce before it begins.'
  const f = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  return `It runs from ${f(c.start)} to ${f(c.end)}, UTC, 14 days.`
}
