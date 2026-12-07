import { describe, expect, test } from 'bun:test'
import { checkBaseTxs, BaseSendError, BASE_USDC, PEER_ESCROW, PEER_INTENT_GUARDIAN, type BaseExpect, type BaseTx } from './baseSend'

// Real-shaped calldata, as Peer's prepare() returns on production: approve(escrow, amount) on Base USDC with the SDK's attribution suffix,
// then EscrowV2.createDeposit(tuple) on the escrow (selector 0xab3532c8 since the SDK moved to V2; the V1 one was 0x1abcbe63).
// Withdraw: withdrawDeposit(id), at most after pruneExpiredIntents(id).
const word = (v: bigint | string) => BigInt(v).toString(16).padStart(64, '0')
const AMOUNT = 9_580_167n
const approveData = (amount: bigint, spender = PEER_ESCROW) => '0x095ea7b3' + word(spender) + word(amount) + 'abcd'
const approve: BaseTx = { to: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', data: approveData(AMOUNT), value: '0', chainId: 8453 }
// createDeposit(CreateDepositParams) head: the struct's offset, token, amount, intentAmountRange min and max, three tail offsets, delegate,
// intentGuardian, retainOnEmpty, then the dynamic tail (payment methods, gating service, currencies: checked by the server, not here).
type Head = { token?: string; offset?: bigint; min?: bigint; max?: bigint; delegate?: string; guardian?: string; retain?: bigint; selector?: string }
const depositData = (amount: bigint, h: Head = {}) =>
  (h.selector ?? '0xab3532c8') + word(h.offset ?? 32n) + word(h.token ?? BASE_USDC) + word(amount) + word(h.min ?? 1_000_000n) + word(h.max ?? amount) +
  word(0x140n) + word(0x180n) + word(0x240n) + word(h.delegate ?? 0n) + word(h.guardian ?? PEER_INTENT_GUARDIAN) + word(h.retain ?? 0n) + 'ab'.repeat(200)
const deposit: BaseTx = { to: '0x777777779d229cdF3110e9de47943791c26300Ef', data: depositData(AMOUNT), value: '0', chainId: 8453 }
// The order for 9,580,167 units encoded with Peer's own EscrowV2 ABI (engine/test/peer-order.ts realOrder via viem, 2026-11-15): the server's
// pinned fields, a 0x5b.. payee hash, Chainlink adapter 0xfc81…39ef, maxStaleness 86400.
const REAL_DEPOSIT = '0xab3532c80000000000000000000000000000000000000000000000000000000000000020000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda029130000000000000000000000000000000000000000000000000000000000922e8700000000000000000000000000000000000000000000000000000000000f42400000000000000000000000000000000000000000000000000000000000922e87000000000000000000000000000000000000000000000000000000000000014000000000000000000000000000000000000000000000000000000000000001800000000000000000000000000000000000000000000000000000000000000240000000000000000000000000000000000000000000000000000000000000000000000000000000000000000083671606454fa72ba1e2831e18c5090d2562941400000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001790dd0cc68b6e7f474649a6c0a5463a964be9d2589e2076b6dc99f5701543f5100000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000020000000000000000000000000396d31055db28c0c6f36e8b36f18fe7227248a975b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000020c4ae21aac0c6549d71dd96035b7e0bdb6c79ebdba8891b666115bc976d16a29e00000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000060000000000000000000000000fc81d1b5841e697973af3072fc8e03af76cb39ef0000000000000000000000000000000000000000000000000000000000000080000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000151800000000000000000000000000000000000000000000000000000000000000000'
const withdraw = (id: bigint): BaseTx => ({ to: PEER_ESCROW, data: '0x33289a46' + word(id), value: '0', chainId: 8453 })
const prune = (id: bigint): BaseTx => ({ to: PEER_ESCROW, data: '0x3abb7c06' + word(id), value: '0', chainId: 8453 })
const order: BaseExpect = { kind: 'order', amountUsdc: AMOUNT }
const wd: BaseExpect = { kind: 'withdraw', depositId: '42' }

const refuses = (txs: unknown, expect_: BaseExpect, why: string) => {
  let err: unknown
  try { checkBaseTxs(txs as BaseTx[], expect_) } catch (e) { err = e }
  expect(err, why).toBeInstanceOf(BaseSendError)
  expect((err as BaseSendError).code, why).toBe('bad_tx')
}

describe('checkBaseTxs: order', () => {
  test('the documented approve + deposit pair passes, in either case', () => {
    expect(checkBaseTxs([approve, deposit], order)).toHaveLength(2)
    expect(checkBaseTxs([{ ...approve, to: BASE_USDC.toUpperCase().replace('0X', '0x'), data: approve.data.toUpperCase().replace('0X', '0x') }, deposit], order)).toHaveLength(2)
    expect(checkBaseTxs([{ ...approve, data: approveData(AMOUNT) }, deposit], { kind: 'order', amountUsdc: AMOUNT })).toHaveLength(2)
  })
  test('refuses another chain, attached ETH, another contract, wrong count, malformed data', () => {
    refuses([approve, { ...deposit, chainId: 1 }], order, 'mainnet')
    refuses([approve, { ...deposit, chainId: 84532 }], order, 'base sepolia')
    refuses([approve, { ...deposit, value: '1' }], order, 'eth attached')
    refuses([approve, { ...deposit, value: 0 }], order, 'value not a string')
    refuses([approve, { ...deposit, to: '0x' + '1'.repeat(40) }], order, 'unknown contract')
    refuses([approve, { ...deposit, to: 42 }], order, 'to not a string')
    refuses([approve, deposit, deposit], order, 'three')
    refuses([approve], order, 'lone approve')
    refuses([deposit], order, 'lone deposit')
    refuses([deposit, approve], order, 'swapped')
    refuses([], order, 'none')
    refuses('nope', order, 'not an array')
    refuses([approve, { ...deposit, data: '0x' }], order, 'no selector')
    refuses([approve, { ...deposit, data: 'deadbeef00' }], order, 'no 0x')
    refuses([approve, { ...deposit, data: '0xzz00000000' }], order, 'non-hex')
  })
  test('decodes the approve: spender must be the escrow, amount exactly this order, selector approve', () => {
    refuses([{ ...approve, data: approveData(AMOUNT, '0x' + '3'.repeat(40)) }, deposit], order, 'another spender')
    refuses([{ ...approve, data: approveData(AMOUNT + 1n) }, deposit], order, 'more than the order')
    refuses([{ ...approve, data: approveData(AMOUNT - 1n) }, deposit], order, 'less than the order')
    refuses([{ ...approve, data: approveData(0n) }, deposit], { kind: 'order', amountUsdc: 0n }, 'zero order')
    refuses([{ ...approve, data: '0xa9059cbb' + word(PEER_ESCROW) + word(AMOUNT) }, deposit], order, 'transfer')
    refuses([{ ...approve, data: '0x23b872dd' + word(PEER_ESCROW) + word(PEER_ESCROW) + word(AMOUNT) }, deposit], order, 'transferFrom')
    refuses([{ ...approve, data: '0x39509351' + word(PEER_ESCROW) + word(AMOUNT) }, deposit], order, 'increaseAllowance')
    refuses([{ ...approve, data: '0x095ea7b3' + word(PEER_ESCROW) }, deposit], order, 'truncated approve')
    refuses([{ ...approve, to: PEER_ESCROW }, deposit], order, 'approve on the escrow')
    refuses([approve, { ...deposit, data: '0x33289a46' + word(1n) }], order, 'withdraw where createDeposit should be')
    refuses([approve, { ...deposit, to: BASE_USDC }], order, 'createDeposit on USDC')
  })
  test('the order encoded with the SDK ABI itself passes, and its head is the one these tests build', () => {
    expect(REAL_DEPOSIT.slice(0, 10 + 11 * 64)).toBe(depositData(AMOUNT).slice(0, 10 + 11 * 64))
    expect(checkBaseTxs([approve, { ...deposit, data: REAL_DEPOSIT }], order)).toHaveLength(2)
    expect(checkBaseTxs([{ ...approve, data: approveData(150_000n) }, { ...deposit, data: depositData(150_000n, { min: 150_000n }) }], { kind: 'order', amountUsdc: 150_000n })).toHaveLength(2)
  })
  test('decodes the deposit head: USDC, exactly this amount and range max, no delegate, Peer\'s guardian, not kept open', () => {
    refuses([approve, { ...deposit, data: depositData(AMOUNT + 1n) }], order, 'deposit of more than approved')
    refuses([approve, { ...deposit, data: depositData(AMOUNT - 1n) }], order, 'deposit of less than the order')
    refuses([approve, { ...deposit, data: depositData(AMOUNT, { max: AMOUNT + 1n }) }], order, 'range max above the amount')
    refuses([approve, { ...deposit, data: depositData(AMOUNT, { token: '0x' + '4'.repeat(40) }) }], order, 'another token')
    refuses([approve, { ...deposit, data: depositData(AMOUNT, { offset: 64n }) }], order, 'another layout')
    refuses([approve, { ...deposit, data: depositData(AMOUNT, { delegate: '0x' + '4'.repeat(40) }) }], order, 'a delegate')
    refuses([approve, { ...deposit, data: depositData(AMOUNT, { guardian: '0x' + '4'.repeat(40) }) }], order, 'another guardian')
    refuses([approve, { ...deposit, data: depositData(AMOUNT, { guardian: '0x' + '0'.repeat(40) }) }], order, 'no guardian')
    refuses([approve, { ...deposit, data: depositData(AMOUNT, { retain: 1n }) }], order, 'kept open after payout')
    refuses([approve, { ...deposit, data: depositData(AMOUNT, { selector: '0x1abcbe63' }) }], order, 'the V1 selector')
    refuses([approve, { ...deposit, data: '0xab3532c8' + word(32n) + word(BASE_USDC) }], order, 'truncated deposit')
    refuses([approve, { ...deposit, data: depositData(AMOUNT).slice(0, 10 + 9 * 64) }], order, 'head cut before the guardian')
  })
})

describe('checkBaseTxs: withdraw', () => {
  test('withdrawDeposit of this deposit, alone or after a prune of the same, passes; a composite id must name the escrow', () => {
    expect(checkBaseTxs([withdraw(42n)], wd)).toHaveLength(1)
    expect(checkBaseTxs([prune(42n), withdraw(42n)], wd)).toHaveLength(2)
    expect(checkBaseTxs([withdraw(42n)], { kind: 'withdraw', depositId: `${PEER_ESCROW}_42` })).toHaveLength(1)
    expect(checkBaseTxs([withdraw(42n)], { kind: 'withdraw', depositId: `${PEER_ESCROW.toUpperCase().replace('0X', '0x')}_42` })).toHaveLength(1)
  })
  test('refuses another deposit, another order, a prune of another deposit, anything else', () => {
    refuses([withdraw(43n)], wd, 'another deposit')
    refuses([prune(43n), withdraw(42n)], wd, 'prune of another')
    refuses([withdraw(42n), prune(42n)], wd, 'prune after')
    refuses([approve, withdraw(42n)], wd, 'approve first')
    refuses([withdraw(42n), withdraw(42n)], wd, 'two withdraws')
    refuses([{ ...withdraw(42n), to: BASE_USDC }], wd, 'on usdc')
    refuses([{ ...withdraw(42n), data: '0x33289a46' }], wd, 'no id')
    refuses([prune(42n)], wd, 'prune alone')
    refuses([withdraw(42n)], { kind: 'withdraw', depositId: '0x' + '3'.repeat(40) + '_42' }, 'another escrow')
    refuses([withdraw(42n)], { kind: 'withdraw', depositId: 'forty-two' }, 'not a number')
    refuses([withdraw(42n)], { kind: 'withdraw', depositId: '' }, 'empty')
    refuses([], wd, 'none')
  })
})
