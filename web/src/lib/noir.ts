// Pay from a Noir Wallet (a Zcash browser wallet). The wallet itself shows the approval screen; this file only decides
// what to ask it for and refuses anything that does not match the quote the engine gave. The SDK is loaded on demand so
// pages that never touch Noir do not carry it.
import { looksLikeRefundAddress } from './onramp'

export type NoirLink = { transparent: string; shielded: string }

type Provider = {
  zcash: {
    connect(): Promise<{ transparent: string; shielded: string }>
    getAccounts(): Promise<{ transparent: string; shielded: string } | null>
    getBalance(): Promise<{ available?: string; total?: string; shielded: string }>
    sendTransaction(p: { to: string; amount: string; fundingSource: 'shielded' }): Promise<string>
  }
}

async function provider(): Promise<Provider | null> {
  if (typeof window === 'undefined') return null
  const { getNoirWallet } = await import('@noir-wallet/sdk')
  return getNoirWallet() as Provider | null
}

/** True when the Noir extension is in this browser. */
export async function noirInstalled(): Promise<boolean> {
  try { return (await provider()) !== null } catch { return false }
}

/** Already connected to this site? Silent: never opens the wallet. */
export async function noirQuiet(): Promise<NoirLink | null> {
  try {
    const w = await provider()
    const a = w ? await w.zcash.getAccounts() : null
    return a ? { transparent: a.transparent, shielded: a.shielded } : null
  } catch { return null }
}

/** Opens the wallet's approval screen. Call only from a click. */
export async function noirConnect(): Promise<NoirLink> {
  const w = await provider()
  if (!w) throw new Error('not_installed')
  const a = await w.zcash.connect()
  return { transparent: a.transparent, shielded: a.shielded }
}

/** Zatoshis to the decimal ZEC string the wallet wants (at most 8 places, no float maths). */
export function zatsToZecString(zats: string): string | null {
  if (!/^[0-9]+$/.test(zats)) return null
  const n = BigInt(zats)
  if (n <= 0n) return null
  const whole = n / 100_000_000n
  const frac = (n % 100_000_000n).toString().padStart(8, '0').replace(/0+$/, '')
  return frac ? `${whole}.${frac}` : `${whole}`
}

/** The exact amount in zatoshis, from the wallet's decimal string. null if it cannot be read exactly. */
export function zecStringToZats(s: string | undefined): bigint | null {
  if (!s) return null
  const m = /^(\d+)(?:\.(\d{1,8}))?$/.exec(s.trim())
  if (!m) return null
  return BigInt(m[1]) * 100_000_000n + BigInt((m[2] ?? '').padEnd(8, '0'))
}

export type PayCheck = { ok: true; amount: string } | { ok: false; why: string }

/** Refuse before the wallet opens: the deposit address must be a transparent Zcash address and the amount must be exact. */
export function checkPayment(depositAddress: string, amountInZats: string): PayCheck {
  if (!looksLikeRefundAddress(depositAddress)) return { ok: false, why: 'The swap service gave an address this page does not recognise, so nothing was sent from Noir.' }
  const amount = zatsToZecString(amountInZats)
  if (!amount) return { ok: false, why: 'The amount in the quote is not a valid ZEC amount, so nothing was sent from Noir.' }
  return { ok: true, amount }
}

/** What the wallet's own words mean for the person. A closed approval is not an error to scare anyone with. */
export function noirErrorText(e: unknown): { text: string; declined: boolean } {
  const msg = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e)
  const code = typeof e === 'object' && e && 'code' in e ? (e as { code: unknown }).code : null
  if (code === 4001 || /reject|denied|declin|cancel|closed/i.test(msg)) return { text: 'You closed the approval in Noir, so nothing was sent. Press the button to try again.', declined: true }
  if (/lock/i.test(msg)) return { text: 'Noir is locked. Unlock it, then press the button again.', declined: false }
  if (/insufficient|not enough|balance/i.test(msg)) return { text: 'Noir says there is not enough shielded ZEC for this amount plus its network fee.', declined: false }
  return { text: 'Noir could not send it. Nothing is charged until Noir shows a transaction id. You can still send the same amount by hand to the address below.', declined: false }
}

/**
 * Send the quoted amount from the user's SHIELDED balance. The wallet shows its own approval screen.
 * Resolves to the transaction id only after the wallet says it built and broadcast the payment.
 */
export async function payFromNoir(depositAddress: string, amountInZats: string): Promise<string> {
  const c = checkPayment(depositAddress, amountInZats)
  if (!c.ok) throw new Error(c.why)
  const w = await provider()
  if (!w) throw new Error('not_installed')
  const need = BigInt(amountInZats)
  const bal = await w.zcash.getBalance().catch(() => null)
  const have = zecStringToZats(bal?.available ?? bal?.shielded)
  if (have !== null && have < need) throw new Error('insufficient shielded ZEC')
  return w.zcash.sendTransaction({ to: depositAddress, amount: c.amount, fundingSource: 'shielded' })
}
