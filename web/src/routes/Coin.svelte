<script lang="ts">
  import { SELL_STATE_TEXT, isFinal, looksLikeTransparentAddress, looksLikeUnifiedAddress, offrampErrorText, type OfframpStatus } from '../lib/offramp'
  import { api, ApiError, onMode, routeAbsent, failedOnChainText } from '../lib/api'
  import { XMONEY_STATE_TEXT, US_ONLY_TEXT, looksLikeXHandle, normalizeHandle, handlesMatch, usdc, claimLine, xmoneyErrorText, saveXmoney, loadXmoney, clearXmoney, type XmoneyInfo, type XmoneyStatus, type XmoneyClaimQuote, type SavedXmoney } from '../lib/xmoney'
  import { EXPIRED_TEXT } from '../lib/send'
  import { untrack } from 'svelte'
  import { solscanTokenUrl } from '../lib/explorer'
  import { coinLink, xIntentUrl } from '../lib/share'
  import type { Checks, CoinDetail, EarlyBuyers, Market, TrueChart, CreatorFees, Epoch, FeedTrade, Fixed, PadMode, Pot, Treasury } from '../lib/types'
  import { pricePerMillion, usdOfZats, zec, short, ago, feeLabel, feeChip } from '../lib/format'
  import { sharesOfCoin } from '../lib/fees'
  import { zecUsd } from '../lib/usd.svelte'
  import { wallet, friendly } from '../lib/wallet.svelte'
  import { readHoldings } from '../lib/holdings'
  import { readSolBalance } from '../lib/holding'
  import { referralLink } from '../lib/referral'
  import { profileHref } from '../lib/profile'
  import { hostOf, LINKS_WARNING } from '../lib/socials'
  import { poll } from '../lib/poll'
  import { layers, dossierKey, type DossierTab } from '../lib/layers.svelte'
  import { rememberCoin } from '../lib/returning'
  import { reducedMotion } from '../lib/motion'
  import { monoNow, secondsLeft } from '../lib/window'
  import TradeChart from '../components/TradeChart.svelte'
  import MarketStrip from '../components/MarketStrip.svelte'
  import ChainTrades from '../components/ChainTrades.svelte'
  import CoinImage from '../components/CoinImage.svelte'
  import DecisionStrip from '../components/DecisionStrip.svelte'
  import Prov from '../components/Prov.svelte'
  import LiveNumber from '../components/LiveNumber.svelte'
  import WalletButton from '../components/WalletButton.svelte'
  import FeeSplit from '../components/FeeSplit.svelte'
  import SafetyCard from '../components/SafetyCard.svelte'
  import EarlyBuyersCard from '../components/EarlyBuyersCard.svelte'
  import TrueChartCard from '../components/TrueChartCard.svelte'
  import MarketCard from '../components/MarketCard.svelte'
  import Addr from '../components/Addr.svelte'
  import BuyBox from '../components/BuyBox.svelte'
  import HoldersTable from '../components/HoldersTable.svelte'
  import CoinRewards from '../components/CoinRewards.svelte'
  import FixedPanel from '../components/FixedPanel.svelte'
  import PotSlip from '../components/PotSlip.svelte'
  import ShareCard from '../components/ShareCard.svelte'
  import Lamp from '../components/room/Lamp.svelte'

  // A trading page: the chart and the buy box first, then the numbers, then four tabs (the live trades, the holders, the
  // rewards and what is fixed), then where the fee goes.
  let { mint }: { mint: string } = $props()
  let coin = $state<CoinDetail | null>(null)
  let err = $state<string | null>(null)
  // Liveness: the page reads the coin every 6 s while the tab is visible. A failed poll keeps the last good page and says so.
  const POLL_MS = 6_000
  // While a launch window is open the coin is read every second: the engine's word that the window has closed is what opens Buy (lib/window.ts), so the page asks often.
  const WINDOW_POLL_MS = 1_000
  let now = $state(Date.now())
  let pollErr = $state(false)
  let mode = $state<PadMode | null>(null)
  $effect(() => onMode((m) => (mode = m)))

  $effect(() => { zecUsd.refresh() })

  // The launch window's countdown runs on the page's own monotonic clock from the moment the engine's answer arrived, never on `endsAt` against the visitor's wall clock.
  let mono = $state(monoNow())
  let receivedAt = $state<number | null>(null)
  let readAt = $state<number | null>(null) // wall-clock moment of the last good read, for the "how we know" lines
  let asked = 0
  let applied = 0
  async function load() {
    const mine = ++asked
    try {
      const c = await api.coin(mint)
      if (mine < applied) return // an older answer arriving after a newer one must not undo it: a window that read closed stays closed
      applied = mine
      coin = c; err = null; pollErr = false; receivedAt = monoNow(); readAt = Date.now()
    } catch (e) {
      if (coin) pollErr = true
      else err = e instanceof ApiError && e.status === 404 ? 'No coin with that address.' : 'Could not load this coin.'
    }
  }
  const windowLeft = $derived(coin?.launchWindow && coin.windowSecondsLeft !== undefined && receivedAt !== null ? secondsLeft({ secondsLeft: coin.windowSecondsLeft, receivedAtMs: receivedAt }, mono) : 0)
  const pollMs = $derived(windowLeft > 0 ? WINDOW_POLL_MS : POLL_MS)
  $effect(() => poll(load, pollMs))
  $effect(() => { const t = setInterval(() => { now = Date.now(); mono = monoNow() }, 1000); return () => clearInterval(t) })
  // a quarter-second beat while a window is open, so the seconds change on time
  $effect(() => { if (windowLeft === 0) return; const t = setInterval(() => (mono = monoNow()), 250); return () => clearInterval(t) })
  $effect(() => { if (coin) document.title = `${coin.name} ($${coin.symbol}), SNARKS pad` })
  // the next visit can say what moved on the coin that was open when you left
  $effect(() => { rememberCoin(mint) })
  // the breadcrumb names this page by its ticker, and forgets it when the page goes
  $effect(() => { if (coin) layers.routeLabel = `$${coin.symbol}`; return () => { layers.routeLabel = null } })

  // ---- tabs: Trades, Holders, Rewards, What is fixed. A switch animates nothing; a tab's data loads when it is first shown.
  type Tab = 'trades' | 'holders' | 'rewards' | 'fixed'
  let tab = $state<Tab>('trades')
  const TABS: { id: Tab; label: string }[] = [{ id: 'trades', label: 'Trades' }, { id: 'holders', label: 'Holders' }, { id: 'rewards', label: 'Rewards' }, { id: 'fixed', label: 'Token info' }]
  /** Arrow keys, Home and End move between the tabs; the tab list is one tab stop (the Profile page's pattern). */
  function onTabKey(e: KeyboardEvent) {
    const i = TABS.findIndex((t) => t.id === tab)
    const next = e.key === 'ArrowRight' ? (i + 1) % TABS.length : e.key === 'ArrowLeft' ? (i + TABS.length - 1) % TABS.length : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : -1
    if (next < 0) return
    e.preventDefault()
    tab = TABS[next].id
    document.getElementById(`tab-${TABS[next].id}`)?.focus()
  }
  // the rounds, the treasury and the coin's pot feed the Rewards tab; the fixed facts (read once, the engine caches them 30 s) feed
  // the What is fixed tab and the buy box's "ZEC to go". A failure is a dash, never an error on this page; a route this engine lacks is null.
  let epochs = $state<Epoch[] | null>(null)
  let treasury = $state<Treasury | null>(null)
  let pot = $state<Pot | null | undefined>(undefined)
  let fixed = $state<Fixed | null | undefined>(undefined)
  let fixedErr = $state(false)
  async function loadSide() {
    const [e, t, p] = await Promise.all([api.epochs().catch(() => null), api.treasury().catch(() => null), api.pot(mint).then((v) => v, (x) => (routeAbsent(x) ? null : pot ?? null))])
    epochs = e ? e.epochs : null; treasury = t; pot = p
  }
  $effect(() => poll(loadSide, 10_000))
  async function loadFixed() {
    fixedErr = false; fixed = undefined
    try { fixed = await api.fixed(mint) }
    catch (e) { if (routeAbsent(e)) fixed = null; else { fixed = null; fixedErr = true } }
  }
  $effect(() => { loadFixed() })
  let checks = $state<Checks | null | undefined>(undefined)
  let checksErr = $state(false)
  async function loadChecks() {
    checksErr = false; checks = undefined
    try { checks = await api.checks(mint) }
    catch (e) { checks = null; checksErr = !routeAbsent(e) }
  }
  $effect(() => { loadChecks() })
  // CoinGecko's read of the pools. Any failure (no key on the engine, CoinGecko down, an older engine) just leaves the card out: it is a cross-check, not a part of the page's facts.
  let early = $state<EarlyBuyers | null>(null)
  $effect(() => { early = null; api.earlyBuyers(mint).then((e) => { early = e }).catch(() => { early = null }) })
  let tc = $state<TrueChart | null>(null)
  $effect(() => { tc = null; api.trueChart(mint).then((t) => { tc = t }).catch(() => { tc = null }) })
  let market = $state<Market | null>(null)
  $effect(() => { market = null; api.market(mint).then((m) => { market = m }).catch(() => { market = null }) })
  // ---- your cut: the connected wallet's share of this pot, estimated from its real balance (read in the
  // browser, like the profile's Holdings tab) against the eligible supply (total minus the pool vaults,
  // which are never paid). The payout itself follows the least held at the round's random checks, so the
  // line says "about" and says the condition.
  let myBal = $state<bigint | null>(null)
  let holdSum = $state<{ supply: string; poolPct: number | null } | null>(null)
  $effect(() => {
    const w = wallet.address
    myBal = null
    if (!w) return
    readHoldings(w).then((hs) => { if (wallet.address === w) myBal = hs.find((h) => h.coin.mint === mint)?.amount ?? 0n }, () => {})
  })
  $effect(() => { api.holders(mint, { limit: 1 }).then((h) => (holdSum = { supply: h.supply, poolPct: h.poolPct }), () => (holdSum = null)) })
  const yourCutZats = $derived.by(() => {
    if (myBal === null || myBal <= 0n || !holdSum || !pot) return null
    let supply: bigint
    try { supply = BigInt(holdSum.supply || '0') } catch { return null }
    if (supply <= 0n) return null
    const poolBps = BigInt(Math.max(0, Math.min(10_000, Math.round((holdSum.poolPct ?? 0) * 100))))
    const eligible = (supply * (10_000n - poolBps)) / 10_000n
    if (eligible <= 0n) return null
    return (BigInt(pot.holdersZats) * (myBal > eligible ? eligible : myBal)) / eligible
  })

  // The facts a buyer checks first, counted off the fixed record; the Token info tab holds the full list with a
  // chain link per line. null while the record is still loading or this engine lacks the route: no line, never a guess.
  const fixedWarns = $derived.by(() => {
    if (!fixed || !coin) return null
    const grad = coin.stage === 'graduated'
    let n = 0
    if (fixed.tokenAuthorities.mintAuthority !== null && grad) n++
    if (fixed.tokenAuthorities.freezeAuthority !== null) n++
    if (fixed.tokenAuthorities.updateAuthority !== null) n++
    if (fixed.liquidity.unlockedPct > 0) n++
    return n
  })
  function goFixed() {
    tab = 'fixed'
    document.getElementById('tab-fixed')?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' })
  }

  // the creator's links (contract v2.7 `socials`), https only: the engine validates them at launch and the page never renders anything else as a link
  const links = $derived(coin?.socials ? (['website', 'x', 'telegram'] as const).map((k) => ({ k, href: coin!.socials![k] })).filter((l): l is { k: 'x' | 'website' | 'telegram'; href: string } => typeof l.href === 'string' && /^https:\/\//.test(l.href)) : [])
  const linkLabel = { website: 'Website', x: 'X', telegram: 'Telegram' } as const

  // ---- referral link
  let copied = $state(false)
  const link = $derived(wallet.address ? referralLink(mint, wallet.address) : null)
  async function copyLink() {
    if (!link) return
    try { await navigator.clipboard.writeText(link); copied = true; setTimeout(() => (copied = false), 2000) }
    catch { copied = false }
  }

  // ---- creator fees (fee tiers above 1%): the creator's own part of the fee, claimed by their own wallet, never held by the pad
  let creatorFees = $state<CreatorFees | null>(null)
  let claiming = $state(false)
  let claimErr = $state<string | null>(null)
  let claimed = $state<string[]>([])
  let credited = $state<string[]>([])
  let needOptin = $state(false)
  // the claim belongs to the wallet the chain records as the pool's creator (v2.8 `creatorWallet`): the launcher after a handover can claim nothing
  const isCreator = $derived(!!coin && !!wallet.address && wallet.address === (coin.creatorWallet ?? coin.creator) && coin.creatorShareBps > 0)
  // where the creator's fee goes, said only when it is not the launcher and there is a creator fee at all
  const payTo = $derived(coin && coin.creatorWallet && coin.creatorWallet !== coin.creator && coin.creatorShareBps > 0 ? coin.creatorWallet : null)
  // A claim that landed on chain but whose credit was not registered (page closed, pad busy) is remembered here and finished later, so the money is never stranded.
  // A coin launched with "Use my Noir wallet as creator": the creator key is rebuilt from Noir and the passphrase, only on this page, only in this tab.
  let noirHere = $state(false)
  let noirPass = $state('')
  $effect(() => { noirHere = !!(window as { noirwallet?: unknown }).noirwallet })
  // The Noir-built key is held in this tab only for this page: leaving the coin page drops it (connect again to claim).
  $effect(() => () => { if (wallet.kind === 'noir') void wallet.disconnect() })
  // The claim is paid in SOL by the creator key itself (network fee, plus about 0.002 SOL for the account that receives the ZEC).
  const NOIR_MIN_SOL = 5_000_000n
  let noirSol = $state<bigint | null>(null)
  $effect(() => {
    const a = wallet.kind === 'noir' ? wallet.address : null
    noirSol = null
    if (a) readSolBalance(a).then((b) => { if (wallet.address === a) noirSol = b })
  })
  let sponsorBusy = $state(false)
  let sponsorErr = $state<string | null>(null)
  const SPONSOR_REFUSALS: Record<string, string> = {
    sponsor_off: 'The pad is not covering fees right now.',
    sponsor_claim_too_small: 'Your fees are too small to be worth a top-up yet.',
    sponsor_wallet_limit: 'The pad already covered this address today. Try tomorrow, or send a little SOL.',
    sponsor_wallet_lifetime: 'The pad has already covered this address twice, which is its limit. Send a little SOL instead.',
    sponsor_budget: 'The pad has used its fee budget for today. Try tomorrow, or send a little SOL.',
  }
  async function coverFee() {
    if (!wallet.address) return
    const a = wallet.address
    sponsorBusy = true; sponsorErr = null
    try {
      await api.sponsorClaimFee(mint, a)
      noirSol = await readSolBalance(a)
    } catch (e) {
      sponsorErr = e instanceof ApiError ? (SPONSOR_REFUSALS[e.code] ?? `The pad could not cover it (${e.code}). Send a little SOL instead.`) : friendly(e)
    } finally { sponsorBusy = false }
  }
  async function unlockNoir() {
    if (!payTo) return
    if (await wallet.connectNoirCreator(noirPass, payTo)) noirPass = ''
  }
  const pendKey = (w: string) => `snarks.pendingCredit.${mint}.${w}`
  const readPending = (w: string): string[] => { try { return JSON.parse(localStorage.getItem(pendKey(w)) ?? '[]') } catch { return [] } }
  const writePending = (w: string, sigs: string[]) => { try { localStorage.setItem(pendKey(w), JSON.stringify(sigs)) } catch { /* private window: no memory, no harm */ } }
  let pendingSigs = $state<string[]>([])
  async function registerCredit(w: string, sig: string): Promise<{ amountZats: string }> {
    let c: { amountZats: string } | null = null
    for (let i = 0; i < 12 && !c; i++) {
      try { c = await api.creatorCredit(w, sig) }
      catch (e) { if (!(e instanceof ApiError && e.code === 'tx_not_found') || i === 11) throw e; await new Promise((r) => setTimeout(r, 5000)) }
    }
    writePending(w, readPending(w).filter((x) => x !== sig)); pendingSigs = readPending(w)
    return c!
  }
  // Finish saved claims; a refusal that can never succeed (already counted, nothing claimed) drops the save, a temporary one keeps it.
  async function finishPending() {
    if (!wallet.address) return
    const w = wallet.address
    claiming = true; claimErr = null
    try {
      for (const sig of readPending(w)) {
        try { credited = [...credited, (await registerCredit(w, sig)).amountZats] }
        catch (e) {
          if (e instanceof ApiError && ['already_credited', 'no_transfer', 'no_claim', 'foreign_funds', 'tx_failed', 'not_signer'].includes(e.code)) { writePending(w, readPending(w).filter((x) => x !== sig)); pendingSigs = readPending(w) }
          else throw e
        }
      }
      creatorFees = await api.creatorFees(mint)
    } catch (e) { claimErr = e instanceof ApiError ? `The pad could not finish counting your claim yet (${e.code}). Try again in a minute.` : friendly(e) }
    finally { claiming = false }
  }
  $effect(() => { pendingSigs = wallet.address ? readPending(wallet.address) : [] })
  // Claim to shielded: the creator signs one transaction that moves the fee to the pad; the next shielded round pays it to their Zcash address.
  async function claimShielded() {
    if (!wallet.address || !creatorFees) return
    claiming = true; claimErr = null; claimed = []; credited = []; needOptin = false
    try {
      for (const kind of (['curve', 'pool'] as const)) {
        if ((kind === 'curve' ? curveOwed : poolOwed) <= 0n) continue
        const r = await api.creatorClaimShieldedTx(mint, wallet.address, kind)
        const landing = await wallet.signAndSend(r.tx)
        if (landing.status === 'expired') { claimErr = EXPIRED_TEXT; return }
        if (landing.status === 'failed') { claimErr = failedOnChainText(landing.err, 'claim'); return }
        claimed = [...claimed, landing.sig]
        writePending(wallet.address, [...readPending(wallet.address), landing.sig]); pendingSigs = readPending(wallet.address)
        // the pad reads the finalized transaction, which can trail the wallet by ~15 s: retry while it is not found yet
        credited = [...credited, (await registerCredit(wallet.address, landing.sig)).amountZats]
      }
      creatorFees = await api.creatorFees(mint)
    } catch (e) {
      if (e instanceof ApiError && e.code === 'not_opted_in') needOptin = true
      claimErr = e instanceof ApiError
        ? (e.code === 'not_opted_in' ? 'Add your Zcash address first, then claim.' : e.code === 'not_creator' ? 'This wallet is not the creator of this coin on chain.' : e.code === 'nothing_to_claim' ? 'Nothing to claim right now.' : e.code === 'no_claim' || e.code === 'foreign_funds' ? 'That transaction was not a plain fee claim, so it was not counted.' : `The pad refused this claim (${e.code}).`)
        : friendly(e)
    } finally { claiming = false }
  }
  // Claim straight to a shielded Zcash address: one signed transaction claims the fee and sends it to the swap service, which pays native ZEC to the u1 address. The pad holds nothing.
  let directDest = $state('')
  let directTransparent = $state(false)
  const directValid = $derived(directTransparent ? looksLikeTransparentAddress(directDest) : looksLikeUnifiedAddress(directDest))
  let directBusy = $state(false)
  let directSent = $state<{ deposit: string; zats: string } | null>(null)
  let directStatus = $state<OfframpStatus | null>(null)
  async function claimDirect() {
    if (!wallet.address || !directValid) return
    directBusy = true; claimErr = null; directSent = null; directStatus = null
    try {
      const q = await api.offrampClaimQuote({ mint, wallet: wallet.address, zcashAddress: directDest.trim(), ...(directTransparent ? { transparent: true } : {}) })
      const landing = await wallet.signAndSend(q.txBase64)
      if (landing.status === 'expired') { claimErr = EXPIRED_TEXT; return }
      if (landing.status === 'failed') { claimErr = failedOnChainText(landing.err, 'claim'); return }
      directSent = { deposit: q.depositAddress, zats: q.claimedZats }
      creatorFees = await api.creatorFees(mint)
      for (let i = 0; i < 120 && directSent; i++) {
        directStatus = await api.offrampStatus(q.depositAddress).catch(() => directStatus)
        if (directStatus && isFinal(directStatus.state)) break
        await new Promise((r) => setTimeout(r, 5000))
      }
    } catch (e) {
      claimErr = e instanceof ApiError && e.code === 'bad_amount' ? 'Too little to send to a Zcash address yet. The swap needs at least 0.0015 ZEC of fees.' : e instanceof ApiError && e.code === 'not_creator' ? 'This wallet is not the creator of this coin on chain.' : e instanceof ApiError ? offrampErrorText(e) : friendly(e)
    } finally { directBusy = false }
  }
  // Claim to X Money (dollars): the same one-signature claim feeds a swap to USDC on the creator's own Base address (plus a few cents of ETH for
  // gas), then the creator signs a Peer cash order on Base from the same key; a buyer pays dollars into their X Money and takes the USDC.
  // The pad holds no ZEC, no USDC, no ETH and no key. Only for a Noir-built creator key (it carries the Base key); X Money pays US residents only.
  let xInfo = $state<XmoneyInfo | null>(null)
  let xHandle = $state('')
  let xHandle2 = $state('')
  let xBusy = $state(false)
  let xErr = $state<string | null>(null)
  let xQuote = $state<XmoneyClaimQuote | null>(null)
  let xSaved = $state<SavedXmoney | null>(null)
  let xStatus = $state<XmoneyStatus | null>(null)
  let xGas = $state<XmoneyStatus | null>(null)
  let xExplain = $state<string | null>(null)
  let xOrderGone = $state(false)
  const xReady = $derived(isCreator && wallet.kind === 'noir' && !!wallet.baseAddress && !!xInfo)
  const xHandleOk = $derived(looksLikeXHandle(xHandle) && handlesMatch(xHandle, xHandle2))
  $effect(() => {
    if (!isCreator || wallet.kind !== 'noir' || !wallet.baseAddress) { xInfo = null; return }
    api.xmoneyInfo().then((i) => (xInfo = i), () => (xInfo = null))
  })
  // A claim in progress survives a reload: the saved record holds only public ids, and it is read again for the wallet that connects.
  // Tracks only the wallet: the record it writes is read back untracked, or the effect would retrigger itself on every
  // save (seen 2026-11-12: "Maximum update depth exceeded" the moment a claim was signed, page frozen).
  $effect(() => {
    const w = wallet.kind === 'noir' ? wallet.address : null
    untrack(() => {
      const s = w ? loadXmoney(w) : null
      xSaved = s; xStatus = null; xGas = null; xExplain = null; xOrderGone = false
      if (s) { xHandle = s.handle; xHandle2 = s.handle; void watchXmoney(s) }
    })
  })
  const xErrText = (e: unknown) => (typeof (e as { code?: unknown } | null)?.code === 'string' ? xmoneyErrorText(e) : friendly(e))
  // Follow the swap until it is final, then the Peer order while it is listed. Stops when the record is cleared or another wallet connects.
  async function watchXmoney(s: SavedXmoney) {
    if (s.depositId) {
      for (let i = 0; i < 2880 && xSaved?.depositId === s.depositId; i++) {
        // Peer's indexer answered "not found" for the first minute of the real 1.32 USDC order (2026-11-15) and then knew it: the line clears
        // on the next good answer instead of sticking until a reload.
        try { const o = await api.xmoneyOrder(s.depositId); xExplain = o.explain; xOrderGone = false }
        catch (e) { if (e instanceof ApiError && e.code === 'order_not_found') xOrderGone = true }
        await new Promise((r) => setTimeout(r, 30_000))
      }
      return
    }
    // Both legs are followed: the USDC and the few cents of ETH that pay for the Base transactions. 360 polls = 30 minutes, longer than a slow
    // 1Click swap; after that the page shows the last state and the next reload polls again.
    for (let i = 0; i < 360 && xSaved?.usdcDeposit === s.usdcDeposit && !xSaved.depositId; i++) {
      const usdcDone = !!xStatus && isFinal(xStatus.state), gasDone = !s.ethDeposit || (!!xGas && isFinal(xGas.state))
      if (!usdcDone) xStatus = await api.xmoneyStatus(s.usdcDeposit).catch(() => xStatus)
      if (!gasDone && s.ethDeposit) xGas = await api.xmoneyStatus(s.ethDeposit).catch(() => xGas)
      if (xStatus && isFinal(xStatus.state) && (!s.ethDeposit || (xGas && isFinal(xGas.state)))) break
      await new Promise((r) => setTimeout(r, 5000))
    }
  }
  async function quoteXmoney() {
    if (!wallet.address || !wallet.baseAddress || !xHandleOk) return
    xBusy = true; xErr = null; xQuote = null
    try { xQuote = await api.xmoneyClaimQuote({ mint, wallet: wallet.address, baseAddress: wallet.baseAddress, handle: normalizeHandle(xHandle) }) }
    catch (e) { xErr = xErrText(e) }
    finally { xBusy = false }
  }
  async function claimXmoney() {
    if (!wallet.address || !wallet.baseAddress || !xQuote) return
    const q = xQuote, w = wallet.address
    xBusy = true; xErr = null
    try {
      const landing = await wallet.signAndSend(q.txBase64)
      if (landing.status === 'expired') { xErr = EXPIRED_TEXT; xQuote = null; return }
      if (landing.status === 'failed') { xErr = failedOnChainText(landing.err, 'claim'); return }
      const u = q.legs.find((l) => l.leg === 'usdc'), g = q.legs.find((l) => l.leg === 'eth')
      if (!u) { xErr = 'The quote had no USDC leg, so nothing to follow.'; return }
      const s: SavedXmoney = { wallet: w, baseAddress: q.baseAddress, handle: q.handle, usdcDeposit: u.depositAddress, ethDeposit: g?.depositAddress ?? null, claimedZats: q.claimedZats, expectedUsdc: u.expectedOut, txHash: null, depositId: null, at: Date.now() }
      saveXmoney(s); xSaved = s; xQuote = null
      creatorFees = await api.creatorFees(mint).catch(() => creatorFees)
      await watchXmoney(s)
    } catch (e) { xErr = xErrText(e) }
    finally { xBusy = false }
  }
  // The cash order: Peer prepares approve + deposit, the page decodes them (lib/baseSend.ts: approve of exactly this order's USDC to Peer's escrow, then
  // createDeposit; a withdraw is withdrawDeposit of exactly this order) and the creator's Base key signs; the engine finalizes from the receipt it reads itself.
  async function placeXmoneyOrder() {
    if (!xSaved || !xStatus?.deliveredOut) return
    const s = xSaved
    xBusy = true; xErr = null
    try {
      let txHash = s.txHash
      if (!txHash) {
        const p = await api.xmoneyPrepare({ baseAddress: s.baseAddress, handle: s.handle, amountUsdc: xStatus.deliveredOut })
        // The deposit's hash is saved the moment it is sent (the last of the two transactions), not after Base confirms it: a tab closed in
        // between can then finish the listing from the saved hash instead of paying for a second deposit.
        const n = p.txs.length
        txHash = await wallet.sendBase(p.txs, { kind: 'order', amountUsdc: BigInt(xStatus.deliveredOut) }, (hash, index) => {
          if (index === n - 1) { xSaved = { ...s, txHash: hash }; saveXmoney(xSaved) }
        })
        xSaved = { ...s, txHash }; saveXmoney(xSaved)
      }
      let f: Awaited<ReturnType<typeof api.xmoneyFinalize>> | null = null
      for (let i = 0; i < 24 && !f; i++) {
        try { f = await api.xmoneyFinalize(txHash) }
        catch (e) { if (!(e instanceof ApiError && e.code === 'pending') || i === 23) throw e; await new Promise((r) => setTimeout(r, 5000)) }
      }
      xSaved = { ...xSaved!, depositId: f!.depositId }; saveXmoney(xSaved); xExplain = f!.explain
      void watchXmoney(xSaved)
    } catch (e) { xErr = xErrText(e) }
    finally { xBusy = false }
  }
  async function withdrawXmoneyOrder() {
    if (!xSaved?.depositId || !wallet.address) return
    xBusy = true; xErr = null
    try {
      const p = await api.xmoneyWithdrawPrepare(xSaved.depositId)
      await wallet.sendBase(p.txs, { kind: 'withdraw', depositId: xSaved.depositId })
      clearXmoney(wallet.address); xSaved = null; xStatus = null; xGas = null; xExplain = null
    } catch (e) { xErr = xErrText(e) }
    finally { xBusy = false }
  }
  function forgetXmoney() { if (wallet.address) clearXmoney(wallet.address); xSaved = null; xStatus = null; xGas = null; xExplain = null; xOrderGone = false }
  // a second claim to the same handle once the first order is listed: forget the saved record, keep the handle, fetch a quote
  async function claimMoreXmoney() {
    if (!xSaved) return
    const h = xSaved.handle
    forgetXmoney()
    xHandle = h; xHandle2 = h
    await quoteXmoney()
  }
  // The handle is sent to Peer only when the order is listed, so it can change until the first Base transaction is signed (nonce 0 on
  // 2026-11-15: the owner wanted a different payee after the USDC had landed). Once a listing hash exists the buyer sees the saved handle.
  let xEditHandle = $state(false)
  function changeXmoneyHandle() {
    if (!xSaved || xSaved.txHash || !xHandleOk) return
    const s = { ...xSaved, handle: normalizeHandle(xHandle) }
    saveXmoney(s); xSaved = s; xHandle = s.handle; xHandle2 = s.handle; xEditHandle = false
  }
  function cancelXmoneyHandle() { if (xSaved) { xHandle = xSaved.handle; xHandle2 = xSaved.handle } xEditHandle = false }
  /** One line on the ETH gas leg, shown under the USDC state while the swap runs and when the USDC is ready. */
  const xGasLine = $derived.by(() => {
    if (!xSaved?.ethDeposit) return null
    if (!xGas) return 'Gas leg (a few cents of ETH for the Base fee): waiting for the swap service.'
    if (xGas.state === 'done') return 'Gas leg: ETH for the Base fee arrived.'
    if (xGas.state === 'refunded' || xGas.state === 'failed') return 'Gas leg: the ETH swap did not go through; the ZEC for it was refunded to your creator wallet. Send a little ETH on Base to your address before listing.'
    return 'Gas leg: ETH for the Base fee is still on its way.'
  })
  $effect(() => {
    if (!isCreator) { creatorFees = null; return }
    const read = () => api.creatorFees(mint).then((r) => (creatorFees = r), () => (creatorFees = null))
    read()
    const t = setInterval(read, 10_000)
    return () => clearInterval(t)
  })
  const curveOwed = $derived(creatorFees ? BigInt(creatorFees.curveZats) : 0n)
  const poolOwed = $derived(creatorFees ? BigInt(creatorFees.poolZats) : 0n)
  // The wallet that signs is the one the chain records as this pool's creator; any other wallet gets a refusal from the engine.
  async function claimCreatorFees() {
    if (!wallet.address || !creatorFees) return
    claiming = true; claimErr = null; claimed = []
    try {
      for (const kind of (['curve', 'pool'] as const)) {
        if ((kind === 'curve' ? curveOwed : poolOwed) <= 0n) continue
        const r = await api.creatorClaimTx(mint, wallet.address, kind)
        const landing = await wallet.signAndSend(r.tx)
        if (landing.status === 'expired') { claimErr = EXPIRED_TEXT; return }
        if (landing.status === 'failed') { claimErr = failedOnChainText(landing.err, 'claim'); return }
        claimed = [...claimed, landing.sig]
      }
      creatorFees = await api.creatorFees(mint)
    } catch (e) {
      claimErr = e instanceof ApiError
        ? (e.code === 'not_creator' ? 'This wallet is not the creator of this coin on chain, so it cannot claim these fees.' : e.code === 'nothing_to_claim' ? 'Nothing to claim right now.' : `The pad refused this claim (${e.code}).`)
        : friendly(e)
    } finally { claiming = false }
  }

</script>

{#if err}
  <section class="wrap pad"><p class="error" role="alert">{err}</p><div class="errrow"><button class="btn" type="button" onclick={load}>Try again</button><a class="btn ghost" href="/">Back to coins</a></div></section>
{:else if !coin}
  <section class="wrap pad grid"><div class="skel" style="height: 360px"></div><div class="skel" style="height: 360px"></div></section>
{:else}
  <section class="wrap pad">
  <div class="door tgrid">
    <Lamp lastAt={treasury?.lastEpochAt ?? null} nextAt={treasury?.nextEpochAt ?? null} {now} />
    <div class="main">
      <header class="head" data-coin-mint={mint}>
        <CoinImage src={coin.imageUrl} symbol={coin.symbol} size={88} />
        <div class="title">
          <div class="trow">
            <h1 class="display big-name">{coin.name}</h1>
            {#if coin.symbol === 'SNARKS'}<span class="chip">Coin #1</span>{/if}
            <span class="chip">{feeChip(coin)}</span>
            <!-- the same trade-share figure the Home cards state, never the share-of-fee figure beside it -->
            <span class="chip">Pays holders {String(Math.round(coin.feeBps * coin.holderShareBps / 10_000) / 100)}% in ZEC</span>
            {#if coin.stage === 'graduated'}<span class="chip">Graduated</span><span class="chip">Liquidity locked</span>{/if}
          </div>
          <div class="byline">
            <dl class="facts">
              <div><dt>Ticker</dt><dd class="mono">${coin.symbol}</dd></div>
              <div><dt>Created</dt><dd>{ago(coin.createdAt)}</dd></div>
              <div><dt>Creator</dt><dd><a class="plink mono" href={profileHref(coin.creator)} title={coin.creator}>{short(coin.creator)}</a></dd></div>
              <div><dt>Mint</dt><dd><Addr value={coin.mint} label="mint address" href={solscanTokenUrl(coin.mint, mode)} /></dd></div>
            </dl>
            {#if links.length}
              <ul class="links" aria-label="Links the creator gave">
                {#each links as l (l.k)}
                  <li><a class="lk" href={l.href} target="_blank" rel="noopener noreferrer">{linkLabel[l.k]}{#if l.k === 'website'}<span class="mono host">{hostOf(l.href)}</span>{/if}<span aria-hidden="true">↗</span></a></li>
                {/each}
              </ul>
            {/if}
          </div>
          {#if links.length}<p class="lwarn muted">{LINKS_WARNING}</p>{/if}
          {#if coin.hidden}<p class="hiddenwarn">The pad has taken this coin off its lists. It still trades on chain, so take extra care.</p>{/if}
          {#if payTo}<p class="payto muted"><a class="plink" href={profileHref(payTo)}>Creator fees go to <span class="mono" title={payTo}>{short(payTo, 6, 6)}</span></a></p>{/if}
          {#if coin.description}<p class="desc muted measure">{coin.description}</p>{/if}
        </div>
      </header>

      <TradeChart {coin} {epochs} {mode} />
      <MarketStrip {coin} {mode} />

      <dl class="stats">
        <!-- price and market cap are absent while the engine cannot read the chain and never has for this coin (contract v2.8.1): a dash, never 0 -->
        <div><dt class="label">Price per 1M {coin.symbol}<Prov label="price" src="The coin record from the pad API (priceZec, ZEC per whole token)" at={readAt} {now} note="Not a quote: what a trade would actually fill at depends on size and fee." /></dt>{#if coin.priceZec === undefined}<dd class="mono">–</dd>{:else}<dd><LiveNumber value={Number(coin.priceZec)} format={(v) => `${pricePerMillion(String(v))} ZEC`} /></dd>{#if usdOfZats(Number(coin.priceZec) * 1e6, zecUsd.rate)}<dd class="usd mono">{usdOfZats(Number(coin.priceZec) * 1e6, zecUsd.rate)}</dd>{/if}{/if}</div>
        <div><dt class="label">Market cap<Prov label="market cap" src="The coin record from the pad API (marketCapZec)" at={readAt} {now} /></dt>{#if coin.marketCapZec === undefined}<dd class="mono">–</dd>{:else}<dd><LiveNumber value={Number(coin.marketCapZec)} format={(v) => `${zec(BigInt(Math.round(v)), 2)} ZEC`} /></dd>{#if usdOfZats(coin.marketCapZec, zecUsd.rate)}<dd class="usd mono">{usdOfZats(coin.marketCapZec, zecUsd.rate)}</dd>{/if}{/if}</div>
        <div><dt class="label">24h volume on this pad<Prov label="24 hour volume" src="ZEC of the trades this pad recorded in the last 24 hours" n={coin.trades24h ?? null} at={readAt} {now} note="A buy counts what was paid, fee included; a sell what was received. Trades made elsewhere are not counted." /></dt><dd class="mono">{coin.volume24hZats === undefined ? '–' : `${zec(coin.volume24hZats, 2)} ZEC`}</dd></div>
        <div><dt class="label">Holders<Prov label="holders" src="Eligible wallets (pool vaults excluded) from the pad API" at={readAt} {now} /></dt>{#if coin.holders === null}<dd class="mono">–</dd>{:else}<dd><LiveNumber value={coin.holders} format={(v) => Math.round(v).toLocaleString('en-US')} /></dd>{/if}</div>
        <div><dt class="label">Trading fee<Prov label="trading fee" src="Fixed at launch and readable on chain (the Token info tab links each account)" note="After graduation the pool fee can rise by up to a fifth when trading is volatile." /></dt><dd class="mono">{feeLabel(coin, true)}</dd></div>
      </dl>

      <DecisionStrip {coin} {pot} nextAt={treasury?.nextEpochAt ?? null} {now} />

      <!-- the one-line answer to "can this rug?": counted off the fixed record, opened in full on the Token info tab -->
      {#if fixedWarns !== null}
        <button class="fixedline" type="button" onclick={goFixed}>
          <span class="fmark mono" class:warn={fixedWarns > 0} aria-hidden="true">{#if fixedWarns > 0}!{:else}<svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 7.5l3 3 6-7" /></svg>{/if}</span>
          {#if fixedWarns === 0}<span class="ftext">The fee, the graduation bar, minting, freezing and the liquidity are fixed on chain. Nobody can change them, the pad included.</span>
          {:else}<span class="ftext">{fixedWarns} of this coin's fixed facts {fixedWarns === 1 ? 'needs' : 'need'} a look before you buy.</span>{/if}
          <span class="fgo">Check each on chain &rarr;</span>
        </button>
      {/if}

      <section class="tabs-sec" aria-label="Trades, holders, rewards and token info">
        <div class="tabrow">
        <div class="seg ctabs" role="tablist" aria-label="Coin details">
          {#each TABS as t (t.id)}
            <button type="button" role="tab" id="tab-{t.id}" aria-selected={tab === t.id} aria-controls="panel-{t.id}" tabindex={tab === t.id ? 0 : -1} class:on={tab === t.id} onclick={() => (tab = t.id)} onkeydown={onTabKey}>
              {#if t.id === 'fixed'}<span class="long">{t.label}</span><span class="short" aria-hidden="true">Info</span>{:else}{t.label}{/if}{#if t.id === 'holders' && coin.holders}<span class="cnt mono">{coin.holders.toLocaleString('en-US')}</span>{/if}
            </button>
          {/each}
        </div>
        {#if tab !== 'fixed'}
          <button class="pull" type="button" onclick={() => layers.open({ kind: 'dossier', key: dossierKey(mint, tab as DossierTab), title: `$${coin!.symbol}` })} title="Open this tab as a sheet over the page; the chart keeps running behind it">Pull out <span aria-hidden="true">&#8599;</span></button>
        {/if}
        </div>
        <div class="panel-body" role="tabpanel" id="panel-{tab}" aria-labelledby="tab-{tab}">
          {#if tab === 'trades'}
            <ChainTrades {coin} {mode} {now} />
          {:else if tab === 'holders'}
            <HoldersTable {mint} {coin} {mode} {now} />
          {:else if tab === 'rewards'}
            <CoinRewards {coin} {pot} {epochs} {treasury} {mode} {now} rate={zecUsd.rate} />
          {:else}
            <FixedPanel {fixed} {coin} {mode} err={fixedErr} onretry={loadFixed} />
          {/if}
        </div>
      </section>

      <FeeSplit split={sharesOfCoin(coin)} />

      <SafetyCard {checks} err={checksErr} onretry={loadChecks} />
      <EarlyBuyersCard {early} />
      <MarketCard {market} />
      <TrueChartCard {tc} />
    </div>

    <aside class="side-col onpaper">
      <div class="trade-slot"><BuyBox {coin} {mint} thresholdZats={fixed?.migration.thresholdZats ?? null} {windowLeft} feeNowBps={coin.feeNowBps ?? null} ontraded={load} /></div>
      <!-- the reason to hold, visible without a click: this coin's own pot, its clock, and the rule -->
      <div class="pot-slot"><PotSlip {coin} {pot} {treasury} {now} rate={zecUsd.rate} yourCut={yourCutZats} /></div>

      {#if isCreator}
        <div class="creator panel">
          <h2 class="h3">Your creator fees</h2>
          {#if wallet.kind === 'noir' && noirSol !== null && noirSol < NOIR_MIN_SOL}
            <p class="error" role="alert">This creator address holds {(Number(noirSol) / 1e9).toFixed(4)} SOL. A claim needs about 0.005 SOL for the network fee and the account that receives the ZEC. The pad can cover that for you, or you can send a little SOL to <span class="mono">{wallet.address}</span>.</p>
            <button class="btn" type="button" disabled={sponsorBusy} onclick={coverFee}>{sponsorBusy ? 'Covering the fee…' : 'Cover the network fee'}</button>
            {#if sponsorErr}<p class="error" role="alert">{sponsorErr}</p>{/if}
          {/if}
          {#if !creatorFees}
            <p class="muted">Reading your fees from the chain…</p>
          {:else}
            {@const owed = curveOwed + poolOwed}
            <!-- a claim already in flight comes first: USDC waiting on Base or an order waiting for a buyer is the thing the creator came back for -->
            {#if xReady && xSaved}{@render xmoneyBlock()}{/if}
            {#if owed <= 0n}
              <p class="muted small-note">{xSaved ? 'No new fees yet' : 'Nothing to claim yet'}; fees appear here as your coin trades.</p>
            {:else}
            <p class="amount"><span class="mono">{zec(owed)} ZEC</span>{#if usdOfZats(owed, zecUsd.rate)}<span class="usd mono">{usdOfZats(owed, zecUsd.rate)}</span>{/if}</p>
            <p class="muted small-note">{zec(curveOwed)} ZEC on the curve{#if creatorFees.graduated}, {zec(poolOwed)} ZEC in the graduated pool{/if}. Only your wallet can claim it: you sign. The first option never passes through the pad.</p>
            <div class="direct">
              <p class="muted small-note"><strong>Claim straight to your Zcash address (best).</strong> One signature; the ZEC arrives at your Zcash address without touching your Solana wallet. Your claim is still visible on Solana.</p>
              <input class="input mono" placeholder={directTransparent ? 'Your transparent Zcash address (t1…)' : 'Your shielded Zcash address (u1…)'} bind:value={directDest} autocomplete="off" spellcheck="false" aria-label={directTransparent ? 'Transparent Zcash address' : 'Shielded Zcash address'} />
              {#if directDest !== '' && !directValid}<p class="error">{directTransparent ? 'Paste the whole transparent address, starting with t1 or t3.' : 'Paste the whole shielded address, starting with u1.'}</p>{/if}
              {#if directTransparent}<p class="error">Transparent is public: anyone can see this address, its balance and every payment into it, and link it to this claim. It does not keep you private.</p>{/if}
              <button class="btn primary block" disabled={directBusy || claiming || !directValid} onclick={claimDirect}>{directBusy ? 'Working…' : directTransparent ? 'Claim to this public address' : 'Claim straight to this address'}</button>
              <button class="btn ghost small" type="button" onclick={() => { directTransparent = !directTransparent; directDest = '' }}>{directTransparent ? 'Use a shielded address instead (recommended)' : 'I need a transparent address instead'}</button>
              {#if directSent}<p class="ok">{directStatus ? SELL_STATE_TEXT[directStatus.state] : 'Claim sent. Waiting for the swap service.'}</p>{/if}
            </div>
            {#if xReady && !xSaved}{@render xmoneyBlock()}{/if}
            <details class="cardfold more">
              <summary>More ways to claim</summary>
              <button class="btn block" disabled={claiming} onclick={claimCreatorFees}>{claiming ? 'Confirm in your wallet…' : 'Claim creator fees to my Solana wallet'}</button>
              <button class="btn block" disabled={claiming} onclick={claimShielded}>{claiming ? 'Confirm in your wallet…' : 'Queue it for the next group payout'}</button>
              <p class="muted small-note">The group payout hands your fee to the pad, which holds it until the next shielded round pays it to the Zcash address you saved on the <a href="/shielded">Shielded page</a>. Small amounts wait and add up (round minimum 0.01 ZEC).</p>
              {#if needOptin}<p><a class="btn" href="/shielded">Add my Zcash address</a></p>{/if}
              {#if claimErr}<p class="error" role="alert">{claimErr}</p>{/if}
            </details>
            {/if}
            {#if pendingSigs.length}<p class="error">Your claim went through but is not counted yet. <button class="btn ghost" type="button" disabled={claiming} onclick={finishPending}>Finish claim</button></p>{/if}
            {#if claimErr && owed <= 0n}<p class="error" role="alert">{claimErr}</p>{/if}
            {#each credited as z (z)}<p class="ok">{zec(BigInt(z))} ZEC queued for your next shielded payout.</p>{/each}
            {#each claimed as sig (sig)}<p class="ok">Claim sent. Signature <span class="mono">{short(sig, 6, 6)}</span></p>{/each}
          {/if}

          {#snippet xmoneyBlock()}
              <div class="direct xmoney" class:inflight={!!xSaved}>
                {#if !xSaved}
                  <p class="muted small-note"><strong>Or claim to X Money (dollars).</strong> One signature now claims the fee and swaps it to USDC on your own Base address. Two more signatures on Base then list it on Peer (the network fee is a few cents of ETH, taken from the swap), and a buyer pays dollars into your X Money. The pad never holds the ZEC, the USDC or your key.</p>
                  <p class="muted small-note">{US_ONLY_TEXT}</p>
                  <input class="input" placeholder="Your X handle, e.g. @name" bind:value={xHandle} autocomplete="off" spellcheck="false" aria-label="X handle" disabled={xBusy || !!xQuote} />
                  <input class="input" placeholder="Type it again" bind:value={xHandle2} autocomplete="off" spellcheck="false" aria-label="X handle, again" disabled={xBusy || !!xQuote} />
                  {#if xHandle !== '' && !looksLikeXHandle(xHandle)}<p class="error">An X handle is 1 to 15 letters, digits or underscores.</p>{/if}
                  {#if xHandle2 !== '' && looksLikeXHandle(xHandle) && !handlesMatch(xHandle, xHandle2)}<p class="error">The two handles differ. A mistyped handle sends the dollars to someone else.</p>{/if}
                  <p class="muted small-note">Public: this claim on Solana, the swap deposits, your Base address <span class="mono">{short(wallet.baseAddress ?? '', 6, 4)}</span> and its Peer order, and the handle shown to the buyer. Hidden: nothing on this route.</p>
                  {#if xQuote}
                    <p class="echo">The dollars go to <strong class="mono">@{xQuote.handle}</strong></p>
                    <p class="ok">{claimLine(xQuote)}</p>
                    <button class="btn primary block" disabled={xBusy || claiming || directBusy} onclick={claimXmoney}>{xBusy ? 'Confirm in Noir…' : `Sign the claim, paying @${xQuote.handle}`}</button>
                    <button class="btn ghost small" type="button" disabled={xBusy} onclick={() => (xQuote = null)}>Change the handle</button>
                  {:else}
                    <button class="btn primary block" disabled={xBusy || claiming || directBusy || !xHandleOk} onclick={quoteXmoney}>{xBusy ? 'Getting a quote…' : 'Claim to X Money'}</button>
                  {/if}
                {:else if !xSaved.depositId}
                  <p class="echo">{xStatus?.state === 'done' ? 'USDC waiting on Base' : 'X Money claim in progress'}</p>
                  <p class="ok">{xStatus ? XMONEY_STATE_TEXT[xStatus.state] : 'Claim sent. Waiting for the swap service.'} Paying @{xSaved.handle}.</p>
                  {#if xGasLine}<p class="muted small-note">{xGasLine}</p>{/if}
                  {#if xStatus?.state === 'done' && xStatus.deliveredOut}
                    <p class="muted small-note">{usdc(xStatus.deliveredOut)} USDC is on your Base address <span class="mono">{xSaved.baseAddress}</span>. Listing it on Peer takes two Base transactions signed by the same key; the network fee is a few cents of ETH from the gas leg.</p>
                    {#if xEditHandle && !xSaved.txHash}
                      <input class="input" placeholder="New X handle, e.g. @name" bind:value={xHandle} autocomplete="off" spellcheck="false" aria-label="New X handle" disabled={xBusy} />
                      <input class="input" placeholder="Type it again" bind:value={xHandle2} autocomplete="off" spellcheck="false" aria-label="New X handle, again" disabled={xBusy} />
                      {#if xHandle !== '' && !looksLikeXHandle(xHandle)}<p class="error">An X handle is 1 to 15 letters, digits or underscores.</p>{/if}
                      {#if xHandle2 !== '' && looksLikeXHandle(xHandle) && !handlesMatch(xHandle, xHandle2)}<p class="error">The two handles differ. A mistyped handle sends the dollars to someone else.</p>{/if}
                      <button class="btn primary block" disabled={xBusy || !xHandleOk} onclick={changeXmoneyHandle}>Pay @{normalizeHandle(xHandle) || '…'} instead</button>
                      <button class="btn ghost small" type="button" disabled={xBusy} onclick={cancelXmoneyHandle}>Keep @{xSaved.handle}</button>
                    {:else}
                      <button class="btn primary block" disabled={xBusy} onclick={placeXmoneyOrder}>{xBusy ? 'Working…' : xSaved.txHash ? 'Finish listing the order' : 'List the cash order on Peer'}</button>
                      {#if !xSaved.txHash}<button class="btn ghost small" type="button" disabled={xBusy} onclick={() => (xEditHandle = true)}>Change the handle</button>{/if}
                    {/if}
                  {/if}
                  {#if xStatus && (xStatus.state === 'refunded' || xStatus.state === 'failed')}
                    <button class="btn ghost small" type="button" onclick={forgetXmoney}>Dismiss</button>
                  {:else if xStatus?.state === 'done'}
                    <button class="btn ghost small" type="button" onclick={forgetXmoney}>Keep the USDC on Base, forget this</button>
                  {/if}
                {:else}
                  <p class="ok">{xExplain ?? 'Order listed on Peer. Waiting for a buyer to pay your X handle.'}</p>
                  {#if xOrderGone}<p class="error">Peer does not know this order yet. It may still be indexing.</p>{/if}
                  <p class="muted small-note">The buyer pays dollars to @{xSaved.handle} and takes the USDC from the Peer escrow. Until then you can take the USDC back to your Base address.</p>
                  <button class="btn ghost small" type="button" disabled={xBusy} onclick={withdrawXmoneyOrder}>{xBusy ? 'Working…' : 'Take the USDC back'}</button>
                  <button class="btn ghost small" type="button" disabled={xBusy} onclick={forgetXmoney}>Done, forget this order</button>
                {/if}
                {#if xSaved && (curveOwed > 0n || poolOwed > 0n)}
                  {#if xSaved.depositId || (xStatus && (xStatus.state === 'refunded' || xStatus.state === 'failed'))}
                    <!-- the order is listed (or this run ended), so the saved record can go: a second claim to the same handle -->
                    <button class="btn block" type="button" disabled={xBusy || claiming || directBusy} onclick={claimMoreXmoney}>Claim the new fees to X Money too, paying @{xSaved.handle}</button>
                  {:else}
                    <p class="muted small-note">New fees are waiting too. List this USDC on Peer first; then a new X Money claim can start.</p>
                  {/if}
                {/if}
                {#if xErr}<p class="error" role="alert">{xErr}</p>{/if}
              </div>
          {/snippet}
        </div>
      {/if}

      {#if payTo && !isCreator && noirHere}
        <div class="creator panel">
          <h2 class="h3">Launched with your Noir wallet?</h2>
          <p class="muted">Unlock the creator key to claim the fees: Noir signs a short text and the passphrase you chose at launch finishes the key. It stays in this tab only. Wrong passphrase, wrong key: nothing connects.</p>
          <input class="input" type="password" autocomplete="off" bind:value={noirPass} placeholder="Your creator passphrase" aria-label="Creator passphrase" />
          <button class="btn" type="button" disabled={wallet.busy || noirPass === ''} onclick={unlockNoir}>{wallet.busy ? 'Waiting for Noir…' : 'Unlock with Noir'}</button>
          {#if wallet.error}<p class="error" role="alert">{wallet.error}</p>{/if}
        </div>
      {/if}

      <div class="ref panel">
        <h2 class="h3">Share this coin</h2>
        <p class="muted">Earn part of the fee, in ZEC, on trades made through your link.</p>
        {#if link}
          <div class="ref-row"><input class="input mono" readonly value={link} aria-label="Your referral link" onfocus={(e) => e.currentTarget.select()} /><button class="btn" onclick={copyLink}>{copied ? 'Copied' : 'Copy'}</button></div>
        {:else}
          <WalletButton align="left" label="Get my referral link" />
        {/if}
        <!-- the drawn card folds away: the rail stays short, the card one tap deep -->
        <details class="cardfold">
          <summary>The share card, drawn by the pad</summary>
          <ShareCard {coin} />
          <p class="muted small-note">The post opens with your link; attach the saved card to it.</p>
        </details>
        <a class="btn ghost" href={xIntentUrl(coin.symbol, coinLink(coin.mint, wallet.address))} target="_blank" rel="noopener noreferrer">Post on X</a>
      </div>

      <a class="cta panel" href="/shielded">
        <span class="band hatch" aria-hidden="true"></span>
        <span class="h3">Get your rewards <em>shielded.</em></span>
        <span class="muted">Your share of the {String(Math.round(coin.feeBps * coin.holderShareBps / 10_000) / 100)}% of every trade that goes to holders, as native ZEC in your own Zcash wallet. One signature.</span>
        <span class="go">Set it up →</span>
      </a>
    </aside>
  </div>
  </section>
{/if}

<style>
  .pad { padding-top: var(--s-6); }
  .errrow { display: flex; gap: var(--s-3); margin-top: var(--s-3); }
  /* the trading room: the whole screen on one door, the buy box and its notes as paper on it */
  .tgrid { display: grid; grid-template-columns: minmax(0, 1fr) 380px; gap: var(--s-7); align-items: start; padding: clamp(20px, 3vw, 40px); }
  .main { display: grid; gap: var(--s-6); }
  .head { display: flex; gap: var(--s-4); align-items: flex-start; }
  /* the coin is the subject: its name is the biggest text on the page */
  .big-name { font-size: clamp(30px, 2.6vw, 40px); }
  .title { display: grid; gap: var(--s-2); min-width: 0; }
  .trow { display: flex; align-items: center; gap: var(--s-2); flex-wrap: wrap; }
  .facts { display: flex; flex-wrap: wrap; gap: var(--s-2) var(--s-6); margin: 0; font-size: var(--t-14); }
  .facts div { display: grid; gap: 2px; }
  .facts dt { color: var(--ink-2); font-size: var(--t-12, 12px); text-transform: uppercase; letter-spacing: .06em; font-weight: 700; }
  .facts dd { margin: 0; color: var(--ink); }
  /* two lines at every width: the header stays short enough for the chart to start inside the 720 frame; the full text sits under the box in the tabs' pages */
  .desc { font-size: var(--t-16); display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .stats { display: flex; flex-wrap: wrap; gap: var(--s-4) var(--s-6); margin: 0; }
  .stats dd { margin: var(--s-1) 0 0; font-size: var(--t-20); font-weight: 500; white-space: nowrap; }
  .stats dd.usd { margin-top: 0; font-size: var(--t-14); font-weight: 400; color: var(--ink-2); }
  /* the trust line: a plain paper strip, the mark drawn like the Token info tab's own, the whole line a button into that tab */
  .fixedline {
    display: flex; align-items: center; gap: var(--s-3); flex-wrap: wrap; text-align: left;
    border: 0; background: var(--paper-2); border-radius: var(--r-sm); box-shadow: var(--sh-1);
    padding: var(--s-3) var(--s-4); font: inherit; color: var(--ink); cursor: pointer;
    transition: transform var(--d-fn) var(--ease), box-shadow var(--d-fn) var(--ease);
  }
  @media (hover: hover) { .fixedline:hover { transform: translateY(-2px); box-shadow: var(--sh-2); } }
  .fixedline:active { transform: translateY(1px); transition-duration: var(--d-press); }
  .fmark { width: 24px; height: 24px; display: grid; place-items: center; border-radius: var(--r-full); background: var(--ink); color: var(--paper); font-weight: 500; flex: none; }
  .fmark.warn { background: var(--bad); }
  .ftext { font-size: var(--t-14); }
  .fgo { margin-left: auto; font-weight: 700; font-size: var(--t-14); white-space: nowrap; }

  .byline { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-4); }
  .links { display: flex; flex-wrap: wrap; gap: var(--s-2); margin: 0; padding: 0; list-style: none; }
  .links li { display: flex; }
  /* a chip 32px tall inside a 44px touch target: the link's own box is 44px (its margin gives the 12px back), the pill is drawn inside it */
  .lk {
    position: relative; isolation: isolate; display: inline-flex; align-items: center; gap: var(--s-1); min-height: 44px; margin: -6px 0; padding: 0 var(--s-3);
    color: var(--ink); font-size: var(--t-14); font-weight: 700; text-decoration: none;
  }
  .lk::before {
    content: ''; position: absolute; inset: 6px 0; z-index: -1; border-radius: var(--r-full); background: var(--paper-3);
    transition: box-shadow var(--d-fn) var(--ease);
  }
  .lk .host { font-weight: 500; color: var(--ink-2); }
  @media (hover: hover) { .lk:hover::before { background: var(--hover); } }
  .lk:active::before { box-shadow: inset 0 0 0 2px var(--ink-2); transition-duration: var(--d-press); }
  .lwarn { font-size: var(--t-14); max-width: 60ch; text-wrap: pretty; }
  .hiddenwarn { margin: 0; padding: var(--s-3) var(--s-4); border-radius: var(--r-md); background: var(--warn-bg); color: var(--warn-ink); font-size: var(--t-14); max-width: 60ch; }
  .payto { font-size: var(--t-14); overflow-wrap: anywhere; }
  /* the creator's address and the Creator wallet link to their profiles: plain text links, underlined, their hover only thickens the line */
  .plink { color: var(--ink); text-underline-offset: 3px; text-decoration-color: var(--ink-3); }
  .payto .plink { color: inherit; }
  .tabs-sec { display: grid; gap: var(--s-4); }
  .tabrow { display: flex; align-items: center; gap: var(--s-3); flex-wrap: wrap; justify-content: space-between; }
  .pull { min-height: 44px; padding: 0 var(--s-3); border: 0; background: transparent; color: var(--ink-2); font: inherit; font-size: var(--t-14); font-weight: 700; cursor: pointer; border-radius: var(--r-md); text-decoration: underline; text-decoration-color: var(--line); text-underline-offset: 4px; }
  @media (hover: hover) { .pull:hover { color: var(--ink); background: var(--hover); transform: translateY(-1px); } }
  .ctabs { width: max-content; max-width: 100%; }
  .ctabs > button { display: inline-flex; align-items: center; gap: var(--s-2); white-space: nowrap; }
  .cnt { font-size: var(--t-12); font-weight: 500; color: var(--ink-2); }
  .short { display: none; }
  .panel-body { min-height: 160px; }

  .side-col { display: grid; gap: var(--s-5); position: sticky; top: var(--s-4); }

  .creator { display: grid; gap: var(--s-3); padding: var(--s-5); }
  .creator p { font-size: var(--t-14); }
  /* the amount first, in the unit the creator can judge beside the one the chain uses */
  .creator .amount { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--s-2) var(--s-3); font-size: var(--t-h2); font-weight: 700; line-height: 1.2; }
  .creator .amount .usd { font-size: var(--t-16); font-weight: 400; color: var(--ink-2); }
  /* one route per block: the recommended one is plain, the X Money route sits on a lighter sheet, the rest fold away */
  .creator .direct { display: grid; gap: var(--s-2); }
  .creator .xmoney { padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--paper-2); }
  .creator .xmoney.inflight { border-color: var(--ink-2); }
  .creator .echo { font-size: var(--t-16); font-weight: 700; margin: 0; }
  .creator .more { padding-top: var(--s-2); border-top: 1px solid var(--line); }
  .creator .more > :not(summary) { margin-left: 0; }
  .ref { display: grid; gap: var(--s-3); padding: var(--s-5); }
  .ref p { font-size: var(--t-14); }
  .small-note { margin-top: calc(-1 * var(--s-1)); }
  .cardfold { display: grid; gap: var(--s-3); }
  .cardfold summary { cursor: pointer; font-weight: 700; font-size: var(--t-14); width: max-content; border-radius: var(--r-sm); }
  .cardfold summary::marker { color: var(--ink-2); }
  .ref-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--s-2); }
  .ref-row .input { font-size: var(--t-16); }
  .cta { position: relative; overflow: hidden; display: grid; gap: var(--s-2); padding: var(--s-5); padding-top: calc(var(--s-5) + 6px); text-decoration: none; transition: transform var(--d-fn) var(--ease); }
  .band { position: absolute; inset: 0 0 auto 0; height: 6px; }
  .cta em { font-style: normal; color: var(--pink); }
  .go { font-weight: 700; margin-top: var(--s-2); }
  @media (hover: hover) { .cta:hover { transform: translateY(-2px); } }
  .cta:active { transform: translateY(1px); transition-duration: var(--d-press); }

  @media (max-width: 960px) {
    /* one column, the buy box right under the title: a holder arriving from a phone link buys before reading the rest */
    .tgrid { grid-template-columns: 1fr; gap: var(--s-6); }
    .stats { grid-template-columns: repeat(2, auto); gap: var(--s-4) var(--s-6); }
    .stats dd { font-size: var(--t-16); }
    .main, .side-col { display: contents; }
    .head { order: 1; } .trade-slot { order: 2; } .pot-slot { order: 3; } .main > :global(.tc) { order: 3; } .main > :global(.ms) { order: 3; } .stats { order: 4; } .main > :global(.strip) { order: 4; } .fixedline { order: 5; } .tabs-sec { order: 6; } .main > :global(.fs) { order: 7; } .main > :global(.sc) { order: 7; } .creator, .ref { order: 8; } .cta { order: 9; }
  }
  @media (max-width: 640px) {
    /* the buy box sits inside the first screen: a tighter top, the description on two lines (the full text sits under the box in the tabs' pages anyway) */
    .pad { padding-top: var(--s-4); }
    .grid { gap: var(--s-4); }
    .head { gap: var(--s-3); }
    .desc { font-size: var(--t-14); }
    /* four tabs across a phone: shorter padding and the short fourth label, so all four sit on one row at 390 */
    .ctabs { width: 100%; }
    .pull { display: none; }
    .ctabs > button { padding: 0 var(--s-2); font-size: var(--t-14); flex: 1; justify-content: center; gap: var(--s-1); }
    .long { display: none; }
    .short { display: inline; }
  }
</style>
