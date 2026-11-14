// On the private swap rail the provider's status reply carries only the state: the delivered amount and the Solana transaction
// are withheld on purpose (its docs: "quote and swap details are withheld on the confidential rail"). What stays public is the
// delivery itself, so the pad reads it from Solana: the newest incoming ZEC transfer into the recipient's token account after the
// quote was asked, whose size fits the quote. Same approach as the keeper's refund search in near1click-chain.ts, one bounded page, no retries.
import { PublicKey, type Connection } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { ZEC_MINT_MAINNET } from "../config";
import { getConnection } from "../solana";

export interface OnrampDelivery {
  amountZats: string;
  signature: string;
}

/** The size a delivery must fit (inclusive): the quote's minimum out and its amount in. A transfer outside it is someone else's. */
export interface DeliveryBounds {
  minZats: bigint;
  maxZats: bigint;
}

/** Signatures read per lookup (one call); a wallet busier than this since the quote gets `null`, never a wrong transfer. */
export const DELIVERY_SEARCH_LIMIT = 50;
/** Transactions fetched per lookup, newest first, out of the signatures that are both successful and after the quote. */
export const DELIVERY_TX_READS = 10;

/**
 * The newest transfer that raised the recipient's ZEC balance after `sinceMs` (the quote time) by an amount inside `bounds`
 * (when given), or null when none is visible yet. Null is an answer, not a failure: the route keeps the provider's state and
 * says the details were withheld.
 */
export async function findDelivery(recipient: string, sinceMs: number, bounds?: DeliveryBounds, conn: Connection = getConnection()): Promise<OnrampDelivery | null> {
  const ata = getAssociatedTokenAddressSync(ZEC_MINT_MAINNET, new PublicKey(recipient), true, TOKEN_PROGRAM_ID);
  return scan(ata, sinceMs, bounds, conn, (meta, idx) => {
    const pre = BigInt(meta.preTokenBalances?.find((b) => b.accountIndex === idx)?.uiTokenAmount.amount ?? "0");
    const post = BigInt(meta.postTokenBalances?.find((b) => b.accountIndex === idx)?.uiTokenAmount.amount ?? "0");
    return post - pre;
  });
}

/**
 * The SOL leg: the newest transaction after `sinceMs` that raised the recipient's own lamport balance by an amount inside
 * `bounds`. The bounds and the returned `amountZats` are lamport counts here (the shape is shared with the ZEC leg on purpose,
 * so the route keeps one record type); the route renames the field for the caller.
 */
export async function findSolDelivery(recipient: string, sinceMs: number, bounds?: DeliveryBounds, conn: Connection = getConnection()): Promise<OnrampDelivery | null> {
  return scan(new PublicKey(recipient), sinceMs, bounds, conn, (meta, idx) => BigInt(meta.postBalances[idx] ?? 0) - BigInt(meta.preBalances[idx] ?? 0));
}

type TxMeta = NonNullable<NonNullable<Awaited<ReturnType<Connection["getTransaction"]>>>["meta"]>;

async function scan(account: PublicKey, sinceMs: number, bounds: DeliveryBounds | undefined, conn: Connection, delta: (meta: TxMeta, idx: number) => bigint): Promise<OnrampDelivery | null> {
  const sigs = await conn.getSignaturesForAddress(account, { limit: DELIVERY_SEARCH_LIMIT }, "confirmed");
  const sinceSec = Math.floor(sinceMs / 1000);
  // Newest first. Failed ones and anything before the quote are dropped before a single transaction is fetched.
  const candidates = sigs.filter((s) => !s.err && (s.blockTime === null || s.blockTime === undefined || s.blockTime >= sinceSec)).slice(0, DELIVERY_TX_READS);
  for (const s of candidates) {
    const tx = await conn.getTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (!tx?.meta) continue;
    const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: tx.meta.loadedAddresses });
    const idx = keys.staticAccountKeys
      .concat(keys.accountKeysFromLookups?.writable ?? [], keys.accountKeysFromLookups?.readonly ?? [])
      .findIndex((k) => k.equals(account));
    if (idx === -1) continue;
    const got = delta(tx.meta, idx);
    if (got <= 0n) continue;
    if (bounds && (got < bounds.minZats || got > bounds.maxZats)) continue;
    return { amountZats: got.toString(), signature: s.signature };
  }
  return null;
}
