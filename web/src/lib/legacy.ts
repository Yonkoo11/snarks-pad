// Old links look like https://snarks.fun/#/coin/<mint>?ref=<wallet>. They are rewritten once, before any module reads the address,
// to https://snarks.fun/coin/<mint>?ref=<wallet> (same page, no new history entry), so every link ever shared keeps working.
// Imported first by the router and the layer stack; runs once.
if (typeof location !== 'undefined' && location.hash.startsWith('#/')) {
  try { history.replaceState(history.state, '', location.hash.slice(1)) } catch { /* the address stays as it is */ }
}
