<script lang="ts">
  import type { Market } from '../lib/types'
  import { usd } from '../lib/format'
  // "Market check": CoinGecko's own read of the coin's pools (GET /coins/:mint/market), shown beside what the pad reads from the chain.
  // A gap is shown as a gap. Pools that are not the pad's are listed with how far their price sits from the pad's pool, because anyone can open one for any mint.
  let { market }: { market: Market | null } = $props()
  const id = $props.id()
  const times = (bps: number) => (1 + bps / 10_000).toFixed(bps > 10_000 ? 1 : 2) + 'x'
  const zats = (n: number) => n.toFixed(n < 10 ? 3 : 1)
  const ven = (d: string) => d.replace(/-/g, ' ')
</script>

{#if market && (market.pad || market.others.length)}
  <section class="mk" aria-labelledby="{id}-h">
    <h2 class="h2" id="{id}-h">Market check</h2>
    {#if market.pad}
      {@const p = market.pad}
      <ul class="rows">
        <li>Pad pool on {ven(p.dex)}: {usd(p.liquidityUsd)} liquidity, {usd(p.volume24hUsd)} traded in 24h.</li>
        <li>{p.trades24h} trade{p.trades24h === 1 ? '' : 's'}{p.traders24h !== null ? ` from ${p.traders24h} wallet${p.traders24h === 1 ? '' : 's'}` : ''} in 24h.</li>
        {#if p.priceZats !== null && p.ownPriceZats !== null}
          <li>Price per token: {zats(p.priceZats)} zats at CoinGecko, {zats(p.ownPriceZats)} zats read from the chain by the pad{p.ownGapBps !== null ? ` (${p.ownGapBps > 0 ? '+' : ''}${(p.ownGapBps / 100).toFixed(1)}%)` : ''}.</li>
        {/if}
      </ul>
    {/if}
    {#if market.others.length}
      <p class="muted">{market.others.length} other pool{market.others.length === 1 ? '' : 's'} trade{market.others.length === 1 ? 's' : ''} this mint. They are not the pad's pool.</p>
      <ul class="rows">
        {#each market.others as o (o.address)}
          <li>{o.name} on {ven(o.dex)}: {usd(o.liquidityUsd)} liquidity{o.gapBps !== null ? `, price ${times(o.gapBps)} the pad pool` : ''}.</li>
        {/each}
      </ul>
    {/if}
    <p class="muted small">Pool figures come from CoinGecko's onchain data and are cached for 5 minutes. The pad's own price is read from the chain. A big gap between pools usually means a thin pool.</p>
    <p class="muted small"><a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener noreferrer">{market.attribution}</a></p>
  </section>
{:else if market}
  <p class="muted">CoinGecko has not indexed a pool for this coin yet. {market.attribution}</p>
{/if}

<style>
  .mk { display: grid; gap: var(--s-3); justify-items: start; }
  .rows { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s-2); }
  li { font-size: var(--t-16); max-width: 66ch; overflow-wrap: anywhere; }
</style>
