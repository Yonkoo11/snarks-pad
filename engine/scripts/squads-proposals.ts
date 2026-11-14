#!/usr/bin/env bun
// The owner's tool for Squads custody (Option B). Reads only; the keeper key is
// never loaded here.
//   bun scripts/squads-proposals.ts list                      proposals waiting for approval, each decoded from the
//                                                             STORED message: who would be paid, and what is wrong if anything.
//                                                             A batch (one approval per payout round, PAD_CLAIM_BATCH) lists
//                                                             every inner claim and one verdict line for the whole batch.
//   bun scripts/squads-proposals.ts approve <index> <keypair> approve one proposal with the member keypair at <keypair>
//                                                             (a local/devnet convenience; on mainnet approve from the owner's
//                                                             wallet after reading the same decode). Refuses anything the
//                                                             decode marked DO NOT APPROVE or WARNING, or that it could not read.
// SQUADS_MULTISIG must name the multisig. The receiver check needs the keeper's PUBLIC key, which the keeper's setup
// recorded in the DB (meta keeper_pubkey); without it the tool lists who is paid but cannot vouch for it.
import { Keypair } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { config } from "../src/config";
import * as db from "../src/db";
import { getConnection } from "../src/solana";
import { approveProposal, describeProposal, listActiveProposals, type ProposalDescription } from "../src/dbc/squads";
import { KEEPER_PUBKEY_META } from "../src/holders";
import { PublicKey } from "@solana/web3.js";
import { assertStartable } from "../src/startupChecks";

assertStartable("keeper", config.mode); // reads proposals from the configured RPC: on mainnet that must be the pad's own (audit S6)
const multisig = config.solana.dbc.squadsMultisig;
if (!multisig) throw new Error("set SQUADS_MULTISIG");
const keeperMeta = db.getMeta(KEEPER_PUBKEY_META);
const expectOwner = keeperMeta ? new PublicKey(keeperMeta) : undefined;
if (!expectOwner) console.error("WARNING: the keeper's public key is not recorded in this DB (meta keeper_pubkey); receivers are listed but not checked against it");
const [cmd, indexArg, keypairPath] = process.argv.slice(2);

/** Why a proposal must not be approved, or null when its decode found nothing wrong. */
function refusal(d: ProposalDescription): string | null {
  if (d.kind === "unknown") return "the proposal could not be read, or is of a type this pad never makes";
  if (d.kind === "config") return "the proposal changes the multisig itself; approve one only from the owner's own wallet after reading it";
  if (d.unknownInstructions.length > 0) return "the proposal contains an instruction this pad never makes";
  if (/DO NOT APPROVE|WARNING/.test(d.text)) return "the decode marked it DO NOT APPROVE or WARNING (read the lines above)";
  if (!expectOwner) return "the keeper's public key is not recorded here, so who gets paid was not checked";
  return null;
}

if (cmd === "list") {
  const proposals = await listActiveProposals(getConnection(), multisig, expectOwner);
  console.log(proposals.length ? proposals.map((p) => p.text).join("\n\n") : "no proposal is waiting for approval");
} else if (cmd === "approve" && indexArg && keypairPath) {
  const index = BigInt(indexArg);
  const described = await describeProposal(getConnection(), multisig, index, expectOwner);
  console.log(described.text);
  const why = refusal(described);
  if (why) throw new Error(`refusing to approve: ${why}`);
  const member = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(keypairPath, "utf8"))));
  console.log("approved, signature", await approveProposal(getConnection(), multisig, index, member));
} else {
  console.error("usage: list | approve <index> <member-keypair-file>");
  process.exit(1);
}
