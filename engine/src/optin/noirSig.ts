// Verifies a Noir wallet "signMessage" signature: a 65-byte recoverable secp256k1 signature over the Zcash signed-message hash.
import { secp256k1 } from "@noble/curves/secp256k1";
import { sha256 } from "@noble/hashes/sha2";

const PREFIX = "Zcash Signed Message:\n";

function compactSize(n: number): Uint8Array {
  if (n < 253) return Uint8Array.of(n);
  if (n <= 0xffff) return Uint8Array.of(253, n & 255, n >> 8);
  return Uint8Array.of(254, n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255);
}

/** The 32-byte digest Noir signs: double SHA-256 of the length-prefixed Zcash message prefix and message. */
export function zcashMessageDigest(message: string): Uint8Array {
  const enc = new TextEncoder();
  const p = enc.encode(PREFIX);
  const m = enc.encode(message);
  const parts = [compactSize(p.length), p, compactSize(m.length), m];
  const buf = new Uint8Array(parts.reduce((a, b) => a + b.length, 0));
  let o = 0;
  for (const x of parts) { buf.set(x, o); o += x.length; }
  return sha256(sha256(buf));
}

/** Recovers the compressed public key (hex) that signed `message`, or null when the signature is malformed. */
export function recoverNoirPubkey(message: string, sigHex: string): string | null {
  if (!/^[0-9a-fA-F]{130}$/.test(sigHex)) return null;
  const b = Uint8Array.from(sigHex.match(/../g)!.map((h) => parseInt(h, 16)));
  const header = b[0];
  if (header === undefined || header < 27 || header > 34) return null;
  try {
    const sig = secp256k1.Signature.fromCompact(b.slice(1)).addRecoveryBit((header - 27) & 3);
    return sig.recoverPublicKey(zcashMessageDigest(message)).toHex(true);
  } catch {
    return null;
  }
}

/** True iff `sigHex` is a valid Noir signature over `message` by the key `pubkeyHex` (compressed 33 bytes or uncompressed 65 bytes, as Noir sends it). */
export function verifyNoirSignature(pubkeyHex: string, message: string, sigHex: string): boolean {
  const got = recoverNoirPubkey(message, sigHex);
  if (got === null) return false;
  try { return secp256k1.ProjectivePoint.fromHex(pubkeyHex).toHex(true) === got; } catch { return false; }
}
