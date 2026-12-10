// The site's side of the safety card: the same chain read as `verify-coin`, kept for a short window so a busy coin page costs the node one read per coin, not one per visitor.
import { getConnection, getDbcClient } from "../solana";
import { config } from "../config";
import { runCoinChecks, type ChecksView } from "./coinChecks";

const KEEP_MS = 30_000;
const kept = new Map<string, { atMs: number; value: Promise<ChecksView> }>();

export function coinChecksOf(mint: string, dammPool: string | null = null, now: () => number = Date.now): Promise<ChecksView> {
  const hit = kept.get(mint);
  if (hit && now() - hit.atMs < KEEP_MS) return hit.value;
  const value = runCoinChecks(getConnection(), getDbcClient(), mint, config.solana.dbc.programId, dammPool);
  kept.set(mint, { atMs: now(), value });
  value.catch(() => { if (kept.get(mint)?.value === value) kept.delete(mint); }); // a failed read is never kept
  return value;
}
