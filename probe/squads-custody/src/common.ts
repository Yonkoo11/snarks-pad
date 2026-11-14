import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DBC_PROGRAM = new PublicKey("dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN");
export const DAMM_V2_PROGRAM = new PublicKey("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG");
export const ZEC_MINT = new PublicKey("A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS");

export const RPC: Record<string, string> = {
  mainnet: process.env.MAINNET_RPC ?? "https://api.mainnet-beta.solana.com",
  devnet: process.env.DEVNET_RPC ?? "https://api.devnet.solana.com",
  local: process.env.LOCAL_RPC ?? "http://127.0.0.1:8999",
};

export function connection(cluster: string): Connection {
  return new Connection(RPC[cluster], "confirmed");
}

/** Payer = Solana CLI default keypair. Loaded to sign, never printed. */
export function loadPayer(): Keypair {
  const p = process.env.PAYER_KEYPAIR ?? path.join(process.env.HOME!, ".config/solana/id.json");
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
}

/** Throwaway wallets live in the gitignored .keys folder. */
export function loadOrCreateKey(name: string): Keypair {
  const dir = path.join(HERE, ".keys");
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${name}.json`);
  if (fs.existsSync(f)) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, "utf8"))));
  const k = Keypair.generate();
  fs.writeFileSync(f, JSON.stringify(Array.from(k.secretKey)), { mode: 0o600 });
  return k;
}

export function saveResult(name: string, data: unknown): string {
  const dir = path.join(HERE, "results");
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${name}-${Date.now()}.json`);
  fs.writeFileSync(f, JSON.stringify(data, null, 2));
  return f;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
