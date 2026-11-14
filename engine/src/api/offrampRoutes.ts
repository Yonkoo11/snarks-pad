// POST /api/offramp/quote, GET /api/offramp/status, GET /api/offramp ("Sell and send to my Zcash address", docs/API.md). The holder's Solana ZEC is sent to a
// Zcash address they name. The pad asks for a signed quote, checks it, and returns it with the unsigned transfer the holder signs; it holds nothing and signs nothing.
import { config } from "../config";
import { makeOneClickClient, isSolanaAddress, type OneClickClient } from "../swap/near1click-api";
import {
  OFFRAMP_MAX_ZATS, OFFRAMP_MIN_ZATS, OFFRAMP_QUOTE_VALIDITY_MS, OFFRAMP_RECOMMENDED_ZATS, OFFRAMP_SLIPPAGE_BPS, OFFRAMP_WITHDRAW_FEE_ZATS,
  buildOfframpQuoteRequest, isUnifiedZcashAddress, isTransparentRecipient, offrampQuoteProblems, offrampQuoteView, offrampStatusView,
} from "../swap/offramp";
import { OfframpTxError, buildOfframpTransferTx } from "../swap/offrampTx";
import { CreatorClaimError, buildClaimToDepositTx, planClaimToZcash, type CreatorClaimKind } from "../dbc/creatorClaim";
import { json, type RequestContext, isLoopback } from "./common";
import { ApiFail, amountField, isPubkey, readJsonObject, stringField } from "./validate";
import { makeWindowLimiter } from "./windowLimiter";

export const OFFRAMP_QUOTES_PER_MINUTE = 6;
export const OFFRAMP_QUOTES_PER_HOUR_PAD = 300;
export const OFFRAMP_STATUS_PER_MINUTE = 30;
const quoteLimiter = makeWindowLimiter(OFFRAMP_QUOTES_PER_MINUTE, 60_000);
const padQuoteLimiter = makeWindowLimiter(OFFRAMP_QUOTES_PER_HOUR_PAD, 3_600_000);
const statusLimiter = makeWindowLimiter(OFFRAMP_STATUS_PER_MINUTE, 60_000);

export interface OfframpDeps {
  /** Tests only: the key a quote must be signed by. Unset means 1Click's pinned key. */
  signer?: string;
  client: OneClickClient;
  /** Tests turn it on outside mainnet. */
  enabled: boolean;
  confidential?: boolean;
  now: () => number;
  buildTx: (wallet: string, depositAddress: string, amountZats: bigint) => Promise<string>;
  /** "Claim to a Zcash address": what the wallet could claim now, and the one transaction that claims it and pays the swap deposit. */
  planClaim: (mint: string, wallet: string, kind?: CreatorClaimKind) => Promise<{ kind: CreatorClaimKind; claimableZats: bigint }>;
  buildClaimTx: (mint: string, wallet: string, kind: CreatorClaimKind, depositAddress: string, amountZats: bigint) => Promise<string>;
}

const defaultDeps = (): OfframpDeps => ({
  client: config.aurora.apiKey
    ? makeOneClickClient({ baseUrl: config.aurora.baseUrl, apiKey: config.aurora.apiKey, keyInPath: true })
    : makeOneClickClient({ baseUrl: config.near1click.baseUrl, apiKey: config.near1click.apiKey }),
  enabled: config.mode === "mainnet",
  confidential: config.aurora.apiKey !== null,
  now: Date.now,
  buildTx: buildOfframpTransferTx,
  planClaim: planClaimToZcash,
  buildClaimTx: buildClaimToDepositTx,
});

export function clearOfframpLimiters(): void {
  quoteLimiter.clear();
  padQuoteLimiter.clear();
  statusLimiter.clear();
}

function limited(limiter: ReturnType<typeof makeWindowLimiter>, ctx: RequestContext): void {
  if (ctx.ip === null || isLoopback(ctx.ip)) return;
  if (limiter.take(ctx.ip) !== null) throw new ApiFail(429, "rate_limited");
}

function quoteFailure(err: unknown): ApiFail {
  const msg = err instanceof Error ? err.message : "";
  if (/HTTP 400/.test(msg) && /recipient is not valid/i.test(msg)) return new ApiFail(400, "bad_zcash_address", "zcashAddress");
  if (/HTTP 400/.test(msg) && /too low/i.test(msg)) return new ApiFail(400, "bad_amount", "amountZats");
  return new ApiFail(502, "swap_service_unavailable");
}

/** The offramp route of this request, or null for any other (the caller carries on). */
export async function handleOfframpRoute(req: Request, url: URL, ctx: RequestContext, deps: OfframpDeps = defaultDeps()): Promise<Response | null> {
  if (!url.pathname.startsWith("/api/offramp")) return null;
  if (!deps.enabled) throw new ApiFail(404, "not_available");

  if (url.pathname === "/api/offramp" && req.method === "GET") {
    return json({
      minZats: OFFRAMP_MIN_ZATS.toString(), maxZats: OFFRAMP_MAX_ZATS.toString(), recommendedZats: OFFRAMP_RECOMMENDED_ZATS.toString(),
      withdrawFeeZats: OFFRAMP_WITHDRAW_FEE_ZATS.toString(), slippageBps: OFFRAMP_SLIPPAGE_BPS, private: deps.confidential === true,
    });
  }

  if (url.pathname === "/api/offramp/quote" && req.method === "POST") {
    limited(quoteLimiter, ctx);
    const body = await readJsonObject(req);
    const amount = BigInt(amountField(body, "amountZats"));
    if (amount < OFFRAMP_MIN_ZATS || amount > OFFRAMP_MAX_ZATS) throw new ApiFail(400, "bad_amount", "amountZats");
    const wallet = stringField(body, "wallet", { min: 32, max: 44 });
    if (!isPubkey(wallet)) throw new ApiFail(400, "bad_wallet", "wallet");
    const recipient = stringField(body, "zcashAddress", { min: 60, max: 400 });
    if (!isUnifiedZcashAddress(recipient)) throw new ApiFail(400, "bad_zcash_address", "zcashAddress");
    if (padQuoteLimiter.take("pad") !== null) throw new ApiFail(503, "busy");

    let resp;
    try {
      resp = await deps.client.quote(buildOfframpQuoteRequest({ amountZats: amount, recipient, refundTo: wallet, deadlineMs: deps.now() + OFFRAMP_QUOTE_VALIDITY_MS, confidential: deps.confidential }));
    } catch (err) {
      throw quoteFailure(err);
    }
    const problems = offrampQuoteProblems(resp, { amountZats: amount, recipient, wallet, confidential: deps.confidential }, deps.signer, deps.now());
    if (problems.length > 0) {
      console.error(`[offramp] refused a 1Click quote: ${problems.join("; ")}`);
      throw new ApiFail(502, "swap_service_unavailable");
    }
    const view = offrampQuoteView(resp, deps.confidential === true);
    let txBase64: string;
    try {
      txBase64 = await deps.buildTx(wallet, view.depositAddress, amount);
    } catch (err) {
      if (err instanceof OfframpTxError) throw new ApiFail(400, "insufficient_balance", "amountZats");
      throw new ApiFail(502, "chain_unavailable");
    }
    return json({ ...view, txBase64 });
  }

  // Claim straight to a Zcash address (shielded by default, transparent only on request): the amount is what the chain says the wallet can claim (never the client's number), one signed
  // transaction claims it and pays the swap deposit. Below the swap minimum nothing is built; the weekly "claim to shielded" still takes small amounts.
  if (url.pathname === "/api/offramp/claim-quote" && req.method === "POST") {
    limited(quoteLimiter, ctx);
    const body = await readJsonObject(req);
    const mint = stringField(body, "mint", { min: 32, max: 44 });
    if (!isPubkey(mint)) throw new ApiFail(400, "bad_request", "mint");
    const wallet = stringField(body, "wallet", { min: 32, max: 44 });
    if (!isPubkey(wallet)) throw new ApiFail(400, "bad_wallet", "wallet");
    // Shielded (u1) is the default. A transparent address is taken only with `transparent: true`, and then only a transparent one.
    if (body.transparent !== undefined && typeof body.transparent !== "boolean") throw new ApiFail(400, "bad_request", "transparent");
    const wantsTransparent = body.transparent === true;
    const recipient = stringField(body, "zcashAddress", { min: wantsTransparent ? 34 : 60, max: 400 });
    if (wantsTransparent ? !isTransparentRecipient(recipient) : !isUnifiedZcashAddress(recipient)) throw new ApiFail(400, "bad_zcash_address", "zcashAddress");
    const kind = body.kind === undefined ? undefined : body.kind === "curve" || body.kind === "pool" ? body.kind : null;
    if (kind === null) throw new ApiFail(400, "bad_request", "kind");
    let plan;
    try {
      plan = await deps.planClaim(mint, wallet, kind);
    } catch (err) {
      if (err instanceof CreatorClaimError) {
        if (err.code === "unknown_mint") throw new ApiFail(404, "unknown_mint");
        if (err.code === "not_creator") throw new ApiFail(403, "not_creator", "wallet");
        throw new ApiFail(400, err.code);
      }
      throw new ApiFail(502, "chain_unavailable");
    }
    const amount = plan.claimableZats > OFFRAMP_MAX_ZATS ? OFFRAMP_MAX_ZATS : plan.claimableZats;
    if (amount < OFFRAMP_MIN_ZATS) throw new ApiFail(400, "bad_amount", "amountZats");
    if (padQuoteLimiter.take("pad") !== null) throw new ApiFail(503, "busy");
    let resp;
    try {
      resp = await deps.client.quote(buildOfframpQuoteRequest({ amountZats: amount, recipient, refundTo: wallet, deadlineMs: deps.now() + OFFRAMP_QUOTE_VALIDITY_MS, confidential: deps.confidential }));
    } catch (err) {
      throw quoteFailure(err);
    }
    const problems = offrampQuoteProblems(resp, { amountZats: amount, recipient, wallet, confidential: deps.confidential }, deps.signer, deps.now());
    if (problems.length > 0) {
      console.error(`[offramp] refused a 1Click quote: ${problems.join("; ")}`);
      throw new ApiFail(502, "swap_service_unavailable");
    }
    const view = offrampQuoteView(resp, deps.confidential === true);
    let txBase64: string;
    try {
      txBase64 = await deps.buildClaimTx(mint, wallet, plan.kind, view.depositAddress, amount);
    } catch (err) {
      if (err instanceof CreatorClaimError) throw new ApiFail(400, err.code);
      throw new ApiFail(502, "chain_unavailable");
    }
    return json({ ...view, txBase64, kind: plan.kind, claimedZats: amount.toString() });
  }

  if (url.pathname === "/api/offramp/status" && req.method === "GET") {
    limited(statusLimiter, ctx);
    const address = url.searchParams.get("depositAddress") ?? "";
    if (!isSolanaAddress(address)) throw new ApiFail(400, "bad_request", "depositAddress");
    let result;
    try {
      result = await deps.client.status(address);
    } catch {
      throw new ApiFail(502, "swap_service_unavailable");
    }
    return json(offrampStatusView(result.kind === "ok" ? result.body : "unknown", deps.confidential === true));
  }

  throw new ApiFail(404, "not_found");
}
