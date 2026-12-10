<script lang="ts">
  import type { TrueChart } from '../lib/types'
  // "Second opinion": what TrueChart (truechartdex.com) read from the chain for this coin (GET /coins/:mint/truechart).
  // Facts first, with the wording TrueChart itself uses: "No flags" is not "safe", and the card says what was read.
  let { tc }: { tc: TrueChart | null } = $props()
  const id = $props.id()
  const pct = (n: number) => `${n.toFixed(1)}%`
  const authority = (set: boolean | null, name: string) => set === null ? null : set ? `${name} authority is still set.` : `${name} authority is gone.`
</script>

{#if tc}
  <section class="tc" aria-labelledby="{id}-h">
    <h2 class="h2" id="{id}-h">Second opinion</h2>
    <p class="verdict"><strong>{tc.verdict}</strong>{tc.why ? `: ${tc.why}` : ''}{tc.verdict === 'No flags' ? '. This is what the checks found, not a promise the coin is safe.' : ''}</p>
    <ul class="rows">
      {#each [authority(tc.mintAuthoritySet, 'Mint'), authority(tc.freezeAuthoritySet, 'Freeze')] as line}
        {#if line}<li>{line}</li>{/if}
      {/each}
      {#if tc.top10Pct !== null}<li>Top 10 wallets hold {pct(tc.top10Pct)}{tc.top1Pct !== null ? `, the largest ${pct(tc.top1Pct)}` : ''}.</li>{/if}
      {#if tc.holders !== null}<li>{tc.holders.toLocaleString()} holders read from the chain{tc.holdersTruncated ? ' (part of the list)' : ''}{tc.holdersCoinGecko !== null ? `; CoinGecko counts ${tc.holdersCoinGecko.toLocaleString()}` : ''}.</li>{/if}
      <li>{tc.clusters === 0 ? 'No group of top wallets funded by one source.' : `${tc.clusters} group${tc.clusters === 1 ? '' : 's'} of top wallets funded by one source.`}</li>
      {#if tc.buyImpact}<li>A {tc.buyImpact.sol} SOL buy moves the price {tc.buyImpact.pct.toFixed(2)}% (a live Jupiter quote).</li>{/if}
    </ul>
    <p class="muted small"><a href={tc.url} target="_blank" rel="noopener noreferrer">Full check on TrueChart</a></p>
  </section>
{/if}

<style>
  .tc { display: grid; gap: var(--s-3); justify-items: start; }
  .rows { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s-2); }
  li, .verdict { font-size: var(--t-16); max-width: 66ch; overflow-wrap: anywhere; margin: 0; }
</style>
