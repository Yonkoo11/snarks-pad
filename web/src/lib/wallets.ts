// Pure wallet helpers (no browser imports, so bun:test can reach them): which standard
// wallets the pad can trade with, which account to use, and the SOL floor for a trade.
import type { Wallet, WalletAccount } from '@wallet-standard/base'

/** A trade needs the fee plus the coin's account rent: about 0.003 SOL, in lamports. */
export const MIN_TRADE_SOL_LAMPORTS = 3_000_000n

export const TRADE_NEEDS_SOL =
  "Your wallet needs a little more SOL for this trade. Keep about 0.003 SOL for fees and the coin's account."

/** True only when the balance is known and below the floor. Unknown (null) never blocks. */
export function shortOfSol(sol: bigint | null): boolean {
  return sol !== null && sol < MIN_TRADE_SOL_LAMPORTS
}

// The three wallets the pad already connects directly through their injected providers.
// Their Wallet Standard registrations dedupe to the same picker rows, so signing keeps
// going through the injected path that Phantom's two-signer launch flow needs.
const NAMED_IDS: Record<string, string> = { Phantom: 'phantom', Backpack: 'backpack', Solflare: 'solflare' }

export interface StdEntry {
  id: string
  name: string
  wallet: Wallet // always a real standard wallet: the three named ones connect through their injected providers instead
}

/**
 * Standard wallets the picker lists *in addition* to the three named ones: a Solana
 * chain plus solana:signTransaction. The named three (Phantom, Backpack, Solflare)
 * register as standard wallets too, but they are skipped here: signing keeps going
 * through the injected path that Phantom's two-signer launch flow needs.
 */
export function solanaWallets(all: readonly Wallet[]): StdEntry[] {
  const out: StdEntry[] = []
  for (const w of all) {
    if (NAMED_IDS[w.name]) continue
    if (!w.chains.some((c) => c.startsWith('solana:'))) continue
    if (!('solana:signTransaction' in w.features)) continue
    out.push({ id: `std:${w.name}`, name: w.name, wallet: w })
  }
  return out
}

/** The account a trade signs with: the first account on a Solana chain, else the first account. */
export function firstSolanaAddress(accounts: readonly WalletAccount[]): string | null {
  if (accounts.length === 0) return null
  return accounts.find((a) => a.chains.some((c) => c.startsWith('solana:')))?.address ?? accounts[0]!.address
}
