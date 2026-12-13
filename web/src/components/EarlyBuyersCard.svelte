<script lang="ts">
  import type { EarlyBuyers } from '../lib/types'
  // Who bought first, read from the pad's own trade table (GET /coins/:mint/early-buyers). Block times are to the second, so the window is 2 seconds, not one block.
  let { early }: { early: EarlyBuyers | null } = $props()
  const id = $props.id()
  const w = (n: number) => `${n} wallet${n === 1 ? '' : 's'}`
  // The first recorded trade can come long after launch (nobody bought yet, or the pad's record starts late). Then "the first 2 seconds" is not the launch, so say so.
  const LATE_MS = 5 * 60_000
  const after = (ms: number) => (ms >= 86_400_000 ? `${Math.floor(ms / 86_400_000)} days` : ms >= 3_600_000 ? `${Math.floor(ms / 3_600_000)} hours` : `${Math.floor(ms / 60_000)} minutes`)
  const late = $derived(early?.firstTradeAfterLaunchMs != null && early.firstTradeAfterLaunchMs > LATE_MS ? early.firstTradeAfterLaunchMs : null)
</script>

{#if early}
  <section class="eb" aria-labelledby="{id}-h">
    <h2 class="h2" id="{id}-h">Who bought first</h2>
    {#if late !== null}
      <p>The first trade the pad recorded for this coin came {after(late)} after launch, so the opening seconds are not shown here.</p>
    {:else}
    <p>
      {#if early.buyers2s === 0}No wallet other than the creator bought in the first 2 seconds.{:else}{w(early.buyers2s)} other than the creator bought in the first 2 seconds{early.firstMinuteShareBps !== null ? `, ${(early.firstMinuteShareBps / 100).toFixed(0)}% of the first minute's buying` : ''}.{/if}
    </p>
    <p class="muted small">{w(early.buyers60s)} other than the creator bought in the first minute. Times are to the second, so this is a 2-second window, not one block.</p>
    {/if}
  </section>
{/if}

<style>
  .eb { display: grid; gap: var(--s-2); justify-items: start; }
  p { max-width: 66ch; }
</style>
