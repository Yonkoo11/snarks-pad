// POST /api/onramp/quote, GET /api/onramp/status, GET /api/onramp ("Buy with ZEC", docs/API.md). A public quote for sending native ZEC and receiving Solana ZEC in
// the caller's own Solana wallet. The pad holds nothing: both assets and the slippage are fixed here, the recipient is the wallet the caller names, and the
// quote is checked (signature, echoed fields, deposit address shape) before any address is handed back. Mainnet only: the Solana ZEC mint exists there.
import { config } from "../config";
import { makeOneClickClient, type OneClickClient } from "../swap/near1click-api";
import {
  ONRAMP_ASSETS, ONRAMP_MAX_ZATS, ONRAMP_MIN_ZATS, ONRAMP_QUOTE_VALIDITY_MS, buildOnrampQuoteRequest, isOnrampAsset, isTransparentZcashAddress, onrampQuoteProblems,
  onrampQuoteView, onrampSolQuoteView, onrampSolStatusView, onrampStatusView, type OnrampAsset, type OnrampStatusView,
} from "../swap/onramp";
import { findDelivery as findDeliveryOnSolana, findSolDelivery as findSolDeliveryOnSolana, type DeliveryBounds, type OnrampDelivery } from "../swap/onramp-delivery";
import { json, type RequestContext, isLoopback } from "./common";
import { ApiFail, amountField, isPubkey, readJsonObject, stringField } from "./validate";
import { makeWindowLimiter } from "./windowLimiter";

export const ONRAMP_QUOTES_PER_MINUTE = 6;
export const ONRAMP_QUOTES_PER_HOUR_PAD = 300;
export const ONRAMP_STATUS_PER_MINUTE = 30;
/** Solana delivery lookups one address may cause in a minute; past it a done swap is reported with its details withheld, never an error. */
export const ONRAMP_LOOKUPS_PER_MINUTE = 10;
/** Solana lookups made on the caller's own word (no record held) the whole pad makes in an hour; lookups against the engine's own records are not counted. */
export const ONRAMP_LOOKUPS_PER_HOUR_PAD = 600;
const quoteLimiter = makeWindowLimiter(ONRAMP_QUOTES_PER_MINUTE, 60_000);
const padQuoteLimiter = makeWindowLimiter(ONRAMP_QUOTES_PER_HOUR_PAD, 3_600_000);
const statusLimiter = makeWindowLimiter(ONRAMP_STATUS_PER_MINUTE, 60_000);
const lookupLimiter = makeWindowLimiter(ONRAMP_LOOKUPS_PER_MINUTE, 60_000);
const padLookupLimiter = makeWindowLimiter(ONRAMP_LOOKUPS_PER_HOUR_PAD, 3_600_000);

/** What the engine itself knows about a quote it handed out, keyed by deposit address: who gets the ZEC, when it was asked, how big it can be. */
interface IssuedQuote {
  recipient: string;
  /** What the quote pays out: Solana ZEC (bounds in zats) or native SOL (bounds in lamports). */
  asset: OnrampAsset;
  askedAt: number;
  bounds: DeliveryBounds;
  expires: number;
}
/** Issued quotes are kept this long (deposit addresses stay valid about a day); a lookup after that falls back to what the caller says. */
export const ISSUED_QUOTE_TTL_MS = 24 * 3_600_000;
const ISSUED_QUOTE_CAP = 2_000;
const issued = new Map<string, IssuedQuote>();
/** Deliveries read from Solana against the engine's own record, so a done swap is looked up once however often its wallet polls. Never a caller's-word lookup. */
const delivered = new Map<string, OnrampDelivery & { recipient: string; asset: OnrampAsset }>();

function rememberQuote(address: string, q: IssuedQuote): void {
  issued.delete(address);
  issued.set(address, q);
  for (const [k, v] of issued) {
    if (issued.size <= ISSUED_QUOTE_CAP && v.expires > q.askedAt) break;
    issued.delete(k);
  }
}

export interface OnrampDeps {
  client: OneClickClient;
  /** Tests turn it on outside mainnet. */
  enabled: boolean;
  /** Quotes ask for Aurora's private mode (origin wallet and route hidden). */
  confidential?: boolean;
  /** Reads the delivered amount and transaction from Solana when the provider withholds them (private rail). */
  findDelivery?: (recipient: string, sinceMs: number, bounds?: DeliveryBounds) => Promise<OnrampDelivery | null>;
  /** The same for a native SOL delivery (bounds and amount in lamports). */
  findSolDelivery?: (recipient: string, sinceMs: number, bounds?: DeliveryBounds) => Promise<OnrampDelivery | null>;
  /** Tests sign fake quotes with their own key; production verifies against 1Click's published signer. */
  quoteSigner?: string;
  now: () => number;
}

const defaultDeps = (): OnrampDeps => ({
  client: config.aurora.apiKey
    ? makeOneClickClient({ baseUrl: config.aurora.baseUrl, apiKey: config.aurora.apiKey, keyInPath: true })
    : makeOneClickClient({ baseUrl: config.near1click.baseUrl, apiKey: config.near1click.apiKey }),
  enabled: config.mode === "mainnet",
  confidential: config.aurora.apiKey !== null,
  findDelivery: findDeliveryOnSolana,
  findSolDelivery: findSolDeliveryOnSolana,
  now: Date.now,
});

export function clearOnrampLimiters(): void {
  quoteLimiter.clear();
  padQuoteLimiter.clear();
  statusLimiter.clear();
  lookupLimiter.clear();
  padLookupLimiter.clear();
  issued.clear();
  delivered.clear();
}

function limited(limiter: ReturnType<typeof makeWindowLimiter>, ctx: RequestContext): void {
  if (ctx.ip === null || isLoopback(ctx.ip)) return;
  if (limiter.take(ctx.ip) !== null) throw new ApiFail(429, "rate_limited");
}

/** Whether this address has used its minute of Solana delivery lookups; a true here withholds the details rather than failing the request. */
function lookupLimited(ctx: RequestContext): boolean {
  if (ctx.ip === null || isLoopback(ctx.ip)) return false;
  return lookupLimiter.take(ctx.ip) !== null;
}

/** What 1Click said about a refused quote, as the caller's mistake when it is one; anything else is the swap service being unreachable. */
function quoteFailure(err: unknown): ApiFail {
  const msg = err instanceof Error ? err.message : "";
  if (/HTTP 400/.test(msg) && /refundTo is not valid/i.test(msg)) return new ApiFail(400, "bad_refund_address", "refundAddress");
  if (/HTTP 400/.test(msg) && /too low/i.test(msg)) return new ApiFail(400, "bad_amount", "amountZats");
  return new ApiFail(502, "swap_service_unavailable");
}

const DEPOSIT_ADDRESS = /^t[13][1-9A-HJ-NP-Za-km-z]{33}$/;

/** The onramp route of this request, or null for any other (the caller carries on). */
export async function handleOnrampRoute(req: Request, url: URL, ctx: RequestContext, deps: OnrampDeps = defaultDeps()): Promise<Response | null> {
  if (!url.pathname.startsWith("/api/onramp")) return null;
  if (!deps.enabled) throw new ApiFail(404, "not_available");

  if (url.pathname === "/api/onramp" && req.method === "GET") {
    return json({ minZats: ONRAMP_MIN_ZATS.toString(), maxZats: ONRAMP_MAX_ZATS.toString(), slippageBps: 100, assets: ONRAMP_ASSETS, private: deps.confidential === true });
  }

  if (url.pathname === "/api/onramp/quote" && req.method === "POST") {
    limited(quoteLimiter, ctx);
    const body = await readJsonObject(req);
    const amount = BigInt(amountField(body, "amountZats"));
    if (amount < ONRAMP_MIN_ZATS || amount > ONRAMP_MAX_ZATS) throw new ApiFail(400, "bad_amount", "amountZats");
    const recipient = stringField(body, "solanaAddress", { min: 32, max: 44 });
    if (!isPubkey(recipient)) throw new ApiFail(400, "bad_wallet", "solanaAddress");
    const refundTo = stringField(body, "refundAddress", { min: 35, max: 35 });
    if (!isTransparentZcashAddress(refundTo)) throw new ApiFail(400, "bad_refund_address", "refundAddress");
    // What the ZEC buys: Solana ZEC (default) or native SOL for a wallet that needs rent and fees.
    const assetRaw = body.asset;
    if (assetRaw !== undefined && !isOnrampAsset(assetRaw)) throw new ApiFail(400, "bad_asset", "asset");
    const asset: OnrampAsset = assetRaw === undefined ? "zec" : assetRaw;
    if (padQuoteLimiter.take("pad") !== null) throw new ApiFail(503, "busy");

    let resp;
    try {
      resp = await deps.client.quote(buildOnrampQuoteRequest({ amountZats: amount, recipient, refundTo, deadlineMs: deps.now() + ONRAMP_QUOTE_VALIDITY_MS, confidential: deps.confidential, asset }));
    } catch (err) {
      throw quoteFailure(err);
    }
    const problems = onrampQuoteProblems(resp, { amountZats: amount, recipient, refundTo, confidential: deps.confidential, asset }, deps.quoteSigner, deps.now());
    if (problems.length > 0) {
      console.error(`[onramp] refused a 1Click quote: ${problems.join("; ")}`);
      throw new ApiFail(502, "swap_service_unavailable");
    }
    // The engine's own record of this quote: the status route reads the delivery against it, never against what a later caller claims.
    if (resp.quote.depositAddress) {
      // ZEC: same asset both sides, so nothing above the amount sent can arrive. SOL: a market price, so the ceiling is the quoted
      // amount out (slippage only ever lowers it; a transfer above it is someone else's money landing in the same wallet).
      const maxOut = asset === "sol" ? BigInt(resp.quote.amountOut) : BigInt(resp.quote.amountIn);
      rememberQuote(resp.quote.depositAddress, {
        recipient,
        asset,
        askedAt: deps.now(),
        bounds: { minZats: BigInt(resp.quote.minAmountOut), maxZats: maxOut },
        expires: deps.now() + ISSUED_QUOTE_TTL_MS,
      });
    }
    return json(asset === "sol" ? onrampSolQuoteView(resp, deps.confidential === true) : onrampQuoteView(resp, deps.confidential === true));
  }

  if (url.pathname === "/api/onramp/status" && req.method === "GET") {
    limited(statusLimiter, ctx);
    const address = url.searchParams.get("depositAddress") ?? "";
    if (!DEPOSIT_ADDRESS.test(address)) throw new ApiFail(400, "bad_request", "depositAddress");
    // Optional: the recipient wallet and the quote time (ms). They only matter for a done swap whose details the private rail withholds.
    // The amount and transaction of a quote the engine recorded go only to a caller naming that quote's own wallet: a deposit address
    // alone (visible on the Zcash side) must not reveal which Solana wallet was paid. Without a record (restart, or a day passed) the
    // caller's pair is used as given, without bounds; such an answer is never remembered, so one caller's claim cannot be served to another.
    const recipient = url.searchParams.get("recipient");
    if (recipient !== null && !isPubkey(recipient)) throw new ApiFail(400, "bad_request", "recipient");
    const sinceRaw = url.searchParams.get("since");
    if (sinceRaw !== null && !/^[0-9]{1,16}$/.test(sinceRaw)) throw new ApiFail(400, "bad_request", "since");
    if (recipient !== null && sinceRaw === null && !issued.has(address)) throw new ApiFail(400, "bad_request", "since");
    let result;
    try {
      result = await deps.client.status(address);
    } catch {
      throw new ApiFail(502, "swap_service_unavailable");
    }
    const held = issued.get(address);
    const record = held && held.expires > deps.now() ? held : undefined;
    // The engine's own record says what the quote pays out; without one (restart, or a day passed) the caller may say `asset=sol`.
    const asset: OnrampAsset = record ? record.asset : url.searchParams.get("asset") === "sol" ? "sol" : "zec";
    const out = (v: OnrampStatusView): Response => json(asset === "sol" ? onrampSolStatusView(v) : v);
    const view = onrampStatusView(result.kind === "ok" ? result.body : "unknown");
    if (view.state !== "done" || view.receivedZats !== null) return out(view);
    const cached = delivered.get(address);
    if (cached && cached.recipient === recipient && cached.asset === asset) return out({ ...view, receivedZats: cached.amountZats, solanaTx: cached.signature });
    const lookup = record
      ? record.recipient === recipient ? { recipient: record.recipient, since: record.askedAt, bounds: record.bounds, remember: true } : null
      : recipient !== null && sinceRaw !== null ? { recipient, since: Number(sinceRaw), bounds: undefined, remember: false } : null;
    const finder = asset === "sol" ? deps.findSolDelivery : deps.findDelivery;
    if (lookup && finder && !lookupLimited(ctx) && (lookup.remember || padLookupLimiter.take("pad") === null)) {
      try {
        const found = await finder(lookup.recipient, lookup.since, lookup.bounds);
        if (found) {
          if (lookup.remember) {
            delivered.set(address, { ...found, recipient: lookup.recipient, asset });
            if (delivered.size > ISSUED_QUOTE_CAP) delivered.delete(delivered.keys().next().value!);
          }
          return out({ ...view, receivedZats: found.amountZats, solanaTx: found.signature });
        }
      } catch (e) {
        console.error(`onramp status: delivery lookup failed for ${address}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return out({ ...view, detailsWithheld: true });
  }

  throw new ApiFail(404, "not_found");
}
