// A Connection that confirms by polling getSignatureStatuses instead of opening a websocket. The practice panel reaches its devnet
// node through an HTTP-only proxy (engine/scripts/pmamm-gas-relay.ts /rpc) so the node's key never reaches the browser.
import { Connection, type Commitment, type RpcResponseAndContext, type SignatureResult } from '@solana/web3.js'

const RANK: Record<string, number> = { processed: 0, confirmed: 1, finalized: 2 }

export class PollingConnection extends Connection {
  pollMs = 1200
  timeoutMs = 60_000
  // Same call shape as the base class; returns when the signature reaches `commitment` (default confirmed), throws on timeout.
  // @ts-ignore the base signature is overloaded (an older @solana/web3.js flags the override, a newer one does not); this keeps only the two forms Anchor and our code use
  async confirmTransaction(strategy: string | { signature: string }, commitment?: Commitment): Promise<RpcResponseAndContext<SignatureResult>> {
    const signature = typeof strategy === 'string' ? strategy : strategy.signature
    const want = RANK[commitment ?? 'confirmed'] ?? 1
    const end = Date.now() + this.timeoutMs
    while (Date.now() < end) {
      const { context, value } = await this.getSignatureStatuses([signature])
      const s = value[0]
      if (s?.err) return { context, value: { err: s.err } }
      if (s && RANK[s.confirmationStatus ?? 'processed']! >= want) return { context, value: { err: null } }
      await new Promise((r) => setTimeout(r, this.pollMs))
    }
    throw new Error(`Transaction ${signature} was not confirmed in ${Math.round(this.timeoutMs / 1000)} seconds. It may still land; check Solscan.`)
  }
}
