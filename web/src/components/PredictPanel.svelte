<script lang="ts">
  // The second way to cover ZEC's price: a "ZEC at or above $K" market on pm-AMM (Solana devnet, practice money), resolved from Phoenix's
  // oracle price by ops/zec-market.cjs. The pm-AMM and Solana code loads only when this panel mounts. The visitor's wallet is a
  // browser burner created and funded only when they press the button; nothing here touches real funds.
  import { poll } from '../lib/poll'

  type Mod = typeof import('../lib/pmamm/load')
  type Account = Awaited<ReturnType<Mod['readMarket']>>['account']
  const PRESETS = [5, 25]
  let mod = $state<Mod | null>(null)
  let account = $state<Account | null>(null)
  let view = $state<Awaited<ReturnType<Mod['readMarket']>>['view'] | null>(null)
  let wallet = $state<Awaited<ReturnType<Mod['startWallet']>> | null>(null)
  let busy = $state<'wallet' | 'buy' | null>(null)
  let err = $state<string | null>(null)
  let done = $state<{ sig: string; tokens: number; side: 'yes' | 'no' } | null>(null)
  let amount = $state(5)

  $effect(() => {
    let live = true
    import('../lib/pmamm/load').then((m) => {
      if (!live) return
      mod = m
    }, () => { err = 'Could not load the market code.' })
    return () => { live = false }
  })
  $effect(() => {
    const m = mod
    if (!m) return
    return poll(() => m.readMarket().then((r) => { account = r.account; view = r.view; err = null }, () => { err = 'The devnet node did not answer.' }), 15_000)
  })

  const strike = $derived(view ? /\$([\d.,]+)/.exec(view.name)?.[1] ?? '' : '')
  const open = $derived(!!view && !view.state.resolved && !view.state.expired)
  const q = $derived.by(() => {
    if (!mod || !account || !open || !(amount > 0)) return null
    try { return { yes: mod.quote(account, 'yes', amount), no: mod.quote(account, 'no', amount) } } catch { return null }
  })
  const pct = (x: number) => `${Math.round(x * 100)}%`
  const when = (ts: number) => new Date(ts * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'
  const tok = (raw: number) => (raw / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })

  async function start() {
    if (!mod || busy) return
    busy = 'wallet'; err = null
    try { wallet = await mod.startWallet(); if (wallet.fundError) err = `Practice money was not sent: ${wallet.fundError}` } catch (e) { err = e instanceof Error ? e.message : 'Could not start.' } finally { busy = null }
  }
  async function buy(side: 'yes' | 'no') {
    if (!mod || !wallet || !account || busy) return
    busy = 'buy'; err = null; done = null
    try {
      const r = await mod.buy(wallet, account, side, amount)
      wallet = { ...wallet, balances: r.balances }
      done = { sig: r.sig, tokens: r.tokens, side }
      mod.readMarket().then((x) => { account = x.account; view = x.view }, () => {})
    } catch (e) { err = e instanceof Error ? e.message : 'The buy did not go through.' } finally { busy = null }
  }
</script>

<section class="pp" aria-label="Bet on where ZEC lands">
  <h3 class="h3">Or bet on where ZEC lands</h3>
  <p class="muted lead">A hedge that pays if ZEC falls: buy NO. Practice money on Solana devnet, so nothing here costs or pays anything real.</p>

  {#if err && !view}<p class="error" role="alert"><span>{err}</span></p>
  {:else if !view}<div class="skel" style="height: 96px" aria-busy="true" role="status" aria-label="Reading the market"></div>
  {:else}
    <p class="ask"><b>ZEC at or above ${strike}</b> <span class="muted">on {when(view.endTs)}?</span></p>
    {#if view.state.resolved}
      <p class="out">Resolved <b>{view.state.winner === 'yes' ? 'YES' : 'NO'}</b> from Phoenix's ZEC price. Winners claim 1 practice dollar per token on <a href="{mod?.MARKET_URL}" target="_blank" rel="noopener noreferrer">pm-AMM</a>.</p>
    {:else}
      <div class="odds" role="img" aria-label="The crowd puts YES at {pct(view.state.price)}">
        <span class="yes" style:flex-grow={view.state.price}>YES {pct(view.state.price)}</span><span class="no" style:flex-grow={1 - view.state.price}>NO {pct(1 - view.state.price)}</span>
      </div>
    {/if}

    {#if open}
      {#if !wallet}
        <button type="button" class="go" onclick={start} disabled={busy !== null}>{busy === 'wallet' ? 'Getting practice money…' : 'Get practice money to bet'}</button>
      {:else}
        <div class="amt">
          <span class="lab">Bet</span>
          <div class="pre">{#each PRESETS as p (p)}<button type="button" class:on={amount === p} onclick={() => (amount = p)}>{p}</button>{/each}</div>
          <span class="muted mono usd">of {wallet.balances.usdc.toLocaleString('en-US', { maximumFractionDigits: 0 })} practice dollars</span>
        </div>
        <div class="sides">
          <button type="button" class="side yes" onclick={() => buy('yes')} disabled={busy !== null || !q}>Buy YES<span class="sub">{q ? `${tok(q.yes.out)} tokens, each pays 1 if ZEC is at or above $${strike}` : '…'}</span></button>
          <button type="button" class="side no" onclick={() => buy('no')} disabled={busy !== null || !q}>Buy NO<span class="sub">{q ? `${tok(q.no.out)} tokens, each pays 1 if ZEC ends below $${strike}` : '…'}</span></button>
        </div>
        {#if busy === 'buy'}<p class="muted" role="status">Sending…</p>{/if}
      {/if}
      {#if done}<p class="out" role="status">Bought {done.tokens.toLocaleString('en-US', { maximumFractionDigits: 2 })} {done.side.toUpperCase()}. <a href={mod?.solscanTx(done.sig)} target="_blank" rel="noopener noreferrer">See the transaction</a></p>{/if}
    {/if}
    {#if err}<p class="error" role="alert"><span>{err}</span></p>{/if}
    <p class="muted fine">Each buy pays a 2% market fee, separate from the coin's trading fee. The market is resolved by Snarks from Phoenix's ZEC price when it ends, so you trust us for the result. Your practice wallet lives in this browser and is for devnet only. <a href={mod?.MARKET_URL} target="_blank" rel="noopener noreferrer">Open on pm-AMM</a>.</p>
  {/if}
</section>

<style>
  .pp { display: grid; gap: var(--s-3); padding: var(--s-4); background: var(--paper-2); border-radius: var(--r-md); box-shadow: var(--sh-1); }
  .lead { margin: 0; max-width: 70ch; }
  .ask { margin: 0; font-size: var(--t-16); }
  .odds { display: flex; gap: 2px; height: 36px; }
  .odds span { display: flex; align-items: center; padding: 0 var(--s-3); border-radius: var(--r-xs); font-size: var(--t-12); font-weight: 700; flex-basis: 0; min-width: 64px; white-space: nowrap; }
  .odds .yes, .side.yes { background: var(--ink); color: var(--paper); }
  .odds .no, .side.no { background: var(--paper-3); color: var(--ink); }
  .go { justify-self: start; min-height: 44px; padding: 0 var(--s-4); border: 0; border-radius: var(--r-md); background: var(--ink); color: var(--paper); font: inherit; font-weight: 700; cursor: pointer; }
  .amt { display: flex; align-items: center; gap: var(--s-3); flex-wrap: wrap; }
  .lab { font-size: var(--t-12); font-weight: 700; color: var(--ink-2); }
  .pre { display: flex; gap: var(--s-2); }
  .pre button { min-height: 36px; padding: 0 var(--s-3); border: 0; border-radius: var(--r-md); background: var(--paper-3); color: var(--ink-2); font: inherit; font-size: var(--t-12); font-weight: 700; cursor: pointer; }
  .pre button.on { background: var(--ink); color: var(--paper); }
  .usd { font-size: var(--t-12); }
  .sides { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--s-3); }
  .side { display: grid; gap: 2px; min-height: 56px; padding: var(--s-2) var(--s-3); border: 0; border-radius: var(--r-md); font: inherit; font-weight: 700; text-align: left; cursor: pointer; }
  .side .sub { font-size: var(--t-12); font-weight: 400; opacity: 0.85; }
  button:disabled { opacity: 0.6; cursor: default; }
  .out { margin: 0; font-size: var(--t-14); }
  .fine { font-size: var(--t-12); margin: 0; max-width: 90ch; }
</style>
