import { describe, expect, test } from 'bun:test'
import bs58 from 'bs58'
import { sha256 } from '@noble/hashes/sha2'
import { keyFromSignature, keysFromSignature, baseAddressOf, signatureMatches, NOIR_KEY_TEXT, NoirKeyError, generatePassphrase, recoveryFileText } from './noirKey'

// A REAL Noir derived-mode signature (the owner's wallet, 2026-11-08) over a probe text. The expected seed was computed separately in
// Python (HMAC-SHA256 HKDF, salt "snarks.fun/noir-creator-key/v1", info "ed25519 seed"), not by this code.
const MSG = 'SNARKS probe 2: same text signed twice'
const SIG = '1bb20b0be19022ca7186c49ff2735507f8b3d3cf26253eb69865e5d73ce0bda24776cace167cfe9b8bd9c4f60ae5b6671541ff6b7a978b749473c67b726c49be05'
const PUB = '0428fbacf174c32b9a3e90f7a6e1cc967cae2b1843755776b07ec07aecbbbf8492e4279e2ffffa491cbb5fd1b347e4b9c3c243fd6f6f1bcfb31596ab73a452f88c'
const PASS = 'correct horse battery'
const SEED = 'e3a9cd541867fbcaea409b0b6ea0f3e1a9d5aec60936ccad4b47aa7541de3d70'
const SEED_BANG = 'f7e4c1d91d44399a601e06ce0d895ffc8883954d10ae70e38ae41be20dcabb13'
// Base key: same material, HKDF info "secp256k1 base key", computed in Python (scratchpad basekey_expected.py, 2026-11-12); the
// addresses by viem's privateKeyToAccount from those keys, not by this code.
const BASE_KEY = '879149f48f54b65ac94bc2aa0a9f344aea312ed091b3dae0401d6b0fb35a47cc'
const BASE_ADDR = '0x3a23C13DC5F81C67Ecad03a16e464F896B1ca451'
const BASE_KEY_BANG = '0d7b2352ff1cb68d516fcf481c9a007e8da5e24b3416dffaeb31115cba173a0c'
const BASE_ADDR_BANG = '0x7453adf870943177f4AeAF63d9A38833DA70C013'
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')

describe('noir creator key', () => {
  test('the real signature gives the seed computed independently', () => {
    const kp = keyFromSignature(MSG, SIG, PUB, PASS)!
    expect(hex(kp.secretKey.slice(0, 32))).toBe(SEED)
  })
  test('another passphrase (one character more) gives an unrelated key, matching the independent value', () => {
    expect(hex(keyFromSignature(MSG, SIG, PUB, PASS + '!')!.secretKey.slice(0, 32))).toBe(SEED_BANG)
    expect(hex(keyFromSignature(MSG, SIG, PUB, PASS)!.publicKey)).not.toBe(hex(keyFromSignature(MSG, SIG, PUB, PASS + '!')!.publicKey))
  })
  test('the Base key and address match the independent values, and the Solana seed is unchanged beside them', () => {
    const k = keysFromSignature(MSG, SIG, PUB, PASS)!
    expect(hex(k.sol.secretKey.slice(0, 32))).toBe(SEED)
    expect(hex(k.base)).toBe(BASE_KEY)
    expect(k.baseAddress).toBe(BASE_ADDR)
    const kb = keysFromSignature(MSG, SIG, PUB, PASS + '!')!
    expect(hex(kb.base)).toBe(BASE_KEY_BANG)
    expect(kb.baseAddress).toBe(BASE_ADDR_BANG)
    expect(keysFromSignature(MSG + '!', SIG, PUB, PASS)).toBeNull()
    expect(() => keysFromSignature(MSG, SIG, PUB, 'short')).toThrow(NoirKeyError)
  })
  test('the Base address is checksummed the EIP-55 way (known vector)', () => {
    // Private key 1: the address every EVM test suite knows.
    const one = new Uint8Array(32); one[31] = 1
    expect(baseAddressOf(one)).toBe('0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf')
  })
  test('a short passphrase is refused, even with a valid signature', () => {
    expect(() => keyFromSignature(MSG, SIG, PUB, 'short')).toThrow(NoirKeyError)
    expect(() => keyFromSignature(MSG, SIG, PUB, '            ')).toThrow(NoirKeyError)
    expect(() => keyFromSignature(MSG, SIG, PUB, 'aaaaaaaaaaaaaaaa')).toThrow(NoirKeyError)
  })
  test('same input twice gives the same key', () => {
    expect(hex(keyFromSignature(MSG, SIG, PUB, PASS)!.publicKey)).toBe(hex(keyFromSignature(MSG, SIG, PUB, PASS)!.publicKey))
  })
  test('refuses a changed text, another key, a short or non-hex signature', () => {
    expect(keyFromSignature(MSG + '!', SIG, PUB, PASS)).toBeNull()
    expect(keyFromSignature(MSG, SIG, '03' + PUB.slice(2, 66), PASS)).toBeNull()
    expect(keyFromSignature(MSG, SIG.slice(0, 128), PUB, PASS)).toBeNull()
    expect(keyFromSignature(MSG, 'zz' + SIG.slice(2), PUB, PASS)).toBeNull()
    expect(signatureMatches(MSG, SIG, 'nothex')).toBe(false)
  })
  test('a different header byte (other recovery id) is not a different key', () => {
    // the flag byte is not hashed; a flag that recovers another key fails the key check instead
    expect(keyFromSignature(MSG, '1c' + SIG.slice(2), PUB, PASS)).toBeNull()
  })
  test('the key text names the site and is frozen', () => {
    expect(NOIR_KEY_TEXT).toContain('snarks.fun')
    // Any edit changes every creator's key, so the text is pinned by its hash.
    expect(hex(sha256(new TextEncoder().encode(NOIR_KEY_TEXT)))).toBe('2ef6c58df7ed9439e1dece5739819e7d3f9f13492b9a13d58ff0fefa22961429')
  })
})

describe('made passphrase and recovery file', () => {
  test('format, strength, and the key builder accepts it', () => {
    for (let i = 0; i < 200; i++) {
      const p = generatePassphrase()
      expect(p).toMatch(/^[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){3}$/)
      expect(new Set(p).size).toBeGreaterThanOrEqual(8)
    }
    expect(() => keyFromSignature(MSG, SIG, PUB, generatePassphrase())).not.toThrow()
  })
  test('two calls differ, and bytes at or above 248 are skipped (no bias)', () => {
    expect(generatePassphrase()).not.toBe(generatePassphrase())
    const seq = [255, 250, ...Array.from({ length: 62 }, (_, i) => i)]
    expect(generatePassphrase(() => Uint8Array.from(seq))).toBe('2345-6789-ABCD-EFGH')
  })
  test('recovery file carries the passphrase and the claim steps', () => {
    const f = recoveryFileText('AAAA-BBBB-CCCC-DDDD', 'Wallet111', '2026-11-11')
    expect(f).toContain('Passphrase: AAAA-BBBB-CCCC-DDDD')
    expect(f).toContain('Creator wallet: Wallet111')
    expect(f).toContain('Use my Noir wallet as creator')
  })
})

test('a stale Noir connection is reconnected once, then signing is retried', async () => {
  const { deriveNoirKey } = await import('./noirKey')
  const calls: string[] = []
  let stale = true
  ;(globalThis as { window?: unknown }).window = { noirwallet: { isNoirWallet: true, version: 't', zcash: { on: () => {}, request: async ({ method }: { method: string }) => {
    calls.push(method)
    if (method === 'zcash_signMessage') {
      if (stale) throw new Error('Wallet account no longer matches this site connection. Call zcash_requestAccounts to reconnect.')
      return { signature: SIG, pubkey: PUB }
    }
    stale = false
    return { transparent: 't1x', shielded: 'u1x' }
  } } } }
  try {
    // The fake signature is over another text, so the key check refuses it: reaching that refusal proves the retry got a signature.
    await expect(deriveNoirKey('correct horse battery')).rejects.toMatchObject({ code: 'bad_signature' })
    expect(calls.filter((c) => c !== 'zcash_signMessage').length).toBe(1)
    expect(calls.filter((c) => c === 'zcash_signMessage').length).toBe(3)
  } finally { delete (globalThis as { window?: unknown }).window }
})

test('the standalone signature-check page signs exactly the key text', async () => {
  const html = await Bun.file(new URL('../../public/noir-check.html', import.meta.url)).text()
  const m = html.match(/const TEXT='(.*?)';\n/)!
  const text = m[1].replace(/\\n/g, '\n').replace(/\\u2019/g, '’')
  expect(text).toBe(NOIR_KEY_TEXT)
})
