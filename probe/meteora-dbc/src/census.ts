// Read-only mainnet census: how many DBC configs quote Solana ZEC, and how many pools use them.
import bs58 from "bs58";
import { connection, DBC_PROGRAM, ZEC_MINT, saveResult, sleep } from "./common";

const conn = connection("mainnet");

async function withRetry<T>(f: () => Promise<T>): Promise<T> {
  for (let i = 0; i < 6; i++) {
    try { return await f(); } catch (e) { console.error("retry", String(e).slice(0, 120)); await sleep(3000 * (i + 1)); }
  }
  throw new Error("rpc failed");
}

// PoolConfig.quote_mint is the first field (program state/config.rs:502), so offset 8 after the discriminator.
const zecConfigs = await withRetry(() =>
  conn.getProgramAccounts(DBC_PROGRAM, {
    dataSlice: { offset: 8, length: 96 },
    filters: [{ memcmp: { offset: 8, bytes: ZEC_MINT.toBase58() } }],
  }),
);
console.log("configs with quote_mint = ZEC:", zecConfigs.length);
const out: any = { at: new Date().toISOString(), zecConfigs: [] };
for (const c of zecConfigs) {
  const d = c.account.data;
  out.zecConfigs.push({ config: c.pubkey.toBase58(), feeClaimer: bs58.encode(d.subarray(32, 64)) });
}
console.log(JSON.stringify(out.zecConfigs, null, 1));

console.log("saved", saveResult("mainnet-zec-census", out));
