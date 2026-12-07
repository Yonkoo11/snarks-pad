// "Claim creator fees to X Money": the two-leg quote request, the checks each leg's quote must pass, the handle shape, and the routes with 1Click,
// Peer and Base stubbed. Quotes here are signed with a local test key passed as the signer (the live route checks 1Click's pinned key).
import { beforeEach, describe, expect, test } from "bun:test";
import bs58 from "bs58";
import { generateKeyPairSync, sign } from "node:crypto";
import { Keypair } from "@solana/web3.js";
import { clearXmoneyLimiters, handleXmoneyRoute, type PeerClient, type PeerPrepared, type XmoneyDeps } from "../src/api/xmoneyRoutes";
import { ApiFail } from "../src/api/validate";
import { quoteSigningMessage, type OneClickClient, type QuoteResponse } from "../src/swap/near1click-api";
import { BASE_MIN_GAS_WEI, BASE_USDC, PEER_ESCROW, PEER_SELECTOR, type BaseReader, type BaseReceipt } from "../src/swap/baseRpc";
import { orderData } from "./peer-order";
import {
  BASE_ETH_ASSET, BASE_USDC_ASSET, XMONEY_GAS_ZATS, XMONEY_MIN_ZATS, buildXmoneyQuoteRequest, normalizeXHandle, xmoneyLegView, xmoneyQuoteProblems,
  xmoneyStatusView, type XmoneyLeg,
} from "../src/swap/xmoney";

const NOW = Date.parse("2026-11-12T12:00:00Z");
const BASE = "0x1111111111111111111111111111111111111111";
const WALLET = Keypair.generate().publicKey.toBase58();
const DEPOSIT_USDC = Keypair.generate().publicKey.toBase58();
const DEPOSIT_ETH = Keypair.generate().publicKey.toBase58();
const MINT = Keypair.generate().publicKey.toBase58();
const AMOUNT = 1_000_000n;
const TX = "0x" + "ab".repeat(32);

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const SIGNER = "ed25519:" + bs58.encode(publicKey.export({ format: "der", type: "spki" }).subarray(-32));
const signed = (r: Omit<QuoteResponse, "signature">): QuoteResponse => {
  const resp = { ...r, signature: "" } as QuoteResponse;
  resp.signature = "ed25519:" + bs58.encode(sign(null, quoteSigningMessage(resp), privateKey));
  return resp;
};
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const make = (leg: XmoneyLeg = "usdc", amount = AMOUNT, recipient = BASE): QuoteResponse => {
  const quoteRequest = buildXmoneyQuoteRequest({ amountZats: amount, recipient, refundTo: WALLET, deadlineMs: NOW + 900_000, leg }) as QuoteResponse["quoteRequest"];
  // 0.01 ZEC -> 9.58 USDC, 0.0005 ZEC -> 0.000233 ETH (dry quotes 2026-11-11).
  const out = leg === "usdc" ? (amount * 958n) / 1000n : (amount * 466_000_000n) / 1000n;
  return signed({
    correlationId: "t", timestamp: new Date(NOW).toISOString(), quoteRequest,
    quote: {
      amountIn: amount.toString(), amountInFormatted: "x", amountInUsd: "9.6", minAmountIn: amount.toString(), amountOut: out.toString(), amountOutFormatted: "x",
      amountOutUsd: "9.5", minAmountOut: ((out * 99n) / 100n).toString(), depositAddress: leg === "usdc" ? DEPOSIT_USDC : DEPOSIT_ETH,
      deadline: new Date(NOW + 3_600_000).toISOString(), timeEstimate: 135,
    } as QuoteResponse["quote"],
  });
};
const want = (leg: XmoneyLeg = "usdc", amountZats = AMOUNT) => ({ amountZats, recipient: BASE, wallet: WALLET, leg });
const check = (r: QuoteResponse, w = want()) => xmoneyQuoteProblems(r, w, SIGNER, NOW);

describe("x handle", () => {
  test("strips the @, keeps 1 to 15 word characters, refuses the rest", () => {
    expect(normalizeXHandle("@soligxbt")).toBe("soligxbt");
    expect(normalizeXHandle(" soligxbt ")).toBe("soligxbt");
    expect(normalizeXHandle("a_1")).toBe("a_1");
    expect(normalizeXHandle("@")).toBeNull();
    expect(normalizeXHandle("sixteen_chars_xx")).toBeNull();
    expect(normalizeXHandle("has space")).toBeNull();
    expect(normalizeXHandle("x.com/soligxbt")).toBeNull();
    expect(normalizeXHandle(null)).toBeNull();
  });
});

describe("quote request", () => {
  test("the USDC leg goes from Solana ZEC to Base USDC, the ETH leg to Base ETH, both to the Base address, refunding to the wallet", () => {
    const u = buildXmoneyQuoteRequest({ amountZats: AMOUNT, recipient: BASE, refundTo: WALLET, deadlineMs: NOW, leg: "usdc" });
    expect(u.originAsset).toBe("1cs_v1:sol:spl:A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS");
    expect(u.destinationAsset).toBe(BASE_USDC_ASSET);
    expect(BASE_USDC_ASSET).toBe("nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near");
    expect(u).toMatchObject({ dry: false, swapType: "EXACT_INPUT", depositType: "ORIGIN_CHAIN", recipientType: "DESTINATION_CHAIN", refundType: "ORIGIN_CHAIN", amount: "1000000", recipient: BASE, refundTo: WALLET });
    const e = buildXmoneyQuoteRequest({ amountZats: XMONEY_GAS_ZATS, recipient: BASE, refundTo: WALLET, deadlineMs: NOW, leg: "eth" });
    expect(e.destinationAsset).toBe(BASE_ETH_ASSET);
    expect(e.amount).toBe("50000");
  });
});

describe("quote checks", () => {
  test("a good signed quote passes on both legs", () => {
    expect(check(make())).toEqual([]);
    expect(check(make("eth", XMONEY_GAS_ZATS), want("eth", XMONEY_GAS_ZATS))).toEqual([]);
  });
  test("the real signer is required: a locally signed quote fails the pinned key", () => {
    expect(xmoneyQuoteProblems(make(), want(), undefined, NOW).some((m) => m.includes("signature"))).toBe(true);
  });
  test("a USDC quote checked as the ETH leg, or a swapped recipient, is caught", () => {
    expect(check(make(), want("eth")).some((m) => m.includes("destinationAsset"))).toBe(true);
    const q = clone(make());
    q.quoteRequest.recipient = "0x2222222222222222222222222222222222222222";
    const p = check(q);
    expect(p.some((m) => m.includes("quoteRequest.recipient"))).toBe(true);
    expect(p.some((m) => m.includes("signature"))).toBe(true);
  });
  test("own-wallet deposit, missing deposit, memo, past deadline, wrong amount and a half-lost leg are each refused", () => {
    const own = make(); own.quote.depositAddress = WALLET;
    expect(check(signed(own)).some((m) => m.includes("own wallet"))).toBe(true);
    const none = make(); none.quote.depositAddress = undefined;
    expect(check(signed(none)).some((m) => m.includes("depositAddress"))).toBe(true);
    const memo = make(); memo.quote.depositMemo = "x";
    expect(check(signed(memo)).some((m) => m.includes("depositMemo"))).toBe(true);
    const late = make(); late.quote.deadline = new Date(NOW - 1).toISOString();
    expect(check(signed(late)).some((m) => m.includes("deadline"))).toBe(true);
    expect(check(make("usdc", AMOUNT + 1n)).some((m) => m.includes("amount"))).toBe(true);
    const lost = make(); lost.quote.amountOutUsd = "4";
    expect(check(signed(lost)).some((m) => m.includes("more than half lost"))).toBe(true);
    const noUsd = make(); noUsd.quote.amountOutUsd = "";
    expect(check(signed(noUsd)).some((m) => m.includes("amountOutUsd"))).toBe(true);
  });
  test("the view carries the leg's decimals, deposit and the earlier deadline", () => {
    const v = xmoneyLegView(make("eth", XMONEY_GAS_ZATS), "eth");
    expect(v.decimals).toBe(18);
    expect(v.depositAddress).toBe(DEPOSIT_ETH);
    expect(v.deadline).toBe(new Date(NOW + 900_000).toISOString());
    expect(xmoneyLegView(make(), "usdc").decimals).toBe(6);
  });
  test("the status view maps 1Click states and shows the Base delivery only when done", () => {
    expect(xmoneyStatusView("unknown")).toEqual({ state: "waiting", deliveredOut: null, refundedZats: null, baseTx: null });
    expect(xmoneyStatusView({ status: "SUCCESS", swapDetails: { amountOut: "9580167", destinationChainTxHashes: [{ hash: TX.toUpperCase().replace("0X", "0x") }] } })).toEqual({ state: "done", deliveredOut: "9580167", refundedZats: null, baseTx: TX });
    expect(xmoneyStatusView({ status: "REFUNDED", swapDetails: { refundedAmount: "999000" } })).toMatchObject({ state: "refunded", refundedZats: "999000", deliveredOut: null });
    expect(xmoneyStatusView({ status: "PROCESSING", swapDetails: { amountOut: "1" } })).toMatchObject({ state: "processing", deliveredOut: null });
  });
});

describe("routes", () => {
  let quoteCalls: { destinationAsset: string; amount: string }[];
  let builtDeposits: { address: string; amountZats: bigint }[][];
  let peerCalls: unknown[];
  let deps: XmoneyDeps;
  // Real-shaped calldata: approve(escrow, amount) with the SDK's attribution suffix, createDeposit(tuple), withdrawDeposit(id), pruneExpiredIntents(id).
  const word = (v: bigint | string) => BigInt(v).toString(16).padStart(64, "0");
  const approveData = (amount: bigint, spender = PEER_ESCROW) => "0x095ea7b3" + word(spender) + word(amount) + "abcd";
  const approve = { to: BASE_USDC, data: approveData(9_580_167n), value: 0n, chainId: 8453 };
  // createDeposit(CreateDepositParams), encoded with the real EscrowV2 ABI (test/peer-order.ts); the engine decodes every field of it.
  const createData = (amount: bigint, token: string = BASE_USDC) => orderData(amount, { token });
  const create = { to: PEER_ESCROW, data: createData(9_580_167n), value: 0n, chainId: 8453 };
  const withdraw = (id: bigint) => ({ to: PEER_ESCROW, data: "0x33289a46" + word(id), value: 0n, chainId: 8453 });
  const prune = (id: bigint) => ({ to: PEER_ESCROW, data: "0x3abb7c06" + word(id), value: 0n, chainId: 8453 });
  const prepared = (txs: PeerPrepared["txs"] = [approve, create]): PeerPrepared => ({ txs, steps: [{ kind: "approve", description: "a" }, { kind: "createDeposit", description: "c" }] });
  const client = (over: Partial<OneClickClient> = {}): OneClickClient => ({
    quote: async (body) => { quoteCalls.push(body); return make(body.destinationAsset === BASE_ETH_ASSET ? "eth" : "usdc", BigInt(body.amount)); },
    status: async () => ({ kind: "ok", body: { status: "PROCESSING" } }),
    submitDeposit: async () => {},
    ...over,
  });
  const peer = (over: Partial<PeerClient> = {}): PeerClient => ({
    prepare: async (amount, handle) => { peerCalls.push({ amount, handle }); return prepared(); },
    finalize: async (r) => { peerCalls.push({ finalize: r.transactionHash }); return { depositId: "42" }; },
    order: async (depositId) => ({ json: { depositId, state: "awaiting-buyer" }, explain: "Waiting for a buyer." }),
    prepareWithdraw: async (depositId) => { peerCalls.push({ withdraw: depositId }); return prepared([withdraw(42n)]); },
    ...over,
  });
  const base = (over: Partial<BaseReader> = {}): BaseReader => ({
    usdcBalance: async () => 9_580_167n,
    ethBalance: async () => BASE_MIN_GAS_WEI,
    receipt: async (): Promise<BaseReceipt | null> => ({ transactionHash: TX, status: "success", logs: [], from: BASE, to: PEER_ESCROW }),
    ...over,
  });
  const post = (path: string, body: unknown) => new Request(`http://x/api/xmoney${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const get = (path: string) => new Request(`http://x/api/xmoney${path}`);
  const good = { mint: MINT, wallet: WALLET, baseAddress: BASE, handle: "@soligxbt" };
  const call = (req: Request, d: XmoneyDeps = deps, ip: string | null = "203.0.113.5") => handleXmoneyRoute(req, new URL(req.url), { ip }, d);
  interface Leg { leg: string; amountInZats: string; depositAddress: string; decimals: number }
  interface Body { txBase64: string; claimedZats: string; handle: string; legs: Leg[]; txs: unknown[]; steps: { kind: string }[]; depositId: string }
  const body = async (p: Promise<Response | null>): Promise<Body> => (await (await p)!.json()) as Body;
  const failure = async (p: Promise<unknown>): Promise<ApiFail> => { try { await p; } catch (e) { return e as ApiFail; } throw new Error("did not fail"); };

  beforeEach(() => {
    clearXmoneyLimiters();
    quoteCalls = []; builtDeposits = []; peerCalls = [];
    deps = {
      signer: SIGNER, client: client(), peer: peer(), base: base(), enabled: true, now: () => NOW,
      planClaim: async () => ({ kind: "curve", claimableZats: AMOUNT }),
      buildClaimTx: async (_m, _w, _k, deposits) => { builtDeposits.push(deposits); return "dHg="; },
    };
  });

  test("the constants say US only and name the escrow", async () => {
    const r = await call(get(""));
    expect(await r!.json()).toMatchObject({ usOnly: true, escrow: PEER_ESCROW, chainId: 8453, minZats: XMONEY_MIN_ZATS.toString() });
  });

  test("off, the whole route is 404", async () => {
    expect((await failure(call(get(""), { ...deps, enabled: false }))).status).toBe(404);
  });

  test("the chain's claimable amount is quoted, not any client number; with gas on Base there is one leg", async () => {
    const b = await body(call(post("/claim-quote", { ...good, amountZats: "5" })));
    expect(b.txBase64).toBe("dHg=");
    expect(b.claimedZats).toBe(AMOUNT.toString());
    expect(b.handle).toBe("soligxbt");
    expect(b.legs).toHaveLength(1);
    expect(b.legs[0]).toMatchObject({ leg: "usdc", amountInZats: AMOUNT.toString(), depositAddress: DEPOSIT_USDC, decimals: 6 });
    expect(quoteCalls).toHaveLength(1);
    expect(builtDeposits[0]).toEqual([{ address: DEPOSIT_USDC, amountZats: AMOUNT }]);
  });

  test("an address without ETH gets a gas leg carved out of the same claim, also when Base cannot be read", async () => {
    for (const d of [{ ...deps, base: base({ ethBalance: async () => 0n }) }, { ...deps, base: base({ ethBalance: async () => { throw new Error("down"); } }) }]) {
      clearXmoneyLimiters(); builtDeposits = []; quoteCalls = [];
      const b = await body(call(post("/claim-quote", good), d));
      expect(b.legs.map((l) => [l.leg, l.amountInZats])).toEqual([["usdc", (AMOUNT - XMONEY_GAS_ZATS).toString()], ["eth", XMONEY_GAS_ZATS.toString()]]);
      expect(builtDeposits[0]).toEqual([{ address: DEPOSIT_USDC, amountZats: AMOUNT - XMONEY_GAS_ZATS }, { address: DEPOSIT_ETH, amountZats: XMONEY_GAS_ZATS }]);
      expect(quoteCalls.map((q) => q.destinationAsset)).toEqual([BASE_USDC_ASSET, BASE_ETH_ASSET]);
    }
  });

  test("below the minimum after the gas leg nothing is quoted", async () => {
    const d = { ...deps, base: base({ ethBalance: async () => 0n }), planClaim: async () => ({ kind: "curve" as const, claimableZats: XMONEY_MIN_ZATS + XMONEY_GAS_ZATS - 1n }) };
    const f = await failure(call(post("/claim-quote", good), d));
    expect([f.status, f.code]).toEqual([400, "bad_amount"]);
    expect(quoteCalls).toHaveLength(0);
  });

  test("a non-creator is 403, an unknown coin 404, nothing to claim 400", async () => {
    const { CreatorClaimError } = await import("../src/dbc/creatorClaim");
    const fails = async (code: "not_creator" | "unknown_mint" | "nothing_to_claim") => failure(call(post("/claim-quote", good), { ...deps, planClaim: async () => { throw new CreatorClaimError(code); } }));
    expect((await fails("not_creator")).status).toBe(403);
    expect((await fails("unknown_mint")).status).toBe(404);
    expect((await fails("nothing_to_claim")).status).toBe(400);
  });

  test("a bad handle, a bad Base address and a bad kind are each 400 before any quote", async () => {
    expect((await failure(call(post("/claim-quote", { ...good, handle: "x.com/soligxbt" })))).code).toBe("bad_handle");
    expect((await failure(call(post("/claim-quote", { ...good, baseAddress: BASE.slice(0, 41) + "g" })))).code).toBe("bad_base_address");
    expect((await failure(call(post("/claim-quote", { ...good, kind: "all" })))).code).toBe("bad_request");
    expect(quoteCalls).toHaveLength(0);
  });

  test("a quote that fails a check is refused as 502 and no transaction is built", async () => {
    const d = { ...deps, client: client({ quote: async () => { const q = make(); q.quote.depositAddress = WALLET; return signed(q); } }) };
    expect((await failure(call(post("/claim-quote", good), d))).status).toBe(502);
    expect(builtDeposits).toHaveLength(0);
  });

  test("the quote limiter holds the sixth request per address and lets loopback through", async () => {
    for (let i = 0; i < 6; i++) await call(post("/claim-quote", good));
    expect((await failure(call(post("/claim-quote", good)))).status).toBe(429);
    expect((await call(post("/claim-quote", good), deps, "127.0.0.1"))!.status).toBe(200);
  });

  test("status reads 1Click by deposit address", async () => {
    expect(await (await call(get(`/status?depositAddress=${DEPOSIT_USDC}`)))!.json()).toMatchObject({ state: "processing" });
    expect((await failure(call(get("/status?depositAddress=nope")))).status).toBe(400);
  });

  test("prepare checks USDC and ETH on Base before asking Peer, then hands back only the approve and the escrow call", async () => {
    const b = await body(call(post("/prepare", { baseAddress: BASE, handle: "soligxbt", amountUsdc: "9580167" })));
    expect(b.txs).toEqual([{ to: BASE_USDC, data: approve.data, value: "0", chainId: 8453 }, { to: PEER_ESCROW, data: create.data, value: "0", chainId: 8453 }]);
    expect(b.steps.map((s) => s.kind)).toEqual(["approve", "createDeposit"]);
    expect(peerCalls).toEqual([{ amount: 9_580_167n, handle: "soligxbt" }]);
    expect((await failure(call(post("/prepare", { baseAddress: BASE, handle: "soligxbt", amountUsdc: "9580168" })))).code).toBe("insufficient_usdc");
    expect((await failure(call(post("/prepare", { baseAddress: BASE, handle: "soligxbt", amountUsdc: "1" }), { ...deps, base: base({ ethBalance: async () => BASE_MIN_GAS_WEI - 1n }) }))).code).toBe("insufficient_gas");
  });

  test("a prepared order is decoded: anything but approve(escrow, this amount) then createDeposit on the escrow is refused", async () => {
    const amount = 9_580_167n;
    const bad: PeerPrepared["txs"][] = [
      [approve, { ...create, to: "0x3333333333333333333333333333333333333333" }],
      [approve, { ...create, chainId: 1 }],
      [approve, { ...create, value: 1n }],
      [approve, { ...create, data: "zz" }],
      [approve, { ...create, data: "0x33289a46" + word(1n) }], // withdraw instead of createDeposit
      [{ ...approve, data: approveData(amount, "0x3333333333333333333333333333333333333333") }, create], // another spender
      [{ ...approve, data: approveData(amount + 1n) }, create], // more than the order
      [{ ...approve, data: approveData(amount - 1n) }, create], // less than the order
      [{ ...approve, data: "0xa9059cbb" + word(PEER_ESCROW) + word(amount) }, create], // transfer, not approve
      [{ ...approve, data: "0x39509351" + word(PEER_ESCROW) + word(amount) }, create], // increaseAllowance
      [{ ...approve, data: "0x095ea7b3" + word(PEER_ESCROW) }, create], // truncated
      [approve, { ...create, data: createData(amount + 1n) }], // deposit of more than approved
      [approve, { ...create, data: createData(amount - 1n) }], // deposit of less than the order
      [approve, { ...create, data: createData(amount, "0x4444444444444444444444444444444444444444") }], // another token
      [approve, { ...create, data: orderData(amount, { delegate: "0x4444444444444444444444444444444444444444" }) }], // a delegate who could change the deposit
      [approve, { ...create, data: orderData(amount, { retainOnEmpty: true }) }], // kept open after it is paid out
      [approve, { ...create, data: PEER_SELECTOR.createDeposit + word(32n) + word(BASE_USDC) }], // truncated deposit
      [create, approve], // swapped
      [approve], // lone approve
      [create], // lone deposit
      [approve, create, create],
    ];
    for (const txs of bad) {
      clearXmoneyLimiters();
      const d = { ...deps, peer: peer({ prepare: async () => prepared(txs) }) };
      expect((await failure(call(post("/prepare", { baseAddress: BASE, handle: "soligxbt", amountUsdc: amount.toString() }), d))).status).toBe(502);
    }
    clearXmoneyLimiters();
    const upper = { ...deps, peer: peer({ prepare: async () => prepared([{ ...approve, to: BASE_USDC.toUpperCase().replace("0X", "0x"), data: approve.data.toUpperCase().replace("0X", "0x") }, create]) }) };
    expect((await body(call(post("/prepare", { baseAddress: BASE, handle: "soligxbt", amountUsdc: amount.toString() }), upper))).txs).toHaveLength(2);
  });

  test("a prepared withdraw is decoded: withdrawDeposit of this deposit number, at most after pruneExpiredIntents of the same", async () => {
    const ok = async (txs: PeerPrepared["txs"], depositId: string) => {
      clearXmoneyLimiters();
      return body(call(post("/withdraw-prepare", { depositId }), { ...deps, peer: peer({ prepareWithdraw: async () => prepared(txs) }) }));
    };
    const refused = async (txs: PeerPrepared["txs"], depositId: string, status = 502) => {
      clearXmoneyLimiters();
      expect((await failure(call(post("/withdraw-prepare", { depositId }), { ...deps, peer: peer({ prepareWithdraw: async () => prepared(txs) }) }))).status).toBe(status);
    };
    expect((await ok([withdraw(42n)], "42")).txs).toHaveLength(1);
    expect((await ok([prune(42n), withdraw(42n)], "42")).txs).toHaveLength(2);
    expect((await ok([withdraw(42n)], `${PEER_ESCROW}_42`)).txs).toHaveLength(1);
    await refused([withdraw(43n)], "42");
    await refused([prune(43n), withdraw(42n)], "42");
    await refused([withdraw(42n), prune(42n)], "42");
    await refused([approve, withdraw(42n)], "42");
    await refused([{ ...withdraw(42n), to: BASE_USDC }], "42");
    await refused([withdraw(42n)], "0x3333333333333333333333333333333333333333_42", 400);
    await refused([withdraw(42n)], "forty-two", 400);
  });

  test("Peer's payee errors are 400 bad_handle, anything else 502", async () => {
    const err = (code: string) => Object.assign(new Error(code), { code });
    const d = (code: string) => ({ ...deps, peer: peer({ prepare: async () => { throw err(code); } }) });
    expect((await failure(call(post("/prepare", { baseAddress: BASE, handle: "soligxbt", amountUsdc: "1" }), d("PAYEE_REGISTRATION_FAILED")))).code).toBe("bad_handle");
    clearXmoneyLimiters();
    expect((await failure(call(post("/prepare", { baseAddress: BASE, handle: "soligxbt", amountUsdc: "1" }), d("INDEXER_UNAVAILABLE")))).status).toBe(502);
  });

  test("finalize reads the receipt itself: pending is 409, reverted 400, a non-escrow call 400, success returns the order", async () => {
    const b = await body(call(post("/finalize", { txHash: TX })));
    expect(b).toMatchObject({ depositId: "42", txHash: TX, explain: "Waiting for a buyer." });
    expect(peerCalls).toEqual([{ finalize: TX }]);
    expect((await failure(call(post("/finalize", { txHash: TX }), { ...deps, base: base({ receipt: async () => null }) }))).code).toBe("pending");
    expect((await failure(call(post("/finalize", { txHash: TX }), { ...deps, base: base({ receipt: async () => ({ transactionHash: TX, status: "reverted", logs: [], from: BASE, to: PEER_ESCROW }) }) }))).code).toBe("reverted");
    expect((await failure(call(post("/finalize", { txHash: TX }), { ...deps, base: base({ receipt: async () => ({ transactionHash: TX, status: "success", logs: [], from: BASE, to: BASE_USDC }) }) }))).code).toBe("not_a_peer_deposit");
    expect((await failure(call(post("/finalize", { txHash: "0x12" })))).status).toBe(400);
  });

  test("order and withdraw-prepare go by deposit id", async () => {
    expect(await (await call(get("/order?depositId=42")))!.json()).toMatchObject({ depositId: "42", order: { state: "awaiting-buyer" } });
    expect((await failure(call(get("/order?depositId=../x")))).status).toBe(400);
    const w = await body(call(post("/withdraw-prepare", { depositId: "42" })));
    expect(w.txs).toHaveLength(1);
    expect(peerCalls).toEqual([{ withdraw: "42" }]);
    const d = { ...deps, peer: peer({ order: async () => { throw Object.assign(new Error("ORDER_NOT_FOUND"), { code: "ORDER_NOT_FOUND" }); } }) };
    expect((await failure(call(get("/order?depositId=9"), d))).status).toBe(404);
  });

  test("other paths are left alone", async () => {
    expect(await call(new Request("http://x/api/coins"))).toBeNull();
  });
});
