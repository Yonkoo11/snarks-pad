import { describe, expect, test } from 'bun:test'
import { checkBaseTxs, BaseSendError, BASE_USDC, PEER_ESCROW, type BaseExpect, type BaseTx } from './baseSend'

// Real-shaped calldata, as Peer's prepare() returned on production (2026-11-12): approve(escrow, amount) on Base USDC with the SDK's
// attribution suffix, then createDeposit(tuple) on the escrow. Withdraw: withdrawDeposit(id), at most after pruneExpiredIntents(id).
const word = (v: bigint | string) => BigInt(v).toString(16).padStart(64, '0')
const AMOUNT = 9_580_167n
const approveData = (amount: bigint, spender = PEER_ESCROW) => '0x095ea7b3' + word(spender) + word(amount) + 'abcd'
const approve: BaseTx = { to: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', data: approveData(AMOUNT), value: '0', chainId: 8453 }
// createDeposit(CreateDepositParams): the struct's offset, then token, amount, intentAmountRange min and max, then the dynamic tail
const depositData = (amount: bigint, token: string = BASE_USDC, offset = 32n) => '0x1abcbe63' + word(offset) + word(token) + word(amount) + word(1n) + word(amount) + 'ab'.repeat(200)
const deposit: BaseTx = { to: '0x777777779d229cdF3110e9de47943791c26300Ef', data: depositData(AMOUNT), value: '0', chainId: 8453 }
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
  test('decodes the deposit struct: token must be Base USDC, amount exactly this order', () => {
    refuses([approve, { ...deposit, data: depositData(AMOUNT + 1n) }], order, 'deposit of more than approved')
    refuses([approve, { ...deposit, data: depositData(AMOUNT - 1n) }], order, 'deposit of less than the order')
    refuses([approve, { ...deposit, data: depositData(AMOUNT, '0x' + '4'.repeat(40)) }], order, 'another token')
    refuses([approve, { ...deposit, data: depositData(AMOUNT, BASE_USDC, 64n) }], order, 'another layout')
    refuses([approve, { ...deposit, data: '0x1abcbe63' + word(32n) + word(BASE_USDC) }], order, 'truncated deposit')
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
