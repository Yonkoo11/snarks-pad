import { describe, expect, test } from 'bun:test'
import bs58 from 'bs58'
import nacl from 'tweetnacl'
import { pickNoir } from './noirPick'

// A stand-in for Noir + passphrase: each passphrase gives a fixed key, so a "wrong" passphrase is another key, as with the real thing.
const derive = async (p: string) => nacl.sign.keyPair.fromSeed(new TextEncoder().encode(p.padEnd(32, '.')).slice(0, 32))
const addr = async (p: string) => bs58.encode((await derive(p)).publicKey)
const RIGHT = 'correct horse battery staple'
const WRONG = 'correct horse battery stable'

describe('Noir in the wallet menu', () => {
  test('a key that launched a coin here connects at once', async () => {
    const asked: string[] = []
    const r = await pickNoir(RIGHT, undefined, async (a) => { asked.push(a); return 1 }, derive)
    expect('connect' in r).toBe(true)
    expect(asked).toEqual([await addr(RIGHT)])
  })
  test('a key the pad has never seen is handed back for confirmation, not connected', async () => {
    const r = await pickNoir(WRONG, undefined, async () => 0, derive)
    expect(r).toEqual({ confirm: await addr(WRONG) })
  })
  test('confirming that address connects it without asking the pad', async () => {
    let asked = 0
    const r = await pickNoir(WRONG, await addr(WRONG), async () => { asked += 1; return 0 }, derive)
    expect('connect' in r && r.address).toBe(await addr(WRONG))
    expect(asked).toBe(0)
  })
  test('a confirmation for another address does not count: the passphrase changed since', async () => {
    const r = await pickNoir(WRONG, await addr(RIGHT), async () => 0, derive)
    expect(r).toEqual({ confirm: await addr(WRONG) })
  })
  test('a failed lookup never connects', async () => {
    const r = await pickNoir(RIGHT, undefined, async () => { throw new Error('offline') }, derive)
    expect(r).toEqual({ confirm: await addr(RIGHT) })
  })
})
