// "Sell and send to my Zcash address": the quote request, the checks a quote must pass before a transfer is offered, and the routes.
// No real signed sell quote exists yet (a live one is taken at the real test), so quotes here are signed with a local test key passed as the signer.
import { beforeEach, describe, expect, test } from "bun:test";
import bs58 from "bs58";
import { generateKeyPairSync, sign } from "node:crypto";
import { Keypair } from "@solana/web3.js";
import { clearOfframpLimiters, handleOfframpRoute, type OfframpDeps } from "../src/api/offrampRoutes";
import { ApiFail } from "../src/api/validate";
import { quoteSigningMessage, type OneClickClient, type QuoteResponse } from "../src/swap/near1click-api";
import { OFFRAMP_MAX_ZATS, OFFRAMP_MIN_ZATS, buildOfframpQuoteRequest, isUnifiedZcashAddress, offrampQuoteProblems, offrampQuoteView } from "../src/swap/offramp";

const NOW = Date.parse("2026-11-06T23:00:00Z");
const U1 = "u1aavwj6q2kray6734jmy8a3zu9h5ax8r9ctslwemryyt9mmn5x95ntxc24aeplxarceh8u82gzghtrqj0jvpqehfgdnk4gd5xhsuql0csvrk99rfxuzf8vf74uxe34uxw8uy70y5dmml2qr3wsx5xnswqhs2ruex0a69u7sy97q38h5fn";
const WALLET = Keypair.generate().publicKey.toBase58();
const DEPOSIT = Keypair.generate().publicKey.toBase58();
const AMOUNT = 1_000_000n;

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const SIGNER = "ed25519:" + bs58.encode(publicKey.export({ format: "der", type: "spki" }).subarray(-32));
const signed = (r: Omit<QuoteResponse, "signature">): QuoteResponse => {
  const resp = { ...r, signature: "" } as QuoteResponse;
  resp.signature = "ed25519:" + bs58.encode(sign(null, quoteSigningMessage(resp), privateKey));
  return resp;
};
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const make = (amount = AMOUNT, recipient = U1): QuoteResponse => {
  const quoteRequest = buildOfframpQuoteRequest({ amountZats: amount, recipient, refundTo: WALLET, deadlineMs: NOW + 900_000 }) as QuoteResponse["quoteRequest"];
  const out = amount - 32_000n - 1_000n;
  return signed({
    correlationId: "t", timestamp: new Date(NOW).toISOString(), quoteRequest,
    quote: {
      amountIn: amount.toString(), amountInFormatted: "x", amountInUsd: "1", minAmountIn: amount.toString(), amountOut: out.toString(), amountOutFormatted: "x",
      amountOutUsd: "1", minAmountOut: (out - 9_000n).toString(), depositAddress: DEPOSIT, deadline: new Date(NOW + 3_600_000).toISOString(), timeEstimate: 135,
      withdrawFee: "32000", refundFee: "754",
    } as QuoteResponse["quote"],
  });
};
const want = { amountZats: AMOUNT, recipient: U1, wallet: WALLET };
const check = (r: QuoteResponse, w = want) => offrampQuoteProblems(r, w, SIGNER, NOW);

describe("zcash address shape", () => {
  test("accepts a unified address, refuses a t-address, a Solana key and junk", () => {
    expect(isUnifiedZcashAddress(U1)).toBe(true);
    expect(isUnifiedZcashAddress("t1P7WGGmc51ebY5Mka1Bd53ufu8YLyQf4JE")).toBe(false);
    expect(isUnifiedZcashAddress(WALLET)).toBe(false);
    expect(isUnifiedZcashAddress(U1.toUpperCase())).toBe(false);
    expect(isUnifiedZcashAddress(`${U1}\n`)).toBe(false);
    expect(isUnifiedZcashAddress(null)).toBe(false);
  });
});

describe("quote request", () => {
  test("goes from Solana ZEC to native ZEC, to the named address, refunding to the wallet", () => {
    const r = buildOfframpQuoteRequest({ amountZats: AMOUNT, recipient: U1, refundTo: WALLET, deadlineMs: NOW });
    expect(r.originAsset).toBe("1cs_v1:sol:spl:A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS");
    expect(r.destinationAsset).toBe("nep141:zec.omft.near");
    expect(r).toMatchObject({ dry: false, swapType: "EXACT_INPUT", depositType: "ORIGIN_CHAIN", recipientType: "DESTINATION_CHAIN", refundType: "ORIGIN_CHAIN", amount: "1000000", recipient: U1, refundTo: WALLET });
  });
});

describe("quote checks", () => {
  test("a good signed quote passes", () => expect(check(make())).toEqual([]));
  test("the real signer is required: a locally signed quote fails the pinned key", () => {
    expect(offrampQuoteProblems(make(), want, undefined, NOW).some((m) => m.includes("signature"))).toBe(true);
  });
  test("a swapped recipient is caught by the echo check and the signature", () => {
    const q = clone(make());
    q.quoteRequest.recipient = "u1evil";
    const p = check(q);
    expect(p.some((m) => m.includes("quoteRequest.recipient"))).toBe(true);
    expect(p.some((m) => m.includes("signature"))).toBe(true);
  });
  test("a deposit address that is the holder's own, missing, or a memo-carrying one is refused", () => {
    const own = make(); own.quote.depositAddress = WALLET;
    expect(check(signed(own)).some((m) => m.includes("own wallet"))).toBe(true);
    const none = make(); none.quote.depositAddress = undefined;
    expect(check(signed(none)).some((m) => m.includes("depositAddress"))).toBe(true);
    const memo = make(); memo.quote.depositMemo = "x";
    expect(check(signed(memo)).some((m) => m.includes("depositMemo"))).toBe(true);
  });
  test("a different amount, a past deadline and a poor rate are each refused", () => {
    expect(check(make(AMOUNT + 1n)).some((m) => m.includes("amount"))).toBe(true);
    const late = make(); late.quote.deadline = new Date(NOW - 1).toISOString();
    expect(check(signed(late)).some((m) => m.includes("deadline"))).toBe(true);
    const poor = make(); poor.quote.minAmountOut = "400000";
    expect(check(signed(poor)).some((m) => m.includes("least accepted"))).toBe(true);
  });
  test("the view shows the fee and the earlier of the two deadlines", () => {
    const v = offrampQuoteView(make());
    expect(v.feeZats).toBe("33000");
    expect(v.deadline).toBe(new Date(NOW + 900_000).toISOString());
    expect(v.depositAddress).toBe(DEPOSIT);
  });
});

describe("routes", () => {
  let quoteCalls: unknown[];
  let deps: OfframpDeps;
  const client = (over: Partial<OneClickClient> = {}): OneClickClient => ({
    quote: async (body) => { quoteCalls.push(body); return make(); },
    status: async () => ({ kind: "ok", body: { status: "PROCESSING" } }),
    submitDeposit: async () => {},
    ...over,
  });
  const post = (body: unknown) => new Request("http://x/api/offramp/quote", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const good = { amountZats: AMOUNT.toString(), wallet: WALLET, zcashAddress: U1 };
  const call = (req: Request, d: OfframpDeps = deps, ip: string | null = "203.0.113.5") => handleOfframpRoute(req, new URL(req.url), { ip }, d);
  const failure = async (p: Promise<unknown>): Promise<ApiFail> => { try { await p; } catch (e) { return e as ApiFail; } throw new Error("did not fail"); };

  // Without `signer` the route checks 1Click's pinned key, so a locally signed quote is refused; with it, the full pass can run.
  beforeEach(() => { quoteCalls = []; clearOfframpLimiters(); deps = { client: client(), enabled: true, now: () => NOW, buildTx: async () => "dHg=",
    planClaim: async () => ({ kind: "curve", claimableZats: AMOUNT }), buildClaimTx: async () => "Y2xhaW0=" }; });

  describe("claim straight to a shielded address", () => {
    const MINT = Keypair.generate().publicKey.toBase58();
    const claimPost = (body: unknown) => new Request("http://x/api/offramp/claim-quote", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const claimGood = { mint: MINT, wallet: WALLET, zcashAddress: U1 };
    test("quotes the amount the chain says is claimable, never a client number, and builds claim + deposit for it", async () => {
      let args: unknown[] = [];
      const r = await call(claimPost({ ...claimGood, amountZats: "999999999" }), { ...deps, signer: SIGNER, buildClaimTx: async (...a: unknown[]) => { args = a; return "Y2xhaW0="; } });
      const body = await r!.json();
      expect(body).toMatchObject({ depositAddress: DEPOSIT, txBase64: "Y2xhaW0=", kind: "curve", claimedZats: AMOUNT.toString() });
      expect(args).toEqual([MINT, WALLET, "curve", DEPOSIT, AMOUNT]);
      expect((quoteCalls[0] as { amount: string; refundTo: string }).amount).toBe(AMOUNT.toString());
      expect((quoteCalls[0] as { refundTo: string }).refundTo).toBe(WALLET);
    });
    test("below the swap minimum nothing is quoted or built", async () => {
      let built = false;
      const f = await failure(call(claimPost(claimGood), { ...deps, planClaim: async () => ({ kind: "curve", claimableZats: OFFRAMP_MIN_ZATS - 1n }), buildClaimTx: async () => { built = true; return "x"; } }));
      expect(f.status).toBe(400);
      expect(quoteCalls.length).toBe(0);
      expect(built).toBe(false);
    });
    test("a wallet that is not the creator is 403 before any quote", async () => {
      const { CreatorClaimError } = await import("../src/dbc/creatorClaim");
      const f = await failure(call(claimPost(claimGood), { ...deps, planClaim: async () => { throw new CreatorClaimError("not_creator"); } }));
      expect(f.status).toBe(403);
      expect(quoteCalls.length).toBe(0);
    });
    test("a transparent address, bad mint or bad kind never reach the chain or 1Click", async () => {
      for (const patch of [{ zcashAddress: "t1P7WGGmc51ebY5Mka1Bd53ufu8YLyQf4JE" }, { mint: "nope" }, { kind: "x" }, { wallet: "nope" }])
        expect((await failure(call(claimPost({ ...claimGood, ...patch })))).status).toBe(400);
      expect(quoteCalls.length).toBe(0);
    });
    test("a transparent address works only when asked for out loud, and then only a transparent one", async () => {
      const T = "t1P7WGGmc51ebY5Mka1Bd53ufu8YLyQf4JE";
      const tdeps = { ...deps, signer: SIGNER, client: client({ quote: async (b) => { quoteCalls.push(b); return make(AMOUNT, T); } }) };
      const r = await call(claimPost({ ...claimGood, zcashAddress: T, transparent: true }), tdeps);
      expect(r!.status).toBe(200);
      expect((quoteCalls[0] as { recipient: string }).recipient).toBe(T);
      for (const body of [{ ...claimGood, zcashAddress: T }, { ...claimGood, transparent: true }, { ...claimGood, transparent: "yes" }, { ...claimGood, zcashAddress: T, transparent: false }])
        expect((await failure(call(claimPost(body)))).status).toBe(400);
      expect(quoteCalls.length).toBe(1);
    });
    test("a quote not signed by 1Click is refused and no transaction is built", async () => {
      let built = false;
      const f = await failure(call(claimPost(claimGood), { ...deps, buildClaimTx: async () => { built = true; return "x"; } }));
      expect(f.status).toBe(502);
      expect(built).toBe(false);
    });
  });

  test("off outside mainnet", async () => {
    expect((await failure(call(post(good), { ...deps, enabled: false }))).status).toBe(404);
  });
  test("bad input never reaches 1Click", async () => {
    for (const patch of [{ amountZats: (OFFRAMP_MIN_ZATS - 1n).toString() }, { amountZats: (OFFRAMP_MAX_ZATS + 1n).toString() }, { amountZats: "1e6" }, { wallet: "nope" }, { zcashAddress: "t1P7WGGmc51ebY5Mka1Bd53ufu8YLyQf4JE" }]) {
      expect((await failure(call(post({ ...good, ...patch })))).status).toBe(400);
    }
    expect(quoteCalls.length).toBe(0);
  });
  test("a quote not signed by 1Click is refused as 502 and no transfer is built", async () => {
    let built = false;
    const f = await failure(call(post(good), { ...deps, buildTx: async () => { built = true; return "x"; } }));
    expect(f.status).toBe(502);
    expect(built).toBe(false);
  });
  test("a good signed quote returns the view and the unsigned transfer, built for the wallet and the deposit address", async () => {
    let args: unknown[] = [];
    const r = await call(post(good), { ...deps, signer: SIGNER, buildTx: async (...a: unknown[]) => { args = a; return "dHg="; } });
    const body = await r!.json();
    expect(body).toMatchObject({ depositAddress: DEPOSIT, txBase64: "dHg=", amountInZats: "1000000", feeZats: "33000" });
    expect(args).toEqual([WALLET, DEPOSIT, AMOUNT]);
  });
  test("a good quote but an empty balance is 400, a chain outage 502", async () => {
    const { OfframpTxError } = await import("../src/swap/offrampTx");
    expect((await failure(call(post(good), { ...deps, signer: SIGNER, buildTx: async () => { throw new OfframpTxError("insufficient_balance"); } }))).status).toBe(400);
    expect((await failure(call(post(good), { ...deps, signer: SIGNER, buildTx: async () => { throw new Error("rpc"); } }))).status).toBe(502);
  });
  test("1Click errors map: bad address 400, outage 502", async () => {
    const bad = await failure(call(post(good), { ...deps, client: client({ quote: async () => { throw new Error('1Click quote failed: HTTP 400 {"message":"recipient is not valid"}'); } }) }));
    expect(bad.status).toBe(400);
    const down = await failure(call(post(good), { ...deps, client: client({ quote: async () => { throw new Error("1Click quote failed: HTTP 503"); } }) }));
    expect(down.status).toBe(502);
  });
  test("quotes are limited per address", async () => {
    for (let i = 0; i < 6; i++) await failure(call(post(good)));
    expect((await failure(call(post(good)))).status).toBe(429);
  });
  test("status takes a Solana deposit address only", async () => {
    expect((await failure(call(new Request("http://x/api/offramp/status?depositAddress=../../etc")))).status).toBe(400);
    expect((await failure(call(new Request("http://x/api/offramp/status?depositAddress=t1P7WGGmc51ebY5Mka1Bd53ufu8YLyQf4JE")))).status).toBe(400);
    expect((await call(new Request(`http://x/api/offramp/status?depositAddress=${DEPOSIT}`)))!.status).toBe(200);
  });
  test("sell status reports a Zcash transaction, never a Solana one, and refunds", async () => {
    const txid = "ab".repeat(32);
    const st = (body: unknown) => call(new Request(`http://x/api/offramp/status?depositAddress=${DEPOSIT}`), { ...deps, client: client({ status: async () => ({ kind: "ok", body: body as never }) }) }).then((r) => r!.json() as Promise<Record<string, unknown>>);
    expect(await st({ status: "SUCCESS", swapDetails: { amountOut: "116875", destinationChainTxHashes: [{ hash: txid }] } })).toEqual({ state: "done", sentZats: "116875", refundedZats: null, zcashTx: txid });
    expect((await st({ status: "SUCCESS", swapDetails: { amountOut: "1", destinationChainTxHashes: [{ hash: "../x" }] } })).zcashTx).toBeNull();
    expect(await st({ status: "REFUNDED", swapDetails: { refundedAmount: "150000" } })).toMatchObject({ state: "refunded", refundedZats: "150000" });
  });
  test("on the private route the Zcash txid and amount stay out of the public status", async () => {
    const txid = "ab".repeat(32);
    const r = await call(new Request(`http://x/api/offramp/status?depositAddress=${DEPOSIT}`), { ...deps, confidential: true, client: client({ status: async () => ({ kind: "ok", body: { status: "SUCCESS", swapDetails: { amountOut: "116875", destinationChainTxHashes: [{ hash: txid }] } } as never }) }) });
    expect(await r!.json()).toEqual({ state: "done", sentZats: null, refundedZats: null, zcashTx: null });
  });
  test("info lists the limits and other paths fall through", async () => {
    expect(await (await call(new Request("http://x/api/offramp")))!.json()).toMatchObject({ minZats: "150000", maxZats: "1000000000", withdrawFeeZats: "32000" });
    expect(await call(new Request("http://x/api/stats"))).toBeNull();
    expect((await failure(call(new Request("http://x/api/offramp/other")))).status).toBe(404);
  });
});
