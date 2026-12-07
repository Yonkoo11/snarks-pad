// RingsClient over the official Helius `zolana` CLI (cli-v0.10.0). Not wired into any payout path.
// The CLI quietly turns a transfer to an UNREGISTERED key into a public withdrawal (amount and recipient visible),
// so send() refuses unless the injected registry check says the recipient is registered. Fail closed.
import { PublicKey } from "@solana/web3.js";
import { RingsRefused, type RingsClient } from "./lane";

export interface CliClientOpts {
  bin: string;
  keypairPath: string;
  rpcUrl: string;
  indexerUrl: string;
  proverUrl: string;
  mint: string;
  /** True only when the recipient key is registered in the Rings user registry (checked on chain by the caller). */
  isRegistered: (ringsKey: string) => Promise<boolean>;
  /** Injected so tests never spawn a process. Must resolve with stdout, reject on a nonzero exit. */
  run: (bin: string, args: string[]) => Promise<string>;
}

export function buildTransferArgs(o: CliClientOpts, ringsKey: string, zats: bigint): string[] {
  if (zats <= 0n) throw new Error("amount must be positive");
  let canonical = false;
  try { canonical = new PublicKey(ringsKey).toBase58() === ringsKey; } catch { /* not a key */ }
  if (!canonical) throw new RingsRefused("recipient is not a canonical base58 key");
  return ["transfer", "--keypair", o.keypairPath, "--rpc-url", o.rpcUrl, "--indexer-url", o.indexerUrl, "--prover-url", o.proverUrl,
    "--mint", o.mint, "--to", ringsKey, "--amount", zats.toString()];
}

export function cliRingsClient(o: CliClientOpts): RingsClient {
  return {
    async send(ringsKey, zats) {
      const args = buildTransferArgs(o, ringsKey, zats);
      if (!(await o.isRegistered(ringsKey))) throw new RingsRefused("recipient not registered: refusing, the CLI would send it as a public withdrawal");
      const out = await o.run(o.bin, args);
      const sig = out.match(/\bsignature=([1-9A-HJ-NP-Za-km-z]{80,90})\b/)?.[1];
      if (!sig) throw new Error("no transaction signature in CLI output; outcome unknown");
      return { sig };
    },
  };
}
