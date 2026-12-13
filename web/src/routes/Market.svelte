<script lang="ts">
  import { api } from '../lib/api'
  import type { BoardRow, MarketBoard } from '../lib/types'
  import { usd } from '../lib/format'
  import { poll } from '../lib/poll'
  import CoinImage from '../components/CoinImage.svelte'

  // Market check for every listed coin on one screen: what CoinGecko's onchain data says about the coin's pool, next to what the pad
  // reads from the chain. A coin CoinGecko does not index is shown as that, and a failed read as "no read", never as zero.
  let board = $state<MarketBoard | null>(null)
  let err = $state<string | null>(null)
  async function load() {
    try { board = await api.marketBoard(); err = null } catch { err = 'CoinGecko data is not available right now.' }
  }
  $effect(() => poll(load, 120_000))

  type Key = 'liquidity' | 'volume' | 'trades' | 'gap'
  let key = $state<Key>('liquidity')
  const value = (r: BoardRow, k: Key): number | null =>
    k === 'liquidity' ? r.liquidityUsd : k === 'volume' ? r.volume24hUsd : k === 'trades' ? r.trades24h : r.ownGapBps === null ? null : Math.abs(r.ownGapBps)
  // Rows with a number first, biggest first; rows without one keep the pad's own order at the bottom.
  const rows = $derived.by(() => {
    const list = board?.rows ?? []
    return [...list].sort((a, b) => {
      const x = value(a, key), y = value(b, key)
      if (x === null && y === null) return 0
      if (x === null) return 1
      if (y === null) return -1
      return y - x
    })
  })
  const counts = $derived({
    ok: rows.filter((r) => r.status === 'ok').length,
    none: rows.filter((r) => r.status === 'no_pool' || r.status === 'other_pools_only').length,
    off: rows.filter((r) => r.status === 'unavailable').length,
  })
  const price = (n: number | null) => (n === null ? 'no read' : n < 0.01 ? '$' + n.toPrecision(3) : usd(n))
  const money = (n: number | null) => (n === null ? '' : usd(n) || '$0')
  const gap = (bps: number | null) => (bps === null ? '' : `${bps > 0 ? '+' : bps < 0 ? '−' : ''}${(Math.abs(bps) / 100).toFixed(1)}%`)
  const status = (r: BoardRow) =>
    r.status === 'ok' ? '' : r.status === 'no_pool' ? 'Not on CoinGecko yet' : r.status === 'other_pools_only' ? 'Only look-alike pools' : 'No read right now'
  const ven = (d: string | null) => (d ?? '').replace(/-/g, ' ')
  const tabs: [Key, string][] = [['liquidity', 'Liquidity'], ['volume', 'Volume'], ['trades', 'Trades'], ['gap', 'Price gap']]
</script>

<section class="wrap pad">
  <h1 class="display">Market check.</h1>
  <p class="lede muted">Every coin on the pad, checked against CoinGecko's onchain data. Where the pad's own price and CoinGecko's disagree, you see the gap.</p>

  {#if err && !board}
    <div class="fail"><p class="error">{err}</p><button class="btn" type="button" onclick={load}>Try again</button></div>
  {:else if !board}
    <div class="skel" style="height: 320px" aria-busy="true" aria-label="Loading"></div>
  {:else}
    <p class="muted small count">{counts.ok} of {rows.length} coins have their pool on CoinGecko{counts.none ? `, ${counts.none} do not yet` : ''}{counts.off ? `, ${counts.off} could not be read just now` : ''}.</p>
    <div class="sort" role="group" aria-label="Sort by">
      {#each tabs as [k, label] (k)}
        <button type="button" class="chip" aria-pressed={key === k} onclick={() => (key = k)}>{label}</button>
      {/each}
    </div>
    <div class="scroll">
      <table>
        <thead>
          <tr><th class="l">Coin</th><th>Price</th><th>Liquidity</th><th>24h volume</th><th class="hm">Trades</th><th class="hm">Gap to pad's read</th><th class="hm">Other pools</th></tr>
        </thead>
        <tbody>
          {#each rows as r (r.mint)}
            <tr>
              <td class="l"><a class="coin" href="/coin/{r.mint}"><CoinImage src={r.imageUrl ?? ''} symbol={r.symbol} size={24} /><span><b class="nm">{r.name}</b> <span class="muted mono">{r.symbol}</span></span></a></td>
              {#if r.status === 'ok'}
                <td class="mono">{price(r.priceUsd)}</td>
                <td class="mono">{money(r.liquidityUsd)}</td>
                <td class="mono">{money(r.volume24hUsd)}</td>
                <td class="mono hm">{r.trades24h}</td>
                <td class="mono hm">{r.ownGapBps === null ? '–' : gap(r.ownGapBps)}</td>
                <td class="mono hm">{r.otherPools || ''}</td>
              {:else}
                <td class="note" colspan="3">{status(r)}</td>
                <td class="hm"></td><td class="hm"></td>
                <td class="mono hm">{r.otherPools || ''}</td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="muted small">Pool figures are cached for 15 minutes. "Gap to pad's read" compares CoinGecko's price for the pad's pool with the price the pad itself reads from the chain; a dash means the pad has not read that coin's own price recently. "Other pools" counts look-alike pools for the same mint on other venues. Updated {new Date(board.asOf).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.</p>
    <p class="muted small"><a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener noreferrer">{board.attribution}</a></p>
  {/if}
</section>

<style>
  .lede { font-size: var(--t-20); line-height: 1.45; max-width: 60ch; }
  .pad { padding-top: var(--s-6); display: grid; gap: var(--s-4); }
  .small { font-size: var(--t-14); }
  .count { margin: 0; }
  .fail { display: grid; gap: var(--s-3); justify-items: start; }
  .sort { display: flex; gap: var(--s-2); flex-wrap: wrap; }
  .chip { display: inline-flex; align-items: center; min-height: 44px; padding: 0 var(--s-4); border: 0; border-radius: var(--r-full); background: var(--paper-3); color: var(--ink-2); font: inherit; font-weight: 700; font-size: var(--t-14); cursor: pointer; transition: background-color var(--d-fn) var(--ease), color var(--d-fn) var(--ease), box-shadow var(--d-fn) var(--ease); }
  .chip[aria-pressed='true'] { background: var(--paper-2); color: var(--ink); box-shadow: var(--sh-2); }
  @media (hover: hover) { .chip:hover:not([aria-pressed='true']) { background: var(--hover); color: var(--ink); } }
  .scroll { overflow-x: auto; border-top: 2px solid var(--ink); }
  table { width: 100%; border-collapse: collapse; font-size: var(--t-14); min-width: 760px; }
  th { text-align: right; font-weight: 500; color: var(--ink-2); padding: var(--s-2) var(--s-3); white-space: nowrap; }
  td { text-align: right; padding: var(--s-2) var(--s-3); border-top: 1px solid var(--line); white-space: nowrap; }
  .l { text-align: left; position: sticky; left: 0; background: var(--paper); }
  .coin { display: flex; align-items: center; gap: var(--s-2); color: var(--ink); text-decoration: none; }
  .note { text-align: left; color: var(--ink-2); }
  .mono { font-variant-numeric: tabular-nums; }
  td a:hover b { text-decoration: underline; text-underline-offset: 3px; }
  .count + .sort { margin-top: 0; }
  @media (max-width: 600px) { table { min-width: 0; } .hm, .nm { display: none; } th, td { padding: var(--s-2); } .note { white-space: normal; } }
</style>
