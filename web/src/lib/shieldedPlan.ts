// A creator who picks "shielded fees" while launching has no Solana wallet connected on that page, and registering needs that wallet's signature.
// So the launch page keeps the plan (Creator wallet + Zcash address) here, and the Shielded page finishes it with one signature.
import { OPTIN_ERRORS } from './api'

const KEY = 'snarks.shielded-plan.v1'
export interface ShieldedPlan { wallet: string; zcashAddress: string }

/** The reason an address cannot take shielded payouts, or null when it looks like a unified address. */
export function shieldedAddrProblem(addr: string): string | null {
  const a = addr.trim()
  if (a === '') return null
  if (/^(t1|t3|tm|zs1|ztestsapling)/.test(a)) return OPTIN_ERRORS.no_orchard_receiver
  return /^(u|utest|uregtest)1/.test(a) ? null : OPTIN_ERRORS.bad_address
}

export function savePlan(p: ShieldedPlan): void {
  try { localStorage.setItem(KEY, JSON.stringify(p)) } catch { /* no storage: the Shielded page asks for the address instead */ }
}
export function readPlan(): ShieldedPlan | null {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<ShieldedPlan> | null
    return p && typeof p.wallet === 'string' && typeof p.zcashAddress === 'string' ? { wallet: p.wallet, zcashAddress: p.zcashAddress } : null
  } catch { return null }
}
export function clearPlan(): void {
  try { localStorage.removeItem(KEY) } catch { /* nothing to clear */ }
}
