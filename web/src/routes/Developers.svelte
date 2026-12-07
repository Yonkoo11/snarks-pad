<script lang="ts">
  import { API_BASE, ENDPOINTS, type Endpoint } from '../lib/devDocs'

  // A reference for people who read the pad from code: every call is a keyless GET, every example is a trimmed real response,
  // and devDocs.test.ts fails if a documented field stops matching what the live API returns.
  type Run = { state: 'idle' } | { state: 'loading' } | { state: 'ok'; text: string } | { state: 'error'; text: string }
  let runs = $state<Record<string, Run>>({})
  let copied = $state<string | null>(null)
  const curl = (e: Endpoint) => `curl -s ${API_BASE}${e.path}`

  async function copy(id: string, text: string) {
    try { await navigator.clipboard.writeText(text); copied = id; setTimeout(() => { if (copied === id) copied = null }, 1500) } catch { copied = null }
  }
  async function run(e: Endpoint) {
    runs[e.id] = { state: 'loading' }
    try {
      const r = await fetch(`/api${e.path}`, { headers: { accept: 'application/json' } })
      if (!r.ok) { runs[e.id] = { state: 'error', text: `The pad answered ${r.status}. Try again in a minute.` }; return }
      const text = JSON.stringify(await r.json(), null, 2)
      runs[e.id] = { state: 'ok', text: text.length > 2400 ? text.slice(0, 2400) + '\n… (trimmed here; curl returns all of it)' : text }
    } catch { runs[e.id] = { state: 'error', text: 'Could not reach the pad. Check your connection and try again.' } }
  }
</script>

<section class="wrap pad">
  <div class="door hdoor">
    <h1 class="display">Developers.</h1>
    <p class="lede muted">Read the pad from code. Coins, stats, payout rounds and fee tiers are public JSON: no key, no sign-up, read-only. Everything a holder needs to check a payout is in here too.</p>
    <dl class="facts">
      <div><dt>Base address</dt><dd class="mono">{API_BASE}</dd></div>
      <div><dt>Access</dt><dd>Keyless, read-only. Nothing here moves funds.</dd></div>
      <div><dt>Amounts</dt><dd>Strings of zats (1 ZEC = 100,000,000 zats). Fees and shares are basis points: 100 = 1%.</dd></div>
      <div><dt>Limits</dt><dd>60 chain reads a minute per address; past it you get <span class="mono">429</span>. A busy pad answers <span class="mono">503</span>.</dd></div>
    </dl>
    <p class="cta"><a class="btn pri" href="#coins">Try the coins call</a></p>
    <nav class="jump" aria-label="Endpoints">
      {#each ENDPOINTS as e (e.id)}<a class="chip" href="#{e.id}">{e.title}</a>{/each}
      <a class="chip" href="#verify">Verify a payout</a>
    </nav>
  </div>

  <div class="door hdoor" id="verify">
    <h2 class="h2">Verify a payout yourself</h2>
    <p class="muted">Four steps, nothing to trust but the chain.</p>
    <ol class="steps">
      <li><strong>Get the round.</strong> <span class="mono">curl -s {API_BASE}/epochs</span>, then pick the round by its <span class="mono">at</span> time.</li>
      <li><strong>Check the Solana payouts.</strong> Each string in <span class="mono">solanaPayouts.sigs</span> is a transaction signature. Open it in any Solana explorer and read the transfer.</li>
      <li><strong>Check the shielded ones.</strong> <span class="mono">shielded.zcashTxids</span> are native Zcash transactions. An explorer shows that they happened, not who got what: shielded amounts stay hidden.</li>
      <li><strong>Check the holder list.</strong> <span class="mono">snapshot.sha256</span> is the hash of the holder snapshot the round paid from. Download <span class="mono">snapshot.url</span>, hash it, and compare.</li>
    </ol>
  </div>

  {#each ENDPOINTS as e (e.id)}
    {@const r = runs[e.id] ?? { state: 'idle' }}
    <div class="door ep" id={e.id}>
      <header class="ephead">
        <h2 class="h2">{e.title}</h2>
        <p class="route mono"><span class="get">GET</span> {e.path}</p>
      </header>
      <p class="muted about">{e.about}</p>

      <div class="cmd">
        <code class="mono">{curl(e)}</code>
        <button type="button" class="btn" onclick={() => copy(e.id, curl(e))}>{copied === e.id ? 'Copied' : 'Copy'}</button>
        <button type="button" class="btn" onclick={() => run(e)} disabled={r.state === 'loading'}>{r.state === 'loading' ? 'Asking…' : 'Run it'}</button>
      </div>

      <div role="status" aria-live="polite">
        {#if r.state === 'ok'}<pre class="code" aria-label="Live response">{r.text}</pre>
        {:else if r.state === 'error'}<p class="err">{r.text}</p>
        {:else if r.state === 'loading'}<p class="muted">Asking the pad…</p>{/if}
      </div>

      <details class="fold" open={false}>
        <summary>Example response, trimmed</summary>
        <pre class="code">{e.example}</pre>
      </details>

      <div class="tablewrap">
        <table>
          <caption class="sr">Fields of {e.title}</caption>
          <thead><tr><th scope="col">Field</th><th scope="col">Type</th><th scope="col">What it is</th></tr></thead>
          <tbody>
            {#each e.fields as [name, type, note] (name)}
              <tr><th scope="row" class="mono">{name}</th><td class="mono ty">{type}</td><td>{note}</td></tr>
            {/each}
          </tbody>
        </table>
      </div>
    </div>
  {/each}

  <p class="muted foot">More read routes (one coin, its safety checks, trades, the live trade stream) are listed in the repository's API reference. Writes need a wallet signature and are not covered here.</p>
</section>

<style>
  .pad { padding-top: var(--s-6); padding-bottom: var(--s-6); display: grid; gap: var(--s-7); }
  .hdoor, .ep { display: grid; gap: var(--s-4); padding: clamp(20px, 3vw, 40px); min-width: 0; }
  .display { font-size: clamp(30px, 2.6vw, 36px); }
  .lede { font-size: var(--t-20); line-height: 1.45; max-width: 60ch; }
  .facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-4) var(--s-6); margin: 0; }
  .facts div { display: grid; gap: 2px; min-width: 0; }
  .facts dt { font-size: var(--t-14); color: var(--ink-3); font-weight: 700; }
  .facts dd { margin: 0; overflow-wrap: anywhere; }
  .cta { margin: 0; }
  a.btn { display: inline-flex; align-items: center; text-decoration: none; }
  .btn.pri { background: var(--pink); color: #fff; border-color: var(--ink); }
  .jump { display: flex; flex-wrap: wrap; gap: var(--s-2); }
  .jump .chip { text-decoration: none; min-height: 44px; display: inline-flex; align-items: center; }
  .steps { margin: 0; padding-left: 1.2em; display: grid; gap: var(--s-3); max-width: 70ch; }
  .steps .mono { overflow-wrap: anywhere; }
  .ephead { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--s-2) var(--s-4); }
  .route { margin: 0; color: var(--ink-2); }
  .get { color: var(--pink); font-weight: 700; margin-right: var(--s-1); }
  .about { max-width: 66ch; }
  .cmd { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
  .cmd code { flex: 1 1 280px; min-width: 0; padding: var(--s-3) var(--s-4); background: var(--paper-2); border-radius: var(--r-sm); overflow-x: auto; white-space: nowrap; }
  .btn { min-height: 44px; padding: 0 var(--s-4); border: 2px solid var(--ink); border-radius: var(--r-md); background: var(--paper); color: var(--ink); font: inherit; font-weight: 700; cursor: pointer; transition: transform 160ms var(--ease, ease); }
  .btn { box-shadow: inset 0 1px 0 rgba(255,255,255,.5), var(--sh-2); }
  .btn:disabled { opacity: .6; cursor: progress; }
  @media (hover: hover) { .btn:hover:not(:disabled) { transform: translateY(-1px); } }
  .code { margin: 0; padding: var(--s-4); background: var(--paper-2); border-radius: var(--r-sm); overflow-x: auto; font-family: var(--f-mono, 'JetBrains Mono', monospace); font-size: 14px; line-height: 1.5; max-height: 420px; }
  .btn:focus-visible, .jump .chip:focus-visible, .fold summary:focus-visible { outline: 3px solid var(--pink); outline-offset: 2px; }
  .fold[open] > summary { background: var(--paper-3); border-radius: var(--r-sm); padding: 0 var(--s-3); }
  .cmd code, .code { background: var(--paper-2); }
  .err { color: var(--pink); margin: 0; }
  .fold summary { cursor: pointer; font-weight: 700; min-height: 44px; display: flex; align-items: center; }
  .tablewrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 16px; }
  th, td { text-align: left; vertical-align: top; padding: var(--s-2) var(--s-3); border-top: 1px dashed var(--line); }
  thead th { color: var(--ink-3); border-top: 0; }
  tbody th { font-weight: 500; white-space: nowrap; }
  .ty { color: var(--ink-2); white-space: nowrap; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .foot { max-width: 66ch; }
  @media (prefers-reduced-motion: reduce) { .btn { transition: none; } }
  @media (max-width: 700px) {
    .facts { grid-template-columns: 1fr; }
    tbody th { white-space: normal; overflow-wrap: anywhere; }
    .ty { white-space: normal; }
  }
</style>
