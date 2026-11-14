// The creator's typed share of the trading fee, and what it leaves holders and the team. Mirrors engine/src/dbc/tiers.ts (teamShareOfClaimBps):
// Meteora keeps 20% of every fee; the creator takes `pct` of the other 80%; holders get 25% of the whole fee while the pad's part is above 25%,
// the team gets the rest. Above a 68.75% creator share holders get what is left of the pad's part, and the team gets nothing.
export const HOLDERS_DEFAULT_PCT = 25

/** The typed text as a whole percent 0..100, or null when it is not one (blank is null too: the caller treats blank as "the tier's own share"). */
export function parseCreatorPct(text: string): number | null {
  const t = text.trim()
  if (!/^\d{1,3}$/.test(t)) return null
  const n = Number(t)
  return n <= 100 ? n : null
}

export interface ShareOfFee { meteora: number; creator: number; holders: number; team: number } // each in percent of the whole fee, adding up to 100

export function shareOfFee(pct: number): ShareOfFee {
  const creator = 0.8 * pct
  const claimed = 80 - creator
  const holders = Math.min(HOLDERS_DEFAULT_PCT, claimed)
  return { meteora: 20, creator, holders, team: claimed - holders }
}

const nice = (n: number) => String(Math.round(n * 100) / 100)

/** One plain line for the form: what each side gets of every fee at this creator share. */
export function shareLine(pct: number): string {
  const s = shareOfFee(pct)
  const holders = s.holders === HOLDERS_DEFAULT_PCT ? `holders ${nice(s.holders)}% (the default)` : s.holders === 0 ? 'holders nothing' : `holders ${nice(s.holders)}%, less than the usual 25%`
  return `Of every fee: you ${nice(s.creator)}%, ${holders}, the team ${s.team === 0 ? 'nothing' : nice(s.team) + '%'}, Meteora 20%.`
}
