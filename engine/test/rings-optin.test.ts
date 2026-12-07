import { describe, expect, test } from "bun:test";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { Keypair } from "@solana/web3.js";
import { issueNonce, registerRingsOptin, deregisterRingsOptin } from "../src/optin/registry";
import { ringsOptinMessage, ringsOptoutMessage, optinMessage, optoutMessage } from "../src/optin/message";
import * as db from "../src/db";

const sign = (kp: Keypair, m: string) => bs58.encode(nacl.sign.detached(new TextEncoder().encode(m), kp.secretKey));
const yes = async () => true;
const no = async () => false;

describe("rings opt-in", () => {
  test("a signed opt-in with a registered key is stored; opt-out switches it off", async () => {
    const kp = Keypair.generate(), rk = Keypair.generate().publicKey.toBase58(), w = kp.publicKey.toBase58();
    const { nonce } = issueNonce(w);
    const r = await registerRingsOptin(w, rk, nonce, sign(kp, ringsOptinMessage(w, rk, nonce)), yes);
    expect(r.ok).toBe(true);
    expect(db.getRingsOptin(w)?.ringsKey).toBe(rk);
    const { nonce: n2 } = issueNonce(w);
    expect(deregisterRingsOptin(w, n2, sign(kp, ringsOptoutMessage(w, n2))).ok).toBe(true);
    expect(db.getRingsOptin(w)?.active).toBe(0);
  });

  test("an unregistered key is refused and nothing is stored", async () => {
    const kp = Keypair.generate(), rk = Keypair.generate().publicKey.toBase58(), w = kp.publicKey.toBase58();
    const { nonce } = issueNonce(w);
    const r = await registerRingsOptin(w, rk, nonce, sign(kp, ringsOptinMessage(w, rk, nonce)), no);
    expect(r).toEqual({ ok: false, error: "not_registered" });
    expect(db.getRingsOptin(w)).toBeNull();
  });

  test("a failed registry lookup refuses (fail closed)", async () => {
    const kp = Keypair.generate(), rk = Keypair.generate().publicKey.toBase58(), w = kp.publicKey.toBase58();
    const { nonce } = issueNonce(w);
    const r = await registerRingsOptin(w, rk, nonce, sign(kp, ringsOptinMessage(w, rk, nonce)), async () => { throw new Error("429"); });
    expect(r).toEqual({ ok: false, error: "lookup_failed" });
    expect(db.getRingsOptin(w)).toBeNull();
  });

  test("a signature made for the shielded opt-in or opt-out never opens the rings lane", async () => {
    const kp = Keypair.generate(), rk = Keypair.generate().publicKey.toBase58(), w = kp.publicKey.toBase58();
    const { nonce } = issueNonce(w);
    const wrong = sign(kp, optinMessage(w, rk, nonce));
    expect(await registerRingsOptin(w, rk, nonce, wrong, yes)).toEqual({ ok: false, error: "invalid_signature" });
    expect(deregisterRingsOptin(w, nonce, sign(kp, optoutMessage(w, nonce)))).toEqual({ ok: false, error: "invalid_signature" });
  });

  test("a stranger's junk signature cannot burn the owner's nonce; a signature for another key does not verify", async () => {
    const kp = Keypair.generate(), rk = Keypair.generate().publicKey.toBase58(), other = Keypair.generate().publicKey.toBase58(), w = kp.publicKey.toBase58();
    const { nonce } = issueNonce(w);
    expect((await registerRingsOptin(w, rk, nonce, bs58.encode(new Uint8Array(64)), yes)).ok).toBe(false);
    expect((await registerRingsOptin(w, other, nonce, sign(kp, ringsOptinMessage(w, rk, nonce)), yes)).ok).toBe(false);
    expect((await registerRingsOptin(w, rk, nonce, sign(kp, ringsOptinMessage(w, rk, nonce)), yes)).ok).toBe(true);
  });

  test("a malformed or non-canonical key is refused before anything else", async () => {
    const kp = Keypair.generate(), w = kp.publicKey.toBase58();
    const { nonce } = issueNonce(w);
    expect(await registerRingsOptin(w, "not-a-key", nonce, "x", yes)).toEqual({ ok: false, error: "bad_rings_key" });
  });

  test("a nonce works once", async () => {
    const kp = Keypair.generate(), rk = Keypair.generate().publicKey.toBase58(), w = kp.publicKey.toBase58();
    const { nonce } = issueNonce(w);
    const sig = sign(kp, ringsOptinMessage(w, rk, nonce));
    expect((await registerRingsOptin(w, rk, nonce, sig, yes)).ok).toBe(true);
    expect(await registerRingsOptin(w, rk, nonce, sig, yes)).toEqual({ ok: false, error: "stale_nonce" });
  });
});
