// Read-only mainnet: sample ZEC-quoted pools of one platform and read each base mint's Token-2022 transfer fee.
import { Connection, PublicKey } from "@solana/web3.js";
import { LaunchpadPool, LAUNCHPAD_PROGRAM } from "@raydium-io/raydium-sdk-v2";
import { getMint, getTransferFeeConfig, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
const [platform, n = "8", order = "migrated-first"] = process.argv.slice(2);
const conn = new Connection("https://api.mainnet-beta.solana.com", "confirmed");
const pools = await conn.getProgramAccounts(LAUNCHPAD_PROGRAM, { filters: [{ dataSize: LaunchpadPool.span },
  { memcmp: { offset: LaunchpadPool.offsetOf("mintB")!, bytes: "A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS" } },
  { memcmp: { offset: LaunchpadPool.offsetOf("platformId")!, bytes: platform } }], dataSlice: { offset: 0, length: LaunchpadPool.span } });
const sample = pools.map((a) => LaunchpadPool.decode(a.account.data)).sort((a, b) => (order === "migrated-first" ? b.status - a.status : a.status - b.status)).slice(0, Number(n));
let withFee = 0;
for (const p of sample) {
  const m = await getMint(conn, p.mintA, "confirmed", TOKEN_2022_PROGRAM_ID).catch(() => undefined);
  const t = m && getTransferFeeConfig(m);
  if (t && t.newerTransferFee.transferFeeBasisPoints > 0) withFee++;
  console.log(p.mintA.toBase58(), "status", p.status, "feeBps", t?.newerTransferFee.transferFeeBasisPoints ?? "none", "withdrawAuth", t?.withdrawWithheldAuthority?.toBase58(), "configAuth", t?.transferFeeConfigAuthority?.toBase58(), "withheldOnMint", t?.withheldAmount.toString());
}
console.log(`sampled ${sample.length} of ${pools.length}; with nonzero fee: ${withFee}`);
const a = await conn.getAccountInfo(sample[0] ? getTransferFeeConfig((await getMint(conn, sample[0].mintA, "confirmed", TOKEN_2022_PROGRAM_ID)))!.withdrawWithheldAuthority! : PublicKey.default);
console.log("withdraw authority account owner:", a?.owner.toBase58() ?? "no account (plain key or unfunded PDA)", "executable", a?.executable);
