<script lang="ts">
  // The public rules of the creator competition. Facts that can change live in lib/competition.ts; the scoring is score.py, which reads only the public payout rounds.
  import { COMPETITION, PRIZE_POOL, MIN_HOLDERS, MIN_DAYS, windowText } from '../lib/competition'
  const parts: { h: string; p: string }[] = [
    { h: 'Two lanes', p: 'New coins are coins launched during the 14 days, ranked by holders. Current coins are coins launched before the start, ranked by new holders: a wallet that was in any payout round of your coin in the 14 days before the start is not new. The two lanes are ranked separately.' },
    { h: 'Prizes', p: `Each lane pays 1st 1.5M, 2nd 1M, 3rd 500K, and 4th to 6th 500K each (4.5M per lane). If you have never launched on the pad before, you also get 100K when your coin reaches ${MIN_HOLDERS} holders. The first 20 coins to get there, in the order they got there, take it (2M in total).` },
    { h: 'What counts as a holder', p: `A Solana wallet that was in a payout round on at least ${MIN_DAYS} different UTC days of the window, holding at least 0.1% of your coin's holder weight each time (and a floor of 100K tokens). The creator's launch wallet and team wallets do not count. Neither does a wallet that qualifies on more than 2 coins: it is dropped from all of them. Shielded wallets cannot be counted yet. Payout rounds are public at snarks.fun/api/epochs.` },
    { h: 'Winning a place', p: `A coin needs ${MIN_HOLDERS} holders to win a place. A place nobody reaches is not paid. If you have several coins, your best one counts and you win at most one place. Ties go to the coin launched earlier. We go by the launching wallet, so a returning creator on a new wallet counts as new.` },
    { h: 'Who cannot win', p: 'The team and anyone working with the team. Before paying we check where each top holder\'s tokens came from. A coin we can show was held up by wallets the creator funded is out, and we will say publicly which coin and why.' },
    { h: 'Payment', p: COMPETITION.prizeWallet
        ? `Prizes are paid in $SNARKS from ${COMPETITION.prizeWallet} to the wallet that launched the coin: half within 3 days of the end, half 7 days later.`
        : 'Prizes are paid in $SNARKS to the wallet that launched the coin: half within 3 days of the end, half 7 days later. The paying wallet will be published here before the start.' },
    { h: 'Launch early', p: `A coin launched in the last ${MIN_DAYS - 1} days of the window cannot reach ${MIN_DAYS} days, so launch early.` },
    { h: 'The script', p: COMPETITION.scriptUrl
        ? 'The scoring script reads only the public API. After the end we publish its output with every holder wallet listed.'
        : 'The scoring script reads only the public API. We will publish it here before the start, and after the end we will publish its output with every holder wallet listed.' },
  ]
</script>

<section class="wrap pad">
  <h1 class="display">Creator competition</h1>
  <p class="lead">{PRIZE_POOL} $SNARKS (1.1% of supply) for creators on Snarks Pad, whether you launched last month or launch tomorrow. {windowText()}</p>
  {#if COMPETITION.result}
    <section class="result">
      <h2 class="h3">Result</h2>
      <p>{COMPETITION.result.text}</p>
      {#if COMPETITION.result.outputUrl}<p><a href={COMPETITION.result.outputUrl} rel="noopener">Read the script's output, every holder wallet listed</a></p>{/if}
    </section>
  {/if}
  <div class="parts">
    {#each parts as part (part.h)}
      <section>
        <h2 class="h3">{part.h}</h2>
        <p>{part.p}</p>
      </section>
    {/each}
  </div>
  {#if COMPETITION.scriptUrl}<p><a href={COMPETITION.scriptUrl} rel="noopener">Read the scoring script</a></p>{/if}
  <p class="muted small">Independent project. Not affiliated with Zcash, Electric Coin Co., the Zcash Foundation or Meteora. Prizes are a promotional giveaway of $SNARKS and are not advice or a promise of value.</p>
</section>

<style>
  .pad { padding-top: var(--s-6); padding-bottom: var(--s-6); display: grid; gap: var(--s-5); max-width: calc(66ch + 64px); margin-left: 0; }
  .lead { font-size: var(--t-18, 1.125rem); }
  .parts { display: grid; gap: var(--s-5); }
  section { display: grid; gap: var(--s-2); }
  a { color: var(--ink); text-underline-offset: 3px; text-decoration-color: var(--ink-3); }
  .small { font-size: var(--t-14); }
</style>
