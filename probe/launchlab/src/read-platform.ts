// Read-only: decode a LaunchLab platform config (fee split, LP scales, fee authority).
import { Connection, PublicKey } from "@solana/web3.js";
import { PlatformConfig } from "@raydium-io/raydium-sdk-v2";
const [id, cluster = "mainnet"] = process.argv.slice(2);
const conn = new Connection(cluster === "mainnet" ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com", "confirmed");
const p = PlatformConfig.decode((await conn.getAccountInfo(new PublicKey(id)))!.data);
const s = (b: number[]) => Buffer.from(b).toString().replace(/\0/g, "");
console.log(id, s(p.name), { feeRate: p.feeRate.toString(), creatorFeeRate: p.creatorFeeRate.toString(), platformScale: p.platformScale.toString(), creatorScale: p.creatorScale.toString(), burnScale: p.burnScale.toString(), cpConfigId: p.cpConfigId.toBase58(), transferFeeExtensionAuth: p.transferFeeExtensionAuth.toBase58() });
