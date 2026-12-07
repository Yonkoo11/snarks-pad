// A Noir-only creator holds no SOL, so they cannot pay the network fee to claim their own coin's fees. The pad tops the creator's address up with
// the few thousand lamports a claim needs. The sponsor key signs ONE kind of transaction (a plain transfer to the coin's on-chain creator), never
// a transaction a user built, so a bug here can cost at most the caps below, never the keeper's funds. Off unless SPONSOR_ENABLED=1 and a sponsor
// key file exists (a dedicated low-balance key, never the keeper's).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import bs58 from "bs58";
import { config } from "../config";
import * as db from "../db";
import { loadKeypairFile } from "../keeper";
import { broadcastAndConfirm, getConnection, toV0Tx } from "../solana";
import { CreatorClaimError, readCreatorFees } from "./creatorClaim";

/** What a creator address must hold to claim: the network fee, the priority fee and the receiving account's rent (the web page checks the same number). */
export const SPONSOR_TARGET_LAMPORTS = 5_000_000n;

export interface SponsorLimits {
  perWalletPerDay: number;
  /** Over the wallet's whole life: one top-up for the first claim, one spare for a failed first attempt. */
  perWalletLifetime: number;
  dailyBudgetLamports: bigint;
  /** A claim smaller than this is not worth a top-up (ZEC zats). */
  minClaimableZats: bigint;
}

export const DEFAULT_LIMITS: SponsorLimits = { perWalletPerDay: 1, perWalletLifetime: 2, dailyBudgetLamports: 100_000_000n, minClaimableZats: 100_000n };

export type SponsorRefusal = "off" | "not_needed" | "claim_too_small" | "wallet_limit" | "wallet_lifetime" | "budget";
export type SponsorDecision = { ok: true; lamports: bigint } | { ok: false; why: SponsorRefusal };

export interface SponsorInput {
  enabled: boolean;
  balanceLamports: bigint;
  claimableZats: bigint;
  walletToday: number;
  walletTotal: number;
  spentToday: bigint;
  limits: SponsorLimits;
}

/** The whole policy, pure: what to send, or why not. Order matters: the cheapest refusals first. */
export function sponsorDecision(i: SponsorInput): SponsorDecision {
  if (!i.enabled) return { ok: false, why: "off" };
  if (i.balanceLamports >= SPONSOR_TARGET_LAMPORTS) return { ok: false, why: "not_needed" };
  if (i.claimableZats < i.limits.minClaimableZats) return { ok: false, why: "claim_too_small" };
  if (i.walletTotal >= i.limits.perWalletLifetime) return { ok: false, why: "wallet_lifetime" };
  if (i.walletToday >= i.limits.perWalletPerDay) return { ok: false, why: "wallet_limit" };
  const lamports = SPONSOR_TARGET_LAMPORTS - i.balanceLamports;
  if (i.spentToday + lamports > i.limits.dailyBudgetLamports) return { ok: false, why: "budget" };
  return { ok: true, lamports };
}

export interface Store { get(key: string): string | null; set(key: string, value: string): void }
const dbStore: Store = { get: db.getMeta, set: db.setMeta };

interface Day { spent: string; wallets: Record<string, number> }
const dayKey = (now: Date) => `sponsor:day:${now.toISOString().slice(0, 10)}`;

export function readDay(store: Store, now: Date): { spent: bigint; wallets: Record<string, number> } {
  try {
    const d = JSON.parse(store.get(dayKey(now)) ?? "null") as Day | null;
    return d ? { spent: BigInt(d.spent), wallets: d.wallets } : { spent: 0n, wallets: {} };
  } catch { return { spent: 0n, wallets: {} }; }
}

/** Decide AND record in one synchronous step, so two requests at once cannot both pass the same cap. */
export function reserve(store: Store, now: Date, wallet: string, input: Omit<SponsorInput, "walletToday" | "walletTotal" | "spentToday">): SponsorDecision {
  const day = readDay(store, now);
  const totalKey = `sponsor:wallet:${wallet}`;
  const total = Number(store.get(totalKey) ?? 0) || 0;
  const d = sponsorDecision({ ...input, walletToday: day.wallets[wallet] ?? 0, walletTotal: total, spentToday: day.spent });
  if (d.ok) {
    store.set(totalKey, String(total + 1));
    day.wallets[wallet] = (day.wallets[wallet] ?? 0) + 1;
    store.set(dayKey(now), JSON.stringify({ spent: (day.spent + d.lamports).toString(), wallets: day.wallets } satisfies Day));
  }
  return d;
}

function sponsorKeyPath(): string {
  return process.env.SPONSOR_KEYPAIR_PATH ?? join(config.paths.keysDir, `sponsor-${config.mode}.json`);
}

export function sponsorEnabled(): boolean {
  return process.env.SPONSOR_ENABLED === "1" && existsSync(sponsorKeyPath());
}

export interface SponsorResult { signature: string; lamports: string }

/**
 * Top up `wallet` so it can claim. Only for the on-chain creator of a launched coin that has something to claim; refuses before any chain write.
 * The sponsor key is read from its own file at call time and signs a single SystemProgram transfer.
 */
export async function sponsorCreator(mint: string, wallet: string, store: Store = dbStore, now: Date = new Date()): Promise<SponsorResult> {
  const enabled = sponsorEnabled();
  if (!enabled) throw new CreatorClaimError("sponsor_off");
  const fees = await readCreatorFees(mint);
  if (fees.creator !== wallet) throw new CreatorClaimError("not_creator");
  if (fees.creatorShareBps === 0) throw new CreatorClaimError("no_creator_fee");
  const creator = new PublicKey(wallet);
  const connection = getConnection();
  // Everything that can fail without spending comes BEFORE the reservation; reserve() is synchronous and counts at once, so two requests at the same
  // moment cannot both pass the one-a-day cap even though both read the same stale balance. Only a failed broadcast burns the slot.
  const sponsor: Keypair = loadKeypairFile(sponsorKeyPath());
  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const balance = BigInt(await connection.getBalance(creator, "confirmed"));
  const d = reserve(store, now, wallet, { enabled, balanceLamports: balance, claimableZats: fees.curveZats + fees.poolZats, limits: DEFAULT_LIMITS });
  if (!d.ok) throw new CreatorClaimError(`sponsor_${d.why}`);
  const tx = toV0Tx([SystemProgram.transfer({ fromPubkey: sponsor.publicKey, toPubkey: creator, lamports: d.lamports })], sponsor.publicKey, blockhash, [sponsor]);
  const sig = bs58.encode(tx.signatures[0]!);
  await broadcastAndConfirm(tx.serialize(), sig);
  return { signature: sig, lamports: d.lamports.toString() };
}
