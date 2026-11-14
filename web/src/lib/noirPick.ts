// The Noir row of the Connect-wallet menu. The creator key is rebuilt from Noir plus a passphrase (noirKey.ts), and a mistyped passphrase
// gives a different, valid-looking key: connecting it would show an empty wallet and the person would think their fees are gone. So a
// rebuilt key is connected at once only when the pad knows it (it launched a coin here); otherwise its address is handed back, and it
// connects only once the person has matched that address against their recovery file (`confirmed`).
import bs58 from 'bs58'
import type nacl from 'tweetnacl'
import { deriveNoirKey } from './noirKey'

export type NoirPick = { connect: nacl.SignKeyPair; address: string } | { confirm: string }

export async function pickNoir(
  passphrase: string,
  confirmed: string | undefined,
  launchedHere: (address: string) => Promise<number>,
  derive: (passphrase: string) => Promise<nacl.SignKeyPair> = deriveNoirKey,
): Promise<NoirPick> {
  const kp = await derive(passphrase)
  const address = bs58.encode(kp.publicKey)
  if (confirmed === address) return { connect: kp, address }
  const n = await launchedHere(address).catch(() => 0) // a failed read is "unknown", never a connect
  return n > 0 ? { connect: kp, address } : { confirm: address }
}
