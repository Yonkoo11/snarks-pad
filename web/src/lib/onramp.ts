// "Buy with ZEC": the page's side of the engine's /onramp routes (docs/API.md). The words are the web's; every number and address is the engine's.
// The deposit is a Zcash transaction to a transparent address and the Solana wallet and amount stay public, so no copy here says "anonymous".
import { zec } from './format'

export interface OnrampInfo {
  minZats: string
  maxZats: string
  slippageBps: number
  /** What the swap can pay out: Solana ZEC (`zec`, the default) or native SOL (`sol`, for a wallet that needs rent and fees, such as a launch key). An older engine lists nothing, which means ZEC only. */
  assets?: ('zec' | 'sol')[]
  /** The engine asks for the private route (origin wallet and route hidden). */
  private?: boolean
}
export const onrampPaysSol = (info: OnrampInfo): boolean => (info.assets ?? []).includes('sol')
export interface OnrampQuote {
  depositAddress: string
  /** Send exactly this many zats. */
  amountInZats: string
  expectedOutZats: string
  minOutZats: string
  feeZats: string
  mint: string
  deadline: string
  timeEstimateSeconds: number | null
}
/** The SOL leg of the same swap: native SOL paid to the named wallet (a launch key). No fee field: the service quotes it inside the out amount. */
export interface OnrampSolQuote {
  asset: 'sol'
  depositAddress: string
  /** Send exactly this many zats. */
  amountInZats: string
  expectedOutLamports: string
  minOutLamports: string
  deadline: string
  timeEstimateSeconds: number | null
  private: boolean
}
export type OnrampState = 'waiting' | 'seen' | 'short' | 'processing' | 'done' | 'refunded' | 'failed'
export interface OnrampStatus {
  state: OnrampState
  receivedZats: string | null
  refundedZats: string | null
  solanaTx: string | null
  /** Done, but the private swap service withholds the amount and transaction and Solana showed nothing yet; the wallet balance is the truth. */
  detailsWithheld?: boolean
}
export interface OnrampSolStatus {
  asset: 'sol'
  state: OnrampState
  /** Read from the launch key's own balance change on Solana once the swap is done. */
  receivedLamports: string | null
  refundedZats: string | null
  solanaTx: string | null
  detailsWithheld?: boolean
}

/** 1 SOL = 1e9 lamports, shown with up to 4 decimals ("0.0211"). */
export function sol(lamports: string | bigint, decimals = 4): string {
  const n = BigInt(lamports)
  const whole = n / 1_000_000_000n
  const frac = (n % 1_000_000_000n).toString().padStart(9, '0').slice(0, decimals).replace(/0+$/, '')
  return frac ? `${whole}.${frac}` : `${whole}`
}

/** Where the fee stops mattering: the bridge keeps a flat 0.00022 ZEC, so below this a buy loses over 2% to it (probe 2026-10-24). */
export const ONRAMP_RECOMMENDED_ZATS = 1_000_000n

/** "0.01" -> 1000000n. Up to 8 decimals, digits only; anything else is null. */
export function parseZats(text: string): bigint | null {
  const m = /^(\d{1,9})(?:\.(\d{1,8}))?$/.exec(text.trim())
  if (!m) return null
  return BigInt(m[1]) * 100_000_000n + BigInt((m[2] ?? '').padEnd(8, '0'))
}

/** The amount typed, held against the engine's limits: the problem in words, or null when it can go to the engine. */
export function amountProblem(text: string, info: OnrampInfo): string | null {
  if (text.trim() === '') return null
  const z = parseZats(text)
  if (z === null) return 'Type a number such as 0.01.'
  if (z < BigInt(info.minZats)) return `The least this takes is ${zec(info.minZats, 5)} ZEC.`
  if (z > BigInt(info.maxZats)) return `The most this takes is ${zec(info.maxZats, 2)} ZEC.`
  return null
}

/** What the bridge keeps, as a percent of what was sent, one decimal ("2.2%"). */
export function feePercent(q: Pick<OnrampQuote, 'amountInZats' | 'feeZats'>): string {
  const inn = BigInt(q.amountInZats)
  if (inn === 0n) return '0%'
  const tenths = (BigInt(q.feeZats) * 1000n + inn / 2n) / inn
  return `${tenths / 10n}.${tenths % 10n}%`
}

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{35}$/
export const looksLikeRefundAddress = (v: string): boolean => /^t[13]/.test(v) && ADDRESS.test(v)

/** One line for each state, for the status area under the deposit address. */
export const STATE_TEXT: Record<OnrampState, string> = {
  waiting: 'Waiting for your ZEC. Send the exact amount to the address above.',
  seen: 'Your deposit is on the Zcash network. Waiting for it to confirm.',
  short: 'A deposit arrived but it is less than the amount quoted. Send the rest to the same address, or wait for the refund.',
  processing: 'Deposit received. The swap is running; this usually takes a few minutes.',
  done: 'Done. The ZEC is in your Solana wallet.',
  refunded: 'The swap did not go through and your ZEC was sent back to your refund address.',
  failed: 'The swap failed. If you sent ZEC, it is refunded to your refund address; check there first.',
}
/** The same lines when the swap pays SOL into the launch key instead of ZEC into the user's wallet. */
export const SOL_STATE_TEXT: Record<OnrampState, string> = {
  ...STATE_TEXT,
  waiting: 'Waiting for your ZEC. Send the exact amount to the address above from your Zcash wallet.',
  done: 'Done. The launch key has its SOL. Launching now.',
}
export const isFinal = (s: OnrampState): boolean => s === 'done' || s === 'refunded' || s === 'failed'

export function onrampErrorText(e: unknown): string {
  // by shape, not instanceof: api.ts needs a browser to load, and this file is tested without one
  const code = (e as { code?: unknown } | null)?.code
  if (typeof code !== 'string' || code === 'unreachable') return 'Could not reach the pad. Try again in a moment.'
  switch (code) {
    case 'bad_amount': return 'That amount is outside what the swap service takes.'
    case 'bad_wallet': return 'Connect a Solana wallet first; the ZEC arrives there.'
    case 'bad_refund_address': return 'That does not look like a Zcash address starting with t1 or t3. It is where your ZEC goes back if the swap fails.'
    case 'rate_limited': return 'Too many tries. Wait a minute and ask again.'
    case 'busy': return 'The pad is busy with quotes right now. Try again in a few minutes.'
    case 'not_available': return 'Buying with ZEC is not switched on here.'
    case 'bad_asset': return 'This pad does not pay the swap out in SOL yet, so it cannot fund a launch from a Zcash wallet.'
    default: return 'The swap service did not give a usable quote. Try again, or use the Jupiter link below.'
  }
}

/** The engine's quote validity (engine onramp.ts ONRAMP_QUOTE_VALIDITY_MS); the deadline is at most this far past the ask. */
const ONRAMP_QUOTE_VALIDITY_MS = 60 * 60_000
/** When the quote was asked (ms): the status check only looks at Solana transfers after this, so an older ZEC transfer is never shown as the delivery. */
export const quoteAskedAt = (q: Pick<OnrampQuote, 'deadline'>): number => Date.parse(q.deadline) - ONRAMP_QUOTE_VALIDITY_MS

/** A quote and the wallet it was for, kept in this browser so a reload while waiting for the deposit picks up where it was. */
export interface SavedDeposit { wallet: string; quote: OnrampQuote; refundAddress: string }
const KEY = (wallet: string) => `snarks.onramp.v2.${wallet}`
export function saveDeposit(d: SavedDeposit): void {
  try { localStorage.setItem(KEY(d.wallet), JSON.stringify(d)) } catch { /* no storage: the page just does not resume */ }
}
export function clearDeposit(wallet: string): void {
  try { localStorage.removeItem(KEY(wallet)) } catch { /* nothing to clear */ }
}
/** The saved deposit for this wallet, or null: none saved, for another wallet, past its deadline, or not the shape this page writes. */
export function loadDeposit(wallet: string, now: number = Date.now()): SavedDeposit | null {
  try {
    const raw = localStorage.getItem(KEY(wallet))
    if (!raw) return null
    const d = JSON.parse(raw) as SavedDeposit
    const q = d?.quote
    if (d?.wallet !== wallet || typeof q?.depositAddress !== 'string' || !/^t[13][1-9A-HJ-NP-Za-km-z]{33}$/.test(q.depositAddress)) return null
    if (!(Date.parse(q.deadline) > now)) return null
    return d
  } catch { return null }
}
