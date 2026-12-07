import { expect, test } from 'bun:test'
import { PollingConnection } from './polling'

const make = (statuses: Array<{ confirmationStatus?: string; err?: unknown } | null>, timeoutMs = 5000) => {
  const c = new PollingConnection('http://127.0.0.1:1')
  c.pollMs = 1; c.timeoutMs = timeoutMs
  let i = 0
  ;(c as any).getSignatureStatuses = async () => ({ context: { slot: 1 }, value: [statuses[Math.min(i++, statuses.length - 1)]] })
  return c
}

test('waits through not-found and processed, resolves at confirmed', async () => {
  const r = await make([null, { confirmationStatus: 'processed' }, { confirmationStatus: 'confirmed' }]).confirmTransaction('sig')
  expect(r.value.err).toBeNull()
})
test('a failed transaction comes back as an error value, not a hang', async () => {
  const r = await make([{ confirmationStatus: 'confirmed', err: { InstructionError: [0, 'Custom'] } }]).confirmTransaction({ signature: 'sig' })
  expect(r.value.err).not.toBeNull()
})
test('finalized is required when asked for', async () => {
  await expect(make([{ confirmationStatus: 'confirmed' }], 80).confirmTransaction('sig', 'finalized')).rejects.toThrow(/not confirmed/)
})
test('a signature that never shows up times out with a clear message', async () => {
  await expect(make([null], 80).confirmTransaction('sig')).rejects.toThrow(/not confirmed in/)
})
