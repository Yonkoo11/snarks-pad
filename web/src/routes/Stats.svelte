<script lang="ts">
  import { api } from '../lib/api'
  import type { Epoch, Stats } from '../lib/types'
  import { zec } from '../lib/format'
  import { feeFlow, payoutTotals } from '../lib/totals'
  import { poll } from '../lib/poll'

  let s = $state<Stats | null>(null)
  let epochs = $state<Epoch[] | null>(null)
  let err = $state<string | null>(null)

  async function load() {
    try {
      const [a, b] = await Promise.all([api.stats(), api.epochs()])
      s = a; epochs = b.epochs; err = null
    } catch { err = 'Could not load the numbers.' }
  }
  $effect(() => poll(load, 30_000))

  const flow = $derived(epochs ? feeFlow(epochs) : null)
  const totals = $derived(epochs ? payoutTotals(epochs) : null)
  const pct = (bps: number) => `${(bps / 100).toFixed(1)}%`
  // The newest 14 rounds, oldest first, each bar as wide as the fees claimed that round relative to the biggest one shown.
  const recent = $derived.by(() => {
    const list = (epochs ?? []).filter((e) => BigInt(e.harvestedZats || '0') > 0n).slice(0, 14).reverse()
    const max = list.reduce((m, e) => { const v = BigInt(e.harvestedZats); return v > m ? v : m }, 1n)
    return list.map((e) => {
      const claimed = BigInt(e.harvestedZats)
      const holders = BigInt(e.split.holdersZats || '0')
      return {
        id: e.id,
        day: new Date(e.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
        claimed,
        width: Number((claimed * 1000n) / max) / 10,
        holdersW: claimed > 0n ? Number((holders * 1000n) / claimed) / 10 : 0,
      }
    })
  })
</script>

<section class="wrap pad">
  <h1 class="display">Stats.</h1>
  <p class="lede muted">What the pad has traded, what it has earned, and where the fees went.</p>
  {#if err && !s}
    <div class="fail"><p class="error">{err}</p><button class="btn" type="button" onclick={load}>Try again</button></div>
  {:else}
    <section class="blk" aria-labelledby="mk-h">
      <h2 class="h2" id="mk-h">Trading</h2>
      {#if s}
        <dl class="grid">
          <div><dt class="label">Coins launched</dt><dd class="mono big">{s.coins ?? 0}</dd></div>
          <div><dt class="label">Graduated</dt><dd class="mono big">{s.graduated ?? 0}</dd></div>
          <div><dt class="label">Volume, 24 hours</dt><dd class="mono big">{zec(BigInt(s.volume24hZats ?? '0'))} ZEC</dd></div>
          <div><dt class="label">Wallets on shielded delivery</dt><dd class="mono big">{s.optIns ?? 0}</dd></div>
        </dl>
      {:else}<div class="skel" style="height: 64px" aria-busy="true" aria-label="Loading"></div>{/if}
    </section>

    <section class="blk" aria-labelledby="fl-h">
      <h2 class="h2" id="fl-h">Where the fees went</h2>
      {#if flow && totals && totals.rounds > 0}
        <dl class="grid">
          <div><dt class="label">Fees claimed</dt><dd class="mono big">{zec(flow.claimedZats)} ZEC</dd></div>
          <div><dt class="label">To holders ({pct(flow.holdersBps)})</dt><dd class="mono big">{zec(flow.holdersZats)} ZEC</dd></div>
          <div><dt class="label">To the team ({pct(flow.teamBps)})</dt><dd class="mono big">{zec(flow.teamZats)} ZEC</dd></div>
          <div><dt class="label">Cost of shielded delivery</dt><dd class="mono big">{zec(flow.deliveryCostZats)} ZEC</dd></div>
        </dl>
        <p class="muted small">Added up over {totals.rounds} payout rounds. The delivery cost comes out of the team's share. Every round, with its transactions, is on the <a href="/treasury">Payouts page</a>.</p>
      {:else if epochs}<p class="muted">No payout round yet.</p>
      {:else}<div class="skel" style="height: 64px" aria-busy="true" aria-label="Loading"></div>{/if}
    </section>

    {#if recent.length > 0}
      <section class="blk" aria-labelledby="rd-h">
        <h2 class="h2" id="rd-h">Fees claimed, round by round</h2>
        <ol class="bars">
          {#each recent as r (r.id)}
            <li>
              <span class="mono d">{r.day}</span>
              <span class="track" role="img" aria-label="{zec(r.claimed)} ZEC claimed, {r.holdersW.toFixed(0)}% to holders"><span class="fill" style="width: {r.width}%"><span class="hold" style="width: {r.holdersW}%"></span></span></span>
              <span class="mono v">{zec(r.claimed)}</span>
            </li>
          {/each}
        </ol>
        <p class="muted small">Amounts in ZEC. The shaded part of each bar is the holders' share.</p>
      </section>
    {/if}
  {/if}
</section>

<style>
  .lede { font-size: var(--t-20); line-height: 1.45; max-width: 60ch; }
  .pad { padding-top: var(--s-6); display: grid; gap: var(--s-6); }
  .blk { display: grid; gap: var(--s-3); }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: var(--s-5); margin: 0; }
  .grid dd { margin: 0; }
  .big { font-size: var(--t-20); font-weight: 500; line-height: 1.2; }
  .small { font-size: var(--t-14); }
  .fail { display: grid; gap: var(--s-3); justify-items: start; }
  .blk a { color: var(--ink); text-underline-offset: 3px; text-decoration-color: var(--ink-3); }
  .bars { list-style: none; margin: 0; padding: var(--s-3) 0 0; border-top: 2px solid var(--ink); display: grid; gap: var(--s-2); }
  .bars li { display: grid; grid-template-columns: 56px 1fr 96px; gap: var(--s-3); align-items: center; font-size: var(--t-14); }
  .v { text-align: right; }
  .track { display: block; height: 14px; }
  .fill { display: block; height: 100%; background: var(--ink); border-radius: var(--r-xs); min-width: 2px; overflow: hidden; }
  .hold { display: block; height: 100%; background: repeating-linear-gradient(-55deg, var(--pink) 0 3px, var(--pink-soft) 3px 6px); }
  @media (max-width: 760px) { .grid { grid-template-columns: 1fr 1fr; gap: var(--s-4); } .bars li { grid-template-columns: 48px 1fr 80px; } }
</style>
