// The instance's launch lookup table (research/PHANTOM-WARNINGS.md F17, F21; 2026-11-13). A launch with a first buy is 1,025 bytes of the
// 1,232 a transaction may have, and Phantom adds its Lighthouse checks only when they all fit; when they do not, it adds none and shows its
// "malicious dApp" simulation warning instead. The keys every launch shares (the config, Meteora's pool authority, the quote mint, the programs
// the instructions hand around) go into one Address Lookup Table per instance, so a launch names them by one-byte indexes and leaves room for
// the checks. The table's authority is the keeper, which pays its rent; `bun run lut:create` makes it and `LAUNCH_LUT` names it. A launch is
// compiled with the table when it is set and readable; the co-sign check (dbc/cosign.ts) accepts the wallet's copy with that table or with
// none (a wallet that recompiles from the instructions may drop it), never with any other table.
import { AddressLookupTableAccount } from "@solana/web3.js";
import { config } from "../config";
import { getConnection } from "../solana";

const REFRESH_MS = 10 * 60_000;

let cached: { key: string; table: AddressLookupTableAccount; at: number } | null = null;

/**
 * The tables a launch is compiled with: the instance's table when LAUNCH_LUT is set, read from the chain and kept for REFRESH_MS; none when it is
 * unset, deactivated or cannot be read right now (the launch is then built without it, as before 2026-11-13, and the journal says so).
 */
export async function launchTables(now: number = Date.now()): Promise<AddressLookupTableAccount[]> {
  const key = config.solana.dbc.launchLut;
  if (!key) return [];
  const k = key.toBase58();
  if (cached && cached.key === k && now - cached.at < REFRESH_MS) return [cached.table];
  try {
    const { value } = await getConnection().getAddressLookupTable(key);
    if (!value || !value.isActive()) {
      console.error(`[lut] LAUNCH_LUT ${k} is ${value ? "deactivated" : "not a lookup table on this chain"}; launches are built without it`);
      return [];
    }
    cached = { key: k, table: value, at: now };
    return [value];
  } catch (err) {
    console.error(`[lut] LAUNCH_LUT ${k} could not be read, ${cached ? "keeping the last copy" : "launches are built without it"}: ${(err as Error)?.message ?? err}`);
    return cached ? [cached.table] : [];
  }
}

/** For tests: forget the cached table. */
export function forgetLaunchTable(): void {
  cached = null;
}
