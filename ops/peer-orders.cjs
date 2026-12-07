#!/usr/bin/env node
// Lists every Peer (zkp2p EscrowV2, Base) cash order a Base address has open: deposit id, accepting intents, USDC left,
// USDC a buyer has committed to. The order record otherwise lives only in the creator's browser, so this is how the
// state is read when the owner asks "is it listed". Usage: node ops/peer-orders.cjs <base-address> [startDepositId]
// Run from the repo root (reads the escrow ABI from engine/node_modules). Public Base RPC, read-only, no key.
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const { ethers } = require(path.join(root, 'engine/node_modules/ethers'));
const abiJson = require(path.join(root, 'engine/node_modules/@zkp2p/contracts-v2/abis/base/EscrowV2.json'));
const ESCROW = '0x777777779d229cdf3110e9de47943791c26300ef';
const [address, startArg] = process.argv.slice(2);
if (!/^0x[0-9a-fA-F]{40}$/.test(address ?? '')) { console.error('usage: node ops/peer-orders.cjs <base-address> [startDepositId]'); process.exit(2); }
const start = Number(startArg ?? 9000);
const provider = new ethers.JsonRpcProvider(process.env.BASE_RPC_URL || 'https://mainnet.base.org', 8453, { staticNetwork: true });
const escrow = new ethers.Contract(ESCROW, abiJson.abi || abiJson, provider);
// A read that fails (the public RPC rate-limits 20 parallel calls) is retried; an id still unread is reported and the
// run exits 1, never counted as "not ours": on 2026-11-17 a swallowed error made open deposit 9102 print as missing.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function readDeposit(id) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try { return [id, await escrow.getDeposit(id)]; } catch { await sleep(500 * 2 ** attempt); }
  }
  return [id, undefined];
}
(async () => {
  const counter = Number(await escrow.depositCounter());
  const want = address.toLowerCase();
  const found = [];
  const unread = [];
  for (let s = start; s < counter; s += 10) {
    const ids = Array.from({ length: Math.min(10, counter - s) }, (_, i) => s + i);
    const rows = await Promise.all(ids.map(readDeposit));
    for (const [id, r] of rows) {
      if (r === undefined) unread.push(id);
      else if (r && String(r[0]).toLowerCase() === want) found.push({ depositId: `${ESCROW}_${id}`, acceptingIntents: r[4], usdcLeft: Number(r[5]) / 1e6, usdcCommitted: Number(r[6]) / 1e6 });
    }
  }
  console.log(`scanned deposits ${start}..${counter - 1} for ${address}`);
  for (const f of found) console.log(JSON.stringify(f));
  if (unread.length) { console.log(`UNREAD after 4 tries (no verdict on these): ${unread.join(' ')}`); process.exit(1); }
  if (!found.length) console.log('no open Peer order by this address in that range');
})().catch((e) => { console.error('failed:', e.shortMessage || e.message); process.exit(1); });
