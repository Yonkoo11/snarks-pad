// "Claim creator fees to X Money": quote (1Click, Solana ZEC -> Base USDC + a gas leg), one claim transaction the creator signs, the swap status,
// then Peer (peer.xyz) prepares the cash order the creator signs on Base from their own key, the engine finalizes it from the receipt it fetched
// itself, and the order can be watched or withdrawn. The pad holds nothing and signs nothing on either chain; the Peer calls are keyless.
import { config } from "../config";
import { makeOneClickClient, isSolanaAddress, type OneClickClient } from "../swap/near1click-api";
import {
  XMONEY_GAS_ZATS, XMONEY_MAX_ZATS, XMONEY_MIN_ZATS, XMONEY_QUOTE_VALIDITY_MS, XMONEY_SLIPPAGE_BPS, buildXmoneyQuoteRequest, normalizeXHandle,
  xmoneyLegView, xmoneyQuoteProblems, xmoneyStatusView, type XmoneyLeg, type XmoneyLegView,
} from "../swap/xmoney";
import { BASE_CHAIN_ID, BASE_MIN_GAS_WEI, BASE_USDC, PEER_ESCROW, isEvmAddress, isTxHash, makeBaseReader, peerCallsProblem, peerDepositNumber, type BaseReader, type BaseReceipt, type PeerExpect } from "../swap/baseRpc";
import { CreatorClaimError, buildClaimToDepositsTx, planClaimToZcash, type CreatorClaimKind } from "../dbc/creatorClaim";
import { json, type RequestContext, isLoopback } from "./common";
import { ApiFail, amountField, isPubkey, readJsonObject, stringField } from "./validate";
import { makeWindowLimiter } from "./windowLimiter";

const quoteLimiter = makeWindowLimiter(6, 60_000);
const padQuoteLimiter = makeWindowLimiter(300, 3_600_000);
const readLimiter = makeWindowLimiter(30, 60_000);

/** A Base transaction Peer prepared and the creator signs. Typed here, not from the SDK, so the checks below are on what the page gets. */
export interface PeerPreparedTx { to: string; data: string; value: bigint; chainId: number }
export interface PeerPrepared { txs: readonly PeerPreparedTx[]; steps: readonly { kind: string; description: string }[] }
/** The slice of Peer's SDK the routes use; tests stub it. */
export interface PeerClient {
  prepare(amountUsdc: bigint, handle: string): Promise<PeerPrepared>;
  finalize(receipt: BaseReceipt): Promise<{ depositId: string }>;
  /** Peer's order view as plain JSON (bigints as strings) plus its one-sentence explanation. */
  order(depositId: string): Promise<{ json: unknown; explain: string }>;
  prepareWithdraw(depositId: string): Promise<PeerPrepared>;
}

export interface XmoneyDeps {
  /** Tests only: the key a quote must be signed by. Unset means 1Click's pinned key. */
  signer?: string;
  client: OneClickClient;
  peer: PeerClient;
  base: BaseReader;
  enabled: boolean;
  now: () => number;
  planClaim: (mint: string, wallet: string, kind?: CreatorClaimKind) => Promise<{ kind: CreatorClaimKind; claimableZats: bigint }>;
  buildClaimTx: (mint: string, wallet: string, kind: CreatorClaimKind, deposits: { address: string; amountZats: bigint }[]) => Promise<string>;
}

/** The real Peer client, created on first use so the SDK loads only when the route is live. */
export function makePeerClient(rpcUrl: string): PeerClient {
  type Sdk = typeof import("@zkp2p/cash");
  let sdk: Promise<{ client: ReturnType<Sdk["createCashClient"]>; orderToJson: Sdk["orderToJson"] }> | null = null;
  const load = () => (sdk ??= import("@zkp2p/cash").then((m) => ({ client: m.createCashClient({ environment: "production", rpcUrl }), orderToJson: m.orderToJson })));
  const prepared = (r: { txs: readonly unknown[]; steps: readonly unknown[] }): PeerPrepared => ({
    txs: r.txs as readonly PeerPreparedTx[],
    steps: r.steps as PeerPrepared["steps"],
  });
  return {
    async prepare(amountUsdc, handle) {
      const { client } = await load();
      return prepared(await client.prepare({ amount: amountUsdc, receive: { platform: "xmoney", currency: "USD", payee: handle } }));
    },
    // Finalizing needs no earlier prepare in this process (the page may come back after an engine restart): the SDK reads the deposit id from the receipt's logs.
    async finalize(receipt) {
      const { client } = await load();
      return client.finalizePreparedCashout(receipt as never) as { depositId: string };
    },
    async order(depositId) {
      const { client, orderToJson } = await load();
      const o = await client.order(depositId);
      return { json: orderToJson(o), explain: o.explain() };
    },
    async prepareWithdraw(depositId) {
      const { client } = await load();
      return prepared(await client.prepareWithdraw(depositId));
    },
  };
}

let defaults: XmoneyDeps | null = null;
const defaultDeps = (): XmoneyDeps =>
  (defaults ??= {
    client: makeOneClickClient({ baseUrl: config.near1click.baseUrl, apiKey: config.near1click.apiKey }),
    peer: makePeerClient(config.xmoney.baseRpc),
    base: makeBaseReader(config.xmoney.baseRpc),
    enabled: config.mode === "mainnet" && config.xmoney.enabled,
    now: Date.now,
    planClaim: planClaimToZcash,
    buildClaimTx: buildClaimToDepositsTx,
  });

export function clearXmoneyLimiters(): void {
  quoteLimiter.clear();
  padQuoteLimiter.clear();
  readLimiter.clear();
}

function limited(limiter: ReturnType<typeof makeWindowLimiter>, ctx: RequestContext): void {
  if (ctx.ip === null || isLoopback(ctx.ip)) return;
  if (limiter.take(ctx.ip) !== null) throw new ApiFail(429, "rate_limited");
}

const claimFailure = (err: unknown): ApiFail => {
  if (err instanceof CreatorClaimError) {
    if (err.code === "unknown_mint") return new ApiFail(404, err.code, "mint");
    if (err.code === "not_creator") return new ApiFail(403, err.code, "wallet");
    return new ApiFail(400, err.code);
  }
  return new ApiFail(502, "chain_unavailable");
};

/** A Peer error with a code the page can act on (the SDK's CashError), else 502. */
function peerFailure(err: unknown): ApiFail {
  const code = typeof err === "object" && err !== null && "code" in err && typeof err.code === "string" ? err.code : "";
  if (code.startsWith("PAYEE_") || code === "UNSUPPORTED_PLATFORM" || code === "UNSUPPORTED_PLATFORM_CURRENCY") return new ApiFail(400, "bad_handle", "handle");
  if (code === "AMOUNT_BELOW_MINIMUM") return new ApiFail(400, "bad_amount", "amountUsdc");
  if (code === "ORDER_NOT_FOUND" || code === "INVALID_DEPOSIT_ID") return new ApiFail(404, "order_not_found", "depositId");
  if (code === "ACTIVE_INTENT_BLOCKS_WITHDRAWAL" || code === "NOTHING_TO_WITHDRAW" || code === "ORDER_NOT_ACTIVE") return new ApiFail(409, code.toLowerCase());
  console.error(`[xmoney] peer: ${code || (err instanceof Error ? err.message : String(err))}`);
  return new ApiFail(502, "peer_unavailable");
}

/**
 * The page signs only the calls Peer documents, decoded (baseRpc.ts peerCallsProblem): for an order, an approve of exactly this order's
 * USDC to Peer's escrow and then createDeposit; for a withdraw, withdrawDeposit of this deposit number. Base only, no ETH attached. Anything
 * else is refused here, and the page refuses it again before signing.
 */
function checkPrepared(p: PeerPrepared, expect: PeerExpect): { txs: { to: string; data: string; value: string; chainId: number }[]; steps: PeerPrepared["steps"] } {
  const refuse = (why: string): never => {
    console.error(`[xmoney] refused Peer's prepared ${expect.kind}: ${why}`);
    throw new ApiFail(502, "peer_unavailable");
  };
  const txs = p.txs.map((t) => {
    const to = typeof t.to === "string" ? t.to.toLowerCase() : "";
    const ok = t.chainId === BASE_CHAIN_ID && BigInt(t.value ?? 0) === 0n && typeof t.data === "string" && /^0x[0-9a-fA-F]{8,}$/.test(t.data);
    if (!ok) refuse(`to ${t.to} chain ${t.chainId} value ${String(t.value)}`);
    return { to, data: t.data, value: "0", chainId: BASE_CHAIN_ID };
  });
  const problem = peerCallsProblem(txs, expect);
  if (problem) refuse(problem);
  return { txs, steps: p.steps.map((s) => ({ kind: s.kind, description: s.description })) };
}

const isDepositId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9:_-]{1,80}$/.test(v);

async function quoteLeg(deps: XmoneyDeps, leg: XmoneyLeg, amountZats: bigint, recipient: string, wallet: string): Promise<XmoneyLegView> {
  let resp;
  try {
    resp = await deps.client.quote(buildXmoneyQuoteRequest({ amountZats, recipient, refundTo: wallet, deadlineMs: deps.now() + XMONEY_QUOTE_VALIDITY_MS, leg }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/HTTP 400/.test(msg) && /too low/i.test(msg)) throw new ApiFail(400, "bad_amount", "amountZats");
    throw new ApiFail(502, "swap_service_unavailable");
  }
  const problems = xmoneyQuoteProblems(resp, { amountZats, recipient, wallet, leg }, deps.signer, deps.now());
  if (problems.length > 0) {
    console.error(`[xmoney] refused a 1Click ${leg} quote: ${problems.join("; ")}`);
    throw new ApiFail(502, "swap_service_unavailable");
  }
  return xmoneyLegView(resp, leg);
}

/** Quote: what the chain says is claimable goes to Base as USDC, minus a gas leg when the Base address cannot pay for its two transactions. */
async function claimQuote(req: Request, ctx: RequestContext, deps: XmoneyDeps): Promise<Response> {
  limited(quoteLimiter, ctx);
  const body = await readJsonObject(req);
  const mint = stringField(body, "mint", { min: 32, max: 44 });
  const wallet = stringField(body, "wallet", { min: 32, max: 44 });
  if (!isPubkey(mint)) throw new ApiFail(400, "bad_request", "mint");
  if (!isPubkey(wallet)) throw new ApiFail(400, "bad_wallet", "wallet");
  const baseAddress = stringField(body, "baseAddress", { min: 42, max: 42 });
  if (!isEvmAddress(baseAddress)) throw new ApiFail(400, "bad_base_address", "baseAddress");
  const handle = normalizeXHandle(stringField(body, "handle", { min: 1, max: 16 }));
  if (!handle) throw new ApiFail(400, "bad_handle", "handle");
  const kindRaw = body.kind;
  if (kindRaw !== undefined && kindRaw !== "curve" && kindRaw !== "pool") throw new ApiFail(400, "bad_request", "kind");
  let plan;
  try {
    plan = await deps.planClaim(mint, wallet, kindRaw as CreatorClaimKind | undefined);
  } catch (err) {
    throw claimFailure(err);
  }
  const total = plan.claimableZats < XMONEY_MAX_ZATS ? plan.claimableZats : XMONEY_MAX_ZATS;
  // The gas leg is added unless Base says the address already holds enough ETH; a failed read adds it (a claim that cannot be cashed out is worse than a few cents of spare ETH).
  const ethWei = await deps.base.ethBalance(baseAddress).catch(() => 0n);
  const needsGas = ethWei < BASE_MIN_GAS_WEI;
  const usdcZats = needsGas ? total - XMONEY_GAS_ZATS : total;
  if (usdcZats < XMONEY_MIN_ZATS) throw new ApiFail(400, "bad_amount", "amountZats");
  if (padQuoteLimiter.take("pad") !== null) throw new ApiFail(503, "busy");
  const legs: XmoneyLegView[] = [await quoteLeg(deps, "usdc", usdcZats, baseAddress, wallet)];
  if (needsGas) legs.push(await quoteLeg(deps, "eth", XMONEY_GAS_ZATS, baseAddress, wallet));
  let txBase64: string;
  try {
    txBase64 = await deps.buildClaimTx(mint, wallet, plan.kind, legs.map((l) => ({ address: l.depositAddress, amountZats: BigInt(l.amountInZats) })));
  } catch (err) {
    throw claimFailure(err);
  }
  return json({ txBase64, kind: plan.kind, claimedZats: total.toString(), legs, handle, baseAddress });
}

async function prepareOrder(req: Request, ctx: RequestContext, deps: XmoneyDeps): Promise<Response> {
  limited(quoteLimiter, ctx);
  const body = await readJsonObject(req);
  const baseAddress = stringField(body, "baseAddress", { min: 42, max: 42 });
  if (!isEvmAddress(baseAddress)) throw new ApiFail(400, "bad_base_address", "baseAddress");
  const handle = normalizeXHandle(stringField(body, "handle", { min: 1, max: 16 }));
  if (!handle) throw new ApiFail(400, "bad_handle", "handle");
  const amount = BigInt(amountField(body, "amountUsdc"));
  if (amount <= 0n) throw new ApiFail(400, "bad_amount", "amountUsdc");
  let usdc: bigint, eth: bigint;
  try {
    [usdc, eth] = await Promise.all([deps.base.usdcBalance(baseAddress), deps.base.ethBalance(baseAddress)]);
  } catch {
    throw new ApiFail(502, "base_unavailable");
  }
  if (usdc < amount) throw new ApiFail(400, "insufficient_usdc", "amountUsdc");
  if (eth < BASE_MIN_GAS_WEI) throw new ApiFail(400, "insufficient_gas", "baseAddress");
  let prepared: PeerPrepared;
  try {
    prepared = await deps.peer.prepare(amount, handle);
  } catch (err) {
    throw peerFailure(err);
  }
  return json({ ...checkPrepared(prepared, { kind: "order", amountUsdc: amount }), handle, baseAddress, amountUsdc: amount.toString() });
}

/** The receipt comes from Base through the engine's own read, never from the page. */
async function finalizeOrder(req: Request, ctx: RequestContext, deps: XmoneyDeps): Promise<Response> {
  limited(readLimiter, ctx);
  const body = await readJsonObject(req);
  const txHash = stringField(body, "txHash", { min: 66, max: 66 });
  if (!isTxHash(txHash)) throw new ApiFail(400, "bad_request", "txHash");
  let receipt: BaseReceipt | null;
  try {
    receipt = await deps.base.receipt(txHash);
  } catch {
    throw new ApiFail(502, "base_unavailable");
  }
  if (!receipt) throw new ApiFail(409, "pending", "txHash");
  if (receipt.status === "reverted") throw new ApiFail(400, "reverted", "txHash");
  if ((receipt.to ?? "").toLowerCase() !== PEER_ESCROW) throw new ApiFail(400, "not_a_peer_deposit", "txHash");
  let depositId: string;
  try {
    depositId = (await deps.peer.finalize(receipt)).depositId;
  } catch (err) {
    throw peerFailure(err);
  }
  // The indexer may lag the chain by a little; the order view is a bonus here, the page polls /order for it.
  const order = await deps.peer.order(depositId).catch(() => null);
  return json({ depositId, txHash: receipt.transactionHash.toLowerCase(), order: order?.json ?? null, explain: order?.explain ?? null });
}

/** The X Money route of this request, or null for any other (the caller carries on). */
export async function handleXmoneyRoute(req: Request, url: URL, ctx: RequestContext, deps: XmoneyDeps = defaultDeps()): Promise<Response | null> {
  if (!url.pathname.startsWith("/api/xmoney")) return null;
  if (!deps.enabled) throw new ApiFail(404, "not_available");
  const p = url.pathname;

  if (p === "/api/xmoney" && req.method === "GET") {
    return json({
      minZats: XMONEY_MIN_ZATS.toString(), maxZats: XMONEY_MAX_ZATS.toString(), gasZats: XMONEY_GAS_ZATS.toString(), slippageBps: XMONEY_SLIPPAGE_BPS,
      minGasWei: BASE_MIN_GAS_WEI.toString(), chainId: BASE_CHAIN_ID, usdc: BASE_USDC, escrow: PEER_ESCROW,
      // X Money pays US residents only (money.x.com); nothing here can check it, so the page says it above the handle field.
      usOnly: true,
    });
  }
  if (p === "/api/xmoney/claim-quote" && req.method === "POST") return claimQuote(req, ctx, deps);
  if (p === "/api/xmoney/prepare" && req.method === "POST") return prepareOrder(req, ctx, deps);
  if (p === "/api/xmoney/finalize" && req.method === "POST") return finalizeOrder(req, ctx, deps);

  if (p === "/api/xmoney/status" && req.method === "GET") {
    limited(readLimiter, ctx);
    const depositAddress = url.searchParams.get("depositAddress") ?? "";
    if (!isSolanaAddress(depositAddress)) throw new ApiFail(400, "bad_request", "depositAddress");
    let result;
    try {
      result = await deps.client.status(depositAddress);
    } catch {
      throw new ApiFail(502, "swap_service_unavailable");
    }
    return json(xmoneyStatusView(result.kind === "ok" ? result.body : "unknown"));
  }

  if (p === "/api/xmoney/order" && req.method === "GET") {
    limited(readLimiter, ctx);
    const depositId = url.searchParams.get("depositId");
    if (!isDepositId(depositId)) throw new ApiFail(400, "bad_request", "depositId");
    try {
      const o = await deps.peer.order(depositId);
      return json({ depositId, order: o.json, explain: o.explain });
    } catch (err) {
      throw peerFailure(err);
    }
  }

  if (p === "/api/xmoney/withdraw-prepare" && req.method === "POST") {
    limited(quoteLimiter, ctx);
    const body = await readJsonObject(req);
    const depositId = stringField(body, "depositId", { min: 1, max: 80 });
    if (!isDepositId(depositId) || peerDepositNumber(depositId) === null) throw new ApiFail(400, "bad_request", "depositId");
    let prepared: PeerPrepared;
    try {
      prepared = await deps.peer.prepareWithdraw(depositId);
    } catch (err) {
      throw peerFailure(err);
    }
    return json({ depositId, ...checkPrepared(prepared, { kind: "withdraw", depositId }) });
  }

  throw new ApiFail(404, "not_found");
}
