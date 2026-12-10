<script lang="ts">
  import type { EarlyBuyers } from '../lib/types'
  // Who bought first, read from the pad's own trade table (GET /coins/:mint/early-buyers). Block times are to the second, so the window is 2 seconds, not one block.
  let { early }: { early: EarlyBuyers | null } = $props()
  const id = $props.id()
  const w = (n: number) => `${n} wallet${n === 1 ? '' : 's'}`
</script>

{#if early}
  <section class="eb" aria-labelledby="{id}-h">
    <h2 class="h2" id="{id}-h">Who bought first</h2>
    <p>
      {#if early.buyers2s === 0}No wallet other than the creator bought in the first 2 seconds.{:else}{w(early.buyers2s)} other than the creator bought in the first 2 seconds{early.firstMinuteShareBps !== null ? `, ${(early.firstMinuteShareBps / 100).toFixed(0)}% of the first minute's buying` : ''}.{/if}
    </p>
    <p class="muted small">{w(early.buyers60s)} other than the creator bought in the first minute. Times are to the second, so this is a 2-second window, not one block.</p>
  </section>
{/if}

<style>
  .eb { display: grid; gap: var(--s-2); justify-items: start; }
  p { max-width: 66ch; }
</style>
