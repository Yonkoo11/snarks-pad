// What the Zcash launch page remembers across a reload or a closed tab, so money and coins never get stranded
// in the throwaway launch key and a confirmed launch is never repeated.
export type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
/** 'sent': written before the launch goes out (it may or may not land); 'landed': Solana confirmed it. */
export type LaunchRecord = { mint: string; sig: string; feeWallet: string; symbol: string; state: 'sent' | 'landed'; blockhash?: string }

export const KEY_STORE = 'snarks.launch-key.v1'
export const RECORD_STORE = 'snarks.launch-record.v1'

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,90}$/

/** The saved launch key (base58 secret) from the long-lived store, else one an older version left in the tab store; null when none. */
export function loadKeyText(local: Store, session: Store): string | null {
  for (const s of [local, session]) {
    try {
      const v = s.getItem(KEY_STORE)
      if (v && B58.test(v)) return v
    } catch { /* unreadable store: try the next */ }
  }
  return null
}

/** Keeps the key in the long-lived store so a closed tab does not strand the SOL it holds. False when nothing could be stored. */
export function saveKeyText(local: Store, text: string): boolean {
  try { local.setItem(KEY_STORE, text); return true } catch { return false }
}

export function forgetKeyText(local: Store, session: Store): void {
  for (const s of [local, session]) { try { s.removeItem(KEY_STORE) } catch { /* nothing to clear */ } }
}

export function saveRecord(local: Store, r: LaunchRecord): void {
  try { local.setItem(RECORD_STORE, JSON.stringify(r)) } catch { /* no storage: the page still shows the result this visit */ }
}

export function loadRecord(local: Store): LaunchRecord | null {
  try {
    const v = JSON.parse(local.getItem(RECORD_STORE) ?? 'null')
    if (v && typeof v.mint === 'string' && B58.test(v.mint) && typeof v.sig === 'string' && v.sig.length > 0
      && typeof v.feeWallet === 'string' && B58.test(v.feeWallet) && typeof v.symbol === 'string') {
      const state = v.state === 'sent' ? 'sent' : 'landed'
      return { mint: v.mint, sig: v.sig, feeWallet: v.feeWallet, symbol: v.symbol, state, ...(typeof v.blockhash === 'string' ? { blockhash: v.blockhash } : {}) }
    }
  } catch { /* unreadable: treat as none */ }
  return null
}

export function clearRecord(local: Store): void {
  try { local.removeItem(RECORD_STORE) } catch { /* nothing to clear */ }
}

/** What the page shows on load: a confirmed launch whose leftovers still sit in the key is finished, never launched again. */
export function entryFor(rec: LaunchRecord | null, heldLamports: bigint | null, minHeld: bigint): 'finish' | 'resume' | 'fresh' {
  if (rec) return 'finish'
  return heldLamports !== null && heldLamports >= minHeld ? 'resume' : 'fresh'
}
