// Fee-payer SOL delta of transactions (rent + fees), minus any quote SOL moved into the pool when wSOL is the quote.
import { Connection } from "@solana/web3.js";
const [cluster, ...sigs] = process.argv.slice(2);
const conn = new Connection(cluster === "local" ? "http://127.0.0.1:8899" : "https://api.devnet.solana.com", "confirmed");
for (const s of sigs) {
  const t = await conn.getTransaction(s, { maxSupportedTransactionVersion: 0 });
  console.log(s.slice(0, 12), "payer delta SOL", ((t!.meta!.postBalances[0] - t!.meta!.preBalances[0]) / 1e9).toFixed(6), "fee", t!.meta!.fee, "CU", t!.meta!.computeUnitsConsumed);
}
