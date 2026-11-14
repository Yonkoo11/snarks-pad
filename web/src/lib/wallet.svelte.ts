// Minimal injected-provider wallet: Phantom, Backpack, Solflare, plus any other installed
// Wallet Standard wallet, plus a local test wallet (a real ed25519 key in this tab) that
// only exists when the app is not on mainnet.
import nacl from 'tweetnacl'
import bs58 from 'bs58'
import { Connection, VersionedTransaction } from '@solana/web3.js'
import { getWallets } from '@wallet-standard/app'
import { StandardConnect, type StandardConnectFeature } from '@wallet-standard/features'
import { StandardDisconnect, type StandardDisconnectFeature } from '@wallet-standard/features'
import { StandardEvents, type StandardEventsFeature } from '@wallet-standard/features'
import { SolanaSignMessage, type SolanaSignMessageFeature } from '@solana/wallet-standard-features'
import { SolanaSignTransaction, type SolanaSignTransactionFeature } from '@solana/wallet-standard-features'
import type { Wallet as StdWallet, WalletAccount } from '@wallet-standard/base'
import { sendAndWatch, type Landing } from './send'
import { firstSolanaAddress, solanaWallets } from './wallets'

interface Injected {
  publicKey?: { toBase58(): string } | null
  connect(): Promise<{ publicKey: { toBase58(): string } } | void>
  disconnect?(): Promise<void>
  on?(event: 'accountChanged' | 'disconnect', cb: (arg: unknown) => void): void
  off?(event: 'accountChanged' | 'disconnect', cb: (arg: unknown) => void): void
  signMessage(msg: Uint8Array, enc?: string): Promise<{ signature: Uint8Array } | Uint8Array>
  signTransaction<T>(tx: T): Promise<T>
}
type W = Window & { phantom?: { solana?: Injected & { isPhantom?: boolean } }; solana?: Injected & { isPhantom?: boolean }; backpack?: Injected; solflare?: Injected & { isSolflare?: boolean } }

export interface WalletOption { id: string; name: string; installed: boolean; url?: string }

function injected(id: string): Injected | undefined {
  const w = window as W
  // Phantom injects window.phantom.solana; a wallet or harness that only injects window.solana with isPhantom (the legacy spot) is accepted too (2026-10-12).
  if (id === 'phantom') return w.phantom?.solana ?? (w.solana?.isPhantom ? w.solana : undefined)
  if (id === 'backpack') return w.backpack
  if (id === 'solflare') return w.solflare
}

export function walletOptions(allowTest: boolean): WalletOption[] {
  const list: WalletOption[] = [
    { id: 'phantom', name: 'Phantom', installed: !!injected('phantom'), url: 'https://phantom.com/download' },
    { id: 'backpack', name: 'Backpack', installed: !!injected('backpack'), url: 'https://backpack.app/download' },
    { id: 'solflare', name: 'Solflare', installed: !!injected('solflare'), url: 'https://solflare.com/download' },
    ...solanaWallets(standardWallets()).map((s) => ({ id: s.id, name: s.name, installed: true })),
  ]
  if (allowTest) list.push({ id: 'test', name: 'Test wallet (this tab only)', installed: true })
  return list
}

/** The Zcash row of the picker: Noir, whose creator key the pad rebuilds (lib/noirPick.ts). Not a Solana wallet, so not in walletOptions. */
export function noirOption(): WalletOption {
  const w = window as Window & { noirwallet?: { isNoirWallet?: boolean } }
  return { id: 'noir', name: 'Noir', installed: !!w.noirwallet?.isNoirWallet, url: 'https://www.zknoir.com' }
}

/** Standard wallets registered in this tab (empty when none registered yet). */
function standardWallets(): readonly StdWallet[] {
  try { return getWallets().get() } catch { return [] }
}

/** A standard wallet by picker id (the `std:` rows of walletOptions). */
function standardWallet(id: string): StdWallet | undefined {
  if (!id.startsWith('std:')) return undefined
  const name = id.slice(4)
  return standardWallets().find((w) => w.name === name && 'solana:signTransaction' in w.features)
}

/** standard:connect on a standard wallet: prompt unless already authorized. */
async function connectStd(w: StdWallet): Promise<readonly WalletAccount[]> {
  const f = w.features[StandardConnect] as StandardConnectFeature[typeof StandardConnect] | undefined
  if (!f) return w.accounts
  try { return (await f.connect()).accounts }
  catch { return (await f.connect({ silent: true })).accounts }
}

async function signMessageStd(w: StdWallet, account: WalletAccount, message: Uint8Array): Promise<Uint8Array> {
  const f = w.features[SolanaSignMessage] as SolanaSignMessageFeature[typeof SolanaSignMessage] | undefined
  if (!f) throw new Error(`${w.name} cannot sign messages`)
  const [out] = await f.signMessage({ account, message })
  if (!out) throw new Error(`${w.name} did not return a signature`)
  return out.signature
}

async function signTransactionStd(w: StdWallet, account: WalletAccount, tx: VersionedTransaction): Promise<VersionedTransaction> {
  const f = w.features[SolanaSignTransaction] as SolanaSignTransactionFeature[typeof SolanaSignTransaction] | undefined
  if (!f) throw new Error(`${w.name} cannot sign transactions`)
  const bytes = tx.serialize()
  const [out] = await f.signTransaction({ account, transaction: bytes, chain: account.chains[0] })
  if (!out) throw new Error(`${w.name} did not return a signed transaction`)
  return VersionedTransaction.deserialize(out.signedTransaction)
}

function testKeypair(): nacl.SignKeyPair {
  try {
    const s = sessionStorage.getItem('snarks-test-wallet')
    if (s) return nacl.sign.keyPair.fromSecretKey(bs58.decode(s))
  } catch { /* storage blocked */ }
  const kp = nacl.sign.keyPair()
  try { sessionStorage.setItem('snarks-test-wallet', bs58.encode(kp.secretKey)) } catch { /* ignore */ }
  return kp
}

class Wallet {
  address = $state<string | null>(null)
  kind = $state<string | null>(null)
  busy = $state(false)
  error = $state<string | null>(null)
  /** The Base address of a Noir-built creator (lib/noirKey.ts), for the X Money cash order; null for every other wallet. */
  baseAddress = $state<string | null>(null)
  #provider: Injected | null = null
  #test: nacl.SignKeyPair | null = null
  #base: Uint8Array | null = null
  #std: StdWallet | null = null
  #stdAccount: WalletAccount | null = null
  #unsubs: Array<() => void> = []

  async connect(id: string) {
    this.error = null; this.busy = true
    this.#base = null; this.baseAddress = null
    try {
      if (id === 'test') {
        this.#unsubscribe()
        this.#test = testKeypair(); this.#provider = null; this.#std = null; this.#stdAccount = null
        this.address = bs58.encode(this.#test.publicKey)
      } else if (id.startsWith('std:')) {
        const w = standardWallet(id)
        if (!w) throw new Error('That wallet is no longer registered in this tab. Reload the page and try again.')
        const accounts = await connectStd(w)
        const addr = firstSolanaAddress(accounts)
        if (!addr) throw new Error('The wallet did not share an address')
        this.#unsubscribe()
        this.#std = w; this.#stdAccount = accounts.find((a) => a.address === addr) ?? accounts[0]!
        this.#provider = null; this.#test = null
        this.address = addr
        this.#subscribeStd(w)
      } else {
        const p = injected(id)
        if (!p) throw new Error(`${id} is not installed in this browser`)
        const r = await p.connect()
        const pk = (r && r.publicKey) || p.publicKey
        if (!pk) throw new Error('The wallet did not share an address')
        this.#unsubscribe()
        this.#provider = p; this.#test = null; this.#std = null; this.#stdAccount = null
        this.address = pk.toBase58()
        this.#subscribeInjected(p)
      }
      this.kind = id
    } catch (e) {
      this.error = friendly(e)
    } finally { this.busy = false }
  }

  /**
   * Creator key from Noir plus a passphrase (lib/noirKey.ts), for a coin launched with "Use my Noir wallet as creator". Not in the picker: it only
   * connects when the rebuilt address is `expected` (the coin's creator on chain), so a mistyped passphrase connects nothing.
   */
  async connectNoirCreator(passphrase: string, expected: string): Promise<boolean> {
    this.error = null; this.busy = true
    try {
      const { deriveNoirKeys } = await import('./noirKey')
      const keys = await deriveNoirKeys(passphrase)
      const address = bs58.encode(keys.sol.publicKey)
      if (address !== expected) { this.error = 'That passphrase does not give this coin\'s creator wallet. Check it and try again. Nothing was connected.'; return false }
      this.#adoptNoir(keys.sol, address, keys)
      return true
    } catch (e) {
      this.error = noirText(e)
      return false
    } finally { this.busy = false }
  }

  /**
   * The Noir row of the picker (lib/noirPick.ts): connects when the rebuilt key has launched a coin here, or when `confirmed` is its
   * address (the person matched it against their recovery file). Returns the address still waiting for that match, else null.
   */
  async connectNoir(passphrase: string, confirmed?: string): Promise<string | null> {
    this.error = null; this.busy = true
    try {
      const [{ pickNoir }, { deriveNoirKeys }, { api }] = await Promise.all([import('./noirPick'), import('./noirKey'), import('./api')])
      // Both keys come from one Noir signature; the picker's decision is made on the Solana one.
      const keys = await deriveNoirKeys(passphrase)
      const r = await pickNoir(passphrase, confirmed, (a) => api.wallet(a).then((p) => p.launched.length), async () => keys.sol)
      if ('confirm' in r) return r.confirm
      this.#adoptNoir(r.connect, r.address, keys)
      return null
    } catch (e) {
      this.error = noirText(e)
      return null
    } finally { this.busy = false }
  }

  #adoptNoir(kp: nacl.SignKeyPair, address: string, base?: { base: Uint8Array; baseAddress: string }) {
    this.#unsubscribe()
    this.#test = kp; this.#provider = null; this.#std = null; this.#stdAccount = null // held in memory like the test key, signs the same way
    this.#base = base?.base ?? null; this.baseAddress = base?.baseAddress ?? null // the Base key, same memory, same lifetime
    this.address = address; this.kind = 'noir'
  }

  /**
   * Signs and sends the Peer cash-order transactions on Base from the creator's Base key. lib/baseSend.ts decodes them first and signs only
   * what Peer documents: approve(Peer's escrow, exactly this order's USDC) then createDeposit, or withdrawDeposit of exactly this order;
   * Base only, no ETH attached. Returns the last transaction hash, which the engine finalizes the order from.
   * Not in real mode, nothing is sent: a fake hash comes back so the page can be walked.
   */
  async sendBase(txs: import('./baseSend').BaseTx[], expect: import('./baseSend').BaseExpect, onSent?: (hash: string, index: number) => void): Promise<string> {
    const { checkBaseTxs, sendBaseTxs, BaseSendError } = await import('./baseSend')
    checkBaseTxs(txs, expect)
    if (!this.#base) throw new BaseSendError('no_key', 'Connect with your Noir passphrase first: the Base key lives only in this tab')
    if (import.meta.env.VITE_API !== 'real') { const h = '0x' + '5'.repeat(64); onSent?.(h, txs.length - 1); return h }
    const rpc: string = import.meta.env.VITE_BASE_RPC || 'https://mainnet.base.org'
    return sendBaseTxs(this.#base, txs, expect, rpc, onSent)
  }

  /** An account change is a fresh connect: the address, the balances read off it, and the opt-in state all follow the new account. */
  #switched(address: string | null) {
    if (!address) { void this.disconnect(); return }
    this.address = address
  }

  /** Wallet Standard `change` events (account switches inside the wallet app). */
  #subscribeStd(w: StdWallet) {
    const f = w.features[StandardEvents] as StandardEventsFeature[typeof StandardEvents] | undefined
    if (!f) return
    try {
      this.#unsubs.push(f.on('change', (props) => {
        if (!props.accounts) return
        const addr = firstSolanaAddress(props.accounts)
        // The signature must come from the account the site shows: move both together. No account shared means sign out.
        if (addr) this.#stdAccount = props.accounts.find((a) => a.address === addr) ?? props.accounts[0]!
        this.#switched(addr)
      }))
    } catch { /* a wallet whose events fail to subscribe still signs; the next connect picks up the account */ }
  }

  /** The three named providers emit `accountChanged` on a switch and on lock (null address), and `disconnect`. */
  #subscribeInjected(p: Injected) {
    const onAccount = (arg: unknown) => {
      const addr = typeof arg === 'string' ? arg
        : (arg as { publicKey?: { toBase58?: () => string } } | null)?.publicKey?.toBase58?.() ?? null
      this.#switched(addr)
    }
    const onDisconnect = () => { void this.disconnect() }
    try {
      p.on?.('accountChanged', onAccount)
      p.on?.('disconnect', onDisconnect)
      this.#unsubs.push(() => p.off?.('accountChanged', onAccount), () => p.off?.('disconnect', onDisconnect))
    } catch { /* same as above */ }
  }

  #unsubscribe() {
    for (const off of this.#unsubs) { try { off() } catch { /* ignore */ } }
    this.#unsubs = []
  }

  async disconnect() {
    this.#unsubscribe()
    try { await this.#provider?.disconnect?.() } catch { /* ignore */ }
    try {
      const f = this.#std?.features[StandardDisconnect] as StandardDisconnectFeature[typeof StandardDisconnect] | undefined
      await f?.disconnect()
    } catch { /* ignore */ }
    this.#provider = null; this.#test = null; this.#base = null; this.#std = null; this.#stdAccount = null
    this.address = null; this.kind = null; this.baseAddress = null
  }

  /** utf8 message -> base58 ed25519 signature */
  async signMessage(text: string): Promise<string> {
    const bytes = new TextEncoder().encode(text)
    if (this.#test) return bs58.encode(nacl.sign.detached(bytes, this.#test.secretKey))
    if (this.#std && this.#stdAccount) return bs58.encode(await signMessageStd(this.#std, this.#stdAccount, bytes))
    if (!this.#provider) throw new Error('Connect a wallet first')
    const r = await this.#provider.signMessage(bytes, 'utf8')
    return bs58.encode(r instanceof Uint8Array ? r : r.signature)
  }

  /** base64 unsigned versioned tx -> signed tx */
  async signTransaction(b64: string): Promise<VersionedTransaction> {
    const tx = VersionedTransaction.deserialize(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
    if (this.#test) {
      tx.signatures[0] = nacl.sign.detached(tx.message.serialize(), this.#test.secretKey)
      return tx
    }
    if (this.#std && this.#stdAccount) return signTransactionStd(this.#std, this.#stdAccount, tx)
    if (!this.#provider) throw new Error('Connect a wallet first')
    return this.#provider.signTransaction(tx)
  }

  /** Sign, then send and watch over plain HTTP (lib/send.ts): to the Solana cluster in real mode, to the mock's signature check otherwise. One signer: a trade or a claim. */
  async signAndSend(b64: string): Promise<Landing> {
    return this.#send(await this.signTransaction(b64))
  }

  /**
   * A launch (contract v2.9.1): the wallet signs first, as Phantom asks of a transaction with two signers (research/PHANTOM-WARNINGS.md); the page then
   * posts this copy to the engine, which checks it and adds the new coin's signature (engine dbc/cosign.ts), and sends what comes back with sendSigned.
   */
  async signOnly(b64: string): Promise<string> {
    const signed = await this.signTransaction(b64)
    let s = ''
    signed.serialize().forEach((b) => (s += String.fromCharCode(b)))
    return btoa(s)
  }

  /** Sends a transaction every signer has already signed (a launch after the engine's signature), and watches it land. */
  async sendSigned(b64: string): Promise<Landing> {
    return this.#send(VersionedTransaction.deserialize(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))))
  }

  async #send(signed: VersionedTransaction): Promise<Landing> {
    if (import.meta.env.VITE_API !== 'real') return { status: 'confirmed', sig: (await import('./mock')).mockSend(signed) }
    const rpc: string = import.meta.env.VITE_RPC || 'http://127.0.0.1:8899'
    return sendAndWatch(signed, new Connection(rpc, 'confirmed'))
  }
}

function noirText(e: unknown): string {
  return e instanceof Error && 'code' in e && (e as { code: string }).code === 'weak_passphrase'
    ? 'The passphrase needs at least 12 characters, with at least 8 different ones.' : friendly(e)
}

export function friendly(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  if (/reject|denied|cancel/i.test(m)) return 'You closed the wallet prompt. Nothing was signed.'
  return m
}

export const wallet = new Wallet()
