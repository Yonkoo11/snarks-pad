// Lists every LaunchLab global config (quote mint whitelist) on a cluster.
import { Connection, PublicKey } from "@solana/web3.js";
import { LaunchpadConfig, DEV_LAUNCHPAD_PROGRAM, LAUNCHPAD_PROGRAM } from "@raydium-io/raydium-sdk-v2";
const cluster = process.argv[2] ?? "devnet";
const url = cluster === "mainnet" ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com";
const pid = cluster === "mainnet" ? LAUNCHPAD_PROGRAM : DEV_LAUNCHPAD_PROGRAM;
const conn = new Connection(url, "confirmed");
const accs = await conn.getProgramAccounts(pid, { filters: [{ dataSize: LaunchpadConfig.span }] });
console.log(`${cluster} program ${pid.toBase58()} global configs: ${accs.length} (span ${LaunchpadConfig.span})`);
for (const a of accs) {
  const c = LaunchpadConfig.decode(a.account.data);
  console.log(a.pubkey.toBase58(), "mintB", c.mintB.toBase58(), "curve", c.curveType, "idx", c.index,
    "tradeFeeRate", c.tradeFeeRate.toString(), "migrateFee", c.migrateFee.toString(), "minFundRaisingB", c.minFundRaisingB.toString());
}
