<script lang="ts">
  // "Lock in what your ZEC rewards are worth": a read-only quote of shorting the same amount of ZEC on Phoenix perps, from Phoenix's public data.
  // It walks the live order book for the real fill price, adds the fee and the funding at today's rate, says how far ZEC must rise
  // before a short at 1x/2x/3x is closed out, and shows how far ZEC moved over past windows. Nothing is sent and no wallet is needed.
  import { phoenix, PHOENIX_SYMBOL, type PhoenixMarket, type PhoenixStats, type PhoenixBook } from '../lib/phoenix'
  import { quoteShort, liquidationMove, windowMoves, moveStats, type Candle } from '../lib/hedge'
  import { usd } from '../lib/format'
  import { poll } from '../lib/poll'

  const PRESETS = ['1', '5', '25', '100']
  const WINDOWS = [{ h: 24, label: '1 day' }, { h: 72, label: '3 days' }]
  let amount = $state('1')
  let market = $state<PhoenixMarket | null>(null)
  let stats = $state<PhoenixStats | null>(null)
  let book = $state<PhoenixBook | null>(null)
  let candles = $state<Candle[] | null>(null)
  let err = $state<string | null>(null)
  let win = $state(24)

  $effect(() => poll(() => Promise.all([phoenix.stats(), phoenix.book()]).then(([s, b]) => { stats = s; book = b; err = null }, () => { err = 'Phoenix did not answer.' }), 10_000))
  $effect(() => { phoenix.market().then((m) => (market = m), () => {}); phoenix.candles(PHOENIX_SYMBOL, 168).then((c) => (candles = c), () => (candles = []) ) })

  const size = $derived.by(() => { const n = Number(amount); return Number.isFinite(n) && n > 0 && n <= 100_000 ? n : null })
  const q = $derived(size !== null && stats && book && market ? quoteShort({ bids: book.bids, size, mark: stats.mark, takerFee: market.takerFee, hourlyFunding: stats.hourlyFunding }) : null)
  const move = $derived(candles && candles.length > 24 ? moveStats(windowMoves(candles, win)) : null)
  const pct = (x: number, dp = 1) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(dp)}%`
  const money = (x: number) => `${x < 0 ? '−' : ''}$${Math.abs(x).toLocaleString('en-US', { maximumFractionDigits: 2 })}`
  const value = $derived(size !== null && stats ? size * stats.mark : null)
</script>

<section class="hp" aria-label="Lock in what your ZEC rewards are worth">
  <h3 class="h3">Lock in what your rewards are worth</h3>
  <p class="muted lead">Rewards are paid in ZEC, and ZEC's price moves. Shorting the same amount on Phoenix perps cancels that move. Here is what it would cost right now. Nothing is sent.</p>

  <div class="amt">
    <label class="lab" for="hp-a">ZEC to cover</label>
    <input id="hp-a" class="input mono" inputmode="decimal" bind:value={amount} aria-invalid={size === null} />
    <div class="pre">{#each PRESETS as p (p)}<button type="button" class:on={amount === p} onclick={() => (amount = p)}>{p}</button>{/each}</div>
    {#if value !== null && size !== 1}<span class="muted mono usd">≈ {money(value)} at ${stats?.mark.toLocaleString('en-US', { maximumFractionDigits: 2 })}</span>{/if}
  </div>

  {#if size === null}<p class="muted">Enter an amount between 0 and 100,000 ZEC.</p>
  {:else if err && !q}<p class="error" role="alert"><span>{err}</span></p>
  {:else if !q || !stats || !market}<div class="skel" style="height: 120px" aria-busy="true" role="status" aria-label="Reading Phoenix"></div>
  {:else}
    <dl>
      <div><dt class="label">You would sell at</dt><dd class="mono">${q.fill.avgPx.toLocaleString('en-US', { maximumFractionDigits: 2 })}</dd><dd class="sub">{q.fill.unfilled > 0 ? `the book only takes ${q.fill.filled.toFixed(2)} ZEC` : `${Math.abs(q.slippageBps).toFixed(1)} bps ${q.slippageBps >= 0 ? 'under' : 'over'} the mark`}</dd></div>
      <div><dt class="label">Fee to open</dt><dd class="mono">{money(q.feeUsd)}</dd><dd class="sub">{(market.takerFee * 100).toFixed(3)}% taker</dd></div>
      <div><dt class="label">Funding per day</dt><dd class="mono" class:good={q.carryPerDayUsd >= 0}>{q.carryPerDayUsd >= 0 ? 'you receive ' : 'you pay '}{money(Math.abs(q.carryPerDayUsd))}</dd><dd class="sub">{pct(q.carryPerDayPct, 3)} of the position, at the current rate</dd></div>
      <div><dt class="label">Closed out if ZEC rises</dt>
        <dd class="mono">{#each [1, 2, 3] as l (l)}<span class="lev">{l}x {pct(liquidationMove(l, market.maintenance), 0)}</span>{/each}</dd>
        <dd class="sub">estimate; Phoenix decides</dd></div>
    </dl>

    {#if move}
      <div class="moves">
        <div class="tabs" role="group" aria-label="Window">{#each WINDOWS as w (w.h)}<button type="button" class:on={win === w.h} onclick={() => (win = w.h)}>{w.label}</button>{/each}</div>
        <p>Over the last week, ZEC's price over any <b>{WINDOWS.find((w) => w.h === win)?.label}</b> ranged from <span class="mono">{pct(move.worst)}</span> to <span class="mono">{pct(move.best)}</span> (typical <span class="mono">{pct(move.median)}</span>). On {size} ZEC that is up to <span class="mono">{money(move.swing * size * stats.mark)}</span> of swing the short removes, in either direction.</p>
      </div>
    {/if}

    <p class="muted fine">Prices and the order book come live from Phoenix, refreshed every 10 seconds{#if book}{' '}(slot {book.slot.toLocaleString('en-US')}){/if}. Funding changes every hour and can turn against you. A short also gives up any gain if ZEC rises, and can be closed out. Estimates, not advice. <a href="https://www.phoenix.trade" target="_blank" rel="noopener noreferrer">Open Phoenix</a> to trade.</p>
  {/if}
</section>

<style>
  .hp { display: grid; gap: var(--s-3); padding: var(--s-4); background: var(--paper-2); border-radius: var(--r-md); box-shadow: var(--sh-1); }
  .lead { margin: 0; max-width: 70ch; }
  .amt { display: flex; align-items: center; gap: var(--s-3); flex-wrap: wrap; }
  .amt .input { width: 9ch; min-height: 44px; padding: 0 var(--s-3); }
  .lab { font-size: var(--t-12); font-weight: 700; color: var(--ink-2); }
  .pre, .tabs { display: flex; gap: var(--s-2); }
  .pre button, .tabs button { min-height: 36px; padding: 0 var(--s-3); border: 0; border-radius: var(--r-md); background: var(--paper-3); color: var(--ink-2); font: inherit; font-size: var(--t-12); font-weight: 700; cursor: pointer; }
  .pre button.on, .tabs button.on { background: var(--ink); color: var(--paper); }
  .usd { font-size: var(--t-12); }
  dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: var(--s-3); margin: 0; }
  dd { margin: 2px 0 0; font-size: var(--t-14); font-weight: 700; font-variant-numeric: tabular-nums; }
  dd.sub { font-size: var(--t-12); font-weight: 400; color: var(--ink-2); }
  .good { color: var(--ink); }
  .lev { margin-right: var(--s-3); white-space: nowrap; }
  .moves { display: grid; gap: var(--s-2); }
  .moves p { margin: 0; font-size: var(--t-14); max-width: 75ch; }
  .fine { font-size: var(--t-12); margin: 0; max-width: 90ch; }
</style>
