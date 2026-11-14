// "Claim creator fees to X Money": the creator's claimed Solana ZEC goes through 1Click to USDC on Base (their own Base address, rebuilt from their
// Noir passphrase), plus a small ETH leg for Base gas when the address has none. From there the creator places a Peer cash order (peer.xyz) naming
// their X handle; a buyer pays dollars into X Money and takes the USDC. The pad quotes, checks and builds the one Solana transaction the creator
// signs; it holds no ZEC, no USDC, no ETH and no key. X Money pays US residents only and nothing here can check that; the page says so.
// Dry quotes 2026-11-11: 0.01 ZEC -> 9.580167 USDC on Base; 0.0005 ZEC -> 0.000233 ETH on Base. Peer xmoney: USD, min 0.01 USDC, oracle pricing.
import { ONE_CLICK_QUOTE_SIGNER, isSolanaAddress, verifyQuoteSignature, type QuoteRequestBody, type QuoteResponse, type StatusResponse } from "./near1click-api";
import { ONRAMP_SLIPPAGE_BPS, ONRAMP_STATE, solanaZecAsset, type OnrampState } from "./onramp";
import { BASE_USDC } from "./baseRpc";

/** 1Click's asset ids on Base: USDC (the Peer order's token) and native ETH (gas for the two Base transactions). */
export const BASE_USDC_ASSET = `nep141:base-${BASE_USDC}.omft.near`;
export const BASE_ETH_ASSET = "nep141:base.omft.near";

/** The USDC leg never goes below the bridge floor (same as the Zcash route). */
export const XMONEY_MIN_ZATS = 150_000n;
export const XMONEY_MAX_ZATS = 1_000_000_000n; // 10 ZEC
/** ZEC turned into Base ETH when the address holds too little for approve + createDeposit (about 0.0005 ZEC; two Base transactions cost cents). */
export const XMONEY_GAS_ZATS = 50_000n;
export const XMONEY_SLIPPAGE_BPS = ONRAMP_SLIPPAGE_BPS;
export const XMONEY_QUOTE_VALIDITY_MS = 15 * 60_000;

export type XmoneyLeg = "usdc" | "eth";
export const xmoneyDestinationAsset = (leg: XmoneyLeg): string => (leg === "usdc" ? BASE_USDC_ASSET : BASE_ETH_ASSET);
/** Decimals of what the leg delivers on Base. */
export const xmoneyLegDecimals = (leg: XmoneyLeg): number => (leg === "usdc" ? 6 : 18);

/** An X handle: 1 to 15 letters, digits or underscores, with or without the leading @. Peer's curator checks the account exists; X Money enrollment is not checkable. */
export const normalizeXHandle = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const h = v.trim().replace(/^@/, "");
  return /^[A-Za-z0-9_]{1,15}$/.test(h) ? h : null;
};

export function buildXmoneyQuoteRequest(p: { amountZats: bigint; recipient: string; refundTo: string; deadlineMs: number; leg: XmoneyLeg }): QuoteRequestBody {
  return {
    dry: false,
    swapType: "EXACT_INPUT",
    slippageTolerance: XMONEY_SLIPPAGE_BPS,
    originAsset: solanaZecAsset(),
    depositType: "ORIGIN_CHAIN",
    destinationAsset: xmoneyDestinationAsset(p.leg),
    amount: p.amountZats.toString(),
    refundTo: p.refundTo,
    refundType: "ORIGIN_CHAIN",
    recipient: p.recipient,
    recipientType: "DESTINATION_CHAIN",
    deadline: new Date(Math.floor(p.deadlineMs / 1000) * 1000).toISOString(),
  };
}

const big = (v: unknown): bigint | null => (typeof v === "string" && /^[0-9]{1,30}$/.test(v) ? BigInt(v) : null);

/** Everything the page may trust about a leg's quote before the creator signs the claim that pays its deposit address. Empty list = fine. */
export function xmoneyQuoteProblems(
  resp: QuoteResponse,
  want: { amountZats: bigint; recipient: string; wallet: string; leg: XmoneyLeg },
  signer: string = ONE_CLICK_QUOTE_SIGNER,
  now: number = Date.now(),
): string[] {
  const problems: string[] = [];
  const q = resp.quote;
  const r = resp.quoteRequest;
  if (!verifyQuoteSignature(resp, signer)) problems.push("the quote signature does not verify against 1Click's signing key");
  const echoed: [string, unknown, unknown][] = [
    ["dry", r.dry, false], ["swapType", r.swapType, "EXACT_INPUT"], ["originAsset", r.originAsset, solanaZecAsset()],
    ["destinationAsset", r.destinationAsset, xmoneyDestinationAsset(want.leg)], ["recipient", r.recipient, want.recipient], ["recipientType", r.recipientType, "DESTINATION_CHAIN"],
    ["refundTo", r.refundTo, want.wallet], ["refundType", r.refundType, "ORIGIN_CHAIN"], ["amount", r.amount, want.amountZats.toString()],
    ["slippageTolerance", r.slippageTolerance, XMONEY_SLIPPAGE_BPS], ["depositType", r.depositType, "ORIGIN_CHAIN"],
  ];
  for (const [name, got, expected] of echoed) if (got !== expected) problems.push(`quoteRequest.${name} is ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
  const amountIn = big(q.amountIn), out = big(q.amountOut), minOut = big(q.minAmountOut);
  if (amountIn !== want.amountZats) problems.push(`quote.amountIn is ${q.amountIn}, expected exactly ${want.amountZats}`);
  // Out is USDC or ETH units, so there is no zats floor; the USD figures 1Click attaches must agree with each other instead (a leg that loses more than half is not the probed route).
  if (out === null || minOut === null || out === 0n || minOut === 0n || minOut > out) problems.push(`quote amountOut/minAmountOut are missing or inconsistent (${q.amountOut}/${q.minAmountOut})`);
  const inUsd = Number(q.amountInUsd), outUsd = Number(q.amountOutUsd);
  if (!(inUsd > 0) || !(outUsd > 0)) problems.push(`quote.amountInUsd/amountOutUsd are missing (${q.amountInUsd}/${q.amountOutUsd})`);
  else if (outUsd < inUsd / 2) problems.push(`quote delivers ${q.amountOutUsd} USD for ${q.amountInUsd} USD in, more than half lost`);
  const dep = q.depositAddress;
  if (typeof dep !== "string" || !isSolanaAddress(dep)) problems.push("quote.depositAddress is missing or not a Solana address");
  else if (dep === want.wallet) problems.push("quote.depositAddress is the creator's own wallet");
  if (q.depositMemo) problems.push("quote.depositMemo is set; a Solana token deposit has no memo");
  const deadline = Date.parse(q.deadline ?? "");
  if (!Number.isFinite(deadline) || deadline <= now) problems.push("quote.deadline is missing or already past");
  return problems;
}

export interface XmoneyLegView {
  leg: XmoneyLeg;
  depositAddress: string;
  /** Zats of Solana ZEC this leg sends. */
  amountInZats: string;
  /** Units of USDC (6 decimals) or ETH (18) expected on Base. */
  expectedOut: string;
  minOut: string;
  decimals: number;
  amountInUsd: string;
  amountOutUsd: string;
  deadline: string;
  timeEstimateSeconds: number | null;
}

export function xmoneyLegView(resp: QuoteResponse, leg: XmoneyLeg): XmoneyLegView {
  const q = resp.quote;
  return {
    leg,
    depositAddress: q.depositAddress!,
    amountInZats: q.amountIn,
    expectedOut: q.amountOut,
    minOut: q.minAmountOut,
    decimals: xmoneyLegDecimals(leg),
    amountInUsd: q.amountInUsd,
    amountOutUsd: q.amountOutUsd,
    deadline: new Date(Math.min(Date.parse(q.deadline!), Date.parse(resp.quoteRequest.deadline))).toISOString(),
    timeEstimateSeconds: typeof q.timeEstimate === "number" ? q.timeEstimate : null,
  };
}

export interface XmoneyStatusView {
  state: OnrampState;
  /** Units delivered on Base, once done. */
  deliveredOut: string | null;
  /** Solana ZEC returned to the wallet, in zats, when refunded. */
  refundedZats: string | null;
  /** The Base transaction that delivered, once done. Base is public, so nothing is hidden here. */
  baseTx: string | null;
}

export function xmoneyStatusView(s: StatusResponse | "unknown"): XmoneyStatusView {
  if (s === "unknown") return { state: "waiting", deliveredOut: null, refundedZats: null, baseTx: null };
  const d = s.swapDetails;
  const digits = (v: string | undefined): string | null => (v !== undefined && /^[0-9]{1,30}$/.test(v) ? v : null);
  const tx = d?.destinationChainTxHashes?.[0]?.hash;
  const state = ONRAMP_STATE[s.status];
  return {
    state,
    deliveredOut: state === "done" ? digits(d?.amountOut) : null,
    refundedZats: state === "refunded" ? digits(d?.refundedAmount) : null,
    baseTx: state === "done" && typeof tx === "string" && /^0x[0-9a-f]{64}$/i.test(tx) ? tx.toLowerCase() : null,
  };
}
