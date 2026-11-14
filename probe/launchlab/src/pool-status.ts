// Poll a LaunchLab pool: status (0 trading, 1 migrating, 2 migrated) and any migrate tx.
import { Connection, PublicKey } from "@solana/web3.js";
import { LaunchpadPool } from "@raydium-io/raydium-sdk-v2";
const [pool, cluster = "devnet", waitMin = "0"] = process.argv.slice(2);
const conn = new Connection(cluster === "local" ? "http://127.0.0.1:8899" : "https://api.devnet.solana.com", "confirmed");
const end = Date.now() + Number(waitMin) * 60_000;
for (;;) {
  const p = LaunchpadPool.decode((await conn.getAccountInfo(new PublicKey(pool)))!.data);
  const sigs = await conn.getSignaturesForAddress(new PublicKey(pool), { limit: 20 });
  console.log(new Date().toISOString(), "status", p.status, "realA", p.realA.toString(), "realB", p.realB.toString(), "totalFundRaisingB", p.totalFundRaisingB.toString(), "sigs", sigs.length);
  if (p.status === 2 || Date.now() > end) { sigs.forEach((s) => console.log("  ", s.signature, s.err ? "ERR" : "ok")); break; }
  await new Promise((r) => setTimeout(r, 60_000));
}
