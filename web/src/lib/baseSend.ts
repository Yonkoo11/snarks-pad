// Sends the Peer cash-order transactions on Base from the creator's own key (rebuilt in lib/noirKey.ts, held in the wallet store's memory).
// The engine built nothing here: Peer's SDK prepared the calls, the engine checked them (xmoneyRoutes.ts checkPrepared), and this file
// decodes and checks them again before signing, so a page that was fed something else signs nothing. The same rule on both sides, written
// twice because the two packages share no code (engine/src/swap/baseRpc.ts peerCallsProblem).
// viem is loaded only when a Base send happens.

export const BASE_CHAIN_ID = 8453
export const PEER_ESCROW = '0x777777779d229cdf3110e9de47943791c26300ef'
export const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'

/**
 * Function selectors of the only calls a Peer cash order or withdraw makes: ERC-20 approve plus EscrowV2 (@zkp2p/contracts-v2
 * abis/base/EscrowV2.json, the contract at PEER_ESCROW). createDeposit was the V1 selector 0x1abcbe63 until 2026-11-15; the server's copy
 * (engine/test/peer-selectors.test.ts) derives all four from the SDK, this copy must match it by hand.
 */
export const PEER_SELECTOR = { approve: '0x095ea7b3', createDeposit: '0xab3532c8', withdrawDeposit: '0x33289a46', pruneExpiredIntents: '0x3abb7c06' } as const
/** Peer's IntentGuardian on Base (@zkp2p/contracts-v2 addresses, base.contracts.IntentGuardian), pinned by the server too. */
export const PEER_INTENT_GUARDIAN = '0x83671606454fa72ba1e2831e18c5090d25629414'

export interface BaseTx { to: string; data: string; value: string; chainId: number }

/** What the creator is about to sign: an order of exactly this many USDC base units, or the withdraw of exactly this order. */
export type BaseExpect = { kind: 'order'; amountUsdc: bigint } | { kind: 'withdraw'; depositId: string }

export class BaseSendError extends Error {
  constructor(public code: 'bad_tx' | 'reverted' | 'no_key', message: string) { super(message) }
}

const NOT_THE_ORDER = 'This is not the order Peer documents. Nothing was signed.'

/** Argument word `i` (32 bytes after the 4-byte selector) as a number, or null when the data is too short. */
function argWord(data: string, i: number): bigint | null {
  const start = 10 + i * 64
  if (data.length < start + 64) return null
  return BigInt('0x' + data.slice(start, start + 64))
}

/** The onchain deposit number from a Peer deposit id: plain digits, or the SDK's composite `<escrow>_<digits>`; null for any other escrow or shape. */
export function peerDepositNumber(depositId: string): bigint | null {
  const m = /^(?:(0x[0-9a-fA-F]{40})_)?(\d{1,78})$/.exec(depositId)
  const digits = m?.[2]
  if (!m || digits === undefined) return null
  if (m[1] && m[1].toLowerCase() !== PEER_ESCROW) return null
  return BigInt(digits)
}

const isCall = (c: BaseTx | undefined, to: string, selector: string): c is BaseTx => !!c && c.to.toLowerCase() === to && c.data.slice(0, 10).toLowerCase() === selector

/**
 * Refuses anything that is not, decoded, the sequence Peer documents: for an order, approve(Peer's escrow, exactly this order's USDC) on
 * Base USDC and then createDeposit on the escrow; for a withdraw, withdrawDeposit(this deposit number) on the escrow, at most preceded by
 * pruneExpiredIntents(the same number). Every call must be on Base with no ETH attached. The approve is the money bound: the escrow can pull
 * no more than it, whatever the deposit tuple says, and the order Peer lists afterwards shows the amount.
 */
export function checkBaseTxs(txs: BaseTx[], expect: BaseExpect): BaseTx[] {
  if (!Array.isArray(txs) || txs.length === 0 || txs.length > 2) throw new BaseSendError('bad_tx', NOT_THE_ORDER)
  for (const t of txs) {
    if (typeof t.to !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(t.to)) throw new BaseSendError('bad_tx', 'This transaction does not call Peer or Base USDC')
    if (t.chainId !== BASE_CHAIN_ID) throw new BaseSendError('bad_tx', 'This is not a Base transaction')
    if (t.value !== '0') throw new BaseSendError('bad_tx', 'This transaction would send ETH; a cash order never does')
    if (typeof t.data !== 'string' || !/^0x[0-9a-fA-F]{8,}$/.test(t.data)) throw new BaseSendError('bad_tx', 'Malformed transaction data')
  }
  if (expect.kind === 'order') {
    const [a, c] = txs
    if (txs.length !== 2 || !isCall(a, BASE_USDC, PEER_SELECTOR.approve)) throw new BaseSendError('bad_tx', NOT_THE_ORDER)
    if (argWord(a.data, 0) !== BigInt(PEER_ESCROW)) throw new BaseSendError('bad_tx', 'This approve is not for Peer\'s escrow. Nothing was signed.')
    const amount = argWord(a.data, 1)
    if (amount === null || amount === 0n || amount !== expect.amountUsdc) throw new BaseSendError('bad_tx', 'This approve is not for this order\'s amount. Nothing was signed.')
    if (!isCall(c, PEER_ESCROW, PEER_SELECTOR.createDeposit)) throw new BaseSendError('bad_tx', NOT_THE_ORDER)
    // createDeposit takes one struct (CreateDepositParams), so the data is: word 0 the struct's offset (0x20), then its fixed head: 1 token,
    // 2 amount, 3 intentAmountRange.min, 4 .max, 5-7 offsets of the dynamic fields, 8 delegate, 9 intentGuardian, 10 retainOnEmpty. The head is
    // checked here without an ABI decoder; the server decodes the whole struct (payment method, gating service, currency). The payee is
    // Peer's own registration of the handle, which the order view shows before any buyer pays.
    if (argWord(c.data, 0) !== 32n || argWord(c.data, 1) !== BigInt(BASE_USDC)) throw new BaseSendError('bad_tx', 'This deposit is not in USDC. Nothing was signed.')
    if (argWord(c.data, 2) !== expect.amountUsdc || argWord(c.data, 4) !== expect.amountUsdc) throw new BaseSendError('bad_tx', 'This deposit is not for this order\'s amount. Nothing was signed.')
    if (argWord(c.data, 8) !== 0n) throw new BaseSendError('bad_tx', 'This deposit names a delegate who could change it. Nothing was signed.')
    if (argWord(c.data, 9) !== BigInt(PEER_INTENT_GUARDIAN)) throw new BaseSendError('bad_tx', 'This deposit\'s guardian is not Peer\'s. Nothing was signed.')
    if (argWord(c.data, 10) !== 0n) throw new BaseSendError('bad_tx', 'This deposit would stay open after it is paid out. Nothing was signed.')
    return txs
  }
  const id = peerDepositNumber(expect.depositId)
  if (id === null) throw new BaseSendError('bad_tx', 'This is not a Peer deposit id. Nothing was signed.')
  const last = txs[txs.length - 1]
  if (!isCall(last, PEER_ESCROW, PEER_SELECTOR.withdrawDeposit) || argWord(last.data, 0) !== id) throw new BaseSendError('bad_tx', 'This is not the withdraw of your order. Nothing was signed.')
  const first = txs[0]
  if (txs.length === 2 && (!isCall(first, PEER_ESCROW, PEER_SELECTOR.pruneExpiredIntents) || argWord(first.data, 0) !== id)) throw new BaseSendError('bad_tx', 'This is not the withdraw of your order. Nothing was signed.')
  return txs
}

/**
 * Signs and sends the checked calls in order from the creator's Base key, waiting for each receipt. Returns the last transaction hash.
 * A reverted receipt stops the sequence: Base refunded nothing but gas. `onSent` gets each hash the moment it is sent, before its
 * receipt, so the page can save the deposit's hash even if the tab closes while Base confirms it.
 */
export async function sendBaseTxs(privateKey: Uint8Array, txs: BaseTx[], expect: BaseExpect, rpcUrl: string, onSent?: (hash: string, index: number) => void): Promise<string> {
  checkBaseTxs(txs, expect)
  if (privateKey.length !== 32) throw new BaseSendError('no_key', 'No Base key in this tab')
  const [{ createWalletClient, createPublicClient, http }, { privateKeyToAccount }, { base }] = await Promise.all([import('viem'), import('viem/accounts'), import('viem/chains')])
  const hex = ('0x' + [...privateKey].map((b) => b.toString(16).padStart(2, '0')).join('')) as `0x${string}`
  const account = privateKeyToAccount(hex)
  const transport = http(rpcUrl)
  const walletClient = createWalletClient({ account, chain: base, transport })
  const publicClient = createPublicClient({ chain: base, transport })
  let last = ''
  for (const t of txs) {
    const hash = await walletClient.sendTransaction({ to: t.to as `0x${string}`, data: t.data as `0x${string}`, value: 0n })
    onSent?.(hash, txs.indexOf(t))
    const receipt = await publicClient.waitForTransactionReceipt({ hash })
    if (receipt.status !== 'success') throw new BaseSendError('reverted', `Base rejected the transaction (${hash.slice(0, 10)}…). Nothing was deposited; only gas was spent.`)
    last = hash
  }
  return last
}
