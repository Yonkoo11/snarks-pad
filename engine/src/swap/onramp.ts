// "Buy with ZEC": a holder sends native ZEC from a Zcash wallet and 1Click delivers Solana ZEC to the holder's own Solana wallet. The pad only
// asks for the quote and reads the status; the recipient is always the wallet the holder named, so the pad never holds the money.
// Probe 2026-10-24 (ai/learn/onramp-probe.md): bridge minimum 132000 zats, flat fee 22432 zats, 452 s, deposit address is a transparent t-address.
import { ZEC_MINT_MAINNET } from "../config";
import {
  NEAR_SOL_NATIVE_ASSET,
  NEAR_ZEC_NATIVE_ASSET,
  ONE_CLICK_QUOTE_SIGNER,
  originAssetFor,
  verifyQuoteSignature,
  type OneClickStatus,
  type QuoteRequestBody,
  type QuoteResponse,
  type StatusResponse,
} from "./near1click-api";

/** Above the bridge's own floor (132000) so a quote is never refused for size; the page recommends more (the fee is flat). */
export const ONRAMP_MIN_ZATS = 150_000n;
export const ONRAMP_MAX_ZATS = 1_000_000_000n; // 10 ZEC: the largest size probed
export const ONRAMP_SLIPPAGE_BPS = 100;
/** How long 1Click holds the deposit address before it refunds. */
export const ONRAMP_QUOTE_VALIDITY_MS = 60 * 60_000;
/** A quote that loses more than the flat fee (22432) plus slippage by this much is refused as not what the probe saw. */
export const ONRAMP_EXTRA_LOSS_ZATS = 100_000n;

export const solanaZecAsset = (): string => originAssetFor(ZEC_MINT_MAINNET.toBase58());

/**
 * What the ZEC buys on Solana. "zec" is Solana ZEC into the holder's wallet (the default). "sol" is native SOL into a wallet that
 * needs rent and fees, such as a fresh launch key the browser holds; the request shape is the same, only the destination asset differs.
 */
export type OnrampAsset = "zec" | "sol";
export const ONRAMP_ASSETS: readonly OnrampAsset[] = ["zec", "sol"];
export const isOnrampAsset = (v: unknown): v is OnrampAsset => v === "zec" || v === "sol";
export const destinationAssetFor = (asset: OnrampAsset): string => (asset === "sol" ? NEAR_SOL_NATIVE_ASSET : solanaZecAsset());

/** A Zcash transparent address (t1 or t3), checked by shape; 1Click checks the rest ("refundTo is not valid"). */
export const isTransparentZcashAddress = (v: unknown): v is string => typeof v === "string" && /^t[13][1-9A-HJ-NP-Za-km-z]{33}$/.test(v);

export function buildOnrampQuoteRequest(p: { amountZats: bigint; recipient: string; refundTo: string; deadlineMs: number; confidential?: boolean; asset?: OnrampAsset }): QuoteRequestBody {
  return {
    ...(p.confidential ? { confidentiality: "advanced" as const } : {}),
    dry: false,
    swapType: "EXACT_INPUT",
    slippageTolerance: ONRAMP_SLIPPAGE_BPS,
    originAsset: NEAR_ZEC_NATIVE_ASSET,
    depositType: "ORIGIN_CHAIN",
    destinationAsset: destinationAssetFor(p.asset ?? "zec"),
    amount: p.amountZats.toString(),
    refundTo: p.refundTo,
    refundType: "ORIGIN_CHAIN",
    recipient: p.recipient,
    recipientType: "DESTINATION_CHAIN",
    deadline: new Date(Math.floor(p.deadlineMs / 1000) * 1000).toISOString(),
  };
}

export interface OnrampQuoteView {
  depositAddress: string;
  /** Send exactly this many zats. */
  amountInZats: string;
  expectedOutZats: string;
  minOutZats: string;
  /** In minus expected out: what the bridge keeps. */
  feeZats: string;
  /** Solana ZEC mint the holder receives. */
  mint: string;
  deadline: string;
  timeEstimateSeconds: number | null;
  /** True when the quote hides the origin wallet and route. */
  private: boolean;
}

/** The SOL leg of a quote: the same deposit, paid out in lamports. No fee line: the two sides are different assets, so in minus out means nothing. */
export interface OnrampSolQuoteView {
  asset: "sol";
  depositAddress: string;
  /** Send exactly this many zats. */
  amountInZats: string;
  expectedOutLamports: string;
  minOutLamports: string;
  deadline: string;
  timeEstimateSeconds: number | null;
  private: boolean;
}

const big = (v: unknown): bigint | null => (typeof v === "string" && /^[0-9]{1,30}$/.test(v) ? BigInt(v) : null);

/** Everything the page may trust about a quote before it tells a holder to send money to its address. Empty list = fine. */
export function onrampQuoteProblems(resp: QuoteResponse, want: { amountZats: bigint; recipient: string; refundTo: string; confidential?: boolean; asset?: OnrampAsset }, signer: string = ONE_CLICK_QUOTE_SIGNER, now: number = Date.now()): string[] {
  const problems: string[] = [];
  const q = resp.quote;
  const r = resp.quoteRequest;
  const asset = want.asset ?? "zec";
  if (!verifyQuoteSignature(resp, signer)) problems.push("the quote signature does not verify against 1Click's signing key");
  const echoed: [string, unknown, unknown][] = [
    ["dry", r.dry, false], ["swapType", r.swapType, "EXACT_INPUT"], ["originAsset", r.originAsset, NEAR_ZEC_NATIVE_ASSET],
    ["destinationAsset", r.destinationAsset, destinationAssetFor(asset)], ["recipient", r.recipient, want.recipient], ["recipientType", r.recipientType, "DESTINATION_CHAIN"],
    ["refundTo", r.refundTo, want.refundTo], ["refundType", r.refundType, "ORIGIN_CHAIN"], ["amount", r.amount, want.amountZats.toString()],
    ["slippageTolerance", r.slippageTolerance, ONRAMP_SLIPPAGE_BPS],
  ];
  // a private quote must come back marked private, or the holder is told something that is not true
  if (want.confidential) echoed.push(["confidentiality", (r as { confidentiality?: unknown }).confidentiality, "advanced"]);
  for (const [name, got, expected] of echoed) if (got !== expected) problems.push(`quoteRequest.${name} is ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
  const amountIn = big(q.amountIn), out = big(q.amountOut), minOut = big(q.minAmountOut);
  if (amountIn !== want.amountZats) problems.push(`quote.amountIn is ${q.amountIn}, expected exactly ${want.amountZats}`);
  if (out === null || minOut === null || out === 0n || minOut > out) problems.push(`quote amountOut/minAmountOut are missing or inconsistent (${q.amountOut}/${q.minAmountOut})`);
  else if (asset === "zec") {
    // same asset both sides, so the loss has a known ceiling; a SOL leg is priced by the market and has none the engine can pin
    const floor = want.amountZats - (want.amountZats * BigInt(ONRAMP_SLIPPAGE_BPS)) / 10_000n - ONRAMP_EXTRA_LOSS_ZATS;
    if (minOut < floor) problems.push(`quote.minAmountOut ${q.minAmountOut} is below the least accepted ${floor}`);
  }
  if (!isTransparentZcashAddress(q.depositAddress)) problems.push("quote.depositAddress is missing or not a Zcash transparent address");
  if (q.depositMemo) problems.push("quote.depositMemo is set; a native ZEC deposit has no memo");
  const deadline = Date.parse(q.deadline ?? "");
  if (!Number.isFinite(deadline) || deadline <= now) problems.push("quote.deadline is missing or already past");
  return problems;
}

export function onrampQuoteView(resp: QuoteResponse, confidential = false): OnrampQuoteView {
  const q = resp.quote;
  const inn = BigInt(q.amountIn), out = BigInt(q.amountOut);
  return {
    depositAddress: q.depositAddress!,
    amountInZats: q.amountIn,
    expectedOutZats: q.amountOut,
    minOutZats: q.minAmountOut,
    feeZats: (inn - out).toString(),
    mint: ZEC_MINT_MAINNET.toBase58(),
    // the earlier of the address's own expiry and the deadline we asked for: past the second, a deposit is refunded, not swapped
    deadline: new Date(Math.min(Date.parse(q.deadline!), Date.parse(resp.quoteRequest.deadline))).toISOString(),
    timeEstimateSeconds: typeof q.timeEstimate === "number" ? q.timeEstimate : null,
    private: confidential,
  };
}

export function onrampSolQuoteView(resp: QuoteResponse, confidential = false): OnrampSolQuoteView {
  const q = resp.quote;
  return {
    asset: "sol",
    depositAddress: q.depositAddress!,
    amountInZats: q.amountIn,
    expectedOutLamports: q.amountOut,
    minOutLamports: q.minAmountOut,
    deadline: new Date(Math.min(Date.parse(q.deadline!), Date.parse(resp.quoteRequest.deadline))).toISOString(),
    timeEstimateSeconds: typeof q.timeEstimate === "number" ? q.timeEstimate : null,
    private: confidential,
  };
}

/** What the holder sees: each 1Click state under the name the page has words for. */
export type OnrampState = "waiting" | "seen" | "short" | "processing" | "done" | "refunded" | "failed";
export const ONRAMP_STATE: Record<OneClickStatus, OnrampState> = {
  PENDING_DEPOSIT: "waiting",
  KNOWN_DEPOSIT_TX: "seen",
  INCOMPLETE_DEPOSIT: "short",
  PROCESSING: "processing",
  SUCCESS: "done",
  REFUNDED: "refunded",
  FAILED: "failed",
};

export interface OnrampStatusView {
  state: OnrampState;
  /** Solana ZEC delivered, in zats, once done. */
  receivedZats: string | null;
  /** Native ZEC sent back, in zats, when refunded. */
  refundedZats: string | null;
  /** The Solana transaction that delivered the ZEC, once done. */
  solanaTx: string | null;
  /** Done, but neither the provider nor Solana showed the amount (private rail; the wallet balance is the source of truth). */
  detailsWithheld?: true;
}

/** The SOL leg's status: the delivered amount is lamports, so it is named that way; the refund is still native ZEC in zats. */
export interface OnrampSolStatusView {
  asset: "sol";
  state: OnrampState;
  receivedLamports: string | null;
  refundedZats: string | null;
  solanaTx: string | null;
  detailsWithheld?: true;
}

export function onrampSolStatusView(v: OnrampStatusView): OnrampSolStatusView {
  const { receivedZats, ...rest } = v;
  return { asset: "sol", ...rest, receivedLamports: receivedZats };
}

export function onrampStatusView(s: StatusResponse | "unknown"): OnrampStatusView {
  if (s === "unknown") return { state: "waiting", receivedZats: null, refundedZats: null, solanaTx: null };
  const d = s.swapDetails;
  const digits = (v: string | undefined): string | null => (v !== undefined && /^[0-9]{1,30}$/.test(v) ? v : null);
  const tx = d?.destinationChainTxHashes?.[0]?.hash;
  const state = ONRAMP_STATE[s.status];
  return {
    state,
    receivedZats: state === "done" ? digits(d?.amountOut) : null,
    refundedZats: state === "refunded" ? digits(d?.refundedAmount) : null,
    solanaTx: state === "done" && typeof tx === "string" && /^[1-9A-HJ-NP-Za-km-z]{80,100}$/.test(tx) ? tx : null,
  };
}
