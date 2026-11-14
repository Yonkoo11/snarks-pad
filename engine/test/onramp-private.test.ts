// Private buy-ins: Aurora's confidential mode (confidentiality: "advanced"), key in the URL path.
// Shapes follow two real dry quotes taken 2026-10-25 (native ZEC -> Solana ZEC): the private one echoed "advanced", the plain one "public".
import { describe, expect, test } from "bun:test";
import { Keypair } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { onrampQuoteProblems, onrampQuoteView, buildOnrampQuoteRequest } from "../src/swap/onramp";
import { makeOneClickClient, type QuoteResponse } from "../src/swap/near1click-api";
import { Fake1Click } from "./helpers/fake-1click";

const T_ADDRESS = (JSON.parse(readFileSync(join(import.meta.dir, "fixtures", "near1click-onramp-quote-2026-10-24.json"), "utf8")) as QuoteResponse).quote.depositAddress!;
const NOW = Date.parse("2026-10-25T12:00:00Z");
const wallet = Keypair.generate().publicKey.toBase58();
const refund = "t1" + "a".repeat(33);
const want = { amountZats: 1_000_000n, recipient: wallet, refundTo: refund };

async function signedQuote(echo: "advanced" | "public", confidential: boolean): Promise<{ resp: QuoteResponse; signer: string }> {
  const fake = new Fake1Click();
  fake.beforeSign = (q) => { q.quoteRequest.confidentiality = echo; q.quote.depositAddress = T_ADDRESS; };
  const client = makeOneClickClient({ baseUrl: "http://fake/api", fetch: fake.fetch });
  const resp = await client.quote(buildOnrampQuoteRequest({ ...want, deadlineMs: NOW + 3_600_000, confidential }));
  return { resp, signer: fake.signer };
}

describe("private quote request", () => {
  test("asks for advanced confidentiality only when private", () => {
    expect(buildOnrampQuoteRequest({ ...want, deadlineMs: NOW, confidential: true }).confidentiality).toBe("advanced");
    expect("confidentiality" in buildOnrampQuoteRequest({ ...want, deadlineMs: NOW })).toBe(false);
  });
});

describe("private quote check", () => {
  test("a quote echoing advanced passes", async () => {
    const { resp, signer } = await signedQuote("advanced", true);
    expect(onrampQuoteProblems(resp, { ...want, confidential: true }, signer, NOW)).toEqual([]);
  });
  test("a quote that came back public when private was asked is refused", async () => {
    const { resp, signer } = await signedQuote("public", true);
    expect(onrampQuoteProblems(resp, { ...want, confidential: true }, signer, NOW).join(" ")).toContain("confidentiality");
  });
  test("the view says whether the quote is private", async () => {
    const { resp } = await signedQuote("advanced", true);
    expect(onrampQuoteView(resp, true).private).toBe(true);
    expect(onrampQuoteView(resp).private).toBe(false);
  });
});

describe("key in path", () => {
  test("quote and status carry the key in the path and no x-api-key header", async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      seen.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;
    const c = makeOneClickClient({ baseUrl: "https://x.test/api", apiKey: "K123", keyInPath: true, fetch: f });
    await c.quote(buildOnrampQuoteRequest({ ...want, deadlineMs: NOW })).catch(() => {});
    await c.status("addr").catch(() => {});
    expect(seen[0]!.url).toBe("https://x.test/api/quote/K123");
    expect(seen[1]!.url).toBe("https://x.test/api/status/K123?depositAddress=addr");
    expect(JSON.stringify(seen.map((s) => s.headers)).toLowerCase()).not.toContain("x-api-key");
  });
});
