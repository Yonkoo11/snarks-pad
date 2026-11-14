// "Claim creator fees to X Money": the page's side of the engine's /xmoney routes (engine/src/api/xmoneyRoutes.ts). The creator signs one
// Solana claim that feeds a swap to USDC on their own Base address (plus a few cents of ETH for gas), then signs the Peer cash order on
// Base from the same key. A Peer buyer pays dollars into the creator's X Money and takes the USDC. The pad holds no ZEC, no USDC, no ETH
// and no key. What is public: the Solana claim, the swap deposits, the Base address and its Peer order, the X handle shown to the buyer.
// X Money pays US residents only (money.x.com) and nothing here can check that, so the page says it above the handle field.
import type { OnrampState } from './onramp'

export { isFinal } from './onramp'

export interface XmoneyInfo {
  minZats: string; maxZats: string; gasZats: string; slippageBps: number; minGasWei: string
  chainId: number; usdc: string; escrow: string; usOnly: boolean
}
export interface XmoneyLegView {
  leg: 'usdc' | 'eth'
  depositAddress: string
  amountInZats: string
  expectedOut: string
  minOut: string
  decimals: number
  amountInUsd: string
  amountOutUsd: string
  deadline: string
  timeEstimateSeconds: number | null
}
export interface XmoneyClaimQuote { txBase64: string; kind: 'curve' | 'pool'; claimedZats: string; legs: XmoneyLegView[]; handle: string; baseAddress: string }
export interface XmoneyStatus { state: OnrampState; deliveredOut: string | null; refundedZats: string | null; baseTx: string | null }
export interface XmoneyTx { to: string; data: string; value: string; chainId: number }
export interface XmoneyPrepared { txs: XmoneyTx[]; steps: { kind: string; description: string }[]; handle: string; baseAddress: string; amountUsdc: string }
export interface XmoneyFinalized { depositId: string; txHash: string; order: unknown; explain: string }
export interface XmoneyOrderView { depositId: string; order: unknown; explain: string }

/** An X handle: 1 to 15 letters, digits or underscores, with or without the leading @. The same rule as the engine's. */
export const looksLikeXHandle = (v: string): boolean => /^@?[A-Za-z0-9_]{1,15}$/.test(v.trim())
export const normalizeHandle = (v: string): string => v.trim().replace(/^@/, '')
/** The same handle typed twice, ignoring case and the @: X handles are case-insensitive, a typo is not. */
export const handlesMatch = (a: string, b: string): boolean => normalizeHandle(a).toLowerCase() === normalizeHandle(b).toLowerCase()

export const US_ONLY_TEXT = 'X Money pays only residents of the 50 U.S. states and Washington, D.C., and the X account must have Money switched on. Nothing here can check that: a buyer who cannot pay your handle leaves the order unfilled, and you can take the USDC back to your Base address.'

/** USDC base units (6 decimals) as dollars, for copy. */
export function usdc(units: string | bigint, dp = 2): string {
  const n = BigInt(units)
  const whole = n / 1_000_000n, frac = (n % 1_000_000n).toString().padStart(6, '0').slice(0, dp)
  return dp > 0 ? `${whole}.${frac}` : String(whole)
}

/** One line for each state of the USDC leg, for the status area after the Solana claim is signed. */
export const XMONEY_STATE_TEXT: Record<OnrampState, string> = {
  waiting: 'Claim sent. Waiting for the swap service to see it.',
  seen: 'Your claim is on Solana. Waiting for it to confirm.',
  short: 'The transfer was less than quoted. The swap service will refund it to your creator wallet.',
  processing: 'Claim received. The swap to USDC on Base is running; this usually takes a few minutes.',
  done: 'USDC arrived on your Base address. Next: list the cash order on Peer.',
  refunded: 'The swap did not go through and the ZEC was sent back to your creator wallet on Solana.',
  failed: 'The swap failed. The ZEC is refunded to your creator wallet on Solana; check there first.',
}

export function xmoneyErrorText(e: unknown): string {
  // by shape, not instanceof: api.ts needs a browser to load, and this file is tested without one
  const code = (e as { code?: unknown } | null)?.code
  if (typeof code !== 'string' || code === 'unreachable') return 'Could not reach the pad. Try again in a moment.'
  switch (code) {
    case 'bad_handle': return 'That is not an X handle: 1 to 15 letters, digits or underscores.'
    case 'bad_amount': return 'Too little to cash out yet. The swap needs at least 0.0015 ZEC of fees.'
    case 'bad_base_address': return 'The Base address of this creator key could not be read. Connect again with your Noir passphrase.'
    case 'not_creator': return 'This wallet is not the creator of this coin on chain.'
    case 'nothing_to_claim': return 'Nothing to claim right now.'
    case 'insufficient_usdc': return 'Your Base address holds less USDC than this order. Wait for the swap to finish, then try again.'
    case 'insufficient_gas': return 'Your Base address holds too little ETH to pay the Base network fee. Wait for the gas leg of the swap, or send a little ETH on Base to your address.'
    case 'not_a_peer_deposit': return 'That Base transaction is not a Peer deposit, so no order was made from it.'
    case 'pending': return 'Base has not confirmed the order yet. Checking again.'
    case 'reverted': return 'Base rejected the order transaction. Nothing was deposited; only the network fee was spent.'
    case 'bad_tx': return 'The order Peer prepared is not the plain approve-and-deposit it documents, so nothing was signed.'
    case 'no_key': return 'Connect with your Noir passphrase first: the Base key lives only in this tab.'
    case 'order_not_found': return 'Peer does not know this order. It may still be indexing; try again in a minute.'
    case 'active_intent_blocks_withdrawal': return 'A buyer is paying this order right now, so it cannot be withdrawn until they finish or time out.'
    case 'nothing_to_withdraw': return 'This order holds no USDC to take back.'
    case 'order_not_active': return 'This order is no longer open on Peer.'
    case 'rate_limited': return 'Too many tries. Wait a minute and ask again.'
    case 'busy': return 'The pad is busy with quotes right now. Try again in a few minutes.'
    case 'not_available': return 'Claiming to X Money is not switched on here.'
    case 'base_unavailable': return 'Could not read Base right now. Try again in a moment.'
    case 'peer_unavailable': return 'Peer did not answer. Try again in a few minutes.'
    case 'chain_unavailable': return 'Could not read your fees from Solana. Try again in a moment.'
    case 'swap_service_unavailable': return 'The swap service did not give a usable quote. Try again in a few minutes.'
    default: return `The pad refused this step (${code}).`
  }
}

/** What the claim does, in one line, before signing. */
export function claimLine(q: XmoneyClaimQuote): string {
  const u = q.legs.find((l) => l.leg === 'usdc'), g = q.legs.find((l) => l.leg === 'eth')
  const usd = u ? `about ${usdc(u.expectedOut)} USDC (at least ${usdc(u.minOut)})` : 'USDC'
  return `${usd} reaches your Base address${g ? ', plus a few cents of ETH for the Base network fee' : ''}. The X handle paid is @${q.handle}.`
}

/**
 * A claim in progress, kept in this browser so a reload picks it up where it stopped: after the Solana claim (waiting for USDC), after the
 * Base order (waiting for a buyer). Holds no key and no signature, only public ids.
 */
export interface SavedXmoney {
  wallet: string; baseAddress: string; handle: string
  usdcDeposit: string; ethDeposit: string | null; claimedZats: string; expectedUsdc: string
  txHash: string | null; depositId: string | null; at: number
}
const KEY = (wallet: string) => `snarks.xmoney.v1.${wallet}`
export function saveXmoney(s: SavedXmoney): void {
  try { localStorage.setItem(KEY(s.wallet), JSON.stringify(s)) } catch { /* no storage: the page just does not resume */ }
}
export function clearXmoney(wallet: string): void {
  try { localStorage.removeItem(KEY(wallet)) } catch { /* nothing to clear */ }
}
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
export function loadXmoney(wallet: string): SavedXmoney | null {
  try {
    const raw = localStorage.getItem(KEY(wallet))
    if (!raw) return null
    const s = JSON.parse(raw) as SavedXmoney
    if (s?.wallet !== wallet || typeof s.baseAddress !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(s.baseAddress)) return null
    if (typeof s.handle !== 'string' || !looksLikeXHandle(s.handle)) return null
    if (typeof s.usdcDeposit !== 'string' || !B58.test(s.usdcDeposit)) return null
    if (s.ethDeposit !== null && (typeof s.ethDeposit !== 'string' || !B58.test(s.ethDeposit))) return null
    if (typeof s.claimedZats !== 'string' || !/^\d+$/.test(s.claimedZats) || typeof s.expectedUsdc !== 'string' || !/^\d+$/.test(s.expectedUsdc)) return null
    if (s.txHash !== null && (typeof s.txHash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(s.txHash))) return null
    if (s.depositId !== null && typeof s.depositId !== 'string') return null
    if (typeof s.at !== 'number') return null
    return s
  } catch { return null }
}
