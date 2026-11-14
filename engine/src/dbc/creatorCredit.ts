// "Claim to shielded": the creator signs ONE transaction that claims their fee and moves it to the keeper's ZEC account.
// The pad then owes that amount to the creator, and the next shielded round pays it to the creator's Zcash address in the
// same batch as the holders. The pad holds the money only between that transaction and the round.
//
// The amount is never taken from the caller: it is read from the confirmed transaction (the sum of ZEC transfers the
// creator themself signed into the keeper's account). One transaction signature is one credit, ever.
import { createHash } from "node:crypto";
import bs58 from "bs58";
import { PublicKey, type ParsedTransactionWithMeta } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { config } from "../config";
import { getConnection } from "../solana";
import * as db from "../db";
import { KEEPER_PUBKEY_META } from "../holders";

export type CreditErrorCode = "bad_signature" | "tx_not_found" | "tx_failed" | "not_signer" | "no_transfer" | "no_claim" | "foreign_funds" | "not_opted_in" | "already_credited" | "keeper_unknown";

export class CreditError extends Error {
  constructor(public code: CreditErrorCode) {
    super(code);
  }
}

const anchorDisc = (name: string): string => createHash("sha256").update(`global:${name}`).digest().subarray(0, 8).toString("hex");
/** The only fee-claim instructions that count: the SDK's DBC creator claim and the DAMM position-fee claims (by 8-byte discriminator). */
const CLAIM_DISCS = new Set(["claim_creator_trading_fee", "claim_position_fee", "claim_position_fee2"].map(anchorDisc));
const discOf = (data: unknown): string => {
  try { return typeof data === "string" ? Buffer.from(bs58.decode(data)).subarray(0, 8).toString("hex") : ""; } catch { return ""; }
};

/** The keeper's ZEC account, from the public key the keeper recorded (the API never loads the key). */
export function keeperQuoteAtaPublic(): PublicKey {
  const keeper = db.getMeta(KEEPER_PUBKEY_META);
  if (!keeper) throw new CreditError("keeper_unknown");
  return getAssociatedTokenAddressSync(config.solana.dbc.quoteMint, new PublicKey(keeper), false, TOKEN_PROGRAM_ID);
}

/**
 * What `wallet` paid into `keeperAta` in this transaction: the sum of its own top-level ZEC `transferChecked` instructions
 * to that account. Throws if the transaction failed or `wallet` is not its fee payer. Pure: the tests feed it parsed transactions.
 */
export function creditFromParsedTx(
  tx: ParsedTransactionWithMeta,
  wallet: string,
  keeperAta: string,
  mint: string,
  claimPrograms: string[] = [config.solana.dbc.programId.toBase58(), config.solana.dbc.dammProgramId.toBase58()],
): bigint {
  if (!tx.meta || tx.meta.err) throw new CreditError("tx_failed");
  const payer = tx.transaction.message.accountKeys.find((k) => k.signer);
  if (!payer || payer.pubkey.toBase58() !== wallet) throw new CreditError("not_signer");
  // A credit is a fee CLAIM moved to the pad: the same transaction must call the DBC or DAMM program with the wallet among its accounts.
  const isClaim = (ix: unknown): boolean => {
    const x = ix as { programId?: { toBase58(): string }; accounts?: Array<{ toBase58(): string }>; data?: unknown } | undefined;
    return !!x?.programId && claimPrograms.includes(x.programId.toBase58()) && !!x.accounts?.some((a) => a.toBase58() === wallet) && CLAIM_DISCS.has(discOf(x.data));
  };
  const claims = tx.transaction.message.instructions.some(isClaim);
  if (!claims) throw new CreditError("no_claim");
  // The wallet's ZEC account may only be funded by the claim and drained by the wallet itself: any other token transfer into or out of it
  // (a second signer's refill, a delegate's spend) would let a deposit that is not fee money count as a claim.
  const mine = getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(wallet), false, TOKEN_PROGRAM_ID).toBase58();
  // Inner instructions (CPIs from any program) count too: a transfer into or out of the wallet's account made by someone else is foreign money.
  // The claim program's own payout into the wallet's account (its inner transfer, signed by the pool authority) is the claim itself and is allowed.
  const top = tx.transaction.message.instructions;
  const inner = (tx.meta.innerInstructions ?? []).flatMap((g) => {
    const fromClaim = isClaim(top[g.index]);
    return g.instructions.map((ix) => ({ ix, fromClaim }));
  });
  for (const { ix, fromClaim } of [...top.map((ix) => ({ ix, fromClaim: false })), ...inner]) {
    const p = (ix as { parsed?: { type?: string; info?: Record<string, unknown> } }).parsed;
    if (!p?.info) continue;
    if (p.type === "setAuthority" || p.type === "approve" || p.type === "approveChecked") {
      const a = p.info as { account?: string; source?: string };
      if ((a.account ?? a.source) === mine) throw new CreditError("foreign_funds");
      continue;
    }
    if (p.type !== "transfer" && p.type !== "transferChecked") continue;
    const i = p.info as { authority?: string; multisigAuthority?: string; source?: string; destination?: string };
    const by = i.authority ?? i.multisigAuthority;
    if (fromClaim && i.destination === mine && i.source !== mine) continue;
    if ((i.destination === mine || i.source === mine) && by !== wallet) throw new CreditError("foreign_funds");
  }
  let total = 0n;
  for (const ix of tx.transaction.message.instructions) {
    const p = (ix as { parsed?: { type?: string; info?: Record<string, unknown> } }).parsed;
    if (!p || p.type !== "transferChecked" || !p.info) continue;
    const i = p.info as { authority?: string; source?: string; destination?: string; mint?: string; tokenAmount?: { amount?: string } };
    // The deposit must come out of the wallet's own ZEC account: a delegate transfer from someone else's account is not fee money.
    if (i.authority !== wallet || i.source !== mine || i.destination !== keeperAta || i.mint !== mint) continue;
    if (!/^\d{1,20}$/.test(i.tokenAmount?.amount ?? "")) continue;
    total += BigInt(i.tokenAmount!.amount!);
  }
  if (total <= 0n) throw new CreditError("no_transfer");
  // Only what this transaction itself claimed counts: if the wallet's ZEC balance fell by `lost` across the transaction, `lost` of the deposit
  // came from money it already held (not a fee claim), so it is not credited. A bare deposit from an existing balance credits nothing.
  const bal = (list?: ReadonlyArray<{ owner?: string; mint: string; uiTokenAmount: { amount: string } }> | null): bigint => {
    let t = 0n;
    for (const b of list ?? []) if (b.owner === wallet && b.mint === mint && /^\d{1,20}$/.test(b.uiTokenAmount.amount)) t += BigInt(b.uiTokenAmount.amount);
    return t;
  };
  const lost = bal(tx.meta.preTokenBalances) - bal(tx.meta.postTokenBalances);
  const credit = lost > 0n ? total - lost : total;
  if (credit <= 0n) throw new CreditError("no_transfer");
  return credit;
}

/** Records the credit for a confirmed claim-to-shielded transaction. Returns the amount owed (zats). */
export async function registerCreatorCredit(signature: string, wallet: string): Promise<bigint> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature)) throw new CreditError("bad_signature");
  // Registration does not need an active opt-in: the money is already with the pad, and a wallet that has since opted out is paid on the Solana rail.
  if (db.getCreatorCredit(signature)) throw new CreditError("already_credited");
  const tx = await getConnection().getParsedTransaction(signature, { commitment: "finalized", maxSupportedTransactionVersion: 0 });
  if (!tx) throw new CreditError("tx_not_found");
  const amount = creditFromParsedTx(tx, wallet, keeperQuoteAtaPublic().toBase58(), config.solana.dbc.quoteMint.toBase58());
  if (!db.insertCreatorCredit(signature, wallet, amount)) throw new CreditError("already_credited");
  return amount;
}
