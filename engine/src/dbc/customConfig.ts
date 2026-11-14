// A config made for ONE launch with the creator's own typed share (0..100%). Configs are permanent, so nothing the browser says is trusted:
//   1. buildCustomConfigTx  the pad builds the create-config transaction; the launcher pays the rent (~0.006 SOL) and signs. The config's own key
//      is made here, signs once and is dropped: the program stores no owner for a config, so nobody keeps power over it.
//   2. registerCustomConfig  after it lands, the pad reads the account off the chain and records it only if EVERY field matches what it asked for
//      (verifyConfigState with the typed share) and the fee claimer and leftover receiver are the pad's own vault.
//   3. requireCustomConfig   a launch on it re-checks the chain again, like a menu config.
// Never loads the keeper key: the API imports this (INV-17, test/api-no-keeper.test.ts).
import { Keypair, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { config } from "../config";
import * as db from "../db";
import { getConnection, getDbcClient } from "../solana";
import { PadNotConfiguredError, configRefusal, expectedFeeClaimer, readAndVerifyConfig, recordedCreatorPercentage, buildConfigParams, verifyRecordedConfig } from "./config";
import { isCreatorPercentage, reviewedTier } from "./reviewed";

const { dbc } = config.solana;

/** The typed numbers were not usable: a share that is not a whole percent 0..100, or a fee rate that is not on the menu. */
export class CustomShareError extends Error {
  constructor(public field: "creatorPct" | "feeTier") {
    super(field === "creatorPct" ? "the creator share must be a whole percent from 0 to 100" : "that fee rate is not one of the offered rates");
  }
}

function checkTyped(bps: unknown, pct: unknown): { bps: number; pct: number } {
  if (typeof bps !== "number" || !reviewedTier(bps)) throw new CustomShareError("feeTier");
  if (!isCreatorPercentage(pct)) throw new CustomShareError("creatorPct");
  return { bps, pct };
}

/** The unsigned-by-the-launcher create-config transaction, already signed by the config's own throwaway key. */
export async function buildCustomConfigTx(launcher: string, bpsIn: unknown, pctIn: unknown): Promise<{ txBase64: string; configId: string }> {
  const { bps, pct } = checkTyped(bpsIn, pctIn);
  const vault = expectedFeeClaimer();
  if (!vault) throw new PadNotConfiguredError();
  const payer = new PublicKey(launcher);
  const configKey = Keypair.generate();
  const tx = await getDbcClient().partner.createConfig({
    config: configKey.publicKey, feeClaimer: vault, leftoverReceiver: vault, quoteMint: dbc.quoteMint, payer, ...buildConfigParams(bps, pct),
  });
  const { blockhash } = await getConnection().getLatestBlockhash("confirmed");
  const vtx = new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: tx.instructions }).compileToV0Message());
  vtx.sign([configKey]); // the config account must sign its own creation; the key is not kept
  return { txBase64: Buffer.from(vtx.serialize()).toString("base64"), configId: configKey.publicKey.toBase58() };
}

/** Reads `configId` off the chain and records it as a custom config for (bps, pct), or throws ConfigRefusedError with every mismatch. Safe to repeat. */
export async function registerCustomConfig(configId: string, bpsIn: unknown, pctIn: unknown): Promise<db.DbcConfigRow> {
  const { bps, pct } = checkTyped(bpsIn, pctIn);
  const vault = expectedFeeClaimer();
  if (!vault) throw new PadNotConfiguredError();
  const existing = db.getDbcConfig(configId);
  if (existing) return requireCustomConfig(configId, bps, pct);
  const row = { ...(await readAndVerifyConfig(new PublicKey(configId), vault, bps, [pct], pct)), custom: 1 };
  db.insertDbcConfig(row);
  return row;
}

/** The recorded custom config for a launch, re-checked on chain, and required to be exactly the (bps, pct) asked for. */
export async function requireCustomConfig(configId: string, bpsIn: unknown, pctIn: unknown): Promise<db.DbcConfigRow> {
  const { bps, pct } = checkTyped(bpsIn, pctIn);
  const row = db.getDbcConfig(configId);
  if (!row || !row.custom) throw configRefusal(configId, ["not a custom config this pad recorded"]);
  if (row.feeBps !== bps || recordedCreatorPercentage(row) !== pct) throw configRefusal(configId, [`recorded as ${row.feeBps} bps / ${recordedCreatorPercentage(row)}%, asked for ${bps} bps / ${pct}%`]);
  if (row.feeClaimer !== expectedFeeClaimer()?.toBase58()) throw configRefusal(configId, ["fee claimer is not this pad's vault"]);
  return verifyRecordedConfig(row);
}
