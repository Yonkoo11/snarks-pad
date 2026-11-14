// Read-only mainnet: what a platform's transfer-fee authority actually does (recent tx instruction names).
import { Connection, PublicKey } from "@solana/web3.js";
const [auth, n = "25"] = process.argv.slice(2);
const conn = new Connection("https://api.mainnet-beta.solana.com", "confirmed");
const sigs = await conn.getSignaturesForAddress(new PublicKey(auth), { limit: Number(n) });
const counts = new Map<string, number>();
let example: Record<string, string> = {};
for (const s of sigs) {
  const t = await conn.getTransaction(s.signature, { maxSupportedTransactionVersion: 0 });
  const names = [...new Set((t?.meta?.logMessages ?? []).filter((l) => l.includes("Instruction:")).map((l) => l.replace(/^Program log: Instruction: /, "")))];
  for (const nm of names) { counts.set(nm, (counts.get(nm) ?? 0) + 1); example[nm] ??= s.signature; }
  await new Promise((r) => setTimeout(r, 250));
}
console.log(`last ${sigs.length} txs of ${auth} (newest ${new Date(sigs[0].blockTime! * 1000).toISOString()})`);
for (const [k, v] of [...counts].sort((a, b) => b[1] - a[1])) console.log(v, k, "e.g.", example[k]);
