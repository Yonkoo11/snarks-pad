<script lang="ts">
  import { api, routeAbsent } from '../lib/api'
  import { poll } from '../lib/poll'
  import { zec } from '../lib/format'
  import { solanaTxUrl } from '../lib/explorer'
  import { wallet, friendly } from '../lib/wallet.svelte'
  import {
    SELL_STATE_TEXT, amountProblem, clearSell, costLine, feePercent, isFinal, loadSell, looksLikeUnifiedAddress, offrampErrorText, parseZats, saveSell,
    type OfframpInfo, type OfframpQuote, type OfframpStatus,
  } from '../lib/offramp'
  import Addr from './Addr.svelte'

  // "Sell and send to my Zcash address": one Solana transfer signed here; the swap service pays native ZEC to a shielded address.
  // Hidden until the engine answers the info route (mainnet only). A sent sell is kept in this browser so a reload resumes the status.
  let { onsold }: { onsold?: () => void } = $props()

  let info = $state<OfframpInfo | null>(null)
  let open = $state(false)
  let amount = $state('0.01')
  let dest = $state('')
  let quote = $state<OfframpQuote | null>(null) // asked for, not yet signed
  let sent = $state<{ depositAddress: string; amountInZats: string; expectedOutZats: string; sig: string | null } | null>(null)
  let sentWallet = $state<string | null>(null)
  let status = $state<OfframpStatus | null>(null)
  let asking = $state(false)
  let signing = $state(false)
  let err = $state<string | null>(null)

  $effect(() => {
    api.offrampInfo().then((i) => { info = i }).catch((e) => { if (!routeAbsent(e)) info = null })
  })
  // pick up a saved sell for this wallet; another wallet connected: drop what is shown (it stays saved under its own wallet)
  $effect(() => {
    const w = wallet.address
    if ((sent && sentWallet !== w) || (quote && !w)) { sent = null; status = null; sentWallet = null; quote = null }
    if (!w || sent) return
    const s = loadSell(w)
    if (s) { sent = { depositAddress: s.depositAddress, amountInZats: s.amountInZats, expectedOutZats: s.expectedOutZats, sig: null }; sentWallet = w; open = true }
  })

  const problem = $derived(info ? amountProblem(amount, info) : null)
  const destBad = $derived(dest !== '' && !looksLikeUnifiedAddress(dest))
  const canAsk = $derived(!!info && !!wallet.address && !asking && !signing && parseZats(amount) !== null && !problem && looksLikeUnifiedAddress(dest))
  const small = $derived(!!info && (parseZats(amount) ?? BigInt(info.recommendedZats)) < BigInt(info.recommendedZats))

  async function ask() {
    const w = wallet.address
    const z = parseZats(amount)
    if (!w || z === null) return
    asking = true; err = null
    try {
      const q = await api.offrampQuote({ amountZats: z.toString(), wallet: w, zcashAddress: dest.trim() })
      if (wallet.address !== w) return
      quote = q
    } catch (e) { err = offrampErrorText(e) }
    asking = false
  }

  async function sign() {
    const q = quote
    const w = wallet.address
    if (!q || !w) return
    signing = true; err = null
    try {
      const landing = await wallet.signAndSend(q.txBase64)
      if (wallet.address !== w) return
      if (landing.status === 'expired') { err = 'The quote ran out before the transfer went through. Nothing was sent; ask for a new quote.'; quote = null; return }
      if (landing.status === 'failed') { err = 'The transfer failed on Solana. Nothing was sent; check your balance and ask again.'; quote = null; return }
      // confirmed, or unknown (it may still land): keep watching the deposit either way
      saveSell({ wallet: w, depositAddress: q.depositAddress, amountInZats: q.amountInZats, expectedOutZats: q.expectedOutZats, deadline: q.deadline })
      sent = { depositAddress: q.depositAddress, amountInZats: q.amountInZats, expectedOutZats: q.expectedOutZats, sig: landing.sig }
      sentWallet = w; status = null; quote = null
    } catch (e) {
      console.error('sell: sign failed', e)
      const m = friendly(e)
      err = /closed the wallet/i.test(m) ? `${m} Nothing was sent.` : `The wallet could not sign (${m.slice(0, 120)}). Nothing was sent. Reconnect the wallet and try again.`
    }
    signing = false
  }

  async function check() {
    const s0 = sent
    if (!s0) return
    try {
      const s = await api.offrampStatus(s0.depositAddress)
      if (sent !== s0) return
      status = s
      if (isFinal(s.state)) { if (sentWallet) clearSell(sentWallet); onsold?.() }
    } catch { /* keep the last status; the next check tries again */ }
  }
  $effect(() => {
    if (!sent || (status && isFinal(status.state))) return
    return poll(check, 8_000)
  })

  function again() { if (sentWallet) clearSell(sentWallet); sent = null; sentWallet = null; status = null; quote = null; err = null }
</script>

{#if info}
  <details class="offramp" bind:open>
    <summary>Sell and send to my Zcash address</summary>
    {#if sent}
      <p class="muted">Sent <span class="mono">{zec(sent.amountInZats, 8)}</span> Solana ZEC for about <span class="mono">{zec(sent.expectedOutZats, 6)}</span> ZEC.</p>
      {#if sent.sig}<p class="muted">Solana transfer <Addr value={sent.sig} head={6} tail={6} href={solanaTxUrl(sent.sig, 'mainnet')} label="transaction signature" /></p>{/if}
      <p class="state" class:good={status?.state === 'done'} role="status">{SELL_STATE_TEXT[status?.state ?? 'waiting']}</p>
      {#if status?.state === 'done'}
        {#if status.sentZats}<p>Sent <span class="mono">{zec(status.sentZats, 6)}</span> ZEC.</p>{/if}
        {#if info.private}
          <p class="muted">Look for it in your Zcash wallet. This page does not show the Zcash transaction or the amount, so nobody can link them to your Solana wallet from here.</p>
        {:else}
          <p class="muted">Look for it in your Zcash wallet. On this route the swap service's status page can show the amount and Zcash transaction to anyone who has your Solana deposit address, so the delivery can be linked to your Solana wallet.</p>
        {/if}
      {:else if status?.state === 'refunded' && status.refundedZats}
        <p class="muted"><span class="mono">{zec(status.refundedZats, 6)}</span> Solana ZEC went back to your wallet.</p>
      {/if}
      <button class="btn block" onclick={again}>{status && isFinal(status.state) ? 'Start another' : 'Hide this'}</button>
      {#if !status || !isFinal(status.state)}<p class="muted">Hiding this does not stop the swap; it still completes or refunds.</p>{/if}
    {:else if quote}
      <p>{costLine(quote)}</p>
      <p class="muted">The swap keeps <span class="mono">{zec(quote.feeZats, 6)}</span> ZEC, {feePercent(quote)}. It takes a few minutes. You sign one Solana transfer.</p>
      {#if err}<p class="error" role="alert">{err}</p>{/if}
      <button class="btn block" disabled={signing} onclick={sign}>{signing ? 'Waiting for your wallet…' : 'Sign and send'}</button>
      <button class="btn block" disabled={signing} onclick={() => { quote = null; err = null }}>Back</button>
    {:else}
      <p class="muted">Turn your Solana ZEC into native ZEC in a shielded Zcash wallet. You sign one transfer here; the pad never holds your funds.</p>
      <label class="f"><span>Amount of Solana ZEC to send</span>
        <input class="input mono" inputmode="decimal" autocomplete="off" bind:value={amount} aria-invalid={!!problem} />
      </label>
      {#if problem}<p class="error">{problem}</p>
      {:else if small}<p class="warn" role="note">The swap service keeps a flat {zec(info.withdrawFeeZats, 5)} ZEC, so a small amount loses a lot to it. {zec(info.recommendedZats, 2)} ZEC or more keeps it near 3%.</p>{/if}
      <label class="f"><span>Your shielded Zcash address (starts with u1)</span>
        <input class="input mono" autocomplete="off" spellcheck="false" bind:value={dest} aria-invalid={destBad} placeholder="u1…" />
      </label>
      {#if destBad}<p class="error">{offrampErrorText({ code: 'bad_zcash_address' })}</p>{/if}
      <p class="muted">Check the address twice: ZEC sent to a wrong address cannot be brought back. Still public: your Solana wallet and the amount you send. The Zcash side is shielded.</p>
      {#if !wallet.address}<p class="muted">Connect a Solana wallet first.</p>{/if}
      {#if err}<p class="error">{err}</p>{/if}
      <button class="btn block" disabled={!canAsk} onclick={ask}>{asking ? 'Getting a quote…' : 'Get quote'}</button>
    {/if}
  </details>
{/if}

<style>
  .offramp { display: grid; gap: var(--s-3); font-size: var(--t-14); border-top: 1px solid var(--line); padding-top: var(--s-2); }
  summary { min-height: 44px; display: flex; align-items: center; justify-content: space-between; cursor: pointer; font-weight: 700; color: var(--ink); list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary::after { content: ''; width: 8px; height: 8px; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(45deg); transition: transform 0.15s; margin-right: 4px; }
  .offramp[open] > summary::after { transform: rotate(-135deg); }
  .offramp > :global(*:not(summary)) { margin: var(--s-2) 0 0; }
  .f { display: grid; gap: var(--s-1); }
  .f span { font-weight: 700; }
  .warn { padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); background: var(--warn-bg); color: var(--warn-ink); }
  .state { padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); background: var(--paper-3); }
  .state.good { color: var(--ink); font-weight: 700; }
  .offramp :global(.btn) { width: 100%; }
</style>
