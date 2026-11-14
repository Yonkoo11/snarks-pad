// "Sell and send to my Zcash address": the page's side of the engine's /offramp routes (docs/API.md). The wallet signs one Solana transfer;
// the swap service turns it into native ZEC and sends it to a shielded address. Words are the web's, numbers and addresses the engine's.
// The Solana wallet and amount stay public, so no copy here says "anonymous".
import { zec } from './format'
import type { OnrampState } from './onramp'

export { amountProblem, feePercent, isFinal, parseZats } from './onramp'

export interface OfframpInfo {
  minZats: string; maxZats: string; recommendedZats: string; withdrawFeeZats: string; slippageBps: number
  /** The engine asks for the private route. */
  private?: boolean
}
export interface OfframpQuote {
  depositAddress: string
  amountInZats: string
  expectedOutZats: string
  minOutZats: string
  feeZats: string
  deadline: string
  timeEstimateSeconds: number | null
  /** The unsigned Solana transfer to the deposit address, base64. */
  txBase64: string
}
export interface OfframpStatus { state: OnrampState; sentZats: string | null; refundedZats: string | null; zcashTx: string | null }

/** Shape check only (the engine's own regex); the swap service checks the address for real and the engine maps its refusal to bad_zcash_address. */
export const looksLikeTransparentAddress = (v: string): boolean => /^t[13][1-9A-HJ-NP-Za-km-z]{33}$/.test(v.trim())
export const looksLikeUnifiedAddress = (v: string): boolean => /^u1[02-9ac-hj-np-z]{60,400}$/.test(v.trim())

/** One line for each state, for the status area after signing. */
export const SELL_STATE_TEXT: Record<OnrampState, string> = {
  waiting: 'Waiting for the swap service to see your transfer.',
  seen: 'Your transfer is on Solana. Waiting for it to confirm.',
  short: 'The transfer was less than quoted. The swap service will refund it to your wallet.',
  processing: 'Transfer received. The swap is running; this usually takes a few minutes.',
  done: 'Done. The ZEC was sent to your Zcash address.',
  refunded: 'The swap did not go through and your Solana ZEC was sent back to your wallet.',
  failed: 'The swap failed. Your Solana ZEC is refunded to your wallet; check there first.',
}

export function offrampErrorText(e: unknown): string {
  // by shape, not instanceof: api.ts needs a browser to load, and this file is tested without one
  const code = (e as { code?: unknown } | null)?.code
  if (typeof code !== 'string' || code === 'unreachable') return 'Could not reach the pad. Try again in a moment.'
  switch (code) {
    case 'bad_zcash_address': return 'The swap service did not accept that Zcash address. Paste the whole shielded address, starting with u1.'
    case 'bad_amount': return 'That amount is outside what the swap service takes.'
    case 'bad_wallet': return 'Connect a Solana wallet first.'
    case 'insufficient_balance': return 'Your wallet holds less Solana ZEC than this.'
    case 'rate_limited': return 'Too many tries. Wait a minute and ask again.'
    case 'busy': return 'The pad is busy with quotes right now. Try again in a few minutes.'
    case 'not_available': return 'Sending to a Zcash address is not switched on here.'
    case 'chain_unavailable': return 'Could not read your wallet balance from Solana. Try again in a moment.'
    default: return 'The swap service did not give a usable quote. Try again in a few minutes.'
  }
}

/** What the sell-back costs in one line, for before signing. */
export function costLine(q: Pick<OfframpQuote, 'amountInZats' | 'expectedOutZats' | 'minOutZats'>): string {
  return `You send ${zec(q.amountInZats, 8)} Solana ZEC and about ${zec(q.expectedOutZats, 6)} ZEC reaches your Zcash address (at least ${zec(q.minOutZats, 6)}).`
}

/** A signed-and-sent sell kept in this browser so a reload while the swap runs picks up the status. Holds no key and no signature, only public ids. */
export interface SavedSell { wallet: string; depositAddress: string; amountInZats: string; expectedOutZats: string; deadline: string }
const KEY = (wallet: string) => `snarks.offramp.v1.${wallet}`
export function saveSell(s: SavedSell): void {
  try { localStorage.setItem(KEY(s.wallet), JSON.stringify(s)) } catch { /* no storage: the page just does not resume */ }
}
export function clearSell(wallet: string): void {
  try { localStorage.removeItem(KEY(wallet)) } catch { /* nothing to clear */ }
}
/** The saved sell for this wallet, or null: none, another wallet, or not the shape this page writes. No deadline cut-off: a sent transfer's status is worth showing after its quote expired. */
export function loadSell(wallet: string): SavedSell | null {
  try {
    const raw = localStorage.getItem(KEY(wallet))
    if (!raw) return null
    const s = JSON.parse(raw) as SavedSell
    if (s?.wallet !== wallet || typeof s.depositAddress !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s.depositAddress)) return null
    if (typeof s.amountInZats !== 'string' || !/^\d+$/.test(s.amountInZats)) return null
    return s
  } catch { return null }
}
