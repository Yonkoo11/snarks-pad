#!/usr/bin/env bun
// One-off: set each graduated coin's "graduated at" to the time its DAMM v2 pool opened on chain (the pad used to stamp the moment it noticed, which for
// $SNARKS was 7 hours late). Dry run by default: prints stored vs chain time. `--apply` writes. Reads the chain through the engine's own RPC settings.
// Usage: bun scripts/fix-migrated-at.ts [--apply]
import { PublicKey } from "@solana/web3.js";
import * as db from "../src/db";
import { migrationTimeOf } from "../src/dbc/graduation";
import { getCpAmm } from "../src/solana";

const apply = process.argv.includes("--apply");
let changed = 0;
for (const c of db.listCoins()) {
  if (!c.dammPool) continue;
  const pool = await getCpAmm().fetchPoolState(new PublicKey(c.dammPool));
  const chainAt = migrationTimeOf(pool.activationType, pool.activationPoint.toString());
  const same = chainAt === c.migratedAt;
  console.log(`${c.symbol.padEnd(12)} stored ${c.migratedAt ?? "none"}  chain ${chainAt ?? "unreadable"}  ${same ? "same" : chainAt ? "DIFFERENT" : "skip"}`);
  if (!same && chainAt) { changed++; if (apply) db.markCoinMigrated(c.mint, c.dammPool, c.positionNft ?? null, chainAt); }
}
console.log(apply ? `${changed} updated` : `${changed} would change (dry run; --apply writes)`);
