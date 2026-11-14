// First buy on the Zcash launch page. The launch key (a browser-made Solana key) holds only SOL after the ZEC swap. For a first buy
// it trades part of that SOL for Solana ZEC at Jupiter, the launch then buys the coin with that ZEC in the same transaction that
// makes the pool, and the coin tokens (plus any ZEC and SOL left over) move on to the wallet the user named.
// Every step here reads the chain before it acts, so a reload in the middle can run the same steps again without spending twice.
import { PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import type { Connection } from '@solana/web3.js'
import { Buffer } from 'buffer'

export const SOL_MINT = 'So11111111111111111111111111111111111111112'
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
const JUP = 'https://lite-api.jup.ag/swap/v1'

/** The buy sizes the page offers, in zats of ZEC. */
export const BUY_CHOICES: readonly bigint[] = [1_000_000n, 10_000_000n, 25_000_000n, 50_000_000n, 100_000_000n]
/** SOL the launch key keeps for the launch itself (rent for the pool, the coin and the token accounts, plus fees). */
export const LAUNCH_RESERVE_LAMPORTS = 30_000_000n
/** Extra ZEC asked for over the buy, to cover the swap service fee, Jupiter's fee and price movement between the two swaps. */
export const BUY_HEADROOM_BPS = 400n
const SLIPPAGE_BPS = 100

/** The ZEC the user sends: the usual launch amount plus the buy with its headroom. */
export function depositFor(launchZats: bigint, buyZats: bigint): bigint {
  return buyZats === 0n ? launchZats : launchZats + buyZats + (buyZats * BUY_HEADROOM_BPS) / 10_000n
}

export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export interface JupQuote { inAmount: string; outAmount: string; otherAmountThreshold: string; priceImpactPct: string; [k: string]: unknown }

export class FirstBuyError extends Error {
  constructor(public code: 'quote_failed' | 'swap_failed' | 'impact_too_high' | 'no_zec' | 'bad_token_account', message: string) { super(message) }
}

/** What a swap of `lamports` SOL would pay in ZEC zats now, refused when the price impact is large (a thin pool must not eat the buy). */
export async function quoteSolToZec(zecMint: string, lamports: bigint, f: Fetch): Promise<JupQuote> {
  const url = `${JUP}/quote?inputMint=${SOL_MINT}&outputMint=${zecMint}&amount=${lamports}&slippageBps=${SLIPPAGE_BPS}`
  const r = await f(url)
  if (!r.ok) throw new FirstBuyError('quote_failed', `Jupiter quote answered ${r.status}`)
  const q = (await r.json()) as JupQuote
  if (typeof q.outAmount !== 'string' || !/^[0-9]+$/.test(q.outAmount) || BigInt(q.outAmount) === 0n) throw new FirstBuyError('quote_failed', 'Jupiter quote has no output')
  if (Number(q.priceImpactPct) > 0.02) throw new FirstBuyError('impact_too_high', `price impact ${q.priceImpactPct}`)
  return q
}

/** The unsigned swap transaction for a quote, paid by `user`. */
export async function swapTxFor(quote: JupQuote, user: string, f: Fetch): Promise<VersionedTransaction> {
  const r = await f(`${JUP}/swap`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ quoteResponse: quote, userPublicKey: user, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true }),
  })
  if (!r.ok) throw new FirstBuyError('swap_failed', `Jupiter swap answered ${r.status}`)
  const b = (await r.json()) as { swapTransaction?: unknown }
  if (typeof b.swapTransaction !== 'string') throw new FirstBuyError('swap_failed', 'Jupiter swap has no transaction')
  return VersionedTransaction.deserialize(Uint8Array.from(atob(b.swapTransaction), (c) => c.charCodeAt(0)))
}

/** The SOL to trade: what the key holds beyond the launch reserve, capped at what the buy asked for. Zero when there is nothing to spare. */
export function lamportsToTrade(held: bigint, wantedLamports: bigint): bigint {
  const spare = held > LAUNCH_RESERVE_LAMPORTS ? held - LAUNCH_RESERVE_LAMPORTS : 0n
  return spare < wantedLamports ? spare : wantedLamports
}

export interface TokenHolding { amount: bigint; decimals: number; program: string; account: string }

/** What `owner` holds of `mint`: the largest token account, its program and decimals; null when there is none. */
export async function holdingOf(conn: Pick<Connection, 'getParsedTokenAccountsByOwner'>, owner: PublicKey, mint: PublicKey): Promise<TokenHolding | null> {
  const { value } = await conn.getParsedTokenAccountsByOwner(owner, { mint }, 'confirmed')
  let best: TokenHolding | null = null
  for (const a of value) {
    const info = (a.account.data as { parsed?: { info?: { tokenAmount?: { amount?: string; decimals?: number } } } }).parsed?.info?.tokenAmount
    if (!info || typeof info.amount !== 'string' || typeof info.decimals !== 'number') throw new FirstBuyError('bad_token_account', 'token account could not be read')
    const h = { amount: BigInt(info.amount), decimals: info.decimals, program: a.account.owner.toBase58(), account: a.pubkey.toBase58() }
    if (best === null || h.amount > best.amount) best = h
  }
  return best
}

export function ataOf(owner: PublicKey, mint: PublicKey, program: string): PublicKey {
  return PublicKey.findProgramAddressSync([owner.toBuffer(), new PublicKey(program).toBuffer(), mint.toBuffer()], new PublicKey(ATA_PROGRAM))[0]
}

/** Instructions that give `receiver` all of a holding and close the emptied account so its rent comes back to `owner`. The receiver's account is made if missing, paid by `owner`. */
export function moveAllIx(owner: PublicKey, receiver: PublicKey, mint: PublicKey, h: TokenHolding): TransactionInstruction[] {
  const program = new PublicKey(h.program)
  const dest = ataOf(receiver, mint, h.program)
  const create = new TransactionInstruction({
    programId: new PublicKey(ATA_PROGRAM), data: Buffer.from([1]), // CreateIdempotent
    keys: [
      { pubkey: owner, isSigner: true, isWritable: true }, { pubkey: dest, isSigner: false, isWritable: true },
      { pubkey: receiver, isSigner: false, isWritable: false }, { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }, { pubkey: program, isSigner: false, isWritable: false },
    ],
  })
  const data = Buffer.alloc(10)
  data.writeUInt8(12, 0) // TransferChecked
  // the buffer package's typings say `number`; its code takes the bigint (index.js: writeBigUInt64LE)
  ;(data as unknown as { writeBigUInt64LE(v: bigint, o: number): number }).writeBigUInt64LE(h.amount, 1)
  data.writeUInt8(h.decimals, 9)
  const transfer = new TransactionInstruction({
    programId: program, data,
    keys: [
      { pubkey: new PublicKey(h.account), isSigner: false, isWritable: true }, { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: dest, isSigner: false, isWritable: true }, { pubkey: owner, isSigner: true, isWritable: false },
    ],
  })
  const close = new TransactionInstruction({
    programId: program, data: Buffer.from([9]), // CloseAccount
    keys: [
      { pubkey: new PublicKey(h.account), isSigner: false, isWritable: true }, { pubkey: owner, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
  })
  return [create, transfer, close]
}

/** One transaction (v0) from instructions, paid and signed by the key; returned unsigned for the caller to sign. */
export async function txFrom(conn: Pick<Connection, 'getLatestBlockhash'>, payer: PublicKey, ixs: TransactionInstruction[]): Promise<VersionedTransaction> {
  const { blockhash } = await conn.getLatestBlockhash('confirmed')
  return new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message())
}
