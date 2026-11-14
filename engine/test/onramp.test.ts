// "Buy with ZEC": the quote request, the checks a quote must pass before a deposit address is shown, the status words, and the routes.
// The fixture is a real signed quote taken 2026-10-24 (nothing was sent to its deposit address): native ZEC -> Solana ZEC, 0.01 ZEC.
import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ONRAMP_LOOKUPS_PER_HOUR_PAD, ONRAMP_LOOKUPS_PER_MINUTE, clearOnrampLimiters, handleOnrampRoute, type OnrampDeps } from "../src/api/onrampRoutes";
import { ApiFail } from "../src/api/validate";
import type { OneClickClient, QuoteResponse, StatusResponse } from "../src/swap/near1click-api";
import {
  ONRAMP_MAX_ZATS, ONRAMP_MIN_ZATS, buildOnrampQuoteRequest, isTransparentZcashAddress, onrampQuoteProblems, onrampQuoteView, onrampStatusView,
} from "../src/swap/onramp";

const fixture = JSON.parse(readFileSync(join(import.meta.dir, "fixtures", "near1click-onramp-quote-2026-10-24.json"), "utf8")) as QuoteResponse;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const NOW = Date.parse("2026-10-24T23:00:00Z");
const WALLET = fixture.quoteRequest.recipient;
const REFUND = fixture.quoteRequest.refundTo;
const want = { amountZats: 1_000_000n, recipient: WALLET, refundTo: REFUND };
const check = (resp: QuoteResponse) => onrampQuoteProblems(resp, want, undefined, NOW);

describe("quote request", () => {
  test("pins both assets, the direction and the recipient", () => {
    const r = buildOnrampQuoteRequest({ amountZats: 1_000_000n, recipient: WALLET, refundTo: REFUND, deadlineMs: NOW });
    expect(r.originAsset).toBe("nep141:zec.omft.near");
    expect(r.destinationAsset).toBe("1cs_v1:sol:spl:A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS");
    expect(r).toMatchObject({ dry: false, swapType: "EXACT_INPUT", slippageTolerance: 100, recipientType: "DESTINATION_CHAIN", refundType: "ORIGIN_CHAIN", amount: "1000000" });
    expect(r.recipient).toBe(WALLET);
    expect(r.refundTo).toBe(REFUND);
  });
  test("the request built for the fixture's inputs matches what 1Click echoed", () => {
    const r = buildOnrampQuoteRequest({ amountZats: 1_000_000n, recipient: WALLET, refundTo: REFUND, deadlineMs: Date.parse(fixture.quoteRequest.deadline) });
    for (const k of Object.keys(r) as (keyof typeof r)[]) expect(fixture.quoteRequest[k]).toBe(r[k]);
  });
});

describe("quote checks", () => {
  test("the real quote passes, signature included (checked against 1Click's pinned key)", () => {
    expect(check(fixture)).toEqual([]);
  });
  test("a changed recipient is caught by the echo check and by the signature", () => {
    const q = clone(fixture);
    q.quoteRequest.recipient = "11111111111111111111111111111111";
    const p = check(q);
    expect(p.some((m) => m.includes("signature"))).toBe(true);
    expect(p.some((m) => m.includes("quoteRequest.recipient"))).toBe(true);
  });
  test("a deposit address that is not a Zcash transparent address is refused", () => {
    const q = clone(fixture);
    q.quote.depositAddress = "u1notatransparentaddress";
    expect(check(q).some((m) => m.includes("depositAddress"))).toBe(true);
  });
  test("the deadline shown is the one we asked for, not the address's longer expiry", () => {
    const v = onrampQuoteView(fixture);
    expect(v.deadline).toBe(fixture.quoteRequest.deadline);
    expect(Date.parse(fixture.quote.deadline!)).toBeGreaterThan(Date.parse(v.deadline));
  });

  test("a memo, a different amount, a past deadline and a poor rate are each refused", () => {
    const memo = clone(fixture); memo.quote.depositMemo = "x";
    expect(check(memo).some((m) => m.includes("depositMemo"))).toBe(true);
    expect(onrampQuoteProblems(fixture, { ...want, amountZats: 2_000_000n }, undefined, NOW).some((m) => m.includes("amountIn") || m.includes("amount"))).toBe(true);
    expect(onrampQuoteProblems(fixture, want, undefined, Date.parse("2026-10-28T00:00:00Z")).some((m) => m.includes("deadline"))).toBe(true);
    const poor = clone(fixture); poor.quote.amountOut = "500000"; poor.quote.minAmountOut = "490000";
    expect(check(poor).some((m) => m.includes("least accepted"))).toBe(true);
  });
  test("the view carries the figures the page shows", () => {
    const v = onrampQuoteView(fixture);
    expect(v.depositAddress).toBe(fixture.quote.depositAddress!);
    expect(v.amountInZats).toBe("1000000");
    expect(BigInt(v.feeZats)).toBe(1_000_000n - BigInt(fixture.quote.amountOut));
    expect(v.mint).toBe("A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS");
  });
});

describe("refund address shape", () => {
  test.each([
    ["t1asbZ2aQhQHAtxBG26wEWpPbHNNccx2pS6", true],
    ["t3Vz22vK5z2LcKEdg16Yv4FFneEL1zg9ojd", true],
    ["u1abc", false], ["zs1abcdefghijklmnopqrstuvwxyz0123456789", false], ["t1short", false], ["", false],
  ])("%s", (addr, ok) => expect(isTransparentZcashAddress(addr)).toBe(ok));
});

describe("status words", () => {
  const st = (status: StatusResponse["status"], swapDetails?: StatusResponse["swapDetails"]): StatusResponse => ({ status, swapDetails });
  test("all seven 1Click states map", () => {
    const states = ["PENDING_DEPOSIT", "KNOWN_DEPOSIT_TX", "INCOMPLETE_DEPOSIT", "PROCESSING", "SUCCESS", "REFUNDED", "FAILED"] as const;
    expect(states.map((s) => onrampStatusView(st(s)).state)).toEqual(["waiting", "seen", "short", "processing", "done", "refunded", "failed"]);
  });
  test("done carries what arrived and the transaction; others carry neither", () => {
    const tx = "5".repeat(88);
    expect(onrampStatusView(st("SUCCESS", { amountOut: "977547", destinationChainTxHashes: [{ hash: tx }] }))).toEqual({ state: "done", receivedZats: "977547", refundedZats: null, solanaTx: tx });
    expect(onrampStatusView(st("PROCESSING", { amountOut: "1" })).receivedZats).toBeNull();
    expect(onrampStatusView(st("SUCCESS", { amountOut: "x", destinationChainTxHashes: [{ hash: "<script>" }] }))).toMatchObject({ receivedZats: null, solanaTx: null });
  });
  test("done with no swap details (private rail) is done with nothing to show", () => {
    expect(onrampStatusView(st("SUCCESS"))).toEqual({ state: "done", receivedZats: null, refundedZats: null, solanaTx: null });
  });
  test("refunded carries the amount sent back", () => {
    expect(onrampStatusView(st("REFUNDED", { refundedAmount: "960000" })).refundedZats).toBe("960000");
  });
  test("an address 1Click does not know yet reads as waiting", () => {
    expect(onrampStatusView("unknown").state).toBe("waiting");
  });
});

describe("routes", () => {
  let quoteCalls: unknown[];
  let deps: OnrampDeps;
  const client = (over: Partial<OneClickClient> = {}): OneClickClient => ({
    quote: async (body) => { quoteCalls.push(body); return clone(fixture); },
    status: async () => ({ kind: "ok", body: { status: "PROCESSING" } }),
    submitDeposit: async () => {},
    ...over,
  });
  const post = (body: unknown) => new Request("http://x/api/onramp/quote", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const goodBody = { amountZats: "1000000", solanaAddress: WALLET, refundAddress: REFUND };
  const call = (req: Request, d: OnrampDeps = deps, ip: string | null = "203.0.113.5") => handleOnrampRoute(req, new URL(req.url), { ip }, d);
  const failure = async (p: Promise<unknown>): Promise<ApiFail> => { try { await p; } catch (e) { return e as ApiFail; } throw new Error("did not fail"); };

  beforeEach(() => { quoteCalls = []; clearOnrampLimiters(); deps = { client: client(), enabled: true, now: () => NOW }; });

  test("off outside mainnet", async () => {
    expect((await failure(call(post(goodBody), { ...deps, enabled: false }))).status).toBe(404);
  });
  test("a good request returns the checked quote and asked 1Click for the fixed assets", async () => {
    const res = (await call(post(goodBody)))!;
    expect(res.status).toBe(200);
    const body = await res.json() as { depositAddress: string; amountInZats: string };
    expect(body.depositAddress).toBe(fixture.quote.depositAddress!);
    expect(quoteCalls).toHaveLength(1);
    expect(quoteCalls[0]).toMatchObject({ dry: false, originAsset: "nep141:zec.omft.near", recipient: WALLET, refundTo: REFUND });
  });
  test("bad amount, wallet and refund address are refused before 1Click is asked", async () => {
    for (const [patch, code] of [
      [{ amountZats: String(ONRAMP_MIN_ZATS - 1n) }, "bad_amount"], [{ amountZats: String(ONRAMP_MAX_ZATS + 1n) }, "bad_amount"], [{ amountZats: "1.5" }, "bad_amount"],
      [{ solanaAddress: "nope" }, "bad_request"], [{ solanaAddress: "0".repeat(44) }, "bad_wallet"], [{ refundAddress: "u1" + "a".repeat(33) }, "bad_refund_address"],
    ] as const) {
      const f = await failure(call(post({ ...goodBody, ...patch })));
      expect([f.status, f.code]).toEqual([400, code]);
    }
    expect(quoteCalls).toHaveLength(0);
  });
  test("a quote that fails the checks is never shown", async () => {
    const bad = clone(fixture); bad.quote.depositAddress = "t1000000000000000000000000000000000";
    const f = await failure(call(post(goodBody), { ...deps, client: client({ quote: async () => bad }) }));
    expect([f.status, f.code]).toEqual([502, "swap_service_unavailable"]);
  });
  test("1Click down is a 502; 1Click refusing the refund address is the caller's 400", async () => {
    const down = await failure(call(post(goodBody), { ...deps, client: client({ quote: async () => { throw new Error("1Click quote failed: HTTP 503"); } }) }));
    expect(down.status).toBe(502);
    const refund = await failure(call(post(goodBody), { ...deps, client: client({ quote: async () => { throw new Error('1Click quote failed: HTTP 400 {"message":"refundTo is not valid"}'); } }) }));
    expect([refund.status, refund.code]).toEqual([400, "bad_refund_address"]);
  });
  test("an address is held to six quotes a minute", async () => {
    for (let i = 0; i < 6; i++) await call(post(goodBody));
    expect((await failure(call(post(goodBody)))).status).toBe(429);
    expect((await call(post(goodBody), deps, "203.0.113.99"))!.status).toBe(200);
  });
  test("status returns the trimmed view and rejects anything that is not a t-address", async () => {
    const res = (await call(new Request(`http://x/api/onramp/status?depositAddress=${fixture.quote.depositAddress}`)))!;
    expect(await res.json()).toEqual({ state: "processing", receivedZats: null, refundedZats: null, solanaTx: null });
    expect((await failure(call(new Request("http://x/api/onramp/status?depositAddress=../../etc")))).status).toBe(400);
  });
  describe("a done swap whose details the private rail withholds", () => {
    const done = () => client({ status: async () => ({ kind: "ok", body: { status: "SUCCESS" } }) });
    const sig = "4".repeat(88);
    const statusUrl = (extra = "") => new Request(`http://x/api/onramp/status?depositAddress=${fixture.quote.depositAddress}${extra}`);
    test("the amount and transaction are read from Solana when the caller names the recipient", async () => {
      const asked: [string, number][] = [];
      const d: OnrampDeps = { ...deps, client: done(), findDelivery: async (r, since) => { asked.push([r, since]); return { amountZats: "977547", signature: sig }; } };
      const res = (await call(statusUrl(`&recipient=${WALLET}&since=${NOW}`), d))!;
      expect(await res.json()).toEqual({ state: "done", receivedZats: "977547", refundedZats: null, solanaTx: sig });
      expect(asked).toEqual([[WALLET, NOW]]);
    });
    test("nothing visible on Solana yet: done, with the details marked withheld", async () => {
      const d: OnrampDeps = { ...deps, client: done(), findDelivery: async () => null };
      expect(await (await call(statusUrl(`&recipient=${WALLET}&since=${NOW}`), d))!.json()).toEqual({ state: "done", receivedZats: null, refundedZats: null, solanaTx: null, detailsWithheld: true });
    });
    test("a Solana read failure keeps the provider's state instead of failing the call", async () => {
      const d: OnrampDeps = { ...deps, client: done(), findDelivery: async () => { throw new Error("429"); } };
      expect(await (await call(statusUrl(`&recipient=${WALLET}&since=${NOW}`), d))!.json()).toMatchObject({ state: "done", detailsWithheld: true });
    });
    test("a quote the engine issued itself: details only for its own wallet, read against the record (time and bounds), never the caller's pair", async () => {
      const asked: unknown[] = [];
      const d: OnrampDeps = { ...deps, client: done(), findDelivery: async (r, since, bounds) => { asked.push([r, since, bounds]); return { amountZats: "977547", signature: sig }; } };
      expect((await call(post(goodBody)))!.status).toBe(200);
      // Another wallet, or no wallet at all, gets the state but not the details, and Solana is not asked at all.
      const other = "3cyJzmC7izcQJG2oPK7sBwrhj3Dx7BYuZ7Bzevujgf1c";
      expect(await (await call(statusUrl(`&recipient=${other}&since=1`), d))!.json()).toEqual({ state: "done", receivedZats: null, refundedZats: null, solanaTx: null, detailsWithheld: true });
      expect(await (await call(statusUrl(), d))!.json()).toMatchObject({ state: "done", detailsWithheld: true });
      expect(asked).toEqual([]);
      // The quote's own wallet gets them, looked up on the engine's terms whatever time it passes.
      expect(await (await call(statusUrl(`&recipient=${WALLET}&since=1`), d))!.json()).toMatchObject({ receivedZats: "977547", solanaTx: sig });
      expect(asked).toEqual([[WALLET, NOW, { minZats: 967_771n, maxZats: 1_000_000n }]]);
    });
    test("a caller's-word lookup (no record held) is answered but never remembered", async () => {
      let asked = 0;
      const d: OnrampDeps = { ...deps, client: done(), findDelivery: async () => { asked++; return { amountZats: "977547", signature: sig }; } };
      const other = "3cyJzmC7izcQJG2oPK7sBwrhj3Dx7BYuZ7Bzevujgf1c";
      for (let i = 0; i < 2; i++) expect(await (await call(statusUrl(`&recipient=${other}&since=1`), d))!.json()).toMatchObject({ receivedZats: "977547", solanaTx: sig });
      expect(asked).toBe(2);
      // What one caller claimed is not served to the next.
      expect(await (await call(statusUrl(`&recipient=${WALLET}&since=1`), d))!.json()).toMatchObject({ receivedZats: "977547", solanaTx: sig });
      expect(asked).toBe(3);
    });
    test("a recipient without a quote time, for a quote the engine does not hold, is refused before the provider is asked", async () => {
      let statusCalls = 0;
      const c = client({ status: async () => { statusCalls++; return { kind: "ok", body: { status: "SUCCESS" } }; } });
      const f = await failure(call(statusUrl(`&recipient=${WALLET}`), { ...deps, client: c }));
      expect([f.status, f.field]).toEqual([400, "since"]);
      expect(statusCalls).toBe(0);
    });
    test("a delivery once read against the engine's record is answered from memory: Solana is asked once however often its wallet polls", async () => {
      let asked = 0;
      const d: OnrampDeps = { ...deps, client: done(), findDelivery: async () => { asked++; return { amountZats: "977547", signature: sig }; } };
      expect((await call(post(goodBody)))!.status).toBe(200);
      for (let i = 0; i < 5; i++) expect(await (await call(statusUrl(`&recipient=${WALLET}`), d))!.json()).toMatchObject({ receivedZats: "977547", solanaTx: sig });
      expect(asked).toBe(1);
    });
    test("one address gets a minute of Solana lookups; past it the details are withheld while other addresses still get theirs", async () => {
      let asked = 0;
      const d: OnrampDeps = { ...deps, client: done(), findDelivery: async () => { asked++; return null; } };
      for (let i = 0; i < ONRAMP_LOOKUPS_PER_MINUTE; i++) expect(await (await call(statusUrl(`&recipient=${WALLET}&since=${NOW}`), d))!.json()).toMatchObject({ state: "done", detailsWithheld: true });
      expect(asked).toBe(ONRAMP_LOOKUPS_PER_MINUTE);
      expect(await (await call(statusUrl(`&recipient=${WALLET}&since=${NOW}`), d))!.json()).toMatchObject({ state: "done", detailsWithheld: true });
      expect(asked).toBe(ONRAMP_LOOKUPS_PER_MINUTE);
      await call(statusUrl(`&recipient=${WALLET}&since=${NOW}`), d, "203.0.113.9");
      expect(asked).toBe(ONRAMP_LOOKUPS_PER_MINUTE + 1);
    });
    test("the pad's hourly Solana lookup budget: past it a done swap is reported with its details withheld, not an error", async () => {
      let asked = 0;
      const d: OnrampDeps = { ...deps, client: done(), findDelivery: async () => { asked++; return null; } };
      for (let i = 0; i < ONRAMP_LOOKUPS_PER_HOUR_PAD; i++) await call(statusUrl(`&recipient=${WALLET}&since=${NOW}`), d, `203.0.${i >> 8}.${i & 255}`);
      expect(asked).toBe(ONRAMP_LOOKUPS_PER_HOUR_PAD);
      expect(await (await call(statusUrl(`&recipient=${WALLET}&since=${NOW}`), d, "203.0.113.200"))!.json()).toMatchObject({ state: "done", detailsWithheld: true });
      expect(asked).toBe(ONRAMP_LOOKUPS_PER_HOUR_PAD);
    });
    test("no recipient named: done, details withheld, Solana never asked", async () => {
      let asked = 0;
      const d: OnrampDeps = { ...deps, client: done(), findDelivery: async () => { asked++; return null; } };
      expect(await (await call(statusUrl(), d))!.json()).toMatchObject({ state: "done", detailsWithheld: true });
      expect(asked).toBe(0);
    });
    test("a bad recipient or quote time is refused before the provider is asked", async () => {
      expect((await failure(call(statusUrl("&recipient=nope"), { ...deps, client: done() }))).status).toBe(400);
      expect((await failure(call(statusUrl(`&recipient=${WALLET}&since=-1`), { ...deps, client: done() }))).status).toBe(400);
    });
    test("a done swap the provider does detail is returned as is, Solana never asked", async () => {
      let asked = 0;
      const detailed = client({ status: async () => ({ kind: "ok", body: { status: "SUCCESS", swapDetails: { amountOut: "977547", destinationChainTxHashes: [{ hash: sig }] } } }) });
      const d: OnrampDeps = { ...deps, client: detailed, findDelivery: async () => { asked++; return null; } };
      expect(await (await call(statusUrl(`&recipient=${WALLET}&since=${NOW}`), d))!.json()).toEqual({ state: "done", receivedZats: "977547", refundedZats: null, solanaTx: sig });
      expect(asked).toBe(0);
    });
  });
  test("other paths under /api/onramp are 404 and other prefixes are not ours", async () => {
    expect((await failure(call(new Request("http://x/api/onramp/other")))).status).toBe(404);
    expect(await call(new Request("http://x/api/stats"))).toBeNull();
  });
  test("the info route lists the limits", async () => {
    expect(await (await call(new Request("http://x/api/onramp")))!.json()).toMatchObject({ minZats: "150000", maxZats: "1000000000" });
  });
});
