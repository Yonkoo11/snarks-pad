import { describe, expect, test } from "bun:test";
import { secp256k1 } from "@noble/curves/secp256k1";
import { verifyNoirSignature, recoverNoirPubkey, zcashMessageDigest } from "../src/optin/noirSig";

function sign(priv: Uint8Array, msg: string, compressed = true): string {
  const s = secp256k1.sign(zcashMessageDigest(msg), priv);
  const header = 27 + s.recovery + (compressed ? 4 : 0);
  return header.toString(16).padStart(2, "0") + s.toCompactHex();
}

describe("noir signature", () => {
  const priv = secp256k1.utils.randomPrivateKey();
  const pubHex = Buffer.from(secp256k1.getPublicKey(priv, true)).toString("hex");
  test("accepts the signer's own signature", () => {
    expect(verifyNoirSignature(pubHex, "hello", sign(priv, "hello"))).toBe(true);
  });
  test("rejects another message", () => {
    expect(verifyNoirSignature(pubHex, "hello2", sign(priv, "hello"))).toBe(false);
  });
  test("rejects another key", () => {
    const other = Buffer.from(secp256k1.getPublicKey(secp256k1.utils.randomPrivateKey(), true)).toString("hex");
    expect(verifyNoirSignature(other, "hello", sign(priv, "hello"))).toBe(false);
  });
  test("rejects malformed input", () => {
    expect(recoverNoirPubkey("x", "zz")).toBeNull();
    expect(recoverNoirPubkey("x", "00" + "11".repeat(64))).toBeNull();
  });
  // A real signature from the owner's Noir wallet (derived mode), captured 2026-11-08. Noir sends the key uncompressed.
  test("accepts a real Noir derived-key signature", () => {
    const msg = "SNARKS probe: prove this Noir key\nnonce: probe-1794131905875";
    expect(verifyNoirSignature("0428fbacf174c32b9a3e90f7a6e1cc967cae2b1843755776b07ec07aecbbbf8492e4279e2ffffa491cbb5fd1b347e4b9c3c243fd6f6f1bcfb31596ab73a452f88c", msg, "1c6aa0fee1a80a76b89b694d1995257f294c9b040aaecb6a0fd04f7d3c230b1d411b2b563aee4511e4899757cf9ca2b87291fc45addd7f704772416e9fbd630ec7")).toBe(true);
    expect(verifyNoirSignature("0428fbacf174c32b9a3e90f7a6e1cc967cae2b1843755776b07ec07aecbbbf8492e4279e2ffffa491cbb5fd1b347e4b9c3c243fd6f6f1bcfb31596ab73a452f88c", msg + "x", "1c6aa0fee1a80a76b89b694d1995257f294c9b040aaecb6a0fd04f7d3c230b1d411b2b563aee4511e4899757cf9ca2b87291fc45addd7f704772416e9fbd630ec7")).toBe(false);
  });
});
