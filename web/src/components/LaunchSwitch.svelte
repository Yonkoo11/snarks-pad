<script lang="ts">
  // Two ways to launch, one switch on top of both pages: pay from a Solana wallet, or pay in ZEC from a Zcash wallet.
  let { active }: { active: 'solana' | 'zcash' } = $props()
</script>

<nav class="lswitch" aria-label="How do you want to launch?">
  <a href="/launch" class:on={active === 'solana'} aria-current={active === 'solana' ? 'page' : undefined}>With a Solana wallet</a>
  <a href="/launch-zcash" class:on={active === 'zcash'} aria-current={active === 'zcash' ? 'page' : undefined}>From a Zcash wallet</a>
</nav>

<style>
  .lswitch { display: inline-flex; gap: 4px; padding: 4px; margin: 0 0 18px; border: 1px solid currentColor; border-radius: 999px; max-width: 100%; background: var(--paper-2); }
  .lswitch a { padding: 8px 16px; border-radius: 999px; text-decoration: none; color: inherit; opacity: .7; font-weight: 600; font-size: .95rem; white-space: nowrap; }
  .lswitch a.on { opacity: 1; background: currentColor; }
  .lswitch a.on { color: inherit; }
  .lswitch a.on { background: var(--hot, #ff4fa3); color: #fff; }
  @media (max-width: 420px) { .lswitch a { padding: 8px 12px; font-size: .88rem; } }
</style>
