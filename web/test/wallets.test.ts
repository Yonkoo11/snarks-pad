// The wallet pass helpers (src/lib/wallets.ts): the picker lists the standard wallets a
// trade can sign with, the first Solana account is used, and a trade refuses before the
// wallet opens when the fee money is short.
import { describe, expect, test } from 'bun:test'
import { MIN_TRADE_SOL_LAMPORTS, firstSolanaAddress, shortOfSol, solanaWallets } from '../src/lib/wallets'
import type { Wallet, WalletAccount } from '@wallet-standard/base'

const stdWallet = (name: string, features: string[], chains = ['solana:mainnet']): Wallet =>
  ({ name, chains, features: Object.fromEntries(features.map((f) => [f, {}])), accounts: [] }) as unknown as Wallet
const account = (address: string, chains = ['solana:mainnet']): WalletAccount =>
  ({ address, chains, features: [] }) as unknown as WalletAccount
const TRADING = ['solana:signTransaction']

describe('the picker', () => {
  test('lists an installed standard wallet the pad can trade with', () => {
    expect(solanaWallets([stdWallet('Glow', TRADING)]).map((s) => s.id)).toEqual(['std:Glow'])
  })
  test('skips the three named wallets: those rows connect through the injected path', () => {
    const all = ['Phantom', 'Backpack', 'Solflare'].map((n) => stdWallet(n, TRADING))
    expect(solanaWallets(all)).toEqual([])
  })
  test('skips a wallet with no Solana chain, or no trade signing', () => {
    expect(solanaWallets([stdWallet('EvmOnly', TRADING, ['eip155:1'])]).map((s) => s.id)).toEqual([])
    expect(solanaWallets([stdWallet('ReadOnly', ['solana:signMessage'])]).map((s) => s.id)).toEqual([])
  })
})

describe('the account a trade signs with', () => {
  test('the first account on a Solana chain', () => {
    const accounts = [account('evm1', ['eip155:1']), account('sol1'), account('sol2')]
    expect(firstSolanaAddress(accounts)).toBe('sol1')
  })
  test('the first account when none names a Solana chain, null when there is none', () => {
    expect(firstSolanaAddress([account('a', ['eip155:1']), account('b', ['eip155:1'])])).toBe('a')
    expect(firstSolanaAddress([])).toBeNull()
  })
})

describe('the fee guard', () => {
  test('blocks below 0.003 SOL, passes on it, and never blocks when the balance is unknown', () => {
    expect(MIN_TRADE_SOL_LAMPORTS).toBe(3_000_000n)
    expect(shortOfSol(2_999_999n)).toBe(true)
    expect(shortOfSol(3_000_000n)).toBe(false)
    expect(shortOfSol(null)).toBe(false)
  })
})
