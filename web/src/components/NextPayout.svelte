<script lang="ts">
  import { ago, countdown, STALE_ROUND_MS } from '../lib/format'
  // The next payout in words, with only the time in mono: "Next payout in 0h 56m 16s", "Payout due now" (the page cannot see whether the keeper has started it),
  // "No payout scheduled yet". `at` is GET /treasury nextEpochAt; `now` is the caller's one-second ticker.
  // With no scheduled time but a known cadence (GET /treasury cadence.roundEveryMs), the line gives the rhythm instead of nothing.
  // `bare` drops the leading words for a slot whose label already says "next payout" (the Explore stats row).
  let { at, now, everyMs = null, bare = false, lastAt = null }: { at: string | null; now: number; everyMs?: number | null; bare?: boolean; lastAt?: string | null } = $props()
  // A scheduled time long past (rounds are run by hand while no keeper is running) is not "due now": say when the last one was instead.
  const stale = $derived(at !== null && now - Date.parse(at) > STALE_ROUND_MS)
  const due = $derived(at !== null && Date.parse(at) - now <= 0)
  const everyH = $derived(everyMs !== null && everyMs > 0 ? Math.round(everyMs / 3_600_000) : null)
</script>

{#if stale}{#if lastAt}{bare ? 'not announced; last paid' : 'Next payout not announced. Last payout'} <span class="mono">{ago(lastAt, now)}</span>{:else}{bare ? 'not announced' : 'Next payout not announced'}{/if}{:else if at === null}{#if everyH !== null}{bare ? 'about every' : 'Rounds run about every'} <span class="mono">{everyH}h</span>{#if !bare}; times are not announced{/if}{:else}{bare ? 'not scheduled yet' : 'No payout scheduled yet'}{/if}{:else if due}{bare ? 'due now' : 'Payout due now'}{:else}{bare ? 'in' : 'Next payout in'} <span class="mono">{countdown(at, now)}</span>{/if}
