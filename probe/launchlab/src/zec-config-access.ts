// Read-only: does a LaunchLab global config require platform authorization, and which platforms hold access?
// GlobalConfig.requires_platform_auth sits at byte 243 (8 disc + fields per raydium-idl raydium_launchpad.json).
// PlatformGlobalAccess = 8 disc + bump(1) + global_config(32) + platform_config(32) + padding(64) = 137 bytes.
import { Connection, PublicKey } from "@solana/web3.js";
import { LaunchpadConfig, PlatformConfig } from "@raydium-io/raydium-sdk-v2";
const [cfg, cluster = "mainnet"] = process.argv.slice(2);
const conn = new Connection(cluster === "mainnet" ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com", "confirmed");
const info = await conn.getAccountInfo(new PublicKey(cfg));
if (!info) throw new Error("config not found");
const c = LaunchpadConfig.decode(info.data);
console.log("config", cfg, "program", info.owner.toBase58(), "quote", c.mintB.toBase58(), "requires_platform_auth", info.data[243]);
console.log("migrateToCpmmWallet", c.migrateToCpmmWallet.toBase58(), "protocolFeeOwner", c.protocolFeeOwner.toBase58());
const acc = await conn.getProgramAccounts(info.owner, { filters: [{ dataSize: 137 }, { memcmp: { offset: 9, bytes: cfg } }] });
console.log("platform_global_access grants:", acc.length);
for (const a of acc) {
  const plat = new PublicKey(a.account.data.subarray(41, 73));
  const p = await conn.getAccountInfo(plat);
  const name = p ? Buffer.from(PlatformConfig.decode(p.data).name).toString().replace(/\0/g, "") : "?";
  const web = p ? Buffer.from(PlatformConfig.decode(p.data).web).toString().replace(/\0/g, "") : "?";
  console.log("  grant", a.pubkey.toBase58(), "platform", plat.toBase58(), JSON.stringify(name), web);
}
