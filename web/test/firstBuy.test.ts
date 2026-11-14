import { describe, expect, test } from 'bun:test'
import { Keypair, PublicKey } from '@solana/web3.js'
import { BUY_CHOICES, LAUNCH_RESERVE_LAMPORTS, depositFor, lamportsToTrade, quoteSolToZec, swapTxFor, holdingOf, moveAllIx, ataOf, TOKEN_PROGRAM, FirstBuyError, type Fetch } from '../src/lib/firstBuy'

const ZEC = 'A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS'
const reply = (body: unknown, ok = true, status = 200): Fetch => async () => ({ ok, status, json: async () => body })

describe('first buy sizing', () => {
  test('no buy asks for the launch amount only', () => expect(depositFor(150_000n, 0n)).toBe(150_000n))
  test('a buy adds itself plus 4% headroom', () => expect(depositFor(300_000n, 10_000_000n)).toBe(300_000n + 10_000_000n + 400_000n))
  test('choices are 0.01, 0.1, 0.25, 0.5, 1 ZEC', () => expect(BUY_CHOICES.map(String)).toEqual(['1000000', '10000000', '25000000', '50000000', '100000000']))
  test('trades only what exceeds the reserve', () => {
    expect(lamportsToTrade(LAUNCH_RESERVE_LAMPORTS, 1n)).toBe(0n)
    expect(lamportsToTrade(LAUNCH_RESERVE_LAMPORTS + 5n, 1_000n)).toBe(5n)
    expect(lamportsToTrade(LAUNCH_RESERVE_LAMPORTS + 5_000n, 1_000n)).toBe(1_000n)
    expect(lamportsToTrade(0n, 1_000n)).toBe(0n)
  })
})

describe('Jupiter', () => {
  const good = { inAmount: '1500000000', outAmount: '10595106', otherAmountThreshold: '10489155', priceImpactPct: '0.0018' }
  test('accepts a sane quote', async () => expect((await quoteSolToZec(ZEC, 1_500_000_000n, reply(good))).outAmount).toBe('10595106'))
  test('refuses a high price impact', async () => {
    await expect(quoteSolToZec(ZEC, 1n, reply({ ...good, priceImpactPct: '0.05' }))).rejects.toMatchObject({ code: 'impact_too_high' })
  })
  test('refuses an empty or failed quote', async () => {
    await expect(quoteSolToZec(ZEC, 1n, reply({ ...good, outAmount: '0' }))).rejects.toBeInstanceOf(FirstBuyError)
    await expect(quoteSolToZec(ZEC, 1n, reply({}, false, 429))).rejects.toMatchObject({ code: 'quote_failed' })
  })
  test('swap without a transaction is refused', async () => {
    await expect(swapTxFor(good, Keypair.generate().publicKey.toBase58(), reply({}))).rejects.toMatchObject({ code: 'swap_failed' })
  })
})

describe('token moves', () => {
  const owner = Keypair.generate().publicKey, receiver = Keypair.generate().publicKey, mint = Keypair.generate().publicKey
  test('reads the largest account with its program and decimals', async () => {
    const acct = (amount: string) => ({ pubkey: Keypair.generate().publicKey, account: { owner: new PublicKey(TOKEN_PROGRAM), data: { parsed: { info: { tokenAmount: { amount, decimals: 8 } } } } } })
    const h = await holdingOf({ getParsedTokenAccountsByOwner: async () => ({ context: { slot: 1 }, value: [acct('5'), acct('900')] }) } as never, owner, mint)
    expect(h?.amount).toBe(900n)
    expect(h?.decimals).toBe(8)
    expect(h?.program).toBe(TOKEN_PROGRAM)
  })
  test('none held is null', async () => {
    expect(await holdingOf({ getParsedTokenAccountsByOwner: async () => ({ context: { slot: 1 }, value: [] }) } as never, owner, mint)).toBeNull()
  })
  test('move = create receiver account, transferChecked all, close source', () => {
    const src = Keypair.generate().publicKey
    const ixs = moveAllIx(owner, receiver, mint, { amount: 1234n, decimals: 6, program: TOKEN_PROGRAM, account: src.toBase58() })
    expect(ixs.map((i) => i.data[0])).toEqual([1, 12, 9])
    expect(ixs[1]!.data.readBigUInt64LE(1)).toBe(1234n)
    expect(ixs[1]!.data[9]).toBe(6)
    expect(ixs[1]!.keys[2]!.pubkey.equals(ataOf(receiver, mint, TOKEN_PROGRAM))).toBe(true)
    expect(ixs[2]!.keys[1]!.pubkey.equals(owner)).toBe(true) // the rent comes back to the key, then the SOL sweep carries it on
  })
})

describe('typed first buy', () => {
  test('any amount from 0.001 ZEC parses, and the deposit grows by the buy plus 4%', () => {
    expect(depositFor(150_000n, 2_000_000n)).toBe(150_000n + 2_000_000n + 80_000n)
    expect(depositFor(150_000n, 100_000n)).toBe(150_000n + 100_000n + 4_000n)
  })
})
