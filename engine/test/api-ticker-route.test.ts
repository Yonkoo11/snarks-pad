// The ticker-check route must be reachable through the real request handler (it once sat inside the /api/coins handler and answered 404 live).
import { describe, expect, test } from "bun:test";
import { handleRequest } from "../src/api";

const get = (q: string) => handleRequest(new Request(`http://pad.test/api/ticker-check${q}`));

describe("GET /api/ticker-check through the real handler", () => {
  test("a bad symbol is a clean 400, not a 404", async () => {
    for (const q of ["", "?symbol=a", "?symbol=BAD%20X", "?symbol=ABCDEFGHIJK"]) {
      const r = await get(q); expect(r.status).toBe(400); expect(((await r.json()) as { error: string }).error).toBe("bad_symbol");
    }
  });
  test("a good symbol with no CoinGecko key is 503 ticker_check_unavailable, never 404 or 500", async () => {
    const was = process.env.COINGECKO_API_KEY; delete process.env.COINGECKO_API_KEY;
    try { const r = await get("?symbol=SNARKS"); expect(r.status).toBe(503); expect(((await r.json()) as { error: string }).error).toBe("ticker_check_unavailable"); }
    finally { if (was !== undefined) process.env.COINGECKO_API_KEY = was; }
  });
});
