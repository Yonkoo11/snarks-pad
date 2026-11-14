// The team's share can be paid to a Zcash unified address (TEAM_ZCASH_ADDRESS): a capped slice of the team share joins the round's
// shielded plan as one extra row (flag "team"); the rest of the team share is Solana ZEC and sweeps to TEAM_WALLET as before.
// Local DB and a fake swap only: no chain, no real address service.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Keypair } from "@solana/web3.js";
import { config } from "../src/config";
import * as db from "../src/db";
import { finalizeHarvest, progressSwap, resolveTeamShieldedAddress } from "../src/epoch/engine";
import { teamShieldedTranche } from "../src/epoch/split";
import type { SwapAdapter, SwapSettlement } from "../src/swap/types";

const w = () => Keypair.generate().publicKey.toBase58();
const TEAM = w();
const ADDR = "u1teamshieldedtestaddress";
const team = config.epoch.team as { wallet: string | null; zcashAddress: string | null; shieldedMaxZats: bigint };
const near = config.near1click as { maxSwapZats: bigint };
const saved = { wallet: team.wallet, zcashAddress: team.zcashAddress, shieldedMaxZats: team.shieldedMaxZats, maxSwapZats: near.maxSwapZats };
const okCheck = () => ({ ok: true as const });
const badCheck = () => ({ ok: false as const, reason: "no_orchard_receiver" as const });

let n = 0;
function round(opts: { teamGross: bigint; holderOptedIn?: bigint; holderSolana?: bigint }): { id: string; optedIn: string | null } {
  const id = `epoch-team-shielded-${Date.now()}-${n++}`;
  db.upsertEpoch({ id, at: new Date().toISOString(), coinMints: "[]", harvestedZats: "0", feeZats: "0", status: "harvesting", swapProvider: null, swapRef: null, swapState: "none", swapAmountOutZats: null, zcashTxids: "[]" });
  const shares: { wallet: string; amount: bigint }[] = [];
  let optedIn: string | null = null;
  if (opts.holderOptedIn) {
    optedIn = w();
    db.upsertOptin(optedIn, "u1holderteamshieldedtest");
    shares.push({ wallet: optedIn, amount: opts.holderOptedIn });
  }
  if (opts.holderSolana) shares.push({ wallet: w(), amount: opts.holderSolana });
  const total = shares.reduce((a, s) => a + s.amount, 0n);
  db.recordEpochCoinHarvest(id, w(), total + opts.teamGross, shares, undefined, opts.teamGross);
  return { id, optedIn };
}
const rowsOf = (id: string) => db.getPayouts(id);
const teamRow = (id: string) => rowsOf(id).find((p) => p.flag === "team");

function settling(outOf: (input: bigint) => bigint, status: "settled" | "returned" = "settled"): SwapAdapter & { input: bigint | null } {
  const a = {
    provider: "simulated" as const,
    input: null as bigint | null,
    submit: async (amount: bigint) => {
      a.input = amount;
      return { ref: "fake-ref" };
    },
    status: async (): Promise<SwapSettlement> => (status === "settled" ? { status: "settled", amountOutZats: outOf(a.input!) } : { status: "returned", amountReturnedZats: a.input! }),
  };
  return a as unknown as SwapAdapter & { input: bigint | null };
}

beforeEach(() => {
  team.wallet = TEAM;
  team.zcashAddress = ADDR;
  team.shieldedMaxZats = 1_000_000n;
  near.maxSwapZats = 200_000_000n;
  db.getDb().query("DELETE FROM carry").run();
  db.getDb().query("DELETE FROM alerts WHERE kind = 'team_zcash_address'").run();
  resolveTeamShieldedAddress("setup", okCheck);
});
afterAll(() => {
  Object.assign(team, { wallet: saved.wallet, zcashAddress: saved.zcashAddress, shieldedMaxZats: saved.shieldedMaxZats });
  near.maxSwapZats = saved.maxSwapZats;
  resolveTeamShieldedAddress("teardown", okCheck);
  db.getDb().query("DELETE FROM payouts WHERE epochId LIKE 'epoch-team-shielded-%'").run();
  db.getDb().query("DELETE FROM epochs WHERE id LIKE 'epoch-team-shielded-%'").run();
  db.getDb().query("DELETE FROM carry").run();
  db.getDb().query("DELETE FROM alerts WHERE kind = 'team_zcash_address'").run();
});

const T_IN = { withdrawFeeZats: 32_000n, reserveBps: 100, maxPerTx: 350, swapMinZats: 1_000_000n };

describe("teamShieldedTranche (pure)", () => {
  test("nothing is set aside when the ceiling is 0", () => {
    expect(teamShieldedTranche({ ...T_IN, teamGross: 50_000_000n, maxZats: 0n, holdersTotal: 0n, holdersCount: 0, swapCapZats: 200_000_000n })).toBe(0n);
  });
  test("the ceiling bounds the slice", () => {
    expect(teamShieldedTranche({ ...T_IN, teamGross: 50_000_000n, maxZats: 1_000_000n, holdersTotal: 3_000_000n, holdersCount: 3, swapCapZats: 200_000_000n })).toBe(1_000_000n);
    // the team never starts a swap by itself
    expect(teamShieldedTranche({ ...T_IN, teamGross: 50_000_000n, maxZats: 1_000_000n, holdersTotal: 0n, holdersCount: 0, swapCapZats: 200_000_000n })).toBe(0n);
  });
  test("the slice plus its reserve never exceeds the team share", () => {
    for (const g of [1_040_000n, 1_060_000n, 1_100_000n, 2_000_000n]) {
      const t = teamShieldedTranche({ ...T_IN, teamGross: g, maxZats: 5_000_000n, holdersTotal: 0n, holdersCount: 0, swapCapZats: 200_000_000n });
      expect(t === 0n || t + 32_000n + 10_000n <= g).toBe(true);
    }
  });
  test("a swap that would be under the minimum is not started for the team alone", () => {
    expect(teamShieldedTranche({ ...T_IN, teamGross: 50_000_000n, maxZats: 500_000n, holdersTotal: 0n, holdersCount: 0, swapCapZats: 200_000_000n })).toBe(0n);
  });
  test("holders already in the swap let a small slice ride along", () => {
    expect(teamShieldedTranche({ ...T_IN, teamGross: 50_000_000n, maxZats: 500_000n, holdersTotal: 3_000_000n, holdersCount: 4, swapCapZats: 200_000_000n })).toBe(500_000n);
  });
  test("the swap cap leaves room for the holders first", () => {
    const t = teamShieldedTranche({ ...T_IN, teamGross: 50_000_000n, maxZats: 5_000_000n, holdersTotal: 3_000_000n, holdersCount: 4, swapCapZats: 3_400_000n });
    expect(t).toBe(400_000n);
  });
  test("no room under the cap means no slice", () => {
    expect(teamShieldedTranche({ ...T_IN, teamGross: 50_000_000n, maxZats: 5_000_000n, holdersTotal: 3_000_000n, holdersCount: 4, swapCapZats: 3_000_000n })).toBe(0n);
  });
});

describe("settings", () => {
  const val = (env: Record<string, string>, expr: string) => {
    const p = Bun.spawnSync(["bun", "-e", `const { config } = await import('./src/config.ts'); console.log(String(${expr}));`], {
      cwd: `${import.meta.dir}/..`,
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", PAD_MODE: "mainnet", PAD_DB_FILE: "/dev/null", ...env },
      stdout: "pipe", stderr: "pipe",
    });
    return { exitCode: p.exitCode, out: new TextDecoder().decode(p.stdout).trim() };
  };
  test("unset: no address, ceiling 0, swap cap 2 ZEC", () => {
    expect(val({}, "config.epoch.team.zcashAddress")).toEqual({ exitCode: 0, out: "null" });
    expect(val({}, "config.epoch.team.shieldedMaxZats")).toEqual({ exitCode: 0, out: "0" });
    expect(val({}, "config.near1click.maxSwapZats")).toEqual({ exitCode: 0, out: "200000000" });
  });
  test("blank values read as unset, a misspelt ceiling stops startup", () => {
    expect(val({ TEAM_ZCASH_ADDRESS: "  ", TEAM_SHIELDED_MAX_ZATS: "" }, "config.epoch.team.zcashAddress").out).toBe("null");
    expect(val({ TEAM_SHIELDED_MAX_ZATS: "0.01" }, "config.epoch.team.shieldedMaxZats").exitCode).toBe(1);
    expect(val({ TEAM_SHIELDED_MAX_ZATS: "1000000" }, "config.epoch.team.shieldedMaxZats").out).toBe("1000000");
  });
});

describe("resolveTeamShieldedAddress", () => {
  test("unset gives null and no alert", () => {
    team.zcashAddress = null;
    expect(resolveTeamShieldedAddress("e1", okCheck)).toBeNull();
    expect(db.listOpenAlerts().some((a) => a.kind === "team_zcash_address")).toBe(false);
  });
  test("a bad address gives null, raises an alert, and never throws; fixing it clears the alert", () => {
    expect(resolveTeamShieldedAddress("e2", badCheck)).toBeNull();
    expect(db.listOpenAlerts().some((a) => a.kind === "team_zcash_address")).toBe(true);
    expect(resolveTeamShieldedAddress("e2", okCheck)).toBe(ADDR);
    expect(db.listOpenAlerts().some((a) => a.kind === "team_zcash_address")).toBe(false);
  });
  test("a checker that throws is the same as a bad address", () => {
    expect(resolveTeamShieldedAddress("e3", () => { throw new Error("devtool missing"); })).toBeNull();
  });
});

describe("planning a round", () => {
  test("(a) setting off: no team row, nothing set aside", () => {
    team.zcashAddress = null;
    resolveTeamShieldedAddress("x", okCheck);
    const { id } = round({ teamGross: 6_875_000n, holderOptedIn: 3_125_000n });
    finalizeHarvest(id);
    expect(teamRow(id)).toBeUndefined();
    expect(db.getEpoch(id)!.teamShieldedZats ?? "0").toBe("0");
  });
  test("(b) setting on: one capped team row with the address, beside the holder's row; the reserve covers both", () => {
    const { id, optedIn } = round({ teamGross: 6_875_000n, holderOptedIn: 3_125_000n });
    finalizeHarvest(id);
    const t = teamRow(id)!;
    expect(t.kind).toBe("shielded");
    expect(t.wallet).toBe(TEAM);
    expect(t.zcashAddress).toBe(ADDR);
    expect(BigInt(t.amountZats)).toBe(1_000_000n);
    expect(rowsOf(id).find((p) => p.wallet === optedIn)!.kind).toBe("shielded");
    const e = db.getEpoch(id)!;
    expect(e.teamShieldedZats).toBe("1000000");
    expect(BigInt(e.deliveryReserveZats!) + 1_000_000n).toBeLessThanOrEqual(BigInt(e.teamGrossZats!));
    expect(BigInt(e.deliveryReserveZats!)).toBeGreaterThanOrEqual(32_000n + 5_000n * 3n + (4_125_000n * 100n) / 10_000n); // 2 recipients + change, 1% of everything swapped
  });
  test("(c) no opted-in holders: no slice, the team never starts a swap by itself", () => {
    const { id } = round({ teamGross: 6_875_000n, holderSolana: 3_125_000n });
    finalizeHarvest(id);
    expect(teamRow(id)).toBeUndefined();
    expect(db.getEpoch(id)!.teamShieldedZats).toBe("0");
  });
  test("holders under the swap minimum are carried and the team does not swap alone", () => {
    const { id } = round({ teamGross: 6_875_000n, holderOptedIn: 300_000n });
    finalizeHarvest(id);
    expect(rowsOf(id).filter((p) => p.kind === "shielded").length).toBe(0);
  });
  test("(d) a ceiling under the swap minimum with no holders: no row and the team share stays Solana", () => {
    team.shieldedMaxZats = 500_000n;
    const { id } = round({ teamGross: 6_875_000n, holderSolana: 3_125_000n });
    finalizeHarvest(id);
    expect(teamRow(id)).toBeUndefined();
    expect(db.getEpoch(id)!.teamSolanaZats).toBe("6875000");
  });
  test("a team wallet that is also an opted-in holder keeps its own holder row; no second shielded row for it", () => {
    db.upsertOptin(TEAM, "u1teamwalletasholder");
    try {
      const id = `epoch-team-shielded-same-${Date.now()}`;
      db.upsertEpoch({ id, at: new Date().toISOString(), coinMints: "[]", harvestedZats: "0", feeZats: "0", status: "harvesting", swapProvider: null, swapRef: null, swapState: "none", swapAmountOutZats: null, zcashTxids: "[]" });
      db.recordEpochCoinHarvest(id, w(), 10_000_000n, [{ wallet: TEAM, amount: 3_125_000n }], undefined, 6_875_000n);
      finalizeHarvest(id);
      const shielded = rowsOf(id).filter((p) => p.kind === "shielded" && p.wallet === TEAM);
      expect(shielded.length).toBe(1);
      expect(shielded[0]!.flag).not.toBe("team");
      expect(db.getEpoch(id)!.teamShieldedZats ?? "0").toBe("0");
    } finally {
      db.getDb().query("DELETE FROM optins WHERE wallet = ?").run(TEAM);
    }
  });
  test("a bad address plans no team row and the round is otherwise unchanged", () => {
    resolveTeamShieldedAddress("x", badCheck);
    const { id } = round({ teamGross: 6_875_000n, holderOptedIn: 3_125_000n });
    finalizeHarvest(id);
    expect(teamRow(id)).toBeUndefined();
    expect(rowsOf(id).length).toBe(1);
  });
});

describe("settling the swap", () => {
  const unsentShielded = (id: string) => db.getUnsentPayouts(id, "shielded");

  test("(e) settled with slippage: the team row is repriced with the holders, and the team's Solana share is gross - reserve - slice", async () => {
    const { id } = round({ teamGross: 6_875_000n, holderOptedIn: 3_125_000n });
    finalizeHarvest(id);
    const reserve = BigInt(db.getEpoch(id)!.deliveryReserveZats!);
    const swap = settling((input) => input - 20_000n); // the swap returns 20,000 zats less than it was given
    expect(await progressSwap(id, unsentShielded(id), swap)).toBe("settled");
    expect(swap.input).toBe(4_125_000n + reserve);
    const e = db.getEpoch(id)!;
    expect(e.teamSolanaZats).toBe((6_875_000n - reserve - 1_000_000n).toString());
    // everything swapped is accounted for: what is paid out + what is left native + the network fee = what came back
    const paid = rowsOf(id).filter((p) => p.kind === "shielded").reduce((a, p) => a + BigInt(p.amountZats), 0n);
    expect(paid + BigInt(e.teamNativeZats!)).toBeLessThanOrEqual(4_125_000n + reserve - 20_000n);
    expect(BigInt(teamRow(id)!.amountZats)).toBeLessThanOrEqual(1_000_000n);
  });
  test("a swap that is returned: the slice goes back into the team Solana ZEC, no carry, nothing paid twice", async () => {
    const { id } = round({ teamGross: 6_875_000n, holderOptedIn: 3_125_000n });
    finalizeHarvest(id);
    expect(await progressSwap(id, unsentShielded(id), settling((i) => i, "returned"))).toBe("returned_to_keeper");
    expect(db.getEpoch(id)!.teamSolanaZats).toBe("6875000");
    expect(db.getEpoch(id)!.teamShieldedZats).toBe("0");
    expect(db.getCarry(TEAM, "shielded") + db.getCarry(TEAM, "solana")).toBe(0n);
    expect(teamRow(id)!.sig).toBe("carried:team_to_solana");
  });
  test("a swap the provider refuses: same, the slice goes back into the team Solana ZEC", async () => {
    const { id } = round({ teamGross: 6_875_000n, holderOptedIn: 3_125_000n });
    finalizeHarvest(id);
    const refusing = { provider: "simulated", submit: async () => { throw new Error("quote too far from the price"); }, status: async () => ({ status: "pending" }) } as unknown as SwapAdapter;
    expect(await progressSwap(id, unsentShielded(id), refusing)).toBe("failed_before_funds_moved");
    expect(db.getEpoch(id)!.teamSolanaZats).toBe("6875000");
    expect(db.getEpoch(id)!.teamShieldedZats).toBe("0");
    expect(db.getCarry(TEAM, "shielded") + db.getCarry(TEAM, "solana")).toBe(0n);
    expect(teamRow(id)!.sig).toBe("carried:team_to_solana");
  });
  test("while the swap is out, the keeper entitlement already excludes the slice and the reserve", () => {
    const held = (): bigint => db.teamTotals().heldInKeeperZats;
    const base = held();
    const { id } = round({ teamGross: 6_875_000n, holderOptedIn: 3_125_000n });
    finalizeHarvest(id);
    const reserve = BigInt(db.getEpoch(id)!.deliveryReserveZats!);
    expect(held() - base).toBe(6_875_000n - 1_000_000n); // the slice is its own shielded row, not Solana ZEC the keeper owes
    db.upsertEpoch({ ...db.getEpoch(id)!, swapState: "submitted", swapRef: "r" });
    expect(held() - base).toBe(6_875_000n - 1_000_000n - reserve); // and while the swap is out the reserve is not owed either
  });
});

describe("review fixes (2026-11-08)", () => {
  const unsentShielded = (id: string) => db.getUnsentPayouts(id, "shielded");
  test("a swap that loses value is borne by the team slice first, holders are paid in full", async () => {
    const { id, optedIn } = round({ teamGross: 10_000_000n, holderOptedIn: 1_000_000n });
    finalizeHarvest(id);
        const swap = settling((input) => input - 400_000n); // the swap loses 400k, far more than the reserve covers
    expect(await progressSwap(id, unsentShielded(id), swap)).toBe("settled");
    const rows = rowsOf(id).filter((p) => p.kind === "shielded");
    const holder = rows.find((p) => p.wallet === optedIn)!;
    expect(holder.amountZats).toBe("1000000"); // holder whole
    const e = db.getEpoch(id)!;
    expect(e.holderShortfallZats).toBe("0");
    expect(BigInt(teamRow(id)!.amountZats)).toBeLessThan(1_000_000n); // the team took the loss
    expect(e.teamShieldedZats).toBe(teamRow(id)!.amountZats); // and the ledger shows what it really got
  });
  test("returned short: the team's slice absorbs the shortfall before holders and the rest returns to team Solana", async () => {
    const { id, optedIn } = round({ teamGross: 2_000_000n, holderOptedIn: 5_000_000n });
    finalizeHarvest(id);
    const adapter = { provider: "simulated", submit: async () => ({ ref: "r" }), status: async () => ({ status: "returned", amountReturnedZats: 0n }) } as unknown as SwapAdapter;
    const a = adapter as unknown as { status: () => Promise<SwapSettlement> };
    a.status = async () => ({ status: "returned", amountReturnedZats: BigInt(db.getEpoch(id)!.deliveryReserveZats!) + 5_000_000n + 1_000_000n - 1_500_000n });
    expect(await progressSwap(id, unsentShielded(id), adapter)).toBe("returned_to_keeper");
    const e = db.getEpoch(id)!;
    expect(BigInt(e.teamSolanaZats!)).toBeGreaterThanOrEqual(0n);
    // money kept by the keeper = team Solana + holders' carry; nothing goes missing beyond the stated shortfall
    expect(db.getCarry(optedIn!, "shielded") + BigInt(e.holderShortfallZats!)).toBe(5_000_000n);
  });
  test("teamTotals adds up with the shielded slice: gross = cost + native + shielded + held + swept", async () => {
    const sum = (t: db.TeamTotals) => t.deliveryCostZats + t.nativeZats + t.shieldedZats + t.heldInKeeperZats + t.sweptZats - t.grossZats;
    const before = sum(db.teamTotals());
    const { id } = round({ teamGross: 10_000_000n, holderOptedIn: 1_000_000n });
    finalizeHarvest(id);
    await progressSwap(id, unsentShielded(id), settling((i) => i - 32_000n));
    expect(sum(db.teamTotals())).toBe(before); // this epoch adds exactly as much to the parts as to the gross
  });
});
