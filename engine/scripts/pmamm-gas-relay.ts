// Devnet gas for the pm-AMM practice market on the Rewards tab. The pm-AMM faucet stopped dripping SOL (solSkipped "reserve",
// checked 2026-12-04), so a visitor's browser wallet cannot pay fees. This tiny server sends one visitor wallet 0.01 devnet SOL and, when the pm-AMM faucet (daily cap) left it with no practice dollars, 30 mUSDC, once.
// Standalone on purpose: it is not part of the engine, holds only a devnet key, and refuses any other cluster.
//   PMAMM_SPONSOR_KEYPAIR=/path/to/devnet-keypair.json PORT=8790 bun engine/scripts/pmamm-gas-relay.ts
//   POST /gas {"wallet":"<pubkey>"}  ->  {ok:true,signature} | {ok:false,error}
//   POST /rpc <json-rpc>                ->  the devnet node's answer, for an allowlist of read and send methods; the node's key never leaves here
// Env: PMAMM_SPONSOR_KEYPAIR (required), PORT (8790), RPC_URL (public devnet), ALLOW_ORIGINS (comma list, default localhost dev + snarks.fun).
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { decide, needs, GRANT, USDC_GRANT, rpcAllowed, RPC_MAX_BYTES, RPC_PER_MINUTE } from "./pmamm-gas-policy";
import { loadSecretEnvFile, redactSecrets } from "../src/util/redact";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction } from "@solana/spl-token";
import { readFileSync, existsSync, writeFileSync } from "node:fs";

loadSecretEnvFile(); // the engine's private key file; names only are returned, values are never printed
// RPC_URL wins; else the Helius devnet node when HELIUS_API_KEY is set (the key stays in this process); else the public node.
const RPC = process.env.RPC_URL || (process.env.HELIUS_API_KEY ? `https://devnet.helius-rpc.com/?api-key=${encodeURIComponent(process.env.HELIUS_API_KEY)}` : "https://api.devnet.solana.com");
if (/mainnet/i.test(RPC)) throw new Error("devnet only");
const path = process.env.PMAMM_SPONSOR_KEYPAIR;
if (!path) throw new Error("set PMAMM_SPONSOR_KEYPAIR to a devnet keypair json");
const sponsor = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
const conn = new Connection(RPC, "confirmed");
const MUSDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"); // pm-AMM devnet practice dollars, 6 dp
const usdcOf = async (owner: PublicKey) => { try { return Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(MUSDC, owner), "confirmed")).value.amount); } catch { return 0; } };

const SEEN_FILE = process.env.PMAMM_GAS_SEEN || "pmamm-gas-seen.json";
const origins = (process.env.ALLOW_ORIGINS || "http://localhost:5173,http://localhost:5199,https://snarks.fun,https://test.snarks.fun").split(",");

const seen = new Set<string>(existsSync(SEEN_FILE) ? JSON.parse(readFileSync(SEEN_FILE, "utf8")) : []);
const recent: number[] = [];
const hits = new Map<string, number[]>();   // per client address, for /rpc
const tooMany = (ip: string, now: number) => { const a = (hits.get(ip) ?? []).filter((t) => now - t < 60_000); a.push(now); hits.set(ip, a); if (hits.size > 5000) hits.clear(); return a.length > RPC_PER_MINUTE; };

const cors = (origin: string | null) => ({ "access-control-allow-origin": origin && origins.includes(origin) ? origin : (origins[0] ?? ""), "access-control-allow-headers": "content-type", vary: "origin" });
const reply = (body: unknown, status: number, origin: string | null) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...cors(origin) } });

if (import.meta.main) {
  Bun.serve({
    port: Number(process.env.PORT || 8790),
    async fetch(req, server) {
      const origin = req.headers.get("origin");
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
      if (req.method === "POST" && new URL(req.url).pathname === "/rpc") {
        const text = await req.text();
        if (text.length > RPC_MAX_BYTES) return reply({ error: "too_big" }, 413, origin);
        const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || server.requestIP(req)?.address || "?";
        if (tooMany(ip, Date.now())) return reply({ error: "slow_down" }, 429, origin);
        let body: unknown; try { body = JSON.parse(text); } catch { return reply({ error: "bad_json" }, 400, origin); }
        const no = rpcAllowed(body); if (no) return reply({ error: no }, 403, origin);
        try {
          const up = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: text, signal: AbortSignal.timeout(20_000) });
          return new Response(await up.text(), { status: up.status, headers: { "content-type": "application/json", ...cors(origin) } });
        } catch (e) { console.error("rpc forward failed:", redactSecrets(String(e))); return reply({ error: "upstream_failed" }, 502, origin); }
      }
      if (req.method !== "POST" || new URL(req.url).pathname !== "/gas") return reply({ ok: false, error: "not_found" }, 404, origin);
      let wallet: PublicKey | null = null;
      try { wallet = new PublicKey(String(((await req.json()) as { wallet?: unknown }).wallet)); } catch { /* bad_wallet below */ }
      const now = Date.now();
      while (recent.length && now - recent[0]! > 3_600_000) recent.shift();
      try {
        const [balance, usdcBalance, sponsorBalance, sponsorUsdc] = await Promise.all([wallet ? conn.getBalance(wallet) : 0, wallet ? usdcOf(wallet) : 0, conn.getBalance(sponsor.publicKey), usdcOf(sponsor.publicKey)]);
        const no = decide({ valid: !!wallet && PublicKey.isOnCurve(wallet.toBytes()), alreadyGranted: !!wallet && seen.has(wallet.toBase58()), balance, usdcBalance, grantsLastHour: recent.length, sponsorBalance, sponsorUsdc });
        if (no) return reply({ ok: false, error: no }, no === "has_gas" ? 200 : 429, origin);
        seen.add(wallet!.toBase58()); recent.push(now); writeFileSync(SEEN_FILE, JSON.stringify([...seen]));
        const n = needs({ balance, usdcBalance });
        const tx = new Transaction();   // one transaction, so a wallet never gets half a grant
        if (n.sol) tx.add(SystemProgram.transfer({ fromPubkey: sponsor.publicKey, toPubkey: wallet!, lamports: GRANT }));
        if (n.usdc) tx.add(
          createAssociatedTokenAccountIdempotentInstruction(sponsor.publicKey, getAssociatedTokenAddressSync(MUSDC, wallet!), wallet!, MUSDC),
          createTransferCheckedInstruction(getAssociatedTokenAddressSync(MUSDC, sponsor.publicKey), MUSDC, getAssociatedTokenAddressSync(MUSDC, wallet!), sponsor.publicKey, USDC_GRANT, 6),
        );
        const signature = await sendAndConfirmTransaction(conn, tx, [sponsor]);
        return reply({ ok: true, signature, sol: n.sol ? GRANT / LAMPORTS_PER_SOL : 0, usdc: n.usdc ? USDC_GRANT / 1e6 : 0 }, 200, origin);
      } catch (e) {
        if (wallet) seen.delete(wallet.toBase58());   // a failed send must not burn the wallet's one grant
        return reply({ ok: false, error: "send_failed" }, 502, origin);
      }
    },
  });
  console.log(`pmamm gas relay on :${process.env.PORT || 8790}, sponsor ${sponsor.publicKey.toBase58()}, rpc ${/helius/i.test(RPC) ? "helius (keyed)" : "public devnet"}`);
}
