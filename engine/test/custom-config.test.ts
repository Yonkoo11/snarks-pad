// Per-launch configs (dbc/customConfig.ts): typed numbers are checked before any chain call, a recorded custom config is never a menu tier,
// and a launch only accepts a custom config recorded for exactly the share it asks for.
import { afterAll, describe, expect, test } from "bun:test";
import { Keypair } from "@solana/web3.js";
import * as db from "../src/db";
import { latestConfigForTier, tiersAvailable, newLaunchCreatorPercentage } from "../src/dbc/config";
import { CustomShareError, buildCustomConfigTx, registerCustomConfig, requireCustomConfig } from "../src/dbc/customConfig";

const made: string[] = [];
const row = (feeBps: number, pct: number, custom: number, claimer = Keypair.generate().publicKey.toBase58()): db.DbcConfigRow => {
  const r = { configId: Keypair.generate().publicKey.toBase58(), feeBps, feeClaimer: claimer, migrationQuoteThreshold: "1", dammConfig: "x", poolCreationFeeLamports: "0", createdAt: new Date(Date.now() + 86_400_000).toISOString(), creatorFeePercentage: pct, custom };
  db.insertDbcConfig(r);
  made.push(r.configId);
  return r;
};
afterAll(() => {
  for (const id of made) db.getDb().query("DELETE FROM dbc_configs WHERE configId = $id").run({ $id: id });
});

describe("typed numbers are refused before the chain is touched", () => {
  const who = Keypair.generate().publicKey.toBase58();
  test("a bad share or an off-menu fee rate throws CustomShareError from build and register", async () => {
    for (const pct of [101, -1, 37.5, NaN, "37", null, undefined]) {
      await expect(buildCustomConfigTx(who, 200, pct)).rejects.toBeInstanceOf(CustomShareError);
      await expect(registerCustomConfig(who, 200, pct)).rejects.toBeInstanceOf(CustomShareError);
    }
    for (const bps of [250, 0, -100, "200", null]) {
      await expect(buildCustomConfigTx(who, bps, 37)).rejects.toMatchObject({ field: "feeTier" });
    }
  });
});

describe("a custom config is not a menu tier", () => {
  test("a newer custom row does not replace the menu config of its fee rate", () => {
    const menu = row(200, 50, 0);
    const before = latestConfigForTier(200)!;
    const custom = row(200, 37, 1);
    expect(latestConfigForTier(200)!.configId).toBe(before.configId);
    expect(latestConfigForTier(200)!.configId).not.toBe(custom.configId);
    expect(newLaunchCreatorPercentage(200)).not.toBe(37);
    expect(menu.configId).toBeTruthy();
  });
  test("a fee rate with only a custom config is not offered", () => {
    const had = tiersAvailable().includes(1000);
    row(1000, 100, 1);
    expect(tiersAvailable().includes(1000)).toBe(had);
  });
});

describe("requireCustomConfig refuses what was not recorded for exactly this launch", () => {
  test("a menu config, an unknown id, a different share or fee rate", async () => {
    const menu = row(200, 50, 0);
    await expect(requireCustomConfig(menu.configId, 200, 50)).rejects.toThrow(/not a custom config/);
    await expect(requireCustomConfig(Keypair.generate().publicKey.toBase58(), 200, 37)).rejects.toThrow(/not a custom config/);
    const c = row(200, 37, 1);
    await expect(requireCustomConfig(c.configId, 200, 38)).rejects.toThrow(/asked for/);
    await expect(requireCustomConfig(c.configId, 400, 37)).rejects.toThrow(/asked for/);
  });
});

describe("claim steps for a coin by creator share", () => {
  const coinOn = (r: db.DbcConfigRow) => ({ mint: "m", feeBps: r.feeBps, configId: r.configId, poolId: "p", dammPool: "d" }) as never;
  const claimer = { publicKey: Keypair.generate().publicKey } as never;
  test("a 100% creator coin has no vault position to claim, other shares keep it", async () => {
    const { collectClaimSteps } = await import("../src/dbc/claim");
    expect(collectClaimSteps(coinOn(row(200, 100, 1)), claimer).map((s) => s.kind)).toEqual(["trading", "surplus"]);
    expect(collectClaimSteps(coinOn(row(200, 99, 1)), claimer).map((s) => s.kind)).toEqual(["trading", "damm_position", "surplus"]);
    expect(collectClaimSteps(coinOn(row(200, 0, 1)), claimer).map((s) => s.kind)).toEqual(["trading", "damm_position", "surplus"]);
  });
});

describe("a config account of the wrong type", () => {
  test("a transfer-hook config is refused before its fields are read", async () => {
    const { spyOn } = await import("bun:test");
    const { PublicKey } = await import("@solana/web3.js");
    const { config } = await import("../src/config");
    const { getConnection } = await import("../src/solana");
    const { checkConfigOnChain } = await import("../src/dbc/config");
    const hook = Buffer.concat([Buffer.from([40, 220, 194, 251, 41, 199, 123, 253]), Buffer.alloc(1120)]);
    const spy = spyOn(getConnection(), "getAccountInfo").mockResolvedValue({ owner: config.solana.dbc.programId, data: hook, lamports: 1, executable: false } as never);
    try {
      const r = await checkConfigOnChain(Keypair.generate().publicKey, Keypair.generate().publicKey, 200, [37], 37);
      expect(r.ok).toBe(false);
      expect(r.ok === false && r.problems.join()).toContain("wrong account type");
    } finally {
      spy.mockRestore();
    }
  });
});
