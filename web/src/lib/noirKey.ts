// A creator key made from the Noir wallet alone. Noir signs a fixed text (derived mode, the same key every time); the signature is
// run through HKDF into the 32-byte seed of a Solana key, so the same Noir wallet always rebuilds the same key and nothing is stored
// or sent anywhere. The key exists only in this tab's memory. Anyone who can make the same Noir wallet sign the same text can rebuild
// it, which is why the text names snarks.fun and the page tells the person to sign it nowhere else.
// Noir gives every site the same signature for the same text (probed 2026-11-08), so the signature alone is not a secret. The key therefore
// also needs a passphrase only the creator knows: a site that tricks a signature out of Noir still cannot rebuild the key. A forgotten
// passphrase means the fees on that key cannot be claimed, so the page says so and asks for it twice.
import { secp256k1 } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha2'
import { keccak_256 } from '@noble/hashes/sha3'
import { hkdf } from '@noble/hashes/hkdf'
import { scrypt } from '@noble/hashes/scrypt'
import nacl from 'tweetnacl'
import { getNoirWallet } from '@noir-wallet/sdk'

/** The text Noir shows and signs. Changing one character makes a different key for everyone: never edit it. */
export const NOIR_KEY_TEXT =
  'snarks.fun creator key, version 1\n\n' +
  'Signing this builds the Solana key that owns your coins’ creator fees on snarks.fun.\n' +
  'Sign it only on snarks.fun. If any other site asks you to sign this exact text, refuse.'

const SALT = 'snarks.fun/noir-creator-key/v1'
const INFO = 'ed25519 seed'
const BASE_INFO = 'secp256k1 base key'
const PREFIX = 'Zcash Signed Message:\n'

function compactSize(n: number): number[] {
  if (n < 253) return [n]
  if (n <= 0xffff) return [253, n & 0xff, n >> 8]
  return [254, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff]
}
function digest(message: string): Uint8Array {
  const enc = new TextEncoder()
  const p = enc.encode(PREFIX), m = enc.encode(message)
  const all = new Uint8Array([...compactSize(p.length), ...p, ...compactSize(m.length), ...m])
  return sha256(sha256(all))
}
function hexBytes(h: string): Uint8Array | null {
  return /^[0-9a-fA-F]+$/.test(h) && h.length % 2 === 0 ? Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16))) : null
}

/** True when `sigHex` is a Zcash message signature over `message` made by the key `pubkeyHex` (compressed or not). */
export function signatureMatches(message: string, sigHex: string, pubkeyHex: string): boolean {
  try {
    const b = hexBytes(sigHex)
    if (!b || b.length !== 65 || b[0] < 27 || b[0] > 34) return false
    const got = secp256k1.Signature.fromCompact(b.slice(1)).addRecoveryBit((b[0] - 27) & 3).recoverPublicKey(digest(message)).toHex(true)
    return secp256k1.ProjectivePoint.fromHex(pubkeyHex).toHex(true) === got
  } catch { return false }
}

export const MIN_PASSPHRASE = 12
export const MIN_DISTINCT = 8
const weak = (p: string) => [...p].length < MIN_PASSPHRASE || new Set(p).size < MIN_DISTINCT
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ' // no 0/O, 1/I/L: easy to copy by hand
/** A passphrase the page makes: 16 random characters in four groups (about 79 bits), so nobody picks a weak one. Always passes the strength check. */
export function generatePassphrase(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  for (;;) {
    const raw = random(64)
    const chars: string[] = []
    for (const b of raw) { if (b < 248 && chars.length < 16) chars.push(ALPHABET[b % ALPHABET.length]) } // 248 = 31 * 8: no bias
    if (chars.length < 16) continue
    const p = [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join('')).join('-')
    if (!weak(p)) return p
  }
}

/** The text of the recovery file the creator saves: the passphrase, the creator address once known, and how to claim. */
export function recoveryFileText(passphrase: string, creatorWallet: string, date: string): string {
  return [
    'snarks.fun creator recovery file',
    `Made ${date}`,
    '',
    `Passphrase: ${passphrase}`,
    `Creator wallet: ${creatorWallet === '' ? '(shown on the launch page after you tap "Use my Noir wallet as creator")' : creatorWallet}`,
    '',
    'To claim your creator fees: open https://snarks.fun/launch-zcash, tap "Use my Noir wallet as creator", type this passphrase, approve in Noir.',
    'Without this passphrase nobody can claim these fees, not even snarks.fun. Keep this file private; it guards your creator fees and the Base address they can cash out to, not your Zcash.',
    ''
  ].join('\n')
}

/** Unicode-normalised so the same words typed on another keyboard give the same key; spaces are kept exactly as typed. */
export function cleanPassphrase(p: string): string { return p.normalize('NFKC') }

/** The stretched key material for a signature plus passphrase, or null when the signature is not a valid one over the message by the stated key. */
function ikmFromSignature(message: string, sigHex: string, pubkeyHex: string, passphrase: string): Uint8Array | null {
  const pass = cleanPassphrase(passphrase)
  if (weak(pass)) throw new NoirKeyError('weak_passphrase', `The passphrase needs at least ${MIN_PASSPHRASE} characters, ${MIN_DISTINCT} of them different`)
  if (!signatureMatches(message, sigHex, pubkeyHex)) return null
  const b = hexBytes(sigHex)!
  const enc = new TextEncoder()
  // Slow on purpose: the creator address is public, so anyone holding a signature could otherwise test passphrase guesses quickly.
  const stretched = scrypt(enc.encode(pass), new Uint8Array([...enc.encode(SALT + ':passphrase'), ...b.slice(1)]), { N: 2 ** 15, r: 8, p: 1, dkLen: 32 })
  // r and s only: the leading flag byte is not part of what the key should depend on.
  return new Uint8Array([...b.slice(1), ...stretched])
}

const enc = new TextEncoder()
const solanaKeyFromIkm = (ikm: Uint8Array): nacl.SignKeyPair => nacl.sign.keyPair.fromSeed(hkdf(sha256, ikm, enc.encode(SALT), enc.encode(INFO), 32))
/** The Base (secp256k1) private key from the same material under its own HKDF label; the Solana seed above is untouched by this. */
function baseKeyFromIkm(ikm: Uint8Array): Uint8Array {
  // A 32-byte output outside the curve order is a 1 in 2^128 event; still handled, by a numbered label, never by throwing.
  for (let i = 0; ; i++) {
    const k = hkdf(sha256, ikm, enc.encode(SALT), enc.encode(BASE_INFO + (i === 0 ? '' : ` ${i}`)), 32)
    if (secp256k1.utils.isValidSecretKey(k)) return k
  }
}

/** The Solana key for a signature plus passphrase, or null when the signature is not a valid one over the message by the stated key. */
export function keyFromSignature(message: string, sigHex: string, pubkeyHex: string, passphrase: string): nacl.SignKeyPair | null {
  const ikm = ikmFromSignature(message, sigHex, pubkeyHex, passphrase)
  return ikm && solanaKeyFromIkm(ikm)
}

/** Both creator keys from one passphrase: the Solana key that owns the fees and the Base key that places the X Money cash order. */
export interface NoirKeys { sol: nacl.SignKeyPair; base: Uint8Array; baseAddress: string }
export function keysFromSignature(message: string, sigHex: string, pubkeyHex: string, passphrase: string): NoirKeys | null {
  const ikm = ikmFromSignature(message, sigHex, pubkeyHex, passphrase)
  if (!ikm) return null
  const base = baseKeyFromIkm(ikm)
  return { sol: solanaKeyFromIkm(ikm), base, baseAddress: baseAddressOf(base) }
}

/** The EIP-55 address of a secp256k1 private key: keccak of the uncompressed public key, last 20 bytes, mixed-case checksum. */
export function baseAddressOf(priv: Uint8Array): string {
  const pub = secp256k1.getPublicKey(priv, false).slice(1)
  const low = toHex(keccak_256(pub).slice(12))
  const check = toHex(keccak_256(enc.encode(low)))
  let out = '0x'
  for (let i = 0; i < 40; i++) out += parseInt(check[i], 16) >= 8 ? low[i].toUpperCase() : low[i]
  return out
}
const toHex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')

export class NoirKeyError extends Error {
  constructor(public code: 'not_installed' | 'bad_signature' | 'unstable' | 'weak_passphrase', message: string) { super(message) }
}

type Signer = { zcash: { connect(): Promise<unknown>; signMessage(m: string, o: { signingMode: 'derived' }): Promise<{ signature: string; pubkey: string }> } }

/**
 * Ask Noir (derived mode) to sign the key text twice and build the key. Two signatures must be identical: a wallet that signs
 * differently each time would give a key that cannot be rebuilt, and fees sent to it would be lost, so that is refused here.
 */
export async function deriveNoirKey(passphrase: string): Promise<nacl.SignKeyPair> {
  return (await deriveNoirKeys(passphrase)).sol
}

/** Same as `deriveNoirKey`, returning the Base key and address too. */
export async function deriveNoirKeys(passphrase: string): Promise<NoirKeys> {
  if (weak(cleanPassphrase(passphrase))) throw new NoirKeyError('weak_passphrase', `The passphrase needs at least ${MIN_PASSPHRASE} characters, ${MIN_DISTINCT} of them different`)
  const w = getNoirWallet() as unknown as Signer | null
  if (!w) throw new NoirKeyError('not_installed', 'Noir is not installed in this browser')
  const sign = () => w.zcash.signMessage(NOIR_KEY_TEXT, { signingMode: 'derived' })
  // A stale site connection (wallet account changed or was reset) makes Noir refuse until the site reconnects: reconnect once, then retry.
  const signOrReconnect = async () => {
    try { return await sign() } catch (e) {
      if (!/no longer matches|requestAccounts|not connected/i.test(e instanceof Error ? e.message : String(e))) throw e
      await w.zcash.connect()
      return sign()
    }
  }
  const a = await signOrReconnect()
  const b = await sign()
  if (a.signature !== b.signature || a.pubkey !== b.pubkey) throw new NoirKeyError('unstable', 'Noir signed the same text two different ways')
  const keys = keysFromSignature(NOIR_KEY_TEXT, a.signature, a.pubkey, passphrase)
  if (!keys) throw new NoirKeyError('bad_signature', 'Noir returned a signature that does not match the text')
  return keys
}
