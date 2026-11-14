// Hostile input on the typed-share routes: every bad body is a clean 400 before any chain read, never a 500.
import { describe, expect, test } from "bun:test";
import { Keypair } from "@solana/web3.js";
import { afterAll } from "bun:test";
import * as db from "../src/db";
import { handleRequest } from "../src/api";

let n = 0;
const ip = () => `203.0.113.${(n++ % 250) + 1}`;
async function post(path: string, body: unknown) {
  const res = await handleRequest(new Request(`http://pad.test/api${path}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), { ip: ip() });
  const text = await res.text();
  expect(res.status).toBeLessThan(500);
  expect(text).not.toMatch(/\bat .+:\d+:\d+|stack|Error:/);
  return { status: res.status, text };
}
const who = Keypair.generate().publicKey.toBase58();
const cfg = Keypair.generate().publicKey.toBase58();
const BAD_PCT: unknown[] = [-1, 101, 1.5, "50", null, NaN, 1e9, [50], {}];

describe("typed share routes", () => {
  for (const path of ["/coins/custom-config", "/coins/custom-config/register"]) {
    const base = path.endsWith("register") ? { configId: cfg, feeTier: 200 } : { creator: who, feeTier: 200 };
    test(`${path}: bad creatorPct is 400`, async () => {
      for (const v of BAD_PCT) expect((await post(path, { ...base, creatorPct: v })).status).toBe(400);
      expect((await post(path, base)).status).toBe(400); // missing share
    });
    test(`${path}: bad fee tier is 400`, async () => {
      for (const v of [0, -5, 99999, 1.5, "200", null]) expect((await post(path, { ...base, creatorPct: 50, feeTier: v })).status).toBe(400);
    });
    test(`${path}: bad addresses are 400`, async () => {
      const key = path.endsWith("register") ? "configId" : "creator";
      for (const v of ["", "not-a-key", 5, null, "1".repeat(80)]) expect((await post(path, { ...base, creatorPct: 50, [key]: v })).status).toBe(400);
    });
  }
  test("launch-tx: share and config must come together", async () => {
    const body = { creator: who, name: "Sarah", symbol: "SARAH", feeTier: 200 };
    expect((await post("/coins/launch-tx", { ...body, creatorPct: 100 })).text).toContain('"customConfigId"');
    expect((await post("/coins/launch-tx", { ...body, customConfigId: cfg })).text).toContain('"creatorPct"');
    for (const v of BAD_PCT) expect((await post("/coins/launch-tx", { ...body, creatorPct: v, customConfigId: cfg })).status).toBe(400);
  });
});

describe("a custom config that does not match the typed share", () => {
  const rowId = Keypair.generate().publicKey.toBase58();
  db.insertDbcConfig({ configId: rowId, feeBps: 200, feeClaimer: who, migrationQuoteThreshold: "1", dammConfig: "x", poolCreationFeeLamports: "0", createdAt: new Date(Date.now() + 86_400_000).toISOString(), creatorFeePercentage: 37, custom: 1 });
  afterAll(() => { db.getDb().query("DELETE FROM dbc_configs WHERE configId = $id").run({ $id: rowId }); });
  test("launch-tx answers 400 config_refused on customConfigId, not a 503 outage", async () => {
    const body = { creator: who, name: "Sarah", symbol: "SARAH", feeTier: 200 };
    for (const extra of [{ creatorPct: 38, customConfigId: rowId }, { creatorPct: 37, customConfigId: cfg }]) {
      const r = await post("/coins/launch-tx", { ...body, ...extra });
      expect(r.status).toBe(400);
      expect(r.text).toContain('"config_refused"');
      expect(r.text).toContain('"customConfigId"');
    }
  });
});
