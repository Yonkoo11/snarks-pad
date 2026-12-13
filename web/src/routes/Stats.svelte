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
    {#if totals && totals.rounds > 0}
      <section class="blk" aria-labelledby="at-h">
        <h2 class="h2" id="at-h">All time</h2>
        <dl class="grid g3">
          <div><dt class="label">Paid to holders</dt><dd class="mono big">{zec(totals.paidZats)} ZEC</dd><dd class="def">Sent to holder wallets as Solana ZEC or shielded ZEC, every round{totals.firstAt ? ` since ${new Date(totals.firstAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}.</dd></div>
          <div><dt class="label">Payments</dt><dd class="mono big">{totals.payments.toLocaleString('en-US')}</dd><dd class="def">One wallet in one round is one payment. A wallet paid in three rounds counts three times.</dd></div>
          <div><dt class="label">Payout rounds</dt><dd class="mono big">{totals.rounds}</dd><dd class="def">Rounds the pad ran, including ones where nothing had been claimed.</dd></div>
        </dl>
        <p class="muted small">Check it: every round and its transactions are on the <a href="/treasury">Payouts page</a>. The programs that hold the curves and pools are public on Solscan: <a href="https://solscan.io/account/dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN" rel="noopener">Meteora curve program</a>, <a href="https://solscan.io/account/cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG" rel="noopener">Meteora pool program</a>.</p>
      </section>
    {/if}

    <section class="blk" aria-labelledby="mk-h">
      <h2 class="h2" id="mk-h">Trading</h2>
      {#if s}
        <dl class="grid">
          <div><dt class="label">Coins launched</dt><dd class="mono big">{s.coins ?? 0}</dd><dd class="def">Coins created on the pad.</dd></div>
          <div><dt class="label">Graduated</dt><dd class="mono big">{s.graduated ?? 0}</dd><dd class="def">Coins whose curve filled and moved to the open Meteora pool.</dd></div>
          <div><dt class="label">Volume, 24 hours</dt><dd class="mono big">{zec(BigInt(s.volume24hZats ?? '0'))} ZEC</dd><dd class="def">ZEC traded on the pad's coins in the last 24 hours.</dd></div>
          <div><dt class="label">Wallets on shielded delivery</dt><dd class="mono big">{s.optIns ?? 0}</dd><dd class="def">Wallets that registered a Zcash address to be paid as shielded ZEC.</dd></div>
        </dl>
      {:else}<div class="skel" style="height: 64px" aria-busy="true" aria-label="Loading"></div>{/if}
    </section>

    <section class="blk" aria-labelledby="fl-h">
      <h2 class="h2" id="fl-h">Where the fees went</h2>
      {#if flow && totals && totals.rounds > 0}
        <dl class="grid">
          <div><dt class="label">Fees claimed</dt><dd class="mono big">{zec(flow.claimedZats)} ZEC</dd><dd class="def">What the pad collected from Meteora after Meteora and the creator took their parts.</dd></div>
          <div><dt class="label">To holders ({pct(flow.holdersBps)})</dt><dd class="mono big">{zec(flow.holdersZats)} ZEC</dd><dd class="def">What each round set aside for holders, shown as a share of fees claimed.</dd></div>
          <div><dt class="label">To the team ({pct(flow.teamBps)})</dt><dd class="mono big">{zec(flow.teamZats)} ZEC</dd><dd class="def">What stays with the pad after holders are paid.</dd></div>
          <div><dt class="label">Cost of shielded delivery</dt><dd class="mono big">{zec(flow.deliveryCostZats)} ZEC</dd><dd class="def">What delivering shielded payouts cost, paid from the team's part.</dd></div>
        </dl>
        <p class="muted small">Holders get 25% of the whole trading fee, which is 31.25% of what the pad claims after Meteora and the creator take their parts. Before 1 November 2026 the rate was lower (10% of the fee at first), so the all-time share sits below 31.25%. Added up over {totals.rounds} payout rounds. "Paid to holders" above counts what was sent; "To holders" counts what each round set aside. They differ by {zec(totals.paidZats > flow.holdersZats ? totals.paidZats - flow.holdersZats : flow.holdersZats - totals.paidZats)} ZEC across the rounds (sent {totals.paidZats > flow.holdersZats ? 'more' : 'less'}). The delivery cost comes out of the team's share. Every round, with its transactions, is on the <a href="/treasury">Payouts page</a>.</p>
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
  .g3 { grid-template-columns: repeat(3, 1fr); }
  .def { font-size: var(--t-14); color: var(--ink-2); margin-top: var(--s-1) !important; max-width: 34ch; }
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
  @media (max-width: 760px) { .g3 { grid-template-columns: 1fr; } .grid { grid-template-columns: 1fr 1fr; gap: var(--s-4); } .bars li { grid-template-columns: 48px 1fr 80px; } }
</style>
