// "Sell and send to my Zcash address": the holder's Solana ZEC goes to a Zcash address through 1Click. The pad only asks for the quote and builds the
// transfer the holder signs; the deposit address is 1Click's, the recipient is the Zcash address the holder named, the pad never holds the money.
// Dry quote 2026-11-06: 148875 in -> 116875 out, flat withdraw fee 32000, ~135 s, bridge minimum 133334, a u1 recipient is accepted.
import { ZEC_MINT_MAINNET } from "../config";
import { NEAR_ZEC_NATIVE_ASSET, ONE_CLICK_QUOTE_SIGNER, isSolanaAddress, verifyQuoteSignature, type QuoteRequestBody, type QuoteResponse, type StatusResponse } from "./near1click-api";
import { ONRAMP_SLIPPAGE_BPS, ONRAMP_STATE, solanaZecAsset, type OnrampState } from "./onramp";

/** Above the bridge's own floor (133334) so a quote is never refused for size; the page recommends more because the fee is flat. */
export const OFFRAMP_MIN_ZATS = 150_000n;
export const OFFRAMP_MAX_ZATS = 1_000_000_000n; // 10 ZEC
export const OFFRAMP_RECOMMENDED_ZATS = 1_000_000n;
export const OFFRAMP_SLIPPAGE_BPS = ONRAMP_SLIPPAGE_BPS;
/** How long 1Click holds the deposit address; the holder signs within this. */
export const OFFRAMP_QUOTE_VALIDITY_MS = 15 * 60_000;
/** The flat fee 1Click takes to send native ZEC out. */
export const OFFRAMP_WITHDRAW_FEE_ZATS = 32_000n;
/** A quote that loses more than the flat fee plus slippage by this much is refused as not what was probed. */
export const OFFRAMP_EXTRA_LOSS_ZATS = 20_000n;

/** A Zcash unified address, by shape (bech32m, lowercase); 1Click checks the rest. A shielded address is the point of this route. */
/** A transparent mainnet address (t1 or t3). Accepted only where the caller says so out loud: it breaks the creator's privacy, so it never slips in as a pasted-wrong address. */
export const isTransparentRecipient = (v: unknown): v is string => typeof v === "string" && /^t[13][1-9A-HJ-NP-Za-km-z]{33}$/.test(v);
export const isUnifiedZcashAddress = (v: unknown): v is string => typeof v === "string" && /^u1[02-9ac-hj-np-z]{60,400}$/.test(v);

export function buildOfframpQuoteRequest(p: { amountZats: bigint; recipient: string; refundTo: string; deadlineMs: number; confidential?: boolean }): QuoteRequestBody {
  return {
    ...(p.confidential ? { confidentiality: "advanced" as const } : {}),
    dry: false,
    swapType: "EXACT_INPUT",
    slippageTolerance: OFFRAMP_SLIPPAGE_BPS,
    originAsset: solanaZecAsset(),
    depositType: "ORIGIN_CHAIN",
    destinationAsset: NEAR_ZEC_NATIVE_ASSET,
    amount: p.amountZats.toString(),
    refundTo: p.refundTo,
    refundType: "ORIGIN_CHAIN",
    recipient: p.recipient,
    recipientType: "DESTINATION_CHAIN",
    deadline: new Date(Math.floor(p.deadlineMs / 1000) * 1000).toISOString(),
  };
}

const big = (v: unknown): bigint | null => (typeof v === "string" && /^[0-9]{1,30}$/.test(v) ? BigInt(v) : null);

/** Everything the page may trust about a quote before the holder is asked to sign a transfer to its address. Empty list = fine. */
export function offrampQuoteProblems(
  resp: QuoteResponse,
  want: { amountZats: bigint; recipient: string; wallet: string; confidential?: boolean },
  signer: string = ONE_CLICK_QUOTE_SIGNER,
  now: number = Date.now(),
): string[] {
  const problems: string[] = [];
  const q = resp.quote;
  const r = resp.quoteRequest;
  if (!verifyQuoteSignature(resp, signer)) problems.push("the quote signature does not verify against 1Click's signing key");
  const echoed: [string, unknown, unknown][] = [
    ["dry", r.dry, false], ["swapType", r.swapType, "EXACT_INPUT"], ["originAsset", r.originAsset, solanaZecAsset()],
    ["destinationAsset", r.destinationAsset, NEAR_ZEC_NATIVE_ASSET], ["recipient", r.recipient, want.recipient], ["recipientType", r.recipientType, "DESTINATION_CHAIN"],
    ["refundTo", r.refundTo, want.wallet], ["refundType", r.refundType, "ORIGIN_CHAIN"], ["amount", r.amount, want.amountZats.toString()],
    ["slippageTolerance", r.slippageTolerance, OFFRAMP_SLIPPAGE_BPS], ["depositType", r.depositType, "ORIGIN_CHAIN"],
  ];
  if (want.confidential) echoed.push(["confidentiality", (r as { confidentiality?: unknown }).confidentiality, "advanced"]);
  for (const [name, got, expected] of echoed) if (got !== expected) problems.push(`quoteRequest.${name} is ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
  const amountIn = big(q.amountIn), out = big(q.amountOut), minOut = big(q.minAmountOut);
  if (amountIn !== want.amountZats) problems.push(`quote.amountIn is ${q.amountIn}, expected exactly ${want.amountZats}`);
  if (out === null || minOut === null || out === 0n || minOut > out) problems.push(`quote amountOut/minAmountOut are missing or inconsistent (${q.amountOut}/${q.minAmountOut})`);
  else {
    const floor = want.amountZats - (want.amountZats * BigInt(OFFRAMP_SLIPPAGE_BPS)) / 10_000n - OFFRAMP_WITHDRAW_FEE_ZATS - OFFRAMP_EXTRA_LOSS_ZATS;
    if (minOut < floor) problems.push(`quote.minAmountOut ${q.minAmountOut} is below the least accepted ${floor}`);
  }
  const dep = q.depositAddress;
  if (typeof dep !== "string" || !isSolanaAddress(dep)) problems.push("quote.depositAddress is missing or not a Solana address");
  else if (dep === want.wallet) problems.push("quote.depositAddress is the holder's own wallet");
  if (q.depositMemo) problems.push("quote.depositMemo is set; a Solana token deposit has no memo");
  const deadline = Date.parse(q.deadline ?? "");
  if (!Number.isFinite(deadline) || deadline <= now) problems.push("quote.deadline is missing or already past");
  return problems;
}

export interface OfframpQuoteView {
  depositAddress: string;
  /** The holder sends exactly this many zats of Solana ZEC. */
  amountInZats: string;
  expectedOutZats: string;
  minOutZats: string;
  /** In minus expected out: what the bridge keeps. */
  feeZats: string;
  mint: string;
  deadline: string;
  timeEstimateSeconds: number | null;
  private: boolean;
}

export function offrampQuoteView(resp: QuoteResponse, confidential = false): OfframpQuoteView {
  const q = resp.quote;
  return {
    depositAddress: q.depositAddress!,
    amountInZats: q.amountIn,
    expectedOutZats: q.amountOut,
    minOutZats: q.minAmountOut,
    feeZats: (BigInt(q.amountIn) - BigInt(q.amountOut)).toString(),
    mint: ZEC_MINT_MAINNET.toBase58(),
    deadline: new Date(Math.min(Date.parse(q.deadline!), Date.parse(resp.quoteRequest.deadline))).toISOString(),
    timeEstimateSeconds: typeof q.timeEstimate === "number" ? q.timeEstimate : null,
    private: confidential,
  };
}

export interface OfframpStatusView {
  state: OnrampState;
  /** Native ZEC sent to the Zcash address, in zats, once done. */
  sentZats: string | null;
  /** Solana ZEC returned to the wallet, in zats, when refunded. */
  refundedZats: string | null;
  /** The Zcash transaction that delivered the ZEC, once done (64 hex characters). */
  zcashTx: string | null;
}

/** On the private route the Zcash txid and amount are left out: the deposit address is public on Solana once the transfer lands, so anyone could ask for them and link the wallet to the Zcash transaction. The owner finds both in their own Zcash wallet. */
export function offrampStatusView(s: StatusResponse | "unknown", hideDelivery = false): OfframpStatusView {
  if (s === "unknown") return { state: "waiting", sentZats: null, refundedZats: null, zcashTx: null };
  const d = s.swapDetails;
  const digits = (v: string | undefined): string | null => (v !== undefined && /^[0-9]{1,30}$/.test(v) ? v : null);
  const tx = d?.destinationChainTxHashes?.[0]?.hash;
  const state = ONRAMP_STATE[s.status];
  return {
    state,
    sentZats: state === "done" && !hideDelivery ? digits(d?.amountOut) : null,
    refundedZats: state === "refunded" ? digits(d?.refundedAmount) : null,
    zcashTx: state === "done" && !hideDelivery && typeof tx === "string" && /^[0-9a-f]{64}$/i.test(tx) ? tx.toLowerCase() : null,
  };
}
