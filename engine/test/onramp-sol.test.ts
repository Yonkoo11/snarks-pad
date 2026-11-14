// The SOL leg of the on-ramp: native ZEC in, native SOL out to a wallet that needs rent and fees (a fresh launch key the browser
// holds). Same request shape as the ZEC leg, a different destination asset, lamports on the way out. Numbers from the live dry quote
// of 2026-11-07: 150000 zats -> 21056715 lamports (min 20846147).
import { describe, expect, test, beforeEach } from "bun:test";
import { Keypair, PublicKey, type Connection } from "@solana/web3.js";
import { Fake1Click } from "./helpers/fake-1click";
import { clearOnrampLimiters, handleOnrampRoute, type OnrampDeps } from "../src/api/onrampRoutes";
import { ApiFail } from "../src/api/validate";
import { NEAR_SOL_NATIVE_ASSET, makeOneClickClient, type OneClickClient } from "../src/swap/near1click-api";
import { buildOnrampQuoteRequest, onrampQuoteProblems, onrampSolQuoteView, onrampSolStatusView, solanaZecAsset } from "../src/swap/onramp";
import { findSolDelivery } from "../src/swap/onramp-delivery";
import fixture from "./fixtures/near1click-onramp-quote-2026-10-24.json";

const T_ADDRESS = fixture.quote.depositAddress;
const NOW = Date.parse("2026-11-07T12:00:00Z");
const wallet = Keypair.generate().publicKey.toBase58();
const refund = "t1" + "a".repeat(33);
const want = { amountZats: 150_000n, recipient: wallet, refundTo: refund };
const OUT = "21056715", MIN_OUT = "20846147";

async function solQuote() {
  const fake = new Fake1Click();
  fake.beforeSign = (q) => { q.quote.depositAddress = T_ADDRESS; q.quote.amountOut = OUT; q.quote.minAmountOut = MIN_OUT; };
  const client = makeOneClickClient({ baseUrl: "http://fake/api", fetch: fake.fetch });
  const resp = await client.quote(buildOnrampQuoteRequest({ ...want, deadlineMs: NOW + 3_600_000, asset: "sol" }));
  return { resp, fake };
}

describe("sol quote", () => {
  test("the request asks 1Click for native SOL, everything else as on the ZEC leg", () => {
    const sol = buildOnrampQuoteRequest({ ...want, deadlineMs: NOW, asset: "sol" });
    const zec = buildOnrampQuoteRequest({ ...want, deadlineMs: NOW });
    expect(sol.destinationAsset).toBe(NEAR_SOL_NATIVE_ASSET);
    expect(sol.destinationAsset).toBe("nep141:sol.omft.near");
    expect(zec.destinationAsset).toBe(solanaZecAsset());
    expect({ ...sol, destinationAsset: null }).toEqual({ ...zec, destinationAsset: null });
  });
  test("a SOL quote passes with far fewer lamports out than zats in: a market price has no floor the engine can pin", async () => {
    const { resp, fake } = await solQuote();
    expect(onrampQuoteProblems(resp, { ...want, asset: "sol" }, fake.signer, NOW)).toEqual([]);
    // The same reply checked as a ZEC quote is refused: it names the wrong destination asset.
    const asZec = onrampQuoteProblems(resp, want, fake.signer, NOW);
    expect(asZec.some((p) => p.startsWith("quoteRequest.destinationAsset"))).toBe(true);
    // And a SOL quote that pays out less than the ZEC floor is still fine: the floor is a ZEC-only check.
    const { resp: low, fake: fakeLow } = await (async () => {
      const f = new Fake1Click();
      f.beforeSign = (q) => { q.quote.depositAddress = T_ADDRESS; q.quote.amountOut = "40000"; q.quote.minAmountOut = "39000"; };
      const c = makeOneClickClient({ baseUrl: "http://fake/api", fetch: f.fetch });
      return { resp: await c.quote(buildOnrampQuoteRequest({ ...want, deadlineMs: NOW + 3_600_000, asset: "sol" })), fake: f };
    })();
    expect(onrampQuoteProblems(low, { ...want, asset: "sol" }, fakeLow.signer, NOW)).toEqual([]);
    expect(onrampQuoteProblems(low, want, fakeLow.signer, NOW).some((p) => p.includes("below the least accepted"))).toBe(true);
  });
  test("the view names its asset and counts the way out in lamports, with no fee line", async () => {
    const { resp } = await solQuote();
    const v = onrampSolQuoteView(resp);
    expect(v).toMatchObject({ asset: "sol", depositAddress: T_ADDRESS, amountInZats: "150000", expectedOutLamports: OUT, minOutLamports: MIN_OUT, timeEstimateSeconds: 135, private: false });
    expect("feeZats" in v).toBe(false);
    expect("mint" in v).toBe(false);
  });
  test("the status view renames the delivered amount and keeps the refund in zats", () => {
    expect(onrampSolStatusView({ state: "done", receivedZats: OUT, refundedZats: null, solanaTx: "s" })).toEqual({ asset: "sol", state: "done", receivedLamports: OUT, refundedZats: null, solanaTx: "s" });
    expect(onrampSolStatusView({ state: "done", receivedZats: null, refundedZats: null, solanaTx: null, detailsWithheld: true })).toEqual({ asset: "sol", state: "done", receivedLamports: null, refundedZats: null, solanaTx: null, detailsWithheld: true });
  });
});

describe("sol routes", () => {
  const sig = "5".repeat(88);
  let fake: Fake1Click;
  let client: OneClickClient;
  let deps: OnrampDeps;
  beforeEach(() => {
    clearOnrampLimiters();
    fake = new Fake1Click();
    fake.beforeSign = (q) => { q.quote.depositAddress = T_ADDRESS; q.quote.amountOut = OUT; q.quote.minAmountOut = MIN_OUT; };
    client = makeOneClickClient({ baseUrl: "http://fake/api", fetch: fake.fetch });
    deps = { client, enabled: true, now: () => NOW, quoteSigner: fake.signer };
  });
  const post = (body: unknown) => new Request("http://x/api/onramp/quote", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const call = (req: Request, d: OnrampDeps = deps, ip = "203.0.113.5") => handleOnrampRoute(req, new URL(req.url), { ip }, d);
  const failure = async (p: Promise<unknown>): Promise<ApiFail> => { try { await p; } catch (e) { if (e instanceof ApiFail) return e; throw e; } throw new Error("did not fail"); };
  const body = { amountZats: "150000", solanaAddress: wallet, refundAddress: refund, asset: "sol" };
  const statusUrl = (extra = "") => new Request(`http://x/api/onramp/status?depositAddress=${T_ADDRESS}${extra}`);
  const done = (): OneClickClient => ({ ...client, status: async () => ({ kind: "ok", body: { status: "SUCCESS" } }) });

  test("asset sol: 1Click is asked for native SOL to the named wallet and the page gets the lamport view", async () => {
    const res = (await call(post(body)))!;
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ asset: "sol", depositAddress: T_ADDRESS, amountInZats: "150000", expectedOutLamports: OUT, minOutLamports: MIN_OUT });
    expect(fake.quotes).toHaveLength(1);
    expect(fake.quotes[0]!.quoteRequest).toMatchObject({ destinationAsset: "nep141:sol.omft.near", recipient: wallet, amount: "150000" });
  });
  test("no asset means ZEC, as before", async () => {
    const { asset: _a, ...zecBody } = body;
    const fakeZec = new Fake1Click();
    fakeZec.beforeSign = (q) => { q.quote.depositAddress = T_ADDRESS; };
    const d = { ...deps, client: makeOneClickClient({ baseUrl: "http://fake/api", fetch: fakeZec.fetch }), quoteSigner: fakeZec.signer };
    const v = (await (await call(post(zecBody), d))!.json()) as Record<string, unknown>;
    expect("asset" in v).toBe(false);
    expect(v).toMatchObject({ expectedOutZats: "118000" });
    expect(fakeZec.quotes[0]!.quoteRequest.destinationAsset).toBe(solanaZecAsset());
  });
  test("an unknown asset is refused before 1Click is asked", async () => {
    const f = await failure(call(post({ ...body, asset: "nope" })));
    expect([f.status, f.code, f.field]).toEqual([400, "bad_asset", "asset"]);
    expect(fake.quoteRequests).toBe(0);
  });
  test("status of a SOL quote the engine issued: the delivery is read in lamports against the quote's own bounds", async () => {
    expect((await call(post(body)))!.status).toBe(200);
    const asked: unknown[] = [];
    let zecAsked = 0;
    const d: OnrampDeps = {
      ...deps, client: done(),
      findDelivery: async () => { zecAsked++; return null; },
      findSolDelivery: async (r, since, bounds) => { asked.push([r, since, bounds]); return { amountZats: "21000000", signature: sig }; },
    };
    expect(await (await call(statusUrl(`&recipient=${wallet}`), d))!.json()).toEqual({ asset: "sol", state: "done", receivedLamports: "21000000", refundedZats: null, solanaTx: sig });
    expect(asked).toEqual([[wallet, NOW, { minZats: 20_846_147n, maxZats: 21_056_715n }]]);
    expect(zecAsked).toBe(0);
    // Before it is done, the same shape without details.
    fake.script(T_ADDRESS, { status: "PROCESSING" });
    expect(await (await call(statusUrl(`&recipient=${wallet}`), { ...d, client }))!.json()).toEqual({ asset: "sol", state: "processing", receivedLamports: null, refundedZats: null, solanaTx: null });
  });
  test("without a record the caller may say asset=sol: the SOL finder is used, unbounded, and the answer is not remembered", async () => {
    let asked = 0;
    const d: OnrampDeps = { ...deps, client: done(), findSolDelivery: async (_r, _s, bounds) => { asked++; expect(bounds).toBeUndefined(); return { amountZats: "21000000", signature: sig }; } };
    for (let i = 0; i < 2; i++) expect(await (await call(statusUrl(`&recipient=${wallet}&since=${NOW}&asset=sol`), d))!.json()).toMatchObject({ asset: "sol", receivedLamports: "21000000", solanaTx: sig });
    expect(asked).toBe(2);
    // Without asset=sol the same lookup is the ZEC leg and the ZEC finder (absent here) means details withheld.
    expect(await (await call(statusUrl(`&recipient=${wallet}&since=${NOW}`), d))!.json()).toEqual({ state: "done", receivedZats: null, refundedZats: null, solanaTx: null, detailsWithheld: true });
    expect(asked).toBe(2);
  });
  test("a SOL quote's record wins over a caller's asset claim", async () => {
    expect((await call(post(body)))!.status).toBe(200);
    let sol = 0, zec = 0;
    const d: OnrampDeps = { ...deps, client: done(), findDelivery: async () => { zec++; return null; }, findSolDelivery: async () => { sol++; return null; } };
    expect(await (await call(statusUrl(`&recipient=${wallet}&asset=zec`), d))!.json()).toEqual({ asset: "sol", state: "done", receivedLamports: null, refundedZats: null, solanaTx: null, detailsWithheld: true });
    expect([sol, zec]).toEqual([1, 0]);
  });
});

describe("findSolDelivery", () => {
  const recipient = Keypair.generate().publicKey;
  const other = Keypair.generate().publicKey;
  const sig = "6".repeat(88);
  function conn(txs: { sig: string; blockTime: number | null; err?: unknown; keys: PublicKey[]; pre: number[]; post: number[] }[]) {
    const calls = { sigs: 0, txs: [] as string[] };
    const c = {
      getSignaturesForAddress: async () => { calls.sigs++; return txs.map((t) => ({ signature: t.sig, err: t.err ?? null, blockTime: t.blockTime })); },
      getTransaction: async (s: string) => {
        calls.txs.push(s);
        const t = txs.find((x) => x.sig === s)!;
        return { meta: { preBalances: t.pre, postBalances: t.post, loadedAddresses: undefined }, transaction: { message: { getAccountKeys: () => ({ staticAccountKeys: t.keys }) } } };
      },
    } as unknown as Connection;
    return { c, calls };
  }
  const sinceMs = NOW;
  const sec = Math.floor(NOW / 1000);

  test("the newest lamport credit after the quote inside the bounds is the delivery", async () => {
    const { c, calls } = conn([{ sig, blockTime: sec + 400, keys: [other, recipient], pre: [5_000_000_000, 0], post: [4_978_943_285, 21_056_715] }]);
    expect(await findSolDelivery(recipient.toBase58(), sinceMs, { minZats: 20_846_147n, maxZats: 21_056_715n }, c)).toEqual({ amountZats: "21056715", signature: sig });
    expect(calls).toEqual({ sigs: 1, txs: [sig] });
  });
  test("a credit outside the bounds, a debit, a failed or an older transaction is not the delivery", async () => {
    const tooBig = { sig: "1".repeat(88), blockTime: sec + 500, keys: [other, recipient], pre: [0, 0], post: [0, 30_000_000] };
    const debit = { sig: "2".repeat(88), blockTime: sec + 450, keys: [recipient, other], pre: [21_000_000, 0], post: [20_995_000, 5_000] };
    const failed = { sig: "3".repeat(88), blockTime: sec + 420, err: { x: 1 }, keys: [other, recipient], pre: [0, 0], post: [0, 21_000_000] };
    const old = { sig: "4".repeat(88), blockTime: sec - 10, keys: [other, recipient], pre: [0, 0], post: [0, 21_000_000] };
    const { c, calls } = conn([tooBig, debit, failed, old]);
    expect(await findSolDelivery(recipient.toBase58(), sinceMs, { minZats: 20_846_147n, maxZats: 21_056_715n }, c)).toBeNull();
    // the failed and the old one were dropped before any transaction was fetched
    expect(calls.txs).toEqual([tooBig.sig, debit.sig]);
  });
  test("without bounds any credit counts", async () => {
    const { c } = conn([{ sig, blockTime: null, keys: [other, recipient], pre: [0, 0], post: [0, 7] }]);
    expect(await findSolDelivery(recipient.toBase58(), sinceMs, undefined, c)).toEqual({ amountZats: "7", signature: sig });
  });
});
