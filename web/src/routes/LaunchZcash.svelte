<script lang="ts">
  import LaunchSwitch from '../components/LaunchSwitch.svelte'
  // Launch from a Zcash wallet: the browser makes a fresh launch key, the swap service pays that key its SOL from one ZEC
  // send, the key signs the launch, and the pool's creator rights land in the wallet the user names. The pad never sees the
  // key; it lives in this tab's session storage until Solana confirms the launch and the key's leftover SOL has gone to the
  // named wallet. Every number and address is the engine's.
  import nacl from 'tweetnacl'
  import bs58 from 'bs58'
  import { Connection, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
  import { api, ApiError, onMode, routeAbsent } from '../lib/api'
  import { zec, short } from '../lib/format'
  import { checkCreatorWallet } from '../lib/creatorWallet'
  import { sendAndWatch, refusedBeforeSend, type Landing } from '../lib/send'
  import { solanaTxUrl } from '../lib/explorer'
  import { coinLink, xIntentUrl } from '../lib/share'
  import { poll } from '../lib/poll'
  import type { PadMode, Socials } from '../lib/types'
  import {
    onrampPaysSol, sol, amountProblem, parseZats, looksLikeRefundAddress, SOL_STATE_TEXT, isFinal, onrampErrorText, quoteAskedAt,
    type OnrampInfo, type OnrampSolQuote, type OnrampSolStatus,
  } from '../lib/onramp'
  import { ZEC_MINT_MAINNET } from '../lib/trade'
  import {
    BUY_CHOICES, LAUNCH_RESERVE_LAMPORTS, depositFor, lamportsToTrade, quoteSolToZec, swapTxFor, holdingOf, moveAllIx, txFrom, FirstBuyError, type Fetch,
  } from '../lib/firstBuy'
  import { loadKeyText, saveKeyText, forgetKeyText, loadRecord, saveRecord, clearRecord } from '../lib/launchRecord'
  import { noirInstalled, noirQuiet, noirConnect, payFromNoir, noirErrorText, type NoirLink } from '../lib/noir'
  import { savePlan, shieldedAddrProblem } from '../lib/shieldedPlan'
  import Addr from '../components/Addr.svelte'
  import LaunchPreview from '../components/LaunchPreview.svelte'
  import ImageDrop from '../components/ImageDrop.svelte'
  import { checkX, checkWebsite, checkTelegram, socialsPayload } from '../lib/socials'

  /** The launch key: made once and kept in the browser's long-lived storage, so a reload or a closed tab while the ZEC is in flight keeps the same key and the SOL it receives. */
  function launchKey(): nacl.SignKeyPair {
    try {
      const saved = loadKeyText(localStorage, sessionStorage)
      if (saved) { const k = nacl.sign.keyPair.fromSecretKey(bs58.decode(saved)); saveKeyText(localStorage, saved); return k }
    } catch { /* unreadable: make a new one */ }
    const kp = nacl.sign.keyPair()
    saveKeyText(localStorage, bs58.encode(kp.secretKey)) // no storage: a reload mid-flight starts over
    return kp
  }
  function forgetKey(): void { forgetKeyText(localStorage, sessionStorage) }
  const kp = launchKey()
  /** A launch Solana already confirmed whose leftovers are still in the key: the page finishes it and never launches again. */
  const saved = loadRecord(localStorage)
  const launcher = bs58.encode(kp.publicKey)

  let info = $state<OnrampInfo | null | undefined>(undefined)
  let mode = $state<PadMode | null>(null)
  $effect(() => onMode((m) => (mode = m)))
  $effect(() => {
    api.onrampInfo().then((i) => { info = i }).catch((e) => { if (!routeAbsent(e)) info = null })
  })

  let name = $state('')
  let symbol = $state(saved?.symbol ?? '')
  /** A launch was written down before it went out and nobody has seen it land yet. */
  let pending = $state(saved?.state === 'sent')
  let description = $state('')
  // The coin's picture and links, as on the regular launch page. They are kept in this tab's session storage so a reload mid-flight still launches the same coin.
  const EXTRA_STORE = 'snarks.launch-extras.v1'
  type Extras = { imageUrl: string; socials: Socials | null }
  function savedExtras(): Extras {
    try { const v = JSON.parse(localStorage.getItem(EXTRA_STORE) ?? 'null'); if (v && typeof v.imageUrl === 'string') return { imageUrl: v.imageUrl, socials: v.socials ?? null } } catch { /* none saved */ }
    return { imageUrl: '', socials: null }
  }
  let imageUrl = $state('')
  let shown = $state('')
  let hold = $state<'sending' | 'failed' | null>(null)
  let webIn = $state('')
  let xIn = $state('')
  let tgIn = $state('')
  let linksOpen = $state(false)
  const webCheck = $derived(checkWebsite(webIn))
  const xCheck = $derived(checkX(xIn))
  const tgCheck = $derived(checkTelegram(tgIn))
  const socialsOk = $derived(!xCheck.error && !webCheck.error && !tgCheck.error)
  const linkCount = $derived(Object.keys(socialsPayload(xIn, webIn, tgIn) ?? {}).length)
  $effect(() => { if (!socialsOk) linksOpen = true })
  function extras(): Extras {
    const now: Extras = { imageUrl, socials: socialsPayload(xIn, webIn, tgIn) ?? null }
    return now.imageUrl || now.socials ? now : savedExtras()
  }
  $effect(() => {
    const x: Extras = { imageUrl, socials: socialsPayload(xIn, webIn, tgIn) ?? null }
    try { if (x.imageUrl || x.socials) localStorage.setItem(EXTRA_STORE, JSON.stringify(x)) } catch { /* a reload forgets them */ }
  })
  let handover = $state('')
  let walletTick = $state(false)
  // Noir as the creator wallet: Noir signs a fixed text and the page builds the Solana creator key from that signature (lib/noirKey.ts). Nothing is stored; the key is rebuilt from Noir each time.
  let keyBusy = $state(false)
  let keyErr = $state('')
  let noirPass = $state('')
  let noirPass2 = $state('')
  // A passphrase the page makes, so nobody picks a weak one; the creator saves it in a recovery file before going on.
  let made = $state('')
  let madeSaved = $state(false)
  const usingMade = $derived(made !== '' && noirPass === made)
  async function makeOne() { const { generatePassphrase } = await import('../lib/noirKey'); made = generatePassphrase(); noirPass = made; noirPass2 = made; madeSaved = false; keyErr = '' }
  async function saveRecovery() {
    const { recoveryFileText } = await import('../lib/noirKey')
    const text = recoveryFileText(made, handover, new Date().toISOString().slice(0, 10))
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    a.download = 'snarks-creator-recovery.txt'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    madeSaved = true
  }
  // Noir has not confirmed its signatures stay the same across restart, V1 to V2, reinstall and a second device (docs/capabilities.md, noir-launch-solana-free).
  // Until that run passes the launch option is hidden; coins already launched this way still unlock on their own page.
  const NOIR_CREATOR = import.meta.env.VITE_NOIR_CREATOR === '1'
  async function useNoirCreator() {
    keyErr = ''
    if (noirPass !== noirPass2) { keyErr = 'The two passphrases are not the same. Type it again.'; return }
    keyBusy = true
    try {
      const { deriveNoirKey } = await import('../lib/noirKey')
      handover = bs58.encode((await deriveNoirKey(noirPass)).publicKey)
      walletTick = false
    } catch (e) {
      const code = e instanceof Error && 'code' in e ? (e as { code: string }).code : ''
      keyErr = code === 'weak_passphrase'
        ? 'The passphrase needs at least 12 characters, with at least 8 different ones. A few words in a row works well.'
        : code === 'unstable'
        ? 'Noir gave two different answers for the same request, so a key built from it could not be rebuilt later. Nothing was filled in. Use a Solana wallet instead.'
        : noirErrorText(e).text.replace(/Press the button to try again\./, 'Press the button to try again.').replace(/ Nothing is charged[^]*$/, ' Nothing was filled in.')
      console.error('noir creator key', e)
      const raw = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e)
      if (!/could not be rebuilt|Passphrase|passphrase/.test(keyErr)) keyErr += ` (Noir said: ${raw.slice(0, 160)})`
    } finally { keyBusy = false }
  }
  let refund = $state('')
  // Optional: creator fees paid out as native ZEC to a shielded address. Registering needs the Creator wallet's signature, so it is finished on /shielded.
  let shieldOn = $state(false)
  let shieldAddr = $state('')
  const shieldProblem = $derived(shieldOn ? (shieldAddr.trim() === '' ? 'Paste your Zcash unified address, or turn this off.' : shieldedAddrProblem(shieldAddr)) : null)
  let amount = $state('0.0015')
  let touched = $state(false)
  // First buy: the launch key trades part of its SOL for Solana ZEC and the launch buys the coin with it in the same transaction.
  const BUY_STORE = 'snarks.first-buy.v1'
  function savedBuy(): bigint {
    try { const v = localStorage.getItem(BUY_STORE); if (v && /^[0-9]{1,12}$/.test(v)) return BigInt(v) } catch { /* none saved */ }
    return 0n
  }
  const MIN_BUY_ZATS = 100_000n // 0.001 ZEC: below this the swap fee eats the buy
  let buy = $state<bigint>(savedBuy())
  let buyText = $state(savedBuy() > 0n ? zec(savedBuy().toString(), 8) : '')
  /** A buy typed by hand: any amount from 0.001 ZEC. Empty means none; something that is not an amount keeps the launch from going on. */
  const buyTyped = $derived(buyText.trim() === '' ? 0n : parseZats(buyText))
  const buyErr = $derived(buyTyped === null ? 'Type a ZEC amount like 0.02.' : buyTyped > 0n && buyTyped < MIN_BUY_ZATS ? 'The smallest first buy is 0.001 ZEC.' : null)
  function typeBuy(text: string): void {
    buyText = text
    const v = text.trim() === '' ? 0n : parseZats(text)
    chooseBuy(v !== null && (v === 0n || v >= MIN_BUY_ZATS) ? v : 0n, false)
  }
  function chooseBuy(b: bigint, fill = true): void {
    buy = b
    if (fill) buyText = b === 0n ? '' : zec(b.toString(), 8)
    try { if (b === 0n) localStorage.removeItem(BUY_STORE); else localStorage.setItem(BUY_STORE, b.toString()) } catch { /* a reload forgets the choice */ }
  }
  const totalZats = $derived.by(() => { try { const a = parseZats(amount); return a === null ? 0n : depositFor(a, buy) } catch { return 0n } })
  const symOk = $derived(/^[A-Z0-9]{2,10}$/.test(symbol))
  const nameOk = $derived(name.trim().length >= 2 && name.trim().length <= 32)
  const walletCheck = $derived(checkCreatorWallet(handover, launcher))
  const walletOk = $derived(walletCheck.kind === 'ok' && walletTick)
  const refundOk = $derived(looksLikeRefundAddress(refund.trim()))
  const amountErr = $derived(info ? amountProblem(amount, info) : null)
  const totalErr = $derived(info && buy > 0n && totalZats > BigInt(info.maxZats) ? `With the buy this is more than the ${zec(info.maxZats, 2)} ZEC the swap takes at once. Pick a smaller buy.` : null)
  const amountOk = $derived(amount.trim() !== '' && amountErr === null && totalErr === null && buyErr === null)
  const canAsk = $derived(nameOk && symOk && walletOk && refundOk && amountOk && shieldProblem === null && socialsOk && hold === null)
  // First thing still blocking the button, in page order, shown right under it.
  const missing = $derived(
    !nameOk ? 'Name needs 2 to 32 characters.'
    : !symOk ? 'Ticker needs 2 to 10 letters or digits.'
    : walletCheck.kind !== 'ok' ? 'Add the Creator wallet that will claim the fees.'
    : !walletTick ? 'Tick "I checked this address" under the Creator wallet.'
    : !amountOk ? 'Pick or type how much ZEC to buy with.'
    : !refundOk ? 'Add a refund address (starts with t1 or t3).'
    : shieldProblem !== null ? shieldProblem
    : !socialsOk ? 'Fix the link marked in red under Links.'
    : hold !== null ? 'Wait for the image to finish uploading, or remove it.'
    : null)

  // Noir Wallet (optional): pays the quote from the user's shielded balance and fills the refund address.
  let noirHere = $state(false)
  let noir = $state<NoirLink | null>(null)
  let noirBusy = $state(false)
  let noirTx = $state<string | null>(null)
  let noirErr = $state<string | null>(null)
  // The extension can inject after this page starts, so look again when it announces itself and when the tab regains focus.
  $effect(() => {
    let live = true
    const look = () => {
      if (noirHere) return
      noirInstalled().then(async (yes) => {
        if (!live || !yes || noirHere) return
        noirHere = true
        const q = await noirQuiet()
        if (q) { noir = q; if (refund.trim() === '') refund = q.transparent; if (shieldAddr === '' && shieldedAddrProblem(q.shielded) === null) shieldAddr = q.shielded }
      })
    }
    look()
    window.addEventListener('noirwallet#initialized', look)
    window.addEventListener('focus', look)
    return () => { live = false; window.removeEventListener('noirwallet#initialized', look); window.removeEventListener('focus', look) }
  })
  async function useNoir(): Promise<void> {
    noirErr = null
    noirBusy = true
    try {
      noir = await noirConnect()
      if (refund.trim() === '') refund = noir.transparent
      if (shieldAddr === '' && shieldedAddrProblem(noir.shielded) === null) shieldAddr = noir.shielded
    } catch (e) { noirErr = noirErrorText(e).text } finally { noirBusy = false }
  }
  async function payNoir(): Promise<void> {
    if (!quote || noirBusy || noirTx) return
    noirErr = null
    noirBusy = true
    try {
      if (!noir) noir = await noirConnect()
      noirTx = await payFromNoir(quote.depositAddress, quote.amountInZats)
    } catch (e) { noirErr = noirErrorText(e).text } finally { noirBusy = false }
  }

  let busy = $state<string | null>(null)
  let err = $state<string | null>(null)
  let quote = $state<OnrampSolQuote | null>(null)
  let status = $state<OnrampSolStatus | null>(null)
  let copied = $state(false)
  let launched = $state<string | null>(saved?.state === 'landed' ? saved.mint : null)
  let launchSig = $state<string | null>(saved?.state === 'landed' ? saved.sig : null)
  let launchNote = $state<'recording' | 'sent' | null>(null)
  /** The leftover SOL the launch key sent to the named wallet: its transaction, or null while the key still holds it. */
  let sweepSig = $state<string | null>(null)
  let sweptLamports = $state<string | null>(null)
  let sweepErr = $state<string | null>(null)
  /** The key is kept (not forgotten) until Solana confirmed the launch and the leftover SOL left the key. */
  let keyKept = $state(saved?.state === 'landed')
  let launching = false

  function deadlineText(iso: string): string {
    return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  }
  async function copy(): Promise<void> {
    if (!quote) return
    try { await navigator.clipboard.writeText(quote.depositAddress); copied = true; setTimeout(() => (copied = false), 1500) } catch { /* no clipboard: the address is on screen */ }
  }

  async function ask(e: SubmitEvent): Promise<void> {
    e.preventDefault()
    touched = true
    if (!canAsk || busy) return
    err = null
    busy = 'Checking the Creator wallet…'
    // The swap pays this tab's launch key, so the browser must still hold exactly that key. Another tab may have forgotten it after its own launch.
    const stored = loadKeyText(localStorage, sessionStorage)
    if (stored !== null && stored !== bs58.encode(kp.secretKey)) { err = 'Another tab changed the launch key. Reload this page before paying so no SOL is sent to a key this browser no longer holds.'; return }
    if (!saveKeyText(localStorage, bs58.encode(kp.secretKey))) { err = 'This browser will not keep the launch key (private mode or blocked storage), so a closed tab after paying would lose the SOL. Use a normal window.'; return }
    try {
      // Before any ZEC is asked for: the pad turns a wallet it owns away before it reads the chain, so this answers at once. "needs_sol" (the fresh key is empty) means the wallet passed.
      try {
        await api.launchTx({ creator: launcher, name: name.trim(), symbol, description: description.trim(), imageUrl, creatorWallet: walletCheck.kind === 'ok' ? walletCheck.address : handover.trim() })
      } catch (pre) {
        if (pre instanceof ApiError && pre.code === 'bad_creator_wallet') { err = launchError(pre); return }
      }
      busy = 'Asking the swap service…'
      quote = await api.onrampSolQuote({ amountZats: String(totalZats), solanaAddress: launcher, refundAddress: refund.trim() })
      status = null
    } catch (e2) {
      err = onrampErrorText(e2)
    } finally {
      busy = null
    }
  }

  // Status: every 8 s while the quote is open; stops on a final state. 'done' runs the launch exactly once.
  $effect(() => {
    const q = quote
    if (!q || launched) return
    return poll(() => check(q), 8_000)
  })
  async function check(q: OnrampSolQuote): Promise<void> {
    if (status && isFinal(status.state)) return
    try {
      const s = await api.onrampSolStatus(q.depositAddress, launcher, quoteAskedAt(q))
      status = s
      if (s.state === 'done' && !launching) { launching = true; await launch() }
    } catch { /* one missed check; the next one runs in 8 s */ }
  }

  const EXPIRED = 'The launch waited longer than Solana allows, so nothing was sent. Press Launch again; the key still has its SOL.'
  const NEEDS_SOL = 'The launch key has less SOL than the launch needs. The swap may still be settling; press Launch again in a minute.'
  function sendError(e: unknown): string {
    const msg = e instanceof Error ? e.message : String(e)
    const why = refusedBeforeSend(msg)
    if (why === 'expired') return EXPIRED
    if (why === 'needs_sol') return NEEDS_SOL
    console.error(e)
    return 'The launch did not go through. Your SOL is still safe in the launch key (this browser keeps it), and no coin was made. Press Launch again.'
  }
  function launchError(e: unknown): string {
    if (!(e instanceof ApiError)) return sendError(e)
    switch (e.code) {
      case 'needs_sol': return NEEDS_SOL
      case 'launch_would_fail': return 'Solana would refuse this launch as it stands, so the pad stopped it before anything was sent. Nothing was charged. Press Launch again in a moment.'
      case 'unknown_launch': return 'The launch waited too long, so the pad let it go. Nothing was sent. Press Launch again.'
      case 'tx_mismatch': return 'The signed launch came back changed in a way the pad cannot accept, so nothing was sent. Press Launch again.'
      case 'tier_unavailable': return 'The launch tier is not available right now. Try again in a moment.'
      case 'bad_creator_wallet': return 'The pad cannot use that wallet as the Creator wallet. Check the address.'
      default: return `The pad refused this launch (${e.code}).`
    }
  }

  const b64ToTx = (b64: string): VersionedTransaction => VersionedTransaction.deserialize(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
  function txToB64(tx: VersionedTransaction): string {
    let s = ''
    tx.serialize().forEach((b) => (s += String.fromCharCode(b)))
    return btoa(s)
  }
  /** The launch key signs slot 0 (it is payer and pool creator); the pad adds the coin's own signature. */
  function signAsLauncher(b64: string): string {
    const tx = b64ToTx(b64)
    tx.signatures[0] = nacl.sign.detached(tx.message.serialize(), kp.secretKey)
    return txToB64(tx)
  }
  const REAL: boolean = import.meta.env.VITE_API === 'real'
  const RPC: string = import.meta.env.VITE_RPC || 'http://127.0.0.1:8899'
  const conn = () => new Connection(RPC, 'confirmed')
  async function send(b64: string): Promise<Landing> {
    const tx = b64ToTx(b64)
    if (!REAL) return { status: 'confirmed', sig: (await import('../lib/mock')).mockSend(tx) }
    return sendAndWatch(tx, conn())
  }
  /** The network fee of a one-signature transfer, at Solana's base rate; the sweep leaves exactly this behind, which the fee then takes. */
  const SWEEP_FEE_LAMPORTS = 5000n
  /** Sends everything the launch key still holds, less the fee, to the named wallet. Null when the key holds no more than the fee. */
  async function sweep(to: string): Promise<{ landing: Landing; lamports: bigint } | null> {
    const c = conn()
    const from = new PublicKey(kp.publicKey)
    const balance = BigInt(await c.getBalance(from, 'confirmed'))
    if (balance <= SWEEP_FEE_LAMPORTS) return null
    const lamports = balance - SWEEP_FEE_LAMPORTS
    // A brand-new wallet cannot be opened with less than the rent minimum; that dust is left behind rather than retried forever.
    if (lamports < (await c.getMinimumBalanceForRentExemption(0)) && (await c.getBalance(new PublicKey(to), 'confirmed')) === 0) return null
    const { blockhash } = await c.getLatestBlockhash('confirmed')
    const msg = new TransactionMessage({
      payerKey: from, recentBlockhash: blockhash,
      instructions: [SystemProgram.transfer({ fromPubkey: from, toPubkey: new PublicKey(to), lamports })],
    }).compileToV0Message()
    const tx = new VersionedTransaction(msg)
    tx.signatures[0] = nacl.sign.detached(tx.message.serialize(), kp.secretKey)
    return { landing: await sendAndWatch(tx, c), lamports }
  }
  async function record(sig: string, mint: string): Promise<boolean> {
    for (let i = 0; i < 3; i++) {
      try {
        await api.confirmLaunch(sig, mint)
        return true
      } catch (e) {
        if (e instanceof ApiError && e.code === 'tx_failed') return false
        await new Promise((r) => setTimeout(r, 4000))
      }
    }
    return false
  }

  const jupFetch: Fetch = (url, init) => fetch(url, init)
  const zecMint = new PublicKey(ZEC_MINT_MAINNET)
  const keyPub = () => new PublicKey(kp.publicKey)
  async function signSend(tx: VersionedTransaction): Promise<void> {
    tx.signatures[0] = nacl.sign.detached(tx.message.serialize(), kp.secretKey)
    const l = await sendAndWatch(tx, conn())
    if (l.status !== 'confirmed') throw new FirstBuyError('swap_failed', `transaction ${l.status}`)
  }
  /** Gets the key the ZEC for the buy and returns how much the launch buys (zats). Reads the chain first, so a rerun after a reload never swaps twice. */
  async function prepareBuy(): Promise<bigint> {
    if (!REAL) return buy
    const c = conn()
    const have = async () => (await holdingOf(c, keyPub(), zecMint))?.amount ?? 0n
    let zecHeld = await have()
    if (zecHeld < (buy * 9n) / 10n) {
      busy = 'Pricing the first buy…'
      const spare = lamportsToTrade(BigInt(await c.getBalance(keyPub(), 'confirmed')), 1n << 62n)
      if (spare === 0n) throw new FirstBuyError('swap_failed', 'no SOL to spare')
      let q = await quoteSolToZec(ZEC_MINT_MAINNET, spare, jupFetch)
      const want = buy - zecHeld
      if (BigInt(q.outAmount) > want) q = await quoteSolToZec(ZEC_MINT_MAINNET, (spare * want) / BigInt(q.outAmount), jupFetch)
      busy = 'Buying the ZEC for the first buy…'
      await signSend(await swapTxFor(q, launcher, jupFetch))
      const before = zecHeld
      for (let i = 0; i < 6; i++) {
        zecHeld = await have()
        if (zecHeld > before) break
        await new Promise((r) => setTimeout(r, 2000))
      }
    }
    return zecHeld < buy ? zecHeld : buy
  }
  /** After the launch: the coin tokens and any ZEC left go to the named wallet (the key's account rent comes back to the key). */
  async function moveHoldings(to: string, coin: string): Promise<void> {
    const c = conn()
    const receiver = new PublicKey(to)
    const ixs = []
    for (const m of [new PublicKey(coin), zecMint]) {
      const h = await holdingOf(c, keyPub(), m)
      if (h) ixs.push(...moveAllIx(keyPub(), receiver, m, h))
    }
    if (ixs.length) await signSend(await txFrom(c, keyPub(), ixs))
  }

  /** The wallet the pool's creator rights (and the key's leftover SOL) go to; fixed when the launch is built. */
  let feeWallet = $state(saved?.feeWallet ?? '')
  async function launch(): Promise<void> {
    // One launch per key across tabs: a second tab on the same funded key would make a second coin.
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
    if (!locks) return launchOnce()
    await locks.request('snarks-launch-' + launcher, { ifAvailable: true }, async (lock) => {
      if (lock) await launchOnce()
      else { err = 'This launch is already running in another tab. Use that tab, or close it and press Launch again.'; launching = false }
    })
  }
  async function launchOnce(): Promise<void> {
    err = null
    walletRefused = false
    buyFailed = false
    busy = 'Preparing the launch…'
    try {
      feeWallet = walletCheck.kind === 'ok' ? walletCheck.address : handover.trim()
      const creatorWallet = feeWallet
      const bought = buy > 0n ? await prepareBuy() : 0n
      if (buy > 0n && bought === 0n) throw new FirstBuyError('swap_failed', 'the swapped ZEC is not visible yet')
      const socialsOfLaunch = extras().socials
      const { tx, mint } = await api.launchTx({
        creator: launcher, name: name.trim(), symbol, description: description.trim(), imageUrl: extras().imageUrl, creatorWallet,
        ...(socialsOfLaunch ? { socials: socialsOfLaunch } : {}),
        ...(bought > 0n ? { initialBuyZec: bought.toString() } : {}),
      })
      busy = 'Signing with the launch key…'
      const { tx: full } = await api.launchCosign(mint, signAsLauncher(tx))
      busy = 'Sending the launch…'
      const sentTx = b64ToTx(full)
      // Written down BEFORE it goes out: a tab closed now can still find out later whether this coin landed.
      saveRecord(localStorage, { mint, sig: bs58.encode(sentTx.signatures[0]!), feeWallet, symbol, state: 'sent', blockhash: sentTx.message.recentBlockhash })
      await afterSend(await send(full), mint)
    } catch (e2) {
      buyFailed = e2 instanceof FirstBuyError
      err = buyFailed
        ? 'The first buy did not complete right now. Your money is safe in the launch key (any ZEC it bought is moved to your wallet). Try again, or launch the coin without the first buy.'
        : launchError(e2)
      walletRefused = e2 instanceof ApiError && e2.code === 'bad_creator_wallet'
      if (!launched) clearRecord(localStorage) // nothing went out: no pending launch to wait for
      launching = false
    } finally {
      busy = null
    }
  }
  async function afterSend(landing: Landing, mint: string): Promise<void> {
    if (landing.status === 'expired') { clearRecord(localStorage); err = EXPIRED; launching = false; return }
    if (landing.status === 'failed') {
      console.error(landing.err)
      clearRecord(localStorage)
      err = 'Solana refused the launch, so no coin was made. Only the network fee was spent (under a cent). Press Launch again.'
      launching = false
      return
    }
    if (landing.status === 'confirmed') saveRecord(localStorage, { mint, sig: landing.sig, feeWallet, symbol, state: 'landed' })
    busy = 'Recording the launch…'
    const recorded = await record(landing.sig, mint)
    // The pad only answers yes once it has seen the pool on Solana, so a yes means the launch landed even if our own check could not tell.
    if (recorded) saveRecord(localStorage, { mint, sig: landing.sig, feeWallet, symbol, state: 'landed' })
    launchSig = landing.sig
    launchNote = recorded ? null : landing.status === 'confirmed' ? 'recording' : 'sent'
    launched = mint
    if (shieldOn && shieldAddr.trim() !== '') savePlan({ wallet: feeWallet, zcashAddress: shieldAddr.trim() })
    if (landing.status !== 'confirmed' && !recorded) {
      // The launch may still land and it pays its fee from this key, so the key is kept until the user asks for the sweep.
      keyKept = true
      return
    }
    await sweepLeftover()
  }
  /** Moves the key's leftover SOL to the named wallet and forgets the key once that landed; on any miss the key is kept and the user can retry. */
  async function sweepLeftover(): Promise<void> {
    sweepErr = null
    if (!REAL) { forgetKey(); keyKept = false; return }
    busy = 'Sending the leftover SOL to your wallet…'
    try {
      if (launched) await moveHoldings(feeWallet, launched)
      const r = await sweep(feeWallet)
      if (r === null || r.landing.status === 'confirmed') {
        if (r) { sweepSig = r.landing.sig; sweptLamports = r.lamports.toString() }
        forgetKey()
        clearRecord(localStorage)
        chooseBuy(0n)
        try { localStorage.removeItem(EXTRA_STORE) } catch { /* nothing to clear */ }
        keyKept = false
        return
      }
      keyKept = true
      sweepErr = r.landing.status === 'failed'
        ? 'Solana refused the transfer of the leftover SOL. The launch key is kept in this tab; press the button to try again.'
        : 'The transfer of the leftover SOL did not confirm in time. The launch key is kept in this tab; press the button to try again.'
    } catch (e) {
      console.error(e)
      keyKept = true
      sweepErr = 'Could not send the leftover SOL. The launch key is kept in this tab; press the button to try again.'
    } finally {
      busy = null
    }
  }
  /** SOL already sitting in this tab's launch key (a swap that paid before a reload, or a launch the pad refused): lets the page launch without a new payment. */
  let heldLamports = $state<bigint | null>(null)
  const HELD_MIN_LAMPORTS = 1_000_000n
  $effect(() => {
    if (!REAL) return
    let live = true
    conn().getBalance(new PublicKey(kp.publicKey), 'confirmed').then((b) => { if (live) heldLamports = BigInt(b) }).catch(() => { /* no balance shown; the normal path still works */ })
    return () => { live = false }
  })
  const held = $derived(!pending && heldLamports !== null && heldLamports >= HELD_MIN_LAMPORTS)
  const canResume = $derived(nameOk && symOk && walletOk)
  function resume(): void {
    touched = true
    if (!canResume || busy || launching) return
    launching = true
    void launch()
  }
  /** After the pad refuses the Creator wallet the user can name another here; Launch again uses the same funded key. */
  let walletRefused = $state(false)
  /** The first buy (Jupiter) failed before the launch: the user may launch without it. */
  let buyFailed = $state(false)
  function launchWithoutBuy(): void {
    if (busy) return
    chooseBuy(0n)
    void launch()
  }
  function retry(): void {
    if (!busy && (!walletRefused || walletCheck.kind === 'ok')) void launch()
  }
  function retrySweep(): void {
    if (!busy) void sweepLeftover()
  }
  // Back after a reload or a closed tab with a confirmed launch: finish sending the leftovers without a click.
  if (saved?.state === 'landed') queueMicrotask(() => { if (REAL) void sweepLeftover() })
  /** Back with a launch that was sent but never seen landing: ask Solana. Landed -> finish it. Failed or dead -> clear it so the SOL can launch again. */
  async function resolvePending(rec: NonNullable<typeof saved>): Promise<void> {
    const c = conn()
    for (let i = 0; i < 60 && pending; i++) {
      try {
        const st = (await c.getSignatureStatuses([rec.sig], { searchTransactionHistory: true })).value[0]
        if (st?.err) { clearRecord(localStorage); pending = false; return }
        if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) {
          saveRecord(localStorage, { ...rec, state: 'landed' })
          launched = rec.mint; launchSig = rec.sig; keyKept = true; pending = false
          if (!(await record(rec.sig, rec.mint))) launchNote = 'recording'
          await sweepLeftover()
          return
        }
        if (!st && rec.blockhash && !(await c.isBlockhashValid(rec.blockhash, { commitment: 'confirmed' })).value) {
          // Dead blockhash and no sign of it in the full history: it can never land.
          const again = (await c.getSignatureStatuses([rec.sig], { searchTransactionHistory: true })).value[0]
          if (!again) { clearRecord(localStorage); pending = false; return }
        }
      } catch { /* one missed look; ask again */ }
      await new Promise((r) => setTimeout(r, 5000))
    }
  }
  if (saved?.state === 'sent') queueMicrotask(() => { if (REAL) void resolvePending(saved) })
</script>

<section class="wrap pad">
  <div class="door ldoor">
    <LaunchSwitch active="zcash" />
    <h1 class="display">Launch a coin from your Zcash wallet.</h1>
    <p class="muted measure"><strong>One ZEC send pays for the whole launch.</strong> You do not connect a Solana wallet and you do not buy SOL first. Pick a name, paste the Solana address that should earn the <strong class="hot">creator fees</strong>, then send ZEC from your Zcash wallet.</p>
  </div>

  {#if launched}
    <div class="panel done onpaper">
      <h2 class="h2">${symbol} is live.</h2>
      {#if launchNote === 'recording'}
        <p class="muted">Solana confirmed it. The pad is still writing it down; it appears in the catalog within a minute.</p>
      {:else if launchNote === 'sent'}
        <p class="muted">The launch was sent. The pad lists the coin once Solana confirms it.</p>
      {/if}
      <p class="muted">Creator fees go to <span class="mono" title={feeWallet}>{short(feeWallet, 6, 6)}</span>; only that wallet can claim them. {#if !keyKept}The launch key was forgotten.{/if}</p>
      {#if launchSig}
        {@const url = solanaTxUrl(launchSig, mode)}
        <p class="muted">Launch <Addr value={launchSig} href={url} label="transaction signature" /></p>
      {/if}
      {#if sweepSig && sweptLamports}
        {@const surl = solanaTxUrl(sweepSig, mode)}
        <p class="muted">The key's leftover {sol(sweptLamports)} SOL went to that wallet too: <Addr value={sweepSig} href={surl} label="transfer signature" /></p>
      {/if}
      {#if keyKept}
        {#if launchNote === 'sent'}
          <p class="muted">The launch key still holds the SOL the swap paid it, less the network fee. It stays in this tab until the launch is confirmed; then send the leftover to your wallet.</p>
        {:else}
          <p class="muted">The launch key still holds its leftover SOL; it stays in this tab until that has gone to your wallet.</p>
        {/if}
        {#if sweepErr}<p class="error" role="alert">{sweepErr}</p>{/if}
        {#if busy}<p class="muted" aria-live="polite">{busy}</p>{/if}
      {/if}
      {#if shieldOn && shieldAddr.trim() !== ''}
        <p class="muted">One step left for shielded rewards: connect <span class="mono">{short(feeWallet, 4, 4)}</span> and sign once. No transaction, no fee.</p>
      {/if}
      <div class="donebtns">
        <a class="btn primary" href="/coin/{launched}">Open ${symbol}</a>
        {#if shieldOn && shieldAddr.trim() !== ''}<a class="btn" href="/shielded">Finish shielded setup</a>{/if}
        {#if keyKept}<button class="btn" type="button" onclick={retrySweep} disabled={!!busy}>Send the leftover SOL to {short(feeWallet, 4, 4)}</button>{/if}
        <a class="btn" href={xIntentUrl(symbol, coinLink(launched, null))} target="_blank" rel="noopener">Post on X</a>
      </div>
    </div>
  {:else if info === undefined}
    <p class="muted">Checking what the swap service pays out…</p>
  {:else if info === null || !onrampPaysSol(info)}
    <p class="error" role="alert">{onrampErrorText({ code: info === null ? 'not_available' : 'bad_asset' })}</p>
  {:else if quote}
    <div class="panel deposit onpaper">
      <p class="kicker">Step 2 of 3 · Send your ZEC</p>
      <h2 class="h2">Send <span class="mono hot">{zec(quote.amountInZats, 8)} ZEC</span> to this address.</h2>
      {#if noirHere}
        <div class="noir">
          {#if noirTx}
            <p class="state good" role="status">Sent from Noir. Transaction <span class="mono" title={noirTx}>{short(noirTx, 8, 8)}</span>. Keep this tab open; the launch starts once the swap pays.</p>
          {:else}
            <button class="btn primary block" type="button" onclick={payNoir} disabled={noirBusy}>{noirBusy ? 'Waiting for Noir…' : `Pay ${zec(quote.amountInZats, 8)} ZEC from Noir`}</button>
            <small class="hint">Paid from your shielded balance, so the swap service cannot see which of your wallets sent it. Noir shows the amount and address for you to approve.</small>
          {/if}
          {#if noirErr}<p class="error" role="alert">{noirErr}</p>{/if}
          <p class="muted small">{noirTx ? 'Paid by Noir' : 'Or send it from any other wallet:'}</p>
        </div>
      {/if}
      <div class="addr">
        <code class="mono">{quote.depositAddress}</code>
        <button class="copy" type="button" onclick={copy} aria-label="Copy the deposit address">{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <ul class="musts">
        <li><strong class="hot">Send before {deadlineText(quote.deadline)}.</strong> This address only swaps ZEC that arrives by then. Later, your ZEC is sent back to <span class="mono" title={refund.trim()}>{short(refund.trim(), 6, 6)}</span> and nothing launches.</li>
        <li><strong>Send exactly that amount, in one payment.</strong> If less arrives, add the rest to the same address before the time above.</li>
        <li><strong>This address is for this launch only.</strong> Do not reuse it for another send.</li>
      </ul>
      <ol class="steps" aria-label="What happens after you send">
        <li><strong>Your ZEC confirms</strong> on the Zcash network.</li>
        <li><strong>The swap pays about {sol(quote.expectedOutLamports)} SOL</strong> (at least {sol(quote.minOutLamports)}) to the launch key <span class="mono" title={launcher}>{short(launcher, 6, 6)}</span>. Usually about 8 minutes after the ZEC confirms.</li>
        <li><strong>This tab launches your coin</strong> and sends what SOL is left to your Creator wallet.</li>
      </ol>
      <p class="warn big" role="note"><strong>Keep this tab open until the coin is live.</strong> The launch key is saved in this browser, so if the tab closes, open this page again in the same browser and it finishes the launch.</p>
      {#if quote.private}
        <p class="muted small"><strong>Private route.</strong> By the swap service's own description, it hides which wallet the ZEC came from and how it was routed. The launch key, the coin and the Creator wallet stay public on Solana.</p>
      {/if}
      <p class="state" class:good={status?.state === 'done'} role="status">{SOL_STATE_TEXT[status?.state ?? 'waiting']}</p>
      {#if status?.state === 'refunded' || status?.state === 'failed'}
        <p class="muted">Refunds go to <span class="mono">{short(refund.trim(), 6, 6)}</span>.</p>
      {/if}
      {#if busy}<p class="muted" aria-live="polite">{busy}</p>{/if}
      {#if err}
        <p class="error" role="alert">{err}</p>
        {#if walletRefused}
          <label class="field"><span><strong>Use a different Creator wallet</strong> (a Solana wallet you control that is not a pad wallet)</span>
            <input class="input mono" bind:value={handover} autocomplete="off" spellcheck="false" aria-invalid={walletCheck.kind !== 'ok'} />
            {#if walletCheck.kind === 'bad'}<small class="error">{walletCheck.error}</small>{/if}
          </label>
        {/if}
        <button class="btn primary" type="button" onclick={retry} disabled={walletRefused && walletCheck.kind !== 'ok'}>Launch again</button>
        {#if buyFailed}<button class="btn" type="button" onclick={launchWithoutBuy}>Launch without the first buy</button>{/if}
      {/if}
    </div>
  {:else}
    <div class="grid">
      <form class="form panel onpaper" onsubmit={ask} novalidate>
        <div class="two">
          <label class="field"><span>Name</span>
            <input class="input" maxlength="32" bind:value={name} autocomplete="off" aria-invalid={touched && !nameOk} />
            {#if touched && !nameOk}<small class="error">2 to 32 characters.</small>{/if}
          </label>
          <label class="field"><span>Ticker</span>
            <input class="input mono" maxlength="10" value={symbol} oninput={(e) => (symbol = e.currentTarget.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} autocomplete="off" aria-invalid={touched && !symOk} />
            {#if touched && !symOk}<small class="error">2 to 10 letters or digits.</small>{/if}
          </label>
        </div>
        <label class="field"><span>Description</span>
          <textarea class="input" rows="3" maxlength="280" bind:value={description}></textarea>
          <small>{description.length}/280</small>
        </label>
        <ImageDrop bind:imageUrl bind:shown bind:hold {symbol} />
        <details class="socials" bind:open={linksOpen}>
          <summary><span class="s-t">Links (optional)</span>{#if linkCount > 0 && !linksOpen}<span class="s-c">{linkCount} added</span>{/if}<span class="chev" aria-hidden="true"></span></summary>
          <div class="three">
            <label class="field"><span>Website</span>
              <input class="input" type="url" autocomplete="off" placeholder="https://…" bind:value={webIn} aria-invalid={!!webCheck.error} />
              {#if webCheck.error}<small class="error">{webCheck.error}</small>{/if}</label>
            <label class="field"><span>X</span>
              <input class="input" autocomplete="off" placeholder="@handle or x.com/handle" bind:value={xIn} aria-invalid={!!xCheck.error} />
              {#if xCheck.error}<small class="error">{xCheck.error}</small>{/if}</label>
            <label class="field"><span>Telegram</span>
              <input class="input" autocomplete="off" placeholder="@name or t.me/name" bind:value={tgIn} aria-invalid={!!tgCheck.error} />
              {#if tgCheck.error}<small class="error">{tgCheck.error}</small>{/if}</label>
          </div>
          <small class="s-note">Shown on the coin page as links. Only https links are kept.</small>
        </details>
        <div class="creator">
          <label class="field"><span>Creator wallet (Solana)</span>
            <input class="input mono" bind:value={handover} placeholder="The Solana wallet that will claim creator fees" autocomplete="off" spellcheck="false" aria-invalid={touched && walletCheck.kind !== 'ok'} />
            {#if walletCheck.kind === 'bad'}<small class="error">{walletCheck.error}</small>
            {:else if walletCheck.kind === 'same'}<small class="error">That is the one-time launch key. Name a wallet you keep.</small>
            {:else if touched && walletCheck.kind === 'none'}<small class="error">Required: the launch key is thrown away, so the fees need a wallet you keep.</small>{/if}
          </label>
          {#if noirHere && NOIR_CREATOR}
            <button class="btn" type="button" onclick={makeOne}>{made === '' ? 'Make a passphrase for me' : 'Make another'}</button>
            {#if usingMade}
              <p class="mono" aria-label="Your passphrase" style="user-select: all; font-size: 1.1em">{made}</p>
              <button class="btn" type="button" onclick={saveRecovery}>Save my recovery file</button>
              <label class="field"><span><input type="checkbox" bind:checked={madeSaved} /> I saved the recovery file or wrote the passphrase down</span></label>
            {/if}
            <label class="field"><span>Passphrase for your creator key</span><input class="input" type="password" autocomplete="off" bind:value={noirPass} /></label>
            <label class="field"><span>Type it again</span><input class="input" type="password" autocomplete="off" bind:value={noirPass2} /></label>
            <p class="warn" role="note">Write this passphrase down. Without it the creator fees cannot be claimed, and nobody can recover it for you.</p>
            <button class="btn" type="button" onclick={useNoirCreator} disabled={keyBusy || noirPass === '' || (usingMade && !madeSaved)}>{keyBusy ? 'Waiting for Noir…' : 'Use my Noir wallet as creator'}</button>
            {#if keyErr}<small class="error" role="alert">{keyErr}</small>
            {:else}<small class="s-note">Noir signs a short text and this page mixes it with your passphrase to build your creator key. Every site gets the same signature from Noir, so the passphrase is what keeps others out. Nothing is saved; to claim later, use Noir and the same passphrase here again. Claiming costs a little SOL (about 0.005). The SOL your launch leaves over is sent to this wallet, so there is nothing to fund. Keep this key for fees only.</small>{/if}
          {/if}
          {#if walletCheck.kind === 'ok'}
            <div class="echo">
              <p class="mono shown">{walletCheck.address}</p>
              <p class="warn" role="note">Only this wallet can claim the creator fee, and the launch cannot be undone. Check every character.</p>
              <label class="confirm"><input type="checkbox" bind:checked={walletTick} /> I checked this address.</label>
            </div>
          {/if}
        </div>
        <div class="field shield">
          <label class="confirm"><input type="checkbox" bind:checked={shieldOn} /> Pay my coin rewards as shielded ZEC</label>
          {#if shieldOn}
            <input class="input mono" bind:value={shieldAddr} placeholder="Your Zcash unified address (starts with u1)" autocomplete="off" spellcheck="false" aria-label="Zcash unified address for shielded rewards" aria-invalid={shieldProblem !== null && (touched || shieldAddr.trim() !== '')} />
            {#if shieldProblem && (touched || shieldAddr.trim() !== '')}<small class="error">{shieldProblem}</small>
            {:else}<small>Rewards you earn as a holder of this coin, including your first buy, reach your shielded wallet as native ZEC in one weekly batch. After the launch you sign once to switch this on. Claiming creator fees is separate: you pick a shielded address for that when you claim, on the coin page.</small>{/if}
          {/if}
        </div>
        <fieldset class="field buy">
          <legend>First buy (optional)</legend>
          <div class="chips">
            <button class="chip" type="button" aria-pressed={buy === 0n} onclick={() => chooseBuy(0n)}>None</button>
            {#each BUY_CHOICES as b}<button class="chip" type="button" aria-pressed={buy === b} onclick={() => chooseBuy(b)}>{zec(b.toString(), 2)} ZEC</button>{/each}
          </div>
          <input class="input mono" inputmode="decimal" placeholder="Or type any amount, e.g. 0.02" aria-label="First buy in ZEC" value={buyText} oninput={(e) => typeBuy(e.currentTarget.value)} autocomplete="off" aria-invalid={buyErr !== null} />
          {#if buyErr}<small class="error">{buyErr}</small>{/if}
          <small>{buy === 0n ? 'Buy some of your own coin in the same moment it launches, before anyone else can.' : `The launch buys about ${zec(buy.toString(), 8)} ZEC of the coin before anyone else can. You send ${zec(totalZats.toString(), 5)} ZEC in all: the launch, the buy and a 4% cushion for fees and price moves. What the cushion does not use goes to your Creator wallet as SOL. The coin lands in your Creator wallet.`}</small>
          {#if totalErr}<small class="error">{totalErr}</small>{/if}
        </fieldset>
        <div class="two">
          <label class="field"><span>ZEC to send</span>
            <input class="input mono" inputmode="decimal" bind:value={amount} autocomplete="off" aria-invalid={touched && !amountOk} />
            {#if amountErr}<small class="error">{amountErr}</small>
            {:else}<small>Least {zec(info.minZats, 5)} ZEC. The swap keeps its fee out of this. The launch costs a few cents of SOL; whatever is left is sent to your Creator wallet as SOL, not back as ZEC.</small>{/if}
          </label>
          <label class="field"><span>Refund address (Zcash, t1 or t3)</span>
            {#if noirHere && !noir}<button class="btn" type="button" onclick={useNoir} disabled={noirBusy}>{noirBusy ? 'Waiting for Noir…' : 'Use my Noir wallet'}</button>{/if}
            {#if noirErr && !quote}<small class="error" role="alert">{noirErr}</small>{/if}
            <input class="input mono" bind:value={refund} autocomplete="off" spellcheck="false" aria-invalid={touched && !refundOk} />
            {#if touched && !refundOk}<small class="error">A transparent Zcash address starting with t1 or t3. It is where your ZEC goes back if the swap fails.</small>
            {:else if noir && refund.trim() === noir.transparent}<small>This is your Noir wallet's transparent address. It is used only if the swap fails and your ZEC is sent back.</small>{/if}
          </label>
        </div>
        {#if held && heldLamports !== null}
          <div class="held" role="status">
            <p><strong class="hot">This tab's launch key already holds {sol(heldLamports)} SOL.</strong> Fill in the name, ticker and Creator wallet above and launch with it. No new ZEC payment.</p>
            <button class="btn primary block" type="button" onclick={resume} disabled={!!busy || (touched && !canResume)}>{busy ?? 'Launch with the SOL already paid'}</button>
          </div>
        {/if}
        <div class="go">
          <button class="btn primary block" type="submit" disabled={!!busy || (touched && !canAsk)}>{busy ?? 'Get the deposit address'}</button>
          {#if touched && missing}<small class="error" role="alert">{missing}</small>{/if}
          <small class="hint">Next: a Zcash address and an exact amount. Nothing is sent until you pay it from your wallet.</small>
          <small class="hint">New here? <a href="/how">How launching works</a> · <a href="/shielded">Get rewards shielded</a> · <a href="/launch">Launch from a Solana wallet instead</a></small>
        </div>
        {#if err}<p class="error" role="alert">{err}</p>{/if}
      </form>
      <aside class="preview">
        <p class="label">Preview</p>
        <LaunchPreview {name} {symbol} {description} imageSrc={shown} tier={null} loading={false} />
      </aside>
    </div>
  {/if}
</section>

<style>
  .pad { padding-top: var(--s-6); display: grid; gap: var(--s-6); }
  .ldoor > .display { font-size: clamp(30px, 2.6vw, 36px); }
  .ldoor { display: grid; gap: var(--s-5); padding: clamp(20px, 3vw, 40px); }
  .grid { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); gap: var(--s-7); align-items: start; }
  .form { display: grid; gap: var(--s-5); padding: var(--s-6); }
  .two { display: grid; grid-template-columns: 1.4fr 1fr; gap: var(--s-4); }
  .field { display: grid; gap: var(--s-2); align-content: start; }
  .field > span { font-weight: 600; }
  .creator { display: grid; gap: var(--s-3); }
  .echo { display: grid; gap: var(--s-2); }
  .shown { overflow-wrap: anywhere; font-size: var(--t-14); }
  .warn.big { font-size: var(--t-18, 1.125rem); line-height: 1.5; padding: var(--s-4) var(--s-5); }
  .socials { border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); display: grid; gap: var(--s-3); }
  .socials summary { display: flex; align-items: center; gap: var(--s-3); min-height: 48px; cursor: pointer; font-weight: 700; font-size: var(--t-14); list-style: none; }
  .socials summary::-webkit-details-marker { display: none; }
  .s-c { font-weight: 400; color: var(--ink-2); }
  .chev { margin-left: auto; width: 9px; height: 9px; border-right: 2px solid var(--ink-2); border-bottom: 2px solid var(--ink-2); transform: translateY(-2px) rotate(45deg); }
  .socials[open] .chev { transform: translateY(2px) rotate(225deg); }
  .s-note { color: var(--ink-3); font-size: var(--t-14); padding-bottom: var(--s-4); }
  .three { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-4); }
  @media (max-width: 760px) { .three { grid-template-columns: 1fr; } }
  .warn { background: var(--warn-bg); color: var(--warn-ink); padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); }
  .confirm { display: flex; gap: var(--s-2); align-items: center; }
  .held { display: grid; gap: var(--s-3); border: 2px solid var(--pink); border-radius: var(--r-sm); padding: var(--s-3) var(--s-4); background: var(--paper-2); }
  .held p { margin: 0; }
  .buy { border: 0; padding: 0; margin: 0; display: grid; gap: var(--s-2); }
  .buy legend { padding: 0; font-size: var(--t-sm, 0.875rem); }
  .chips { display: flex; flex-wrap: wrap; gap: var(--s-2); }
  .chip { padding: var(--s-1, 4px) var(--s-3, 12px); border: 1px solid var(--line, currentColor); border-radius: 999px; background: transparent; color: inherit; cursor: pointer; }
  .chip[aria-pressed='true'] { background: var(--ink, #111); color: var(--paper, #fff); }
  .noir { display: grid; gap: var(--s-2); }
  .go { display: grid; gap: var(--s-2); }
  .hint { color: var(--ink-3); }
  .deposit { display: grid; gap: var(--s-4); padding: var(--s-6); font-size: var(--t-14); max-width: 680px; }
  .hot { color: var(--pink); }
  .kicker { margin: 0; font-size: var(--t-12, 12px); letter-spacing: .08em; text-transform: uppercase; color: var(--ink-3); font-weight: 600; }
  .deposit .h2 { margin: 0; }
  .deposit .h2 .hot { font-weight: 800; }
  .addr { border: 2px solid var(--pink); box-shadow: var(--sh-1); }
  .musts, .steps { margin: 0; padding-left: var(--s-5); display: grid; gap: var(--s-2); }
  .steps { list-style: decimal; color: var(--ink-2); }
  .small { font-size: var(--t-12, 12px); }
  .addr { display: flex; gap: var(--s-2); align-items: center; padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); background: var(--paper-3); }
  .addr code { overflow-wrap: anywhere; flex: 1; }
  .copy { min-height: 44px; min-width: 44px; font-weight: 700; background: var(--pink); color: var(--pink-ink); border: 0; border-radius: var(--r-sm); padding: 0 var(--s-3); cursor: pointer; }
  .state { background: var(--paper-3); padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); }
  .state.good { font-weight: 700; }
  .done { display: grid; gap: var(--s-4); justify-items: start; padding: var(--s-6); max-width: 640px; }
  .donebtns { display: flex; gap: var(--s-3); flex-wrap: wrap; }
  .preview { display: grid; gap: var(--s-3); }
  @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
  @media (max-width: 520px) { .two { grid-template-columns: 1fr; } }
</style>
