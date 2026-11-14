// The credit route must be reachable through the real request entry point (it once answered 404 because the dispatcher never sent it to its handler).
import { describe, expect, test } from "bun:test";
import { handleRequest } from "../src/api";

describe("POST /api/creator-credit is routed", () => {
  test("a bad signature gets the handler's own answer, not the router's not_found", async () => {
    const r = await handleRequest(new Request("http://x/api/creator-credit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: "8HThzN1hiA7anDgN4xBkWFJSv6g2nmLcK6h65zUy8Pxa", signature: "bad" }) }));
    const body = (await r.json()) as { error?: string };
    expect(body.error).not.toBe("not_found");
    expect(r.status).not.toBe(404);
  });
});
