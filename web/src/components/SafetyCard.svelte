<script lang="ts">
  import type { Checks } from '../lib/types'
  // "Safety checks": six pass/fail rows the engine works out from the chain alone (GET /coins/:mint/checks). Every sentence and status is the engine's;
  // the web only lays them out. `checks` undefined = loading, null = the engine has no such route, `err` = the request failed. A fail is shown as a fail, never hidden.
  let { checks, err = false, onretry }: { checks: Checks | null | undefined; err?: boolean; onretry?: () => void } = $props()
  const id = $props.id()
  const passed = $derived(checks ? checks.checks.filter((c) => c.status === 'pass').length : 0)
</script>

{#if checks !== null || err}
  <section class="sc" aria-labelledby="{id}-h">
    <h2 class="h2" id="{id}-h">Safety checks</h2>
    {#if err}
      <p class="error">Could not run the safety checks.</p>
      {#if onretry}<button class="btn" type="button" onclick={onretry}>Try again</button>{/if}
    {:else if checks === undefined}
      <div class="skel sk" aria-busy="true" aria-label="Running the safety checks"></div>
    {:else if checks}
      <p class="muted">{passed} of {checks.checks.length} pass. Read from the chain just now, not from the pad's own records.</p>
      <ul class="rows">
        {#each checks.checks as c (c.id)}
          <li class:no={c.status === 'fail'}>
            <span class="mark mono" aria-hidden="true">{#if c.status === 'pass'}<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 7.5l3 3 6-7" /></svg>{:else}!{/if}</span>
            <p class="body"><strong>{c.label}.</strong> <span class="sr">{c.status === 'pass' ? 'Pass.' : 'Fail.'}</span> {c.detail[0].toUpperCase() + c.detail.slice(1)}.</p>
          </li>
        {/each}
      </ul>
      {#if checks.limits.length}
        <details class="lim">
          <summary>What these checks do not cover</summary>
          {#each checks.limits as l (l)}<p class="muted small">{l}</p>{/each}
        </details>
      {/if}
    {/if}
  </section>
{/if}

<style>
  .sc { display: grid; gap: var(--s-3); justify-items: start; }
  .sk { height: 260px; width: 100%; }
  .rows { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s-3); width: 100%; }
  li { display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: var(--s-3); align-items: start; }
  .mark { width: 28px; height: 28px; display: grid; place-items: center; border-radius: var(--r-full); background: var(--ink); color: var(--paper); font-weight: 500; }
  li.no .mark { background: var(--bad); }
  .body { padding-top: 3px; font-size: var(--t-16); max-width: 66ch; overflow-wrap: anywhere; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  .lim { font-size: var(--t-14); max-width: 66ch; }
  .lim summary { cursor: pointer; color: var(--ink-2); }
  .lim p { margin: var(--s-2) 0 0; }
</style>
