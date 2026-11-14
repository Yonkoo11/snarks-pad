// Read-only mainnet census: LaunchLab pools quoted in Solana ZEC, grouped by platform, and their base-mint programs.
import { Connection, PublicKey } from "@solana/web3.js";
import { LaunchpadPool, PlatformConfig, LAUNCHPAD_PROGRAM } from "@raydium-io/raydium-sdk-v2";
const ZEC = "A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS";
const conn = new Connection("https://api.mainnet-beta.solana.com", "confirmed");
const off = LaunchpadPool.offsetOf("mintB")!;
const pools = await conn.getProgramAccounts(LAUNCHPAD_PROGRAM, { filters: [{ dataSize: LaunchpadPool.span }, { memcmp: { offset: off, bytes: ZEC } }] });
console.log("ZEC-quoted LaunchLab pools:", pools.length);
const byPlat = new Map<string, { n: number; t22: number; migrated: number }>();
for (const a of pools) {
  const p = LaunchpadPool.decode(a.account.data);
  const k = p.platformId.toBase58();
  const e = byPlat.get(k) ?? { n: 0, t22: 0, migrated: 0 };
  e.n++; if (p.mintProgramFlag & 1) e.t22++; if (p.status === 2) e.migrated++;
  byPlat.set(k, e);
}
for (const [k, e] of byPlat) {
  const info = await conn.getAccountInfo(new PublicKey(k));
  const pc = info ? PlatformConfig.decode(info.data) : undefined;
  const s = (b: number[] | undefined) => (b ? Buffer.from(b).toString().replace(/\0/g, "") : "?");
  console.log(k, JSON.stringify(s(pc?.name)), s(pc?.web), "pools", e.n, "token2022Base", e.t22, "migrated", e.migrated, "transferFeeAuth", pc?.transferFeeExtensionAuth.toBase58());
}
