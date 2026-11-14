// The instance's launch lookup table (research/PHANTOM-WARNINGS.md F17, F21; 2026-11-13). A launch with a first buy is 1,025 bytes of the
// 1,232 a transaction may have, and Phantom adds its Lighthouse checks only when they all fit; when they do not, it adds none and shows its
// "malicious dApp" simulation warning instead. The keys every launch shares (the config, Meteora's pool authority, the quote mint, the programs
// the instructions hand around) go into one Address Lookup Table per instance, so a launch names them by one-byte indexes and leaves room for
// the checks. The table's authority is the keeper, which pays its rent; `bun run lut:create` makes it and `LAUNCH_LUT` names it. A launch is
// compiled with the table when it is set and readable; the co-sign check (dbc/cosign.ts) accepts the wallet's copy with that table or with
// none (a wallet that recompiles from the instructions may drop it), never with any other table.
import { AddressLookupTableAccount, AddressLookupTableProgram, Keypair, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { config } from "../config";
import * as db from "../db";
import { getConnection } from "../solana";
import { loadKeeperKeypair } from "../keeper";
import { clearPendingCreate, resolvePendingCreate, signRecordAndSend } from "./pendingCreate";

export const LUT_CREATE_FLAG = "--i-understand-this-creates-a-lookup-table";
const LUT_PENDING_META = "lut_pending_create";
/** Addresses per extend instruction: 20 x 32 bytes plus the instruction fits a transaction with room to spare (the program allows up to 256 per table). */
const EXTEND_CHUNK = 20;
const REFRESH_MS = 10 * 60_000;
/** Rent for a table of up to 256 addresses is about 0.06 SOL (56 + 32 x 256 bytes); the keeper must hold that and the fees. */
const MIN_KEEPER_LAMPORTS = 100_000_000n;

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

/**
 * The keys a lookup table can carry for every launch: the ones named by every sample (two or more launches built for different creators and
 * mints, so the creator, the mint and everything derived from them drop out), never a signer or an invoked program (a compiled message keeps those
 * static), plus `extra` (every config this instance launches on). Sorted, without duplicates. Pure.
 */
export function sharedKeys(samples: TransactionInstruction[][], extra: PublicKey[] = []): PublicKey[] {
  if (samples.length < 2) throw new Error("sharedKeys needs two or more sample launches");
  const named = (ixs: TransactionInstruction[]): Set<string> => new Set(ixs.flatMap((ix) => ix.keys.map((k) => k.pubkey.toBase58())));
  let shared = named(samples[0]!);
  for (const s of samples.slice(1)) {
    const n = named(s);
    shared = new Set([...shared].filter((k) => n.has(k)));
  }
  for (const e of extra) shared.add(e.toBase58());
  const all = samples.flat();
  for (const ix of all) {
    shared.delete(ix.programId.toBase58());
    for (const k of ix.keys) if (k.isSigner) shared.delete(k.pubkey.toBase58());
  }
  return [...shared].sort().map((k) => new PublicKey(k));
}

export interface LutPlan {
  keeper: PublicKey;
  /** The keys the table should hold. */
  keys: PublicKey[];
  /** An existing table to extend (`--lut`), with what it holds now. */
  existing: { address: PublicKey; held: PublicKey[]; active: boolean } | null;
  /** The keys not yet in the table (all of them for a new table). */
  missing: PublicKey[];
  problems: string[];
}

export async function makeLutPlan(keys: PublicKey[], lut: PublicKey | null): Promise<LutPlan> {
  const keeper = loadKeeperKeypair().publicKey;
  const problems: string[] = [];
  if (keys.length === 0) problems.push("no shared keys: the samples name nothing in common");
  if (keys.length > 256) problems.push(`${keys.length} keys; a lookup table holds at most 256`);
  let existing: LutPlan["existing"] = null;
  if (lut) {
    const { value } = await getConnection().getAddressLookupTable(lut);
    if (!value) problems.push(`${lut.toBase58()} is not a lookup table on ${config.mode}`);
    else {
      existing = { address: lut, held: value.state.addresses, active: value.isActive() };
      if (!value.isActive()) problems.push(`${lut.toBase58()} is deactivated; make a new one`);
      if (!value.state.authority || !value.state.authority.equals(keeper)) problems.push(`${lut.toBase58()} is not the keeper's: its authority is ${value.state.authority?.toBase58() ?? "none (frozen)"}`);
    }
  }
  const held = new Set((existing?.held ?? []).map((k) => k.toBase58()));
  const missing = keys.filter((k) => !held.has(k.toBase58()));
  const lamports = BigInt(await getConnection().getBalance(keeper, "confirmed"));
  if (lamports < MIN_KEEPER_LAMPORTS) problems.push(`the keeper ${keeper.toBase58()} holds ${lamports} lamports; it needs at least ${MIN_KEEPER_LAMPORTS} for the table's rent and fees`);
  return { keeper, keys, existing, missing, problems };
}

export function describeLutPlan(plan: LutPlan): string[] {
  const lines = [
    `Launch lookup table on ${config.mode}: ${plan.keys.length} keys every launch names (never a signer or an invoked program), authority and rent payer = keeper ${plan.keeper.toBase58()}.`,
    ...plan.keys.map((k) => `  ${k.toBase58()}`),
  ];
  if (plan.existing) lines.push(`Existing table ${plan.existing.address.toBase58()} holds ${plan.existing.held.length} addresses; ${plan.missing.length} of the keys above are missing from it.`);
  else lines.push(`Rent for 256 addresses is about 0.06 SOL; this table costs rent for ${plan.keys.length} (about ${((56 + 32 * plan.keys.length) * 6960 / 1e9).toFixed(4)} SOL) plus fees, paid by the keeper.`);
  return lines;
}

async function extendInChunks(keeper: Keypair, table: PublicKey, keys: PublicKey[], lines: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += EXTEND_CHUNK) {
    const chunk = keys.slice(i, i + EXTEND_CHUNK);
    const tx = new Transaction().add(AddressLookupTableProgram.extendLookupTable({ payer: keeper.publicKey, authority: keeper.publicKey, lookupTable: table, addresses: chunk }));
    const sig = await signRecordAndSend(`${LUT_PENDING_META}_extend`, table.toBase58(), tx, keeper, []);
    clearPendingCreate(`${LUT_PENDING_META}_extend`);
    lines.push(`extended with ${chunk.length} addresses: ${sig}`);
  }
}

/** Creates (or, with `lut`, extends) the table, then reads it back and checks every key is in it. Returns the lines for the operator. */
async function createOrExtend(plan: LutPlan, lines: string[]): Promise<PublicKey> {
  const keeper = loadKeeperKeypair();
  const conn = getConnection();
  let table = plan.existing?.address ?? null;
  if (!table) {
    // An earlier run that crashed after sending the creation left its record: resume with that table instead of making a second one.
    const earlier = await resolvePendingCreate(LUT_PENDING_META);
    if (earlier.state === "in_flight") throw new Error(`an earlier creation ${earlier.pending.sig} may still land; run again in a minute`);
    if (earlier.state === "landed") {
      table = new PublicKey(earlier.pending.subject);
      lines.push(`an earlier run created ${table.toBase58()} (${earlier.pending.sig}); continuing with it`);
    } else {
      const slot = await conn.getSlot("finalized");
      const [ix, address] = AddressLookupTableProgram.createLookupTable({ authority: keeper.publicKey, payer: keeper.publicKey, recentSlot: slot });
      const sig = await signRecordAndSend(LUT_PENDING_META, address.toBase58(), new Transaction().add(ix), keeper, []);
      table = address;
      lines.push(`created ${address.toBase58()}: ${sig}`);
    }
    clearPendingCreate(LUT_PENDING_META);
  }
  const extendPending = await resolvePendingCreate(`${LUT_PENDING_META}_extend`);
  if (extendPending.state === "in_flight") throw new Error(`an earlier extension ${extendPending.pending.sig} may still land; run again in a minute`);
  clearPendingCreate(`${LUT_PENDING_META}_extend`);
  const now = (await conn.getAddressLookupTable(table)).value;
  const held = new Set((now?.state.addresses ?? []).map((k) => k.toBase58()));
  await extendInChunks(keeper, table, plan.keys.filter((k) => !held.has(k.toBase58())), lines);
  const back = (await conn.getAddressLookupTable(table)).value;
  if (!back) throw new Error(`${table.toBase58()} cannot be read back after the extension`);
  const have = new Set(back.state.addresses.map((k) => k.toBase58()));
  const still = plan.keys.filter((k) => !have.has(k.toBase58()));
  if (still.length > 0) throw new Error(`${table.toBase58()} was read back without ${still.length} of the keys: ${still.map((k) => k.toBase58()).join(" ")}`);
  lines.push(`read back: ${back.state.addresses.length} addresses, every key present, authority ${back.state.authority?.toBase58()}.`);
  return table;
}

export interface LutRunResult {
  lines: string[];
  problems: string[];
}

/** The whole `lut:create` run: plan, print, and with `execute` create or extend, read back, and say what to set. */
export async function runLutCreate(opts: { samples: TransactionInstruction[][]; execute: boolean; lut: PublicKey | null }): Promise<LutRunResult> {
  const keys = sharedKeys(opts.samples, db.listDbcConfigs().map((r) => new PublicKey(r.configId)));
  const plan = await makeLutPlan(keys, opts.lut);
  const lines = describeLutPlan(plan);
  if (plan.problems.length > 0 || !opts.execute) return { lines, problems: plan.problems };
  if (plan.existing && plan.missing.length === 0) {
    lines.push(`${plan.existing.address.toBase58()} already holds every key; nothing to send.`);
    return { lines, problems: [] };
  }
  const table = await createOrExtend(plan, lines);
  lines.push(`Next: set LAUNCH_LUT=${table.toBase58()} on the API (ops/DEPLOY.md), then restart it. A new address is usable one slot after it was added.`);
  return { lines, problems: [] };
}
