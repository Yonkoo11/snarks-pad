import { describe, expect, test } from "bun:test";
import { buildTransferArgs, cliRingsClient, type CliClientOpts } from "../src/rings/cliClient";

const KEY = "ABnpAh5jdjD78iAuzsSgT6y57m3hUKpxEKBeeYaddNvJ";
const SIG = "5".repeat(88);
const base = (over: Partial<CliClientOpts> = {}): CliClientOpts => ({
  bin: "zolana", keypairPath: "/k.json", rpcUrl: "r", indexerUrl: "i", proverUrl: "p", mint: "A7bd",
  isRegistered: async () => true, run: async () => `ok transfer mode=shielded signature=${SIG}`, ...over,
});

describe("rings cli client", () => {
  test("args are an array with whole base units and the chosen mint", () => {
    const a = buildTransferArgs(base(), KEY, 1234n);
    expect(a.slice(-6)).toEqual(["--mint", "A7bd", "--to", KEY, "--amount", "1234"]);
  });
  test("rejects a bad key or amount before any process runs", () => {
    expect(() => buildTransferArgs(base(), "x; rm -rf", 1n)).toThrow();
    expect(() => buildTransferArgs(base(), KEY, 0n)).toThrow();
  });
  test("unregistered recipient is refused and the CLI never runs", async () => {
    let ran = false;
    const c = cliRingsClient(base({ isRegistered: async () => false, run: async () => { ran = true; return SIG; } }));
    await expect(c.send(KEY, 5n)).rejects.toThrow(/not registered/);
    expect(ran).toBe(false);
  });
  test("registry check failing also refuses (fail closed)", async () => {
    const c = cliRingsClient(base({ isRegistered: async () => { throw new Error("rpc down"); } }));
    await expect(c.send(KEY, 5n)).rejects.toThrow(/rpc down/);
  });
  test("returns the signature; output without one is an unknown outcome", async () => {
    expect((await cliRingsClient(base()).send(KEY, 5n)).sig).toBe(SIG);
    await expect(cliRingsClient(base({ run: async () => "done" })).send(KEY, 5n)).rejects.toThrow(/unknown/);
  });

  test("takes the signature after signature=, not any long token before it", async () => {
    const real = "7".repeat(88);
    const out = `ok transfer utxo_hash=${"a1b2c3d4".repeat(8)} ${"2".repeat(70)} signature=${real}\n`;
    expect((await cliRingsClient(base({ run: async () => out })).send(KEY, 5n)).sig).toBe(real);
  });
  test("a key that only looks right (extra leading 1) is refused before the registry or CLI", async () => {
    let called = false;
    const c = cliRingsClient(base({ isRegistered: async () => { called = true; return true; } }));
    await expect(c.send("1" + KEY, 5n)).rejects.toThrow(/canonical/);
    expect(called).toBe(false);
  });
});
