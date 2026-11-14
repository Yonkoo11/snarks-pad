// Security report S7 (task 3): the signed opt-in text binds the payout address, the wallet, the purpose and the site; a swapped or replayed
// address, or a signature made for another purpose or another site, is rejected. Also a hostile-input pass on the address checker.
import { describe, expect, test } from "bun:test";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { Keypair } from "@solana/web3.js";
import { existsSync } from "node:fs";
import { issueNonce, registerOptin } from "../src/optin/registry";
import { optinMessage, optoutMessage, shieldedViewMessage } from "../src/optin/message";
import { checkZcashAddress, precheckZcashAddress } from "../src/zcash/address";
import { config } from "../src/config";

const HAS_DEVTOOL = existsSync(config.paths.zcashDevtoolBin);
const M1 = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const M2 = "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong";

function derive(mnemonic: string): string {
  const proc = Bun.spawnSync([config.paths.zcashDevtoolBin, "wallet", "derive-address", "--mnemonic", mnemonic, "--network", "regtest"]);
  const ua = /Unified Address:\s*(\S+)/.exec(new TextDecoder().decode(proc.stdout))?.[1];
  if (!ua) throw new Error("derive-address failed");
  return ua;
}
const sign = (kp: Keypair, text: string) => bs58.encode(nacl.sign.detached(new TextEncoder().encode(text), kp.secretKey));

describe("opt-in text names the site, the purpose, the wallet and the address", () => {
  test("the text carries all four, so a signature for another site or purpose does not fit", () => {
    const m = optinMessage("WALLET", "u1addr", "N1");
    expect(m.startsWith("SNARKS pad: deliver my rewards shielded\n")).toBe(true);
    expect(m).toContain("wallet: WALLET");
    expect(m).toContain("zcash: u1addr");
    expect(new Set([m.split("\n")[0], optoutMessage("W", "N").split("\n")[0], shieldedViewMessage("W", "N").split("\n")[0]]).size).toBe(3);
  });
});

describe.if(HAS_DEVTOOL)("opt-in binding, hostile input", () => {
  const ua1 = HAS_DEVTOOL ? derive(M1) : "";
  const ua2 = HAS_DEVTOOL ? derive(M2) : "";

  test("a signature over address A cannot register address B", () => {
    const kp = Keypair.generate(); const w = kp.publicKey.toBase58();
    const { nonce } = issueNonce(w);
    expect(registerOptin(w, ua2, nonce, sign(kp, optinMessage(w, ua1, nonce)))).toEqual({ ok: false, error: "invalid_signature" });
  });

  test("a signature for another purpose (opt-out, view) or another site's text is useless as an opt-in", () => {
    const kp = Keypair.generate(); const w = kp.publicKey.toBase58();
    for (const text of [
      (n: string) => optoutMessage(w, n),
      (n: string) => shieldedViewMessage(w, n),
      (n: string) => `OTHERSITE: deliver my rewards shielded\nwallet: ${w}\nzcash: ${ua1}\nnonce: ${n}`,
    ]) {
      const { nonce } = issueNonce(w);
      expect(registerOptin(w, ua1, nonce, sign(kp, text(nonce)))).toEqual({ ok: false, error: "invalid_signature" });
    }
  });

  test("a signature by another wallet, or for another wallet's name, is rejected", () => {
    const a = Keypair.generate(); const b = Keypair.generate();
    const wa = a.publicKey.toBase58(); const wb = b.publicKey.toBase58();
    const { nonce } = issueNonce(wa);
    expect(registerOptin(wa, ua1, nonce, sign(b, optinMessage(wa, ua1, nonce)))).toEqual({ ok: false, error: "invalid_signature" });
    expect(registerOptin(wa, ua1, nonce, sign(a, optinMessage(wb, ua1, nonce)))).toEqual({ ok: false, error: "invalid_signature" });
  });

  test("a signed opt-in replayed with the same nonce, or with a nonce issued to another wallet, is rejected", () => {
    const a = Keypair.generate(); const b = Keypair.generate();
    const wa = a.publicKey.toBase58(); const wb = b.publicKey.toBase58();
    const { nonce } = issueNonce(wa);
    const sig = sign(a, optinMessage(wa, ua1, nonce));
    expect(registerOptin(wa, ua1, nonce, sig).ok).toBe(true);
    expect(registerOptin(wa, ua2, nonce, sign(a, optinMessage(wa, ua2, nonce)))).toEqual({ ok: false, error: "stale_nonce" });
    const { nonce: nb } = issueNonce(wb);
    expect(registerOptin(wa, ua1, nb, sign(a, optinMessage(wa, ua1, nb)))).toEqual({ ok: false, error: "stale_nonce" });
  });
});

describe("address checker, malformed and oversized input", () => {
  const bad = [
    "", " ", "u", "u1", "u1\n", "u1 ; rm -rf /", "-h", "--version", "u1" + "q".repeat(5000), "u1" + "b".repeat(40), "u1QQQQ", "U1qqqq",
    "u1qqqq\u0000", "u1ｑｑｑｑ", "t1Xyz", "zs1abc", "uregtest1" + "b".repeat(20), "u1" + "q".repeat(1998) + "!",
  ];
  test("none reaches the subprocess check as ok, and none throws", () => {
    for (const a of bad) {
      expect(() => precheckZcashAddress(a)).not.toThrow();
      const r = precheckZcashAddress(a);
      if (r.ok) expect(checkZcashAddress(a).ok).toBe(false);
    }
  });
  test("the length cap is 2000 characters before any process is started", () => {
    expect(precheckZcashAddress("u1" + "q".repeat(5000))).toEqual({ ok: false, reason: "bad_address" });
  });
});

describe("huge payout batches", () => {
  test("the fee estimate splits a huge batch into capped transactions and rejects a bad cap", async () => {
    const { zcashFeeEstimate, DEFAULT_MAX_RECIPIENTS_PER_TX } = await import("../src/epoch/split");
    expect(zcashFeeEstimate(350)).toBe(5000n * 351n);
    expect(zcashFeeEstimate(351)).toBe(5000n * (351n + 2n));
    const n = 1_000_000;
    expect(zcashFeeEstimate(n)).toBe(5000n * (BigInt(n) + BigInt(Math.ceil(n / DEFAULT_MAX_RECIPIENTS_PER_TX))));
    expect(() => zcashFeeEstimate(10, 0)).toThrow();
    expect(() => zcashFeeEstimate(10, NaN)).toThrow();
  });
});
