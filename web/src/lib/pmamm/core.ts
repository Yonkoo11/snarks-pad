// A "ZEC at or above $K" market on pm-AMM, Solana DEVNET (practice money, nothing here has value).
// The market is created and resolved by ops/zec-market.cjs from Phoenix's oracle price. Visitors trade with a browser
// burner wallet that the pm-AMM faucet funds; the key lives in localStorage and is devnet-only.
import { Keypair, PublicKey } from '@solana/web3.js'
import { PollingConnection } from './polling'
import type { MarketAccount, PmAmmClient } from '@pm-amm/sdk'
import { createBurnerClient, ensureFunded, getBalances, loadOrCreateBurner, LOW, type Balances, DEVNET } from './burner'
import { marketState, minOutput, quoteSwap, fetchMarkets, type MarketState } from './helpers'

export const MARKET_PDA = new PublicKey('GxfDGqxb4tsYQwmP6nDtyAs2peDwciytHE3ggZfskWZX')
export const MARKET_URL = 'https://pm-amm-devnet.vercel.app/market/13504491761938'
const RPC: string = (import.meta.env.VITE_PMAMM_RPC as string | undefined) || DEVNET.rpc
// Where visitors get devnet gas now that the pm-AMM faucet no longer drips SOL (engine/scripts/pmamm-gas-relay.ts). Unset = no top-up.
const MIN_BET = 5   // the smallest preset; a wallet below this cannot bet, so it is sent practice dollars too
const GAS_URL = import.meta.env.VITE_PMAMM_GAS_URL as string | undefined
export const solscanTx = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`

export type Side = 'yes' | 'no'
export type View = { name: string; state: MarketState; endTs: number }
export type Wallet = { client: PmAmmClient; keypair: Keypair; balances: Balances; fundError: string | null }

const connection = new PollingConnection(RPC, 'confirmed')
const readOnly = () => createBurnerClient(connection, Keypair.generate())   // reads need a client, not funds or a saved key

let reader: PmAmmClient | null = null
export async function readMarket(): Promise<{ account: MarketAccount; view: View }> {
  reader ??= readOnly()
  const [account] = await fetchMarkets(reader, [MARKET_PDA])
  if (!account) throw new Error('market not found on devnet')
  const name = Buffer.from(account.name).toString().replace(/\0+$/, '')
  return { account, view: { name, state: marketState(account), endTs: account.endTs.toNumber() } }
}

/** Create or load the visitor's burner and top it up from the faucet. Called only when the visitor asks. */
export async function startWallet(): Promise<Wallet> {
  const keypair = loadOrCreateBurner()
  const client = createBurnerClient(connection, keypair)
  let { balances, fund } = await ensureFunded(connection, keypair.publicKey)
  let note: string | null = fund && !fund.funded ? fund.reason : null
  if ((balances.sol < LOW.sol || balances.usdc < MIN_BET) && GAS_URL) {
    try {
      const r = await fetch(`${GAS_URL}/gas`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet: keypair.publicKey.toBase58() }) })
      const j = (await r.json()) as { ok: boolean; error?: string }
      if (j.ok) { balances = await getBalances(connection, keypair.publicKey); note = null } else if (j.error !== 'has_gas') note = `Gas was not sent: ${j.error}`
    } catch { note = 'The gas service did not answer.' }
  }
  return { client, keypair, balances, fundError: balances.sol < LOW.sol || balances.usdc === 0 ? note ?? (balances.sol < LOW.sol ? 'This wallet has no devnet SOL for fees.' : 'This wallet has no practice dollars.') : null }
}

export const quote = (account: MarketAccount, side: Side, usdc: number) => quoteSwap(account, side === 'yes' ? 'usdcToYes' : 'usdcToNo', Math.round(usdc * 1e6))

export async function buy(w: Wallet, account: MarketAccount, side: Side, usdc: number): Promise<{ sig: string; tokens: number; balances: Balances }> {
  const dir = side === 'yes' ? 'usdcToYes' : 'usdcToNo'
  const raw = Math.round(usdc * 1e6)
  const q = quoteSwap(account, dir, raw)
  const sig = await w.client.send.swap(MARKET_PDA, dir, raw, minOutput(q))
  return { sig, tokens: q.out / 1e6, balances: await getBalances(connection, w.keypair.publicKey) }
}
