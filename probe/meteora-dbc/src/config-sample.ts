// Read-only: decode one mainnet ZEC-quoted DBC config and count its pools, to show the path is used.
import fs from "node:fs";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";
import { DynamicBondingCurveClient } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { HERE, connection, saveResult } from "./common";

const conn = connection("mainnet");
const client = DynamicBondingCurveClient.create(conn, "confirmed");
const cfgAddr = new PublicKey(process.argv[2]);
const c = await client.state.getPoolConfig(cfgAddr);
const pools = await client.state.getPoolsByConfig(cfgAddr);
const out = {
  config: cfgAddr.toBase58(), quoteMint: c!.quoteMint.toBase58(), feeClaimer: c!.feeClaimer.toBase58(), tokenType: c!.tokenType,
  collectFeeMode: c!.collectFeeMode, migrationOption: c!.migrationOption, migrationQuoteThreshold: c!.migrationQuoteThreshold.toString(),
  creatorTradingFeePercentage: c!.creatorTradingFeePercentage, pools: pools.length,
  migrated: pools.filter((p) => p.account.poolState.isMigrated === 1).length,
};
console.log(out);
console.log(saveResult("mainnet-zec-config-sample", out));
void fs; void path; void HERE;
