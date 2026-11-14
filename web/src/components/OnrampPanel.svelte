<script lang="ts">
  import { api, routeAbsent } from '../lib/api'
  import { poll } from '../lib/poll'
  import { zec } from '../lib/format'
  import { solanaTxUrl } from '../lib/explorer'
  import { wallet } from '../lib/wallet.svelte'
  import {
    ONRAMP_RECOMMENDED_ZATS, STATE_TEXT, amountProblem, clearDeposit, feePercent, isFinal, loadDeposit, looksLikeRefundAddress, onrampErrorText, parseZats, quoteAskedAt, saveDeposit,
    type OnrampInfo, type OnrampQuote, type OnrampStatus,
  } from '../lib/onramp'
  import Addr from './Addr.svelte'

  // "No Solana ZEC? Send ZEC from your Zcash wallet": the swap service delivers Solana ZEC to the connected wallet; the pad never holds it.
  // Hidden until the engine answers the info route (mainnet only). A quote in progress is kept in this browser so a reload resumes the wait.
  let { onarrived }: { onarrived?: () => void } = $props()

  let info = $state<OnrampInfo | null>(null)
  let open = $state(false)
  let amount = $state('0.01')
  let refund = $state('')
  let quote = $state<OnrampQuote | null>(null)
  let quoteWallet = $state<string | null>(null) // the wallet this quote delivers to
  let now = $state(Date.now())
  let status = $state<OnrampStatus | null>(null)
  let asking = $state(false)
  let err = $state<string | null>(null)
  let copied = $state(false)

  $effect(() => {
    api.onrampInfo().then((i) => { info = i }).catch((e) => { if (!routeAbsent(e)) info = null })
  })
  // pick up a saved wait for this wallet
  $effect(() => {
    const w = wallet.address
    // another wallet connected: the shown deposit delivers to the old one, so drop it (it stays saved under its own wallet)
    if (quote && quoteWallet !== w) { quote = null; status = null; quoteWallet = null }
    if (!w || quote) return
    const saved = loadDeposit(w)
    if (saved) { quote = saved.quote; quoteWallet = w; refund = saved.refundAddress; open = true }
  })
  $effect(() => { const t = setInterval(() => { now = Date.now() }, 15_000); return () => clearInterval(t) })
  const expired = $derived(!!quote && !(status && isFinal(status.state)) && Date.parse(quote.deadline) <= now)

  const problem = $derived(info ? amountProblem(amount, info) : null)
  const refundBad = $derived(refund !== '' && !looksLikeRefundAddress(refund))
  const canAsk = $derived(!!info && !!wallet.address && !asking && parseZats(amount) !== null && !problem && looksLikeRefundAddress(refund))
  const smallBuy = $derived((parseZats(amount) ?? ONRAMP_RECOMMENDED_ZATS) < ONRAMP_RECOMMENDED_ZATS)

  async function ask() {
    const w = wallet.address
    const z = parseZats(amount)
    if (!w || z === null) return
    asking = true; err = null
    try {
      const q = await api.onrampQuote({ amountZats: z.toString(), solanaAddress: w, refundAddress: refund })
      if (wallet.address !== w) return // switched wallets while waiting: this quote is for the old one
      quote = q; quoteWallet = w; status = null
      saveDeposit({ wallet: w, quote: q, refundAddress: refund })
    } catch (e) { err = onrampErrorText(e) }
    asking = false
  }

  async function check() {
    const q = quote
    if (!q) return
    try {
      // the wallet and quote time let the engine read the delivery from Solana when the private swap service withholds it
      const s = await api.onrampStatus(q.depositAddress, quoteWallet ?? undefined, quoteAskedAt(q))
      if (quote !== q) return
      status = s
      if (isFinal(s.state)) { if (quoteWallet) clearDeposit(quoteWallet); if (s.state === 'done') onarrived?.() }
    } catch { /* keep the last status; the next check tries again */ }
  }
  $effect(() => {
    if (!quote || expired || (status && isFinal(status.state))) return
    return poll(check, 8_000)
  })

  function again() { if (quoteWallet) clearDeposit(quoteWallet); quote = null; quoteWallet = null; status = null; err = null }
  async function copy() {
    try { await navigator.clipboard.writeText(quote!.depositAddress); copied = true } catch { copied = false }
  }
  const deadlineText = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
</script>

{#if info}
  <details class="onramp" bind:open>
    <summary>Buy with ZEC from a Zcash wallet</summary>
    {#if !quote}
      <p class="muted">Send ZEC to the address we show you. It arrives as Solana ZEC in the wallet you connected here, usually in under ten minutes. We never hold it.</p>
      <label class="f"><span>Amount to send (ZEC)</span>
        <input class="input mono" inputmode="decimal" autocomplete="off" bind:value={amount} aria-invalid={!!problem} />
      </label>
      {#if problem}<p class="error">{problem}</p>
      {:else if smallBuy}<p class="warn" role="note">The swap service keeps a flat 0.00022 ZEC, so a small amount loses a lot to it. {zec(ONRAMP_RECOMMENDED_ZATS, 2)} ZEC or more keeps it near 2%.</p>{/if}
      <label class="f"><span>Zcash address for a refund (starts with t1 or t3)</span>
        <input class="input mono" autocomplete="off" spellcheck="false" bind:value={refund} aria-invalid={refundBad} placeholder="t1…" />
      </label>
      {#if refundBad}<p class="error">{onrampErrorText({ code: 'bad_refund_address' })}</p>{/if}
      {#if info.private}
        <p class="muted"><strong>Private route.</strong> By the swap service's own description, it hides which wallet the ZEC came from and how it was routed, so the deposit is not linked to the delivery. Still public: the Solana wallet that receives it, the amount, and the coin you buy with it.</p>
      {:else}
        <p class="muted">Your deposit is an ordinary public Zcash transaction to a transparent address, and anyone can link it to the delivery.</p>
      {/if}
      {#if !wallet.address}<p class="muted">Connect a Solana wallet first; the ZEC arrives there.</p>{/if}
      {#if err}<p class="error">{err}</p>{/if}
      <button class="btn block" disabled={!canAsk} onclick={ask}>{asking ? 'Getting a deposit address…' : 'Get deposit address'}</button>
    {:else}
      {#if !expired && !(status && isFinal(status.state))}
      <p>Send exactly <span class="mono big">{zec(quote.amountInZats, 8)} ZEC</span> to:</p>
      <div class="addr"><code class="mono">{quote.depositAddress}</code><button class="copy" type="button" onclick={copy} aria-label="Copy the deposit address">{copied ? 'Copied' : 'Copy'}</button></div>
      <p class="muted">You get about <span class="mono">{zec(quote.expectedOutZats, 6)}</span> ZEC on Solana (at least <span class="mono">{zec(quote.minOutZats, 6)}</span>). The swap keeps <span class="mono">{zec(quote.feeZats, 6)}</span> ZEC, {feePercent(quote)}. Send before {deadlineText(quote.deadline)}; after that the address stops working.</p>
      {/if}
      <p class="muted">Delivers to <Addr value={quoteWallet ?? ''} head={4} tail={4} label="your wallet" /></p>
      {#if expired}<p class="error" role="alert">This address has expired. Do not send to it. If you already sent, the swap service refunds it to your refund address.</p>{/if}
      <p class="state" class:good={status?.state === 'done'} role="status">{STATE_TEXT[status?.state ?? 'waiting']}</p>
      {#if status?.state === 'done'}
        {#if status.receivedZats}<p>Received <span class="mono">{zec(status.receivedZats, 6)}</span> ZEC. You can buy now.</p>
        {:else if status.detailsWithheld}<p class="muted">The private route does not report the amount or the transaction. Your wallet balance shows what arrived; you can buy now.</p>{/if}
        {#if status.solanaTx}<p class="muted">Transaction <Addr value={status.solanaTx} head={6} tail={6} href={solanaTxUrl(status.solanaTx, 'mainnet')} label="transaction signature" /></p>{/if}
      {:else if status?.state === 'refunded' && status.refundedZats}
        <p class="muted"><span class="mono">{zec(status.refundedZats, 6)}</span> ZEC went back to your refund address.</p>
      {/if}
      <button class="btn block" onclick={again}>{status && isFinal(status.state) ? 'Start another' : 'Cancel and start over'}</button>
      {#if !status || !isFinal(status.state)}<p class="muted">Starting over does not cancel a deposit already sent; it still completes or refunds.</p>{/if}
    {/if}
  </details>
{/if}

<style>
  .onramp { display: grid; gap: var(--s-3); font-size: var(--t-14); border-top: 1px solid var(--line); padding-top: var(--s-2); }
  .onramp[open] { gap: var(--s-3); }
  summary { min-height: 44px; display: flex; align-items: center; justify-content: space-between; cursor: pointer; font-weight: 700; color: var(--ink); list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary::after { content: ''; width: 8px; height: 8px; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(45deg); transition: transform 0.15s; margin-right: 4px; }
  .onramp[open] > summary::after { transform: rotate(-135deg); }
  .onramp > :global(*:not(summary)) { margin: var(--s-2) 0 0; }
  .f { display: grid; gap: var(--s-1); }
  .f span { font-weight: 700; }
  .big { font-size: var(--t-16); color: var(--ink); font-weight: 700; }
  .addr { display: flex; gap: var(--s-2); align-items: center; padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); background: var(--paper-3); }
  .addr code { overflow-wrap: anywhere; flex: 1; }
  .copy { min-height: 44px; min-width: 44px; border: 0; background: none; font: inherit; font-weight: 700; color: var(--ink); cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
  .warn { padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); background: var(--warn-bg); color: var(--warn-ink); }
  .state { padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); background: var(--paper-3); }
  .state.good { color: var(--ink); font-weight: 700; }
  .onramp :global(.btn) { width: 100%; }
</style>
