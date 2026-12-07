// Who may get devnet gas from scripts/pmamm-gas-relay.ts. Pure, so the rules are tested without a network.
import { LAMPORTS_PER_SOL } from "@solana/web3.js";

export const GRANT = Math.round(0.01 * LAMPORTS_PER_SOL);
export const HAS_ENOUGH = Math.round(0.003 * LAMPORTS_PER_SOL); // a wallet above this does not need gas
export const RESERVE = Math.round(0.02 * LAMPORTS_PER_SOL);             // the sponsor keeps this
export const MAX_PER_HOUR = 60;                                          // across all wallets

export const USDC_GRANT = 30_000_000;    // practice dollars (6 dp) for a wallet the pm-AMM faucet left empty
export const USDC_MIN = 5_000_000;       // below this a wallet cannot place the smallest bet
export const USDC_RESERVE = 50_000_000;  // the sponsor keeps this

/** What a wallet is short of. A missing usdcBalance means "not checked": not short. */
export function needs(p: { balance: number; usdcBalance?: number }): { sol: boolean; usdc: boolean } {
  return { sol: p.balance < HAS_ENOUGH, usdc: (p.usdcBalance ?? Infinity) < USDC_MIN };
}

/** Pure policy, so it can be tested without a network: may this wallet get a grant right now? */
export function decide(p: { valid: boolean; alreadyGranted: boolean; balance: number; usdcBalance?: number; grantsLastHour: number; sponsorBalance: number; sponsorUsdc?: number }): string | null {
  if (!p.valid) return "bad_wallet";
  if (p.alreadyGranted) return "already_sent";
  const n = needs(p);
  if (!n.sol && !n.usdc) return "has_gas";
  if (p.grantsLastHour >= MAX_PER_HOUR) return "busy";
  if (n.sol && p.sponsorBalance < GRANT + RESERVE) return "dry";
  if (n.usdc && (p.sponsorUsdc ?? Infinity) < USDC_GRANT + USDC_RESERVE) return "dry";
  return null;
}

// The /rpc proxy lets the browser reach a keyed devnet node without ever holding the key. Only what the practice panel and
// the pm-AMM SDK call is let through; everything else (getProgramAccounts, account scans, subscriptions) is refused.
export const RPC_METHODS = new Set([
  "getAccountInfo", "getMultipleAccounts", "getBalance", "getTokenAccountBalance", "getTokenAccountsByOwner", "getLatestBlockhash",
  "getBlockHeight", "getSlot", "getSignatureStatuses", "sendTransaction", "simulateTransaction", "getFeeForMessage",
  "getMinimumBalanceForRentExemption", "getRecentPrioritizationFees", "isBlockhashValid", "getVersion",
]);
export const RPC_MAX_BATCH = 20;
export const RPC_MAX_BYTES = 200_000;
export const RPC_PER_MINUTE = 240; // per client address

/** null = forward it; otherwise the reason it is refused. */
export function rpcAllowed(body: unknown): string | null {
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length === 0 || calls.length > RPC_MAX_BATCH) return "bad_batch";
  for (const c of calls) {
    const m = (c as { method?: unknown } | null)?.method;
    if (typeof m !== "string" || !RPC_METHODS.has(m)) return "method_not_allowed";
  }
  return null;
}
