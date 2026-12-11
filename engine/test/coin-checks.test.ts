// Safety checks (GET /api/coins/:mint/checks and verify-coin share buildChecks): a good coin passes all six, and each check has a bad input that fails it.
import { describe, expect, test } from "bun:test";
import { PublicKey } from "@solana/web3.js";
import { ExtensionType, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { type PoolConfig } from "@meteora-ag/dynamic-bonding-curve-sdk";
import BN from "bn.js";
import { config } from "../src/config";
import { buildConfigParams } from "../src/dbc/config";
import { buildChecks, vaultsToSkip, type CoinFacts } from "../src/checks/coinChecks";


const { dbc } = config.solana;
const CLAIMER = new PublicKey("ANcxBq4HpuCXhZxJE2MC6QXG1gkV9NFEYMrvcttnXAcL");

/** A config exactly as the chain would return it for what buildConfigParams asks for (shape read from a real local config). `tier` picks the tier's config (default: the 1% one). */
function goodState(over: Record<string, unknown> = {}, tier?: number, typedCreatorPct?: number): PoolConfig {
  const p = buildConfigParams(tier, typedCreatorPct);
  const vest = (v: typeof p.partnerLiquidityVestingInfo) => ({ isInitialized: 0, ...v });
  return {
    quoteMint: dbc.quoteMint, feeClaimer: CLAIMER, leftoverReceiver: CLAIMER,
    poolFees: { baseFee: { ...p.poolFees.baseFee }, dynamicFee: { initialized: 0 } },
    partnerLiquidityVestingInfo: vest(p.partnerLiquidityVestingInfo), creatorLiquidityVestingInfo: vest(p.creatorLiquidityVestingInfo),
    collectFeeMode: p.collectFeeMode, migrationOption: p.migrationOption, activationType: p.activationType, tokenDecimal: p.tokenDecimal,
    version: 0, tokenType: p.tokenType, quoteTokenFlag: 0,
    partnerPermanentLockedLiquidityPercentage: p.partnerPermanentLockedLiquidityPercentage, partnerLiquidityPercentage: p.partnerLiquidityPercentage,
    creatorPermanentLockedLiquidityPercentage: p.creatorPermanentLockedLiquidityPercentage, creatorLiquidityPercentage: p.creatorLiquidityPercentage,
    migrationFeeOption: p.migrationFeeOption, fixedTokenSupplyFlag: 1, creatorTradingFeePercentage: p.creatorTradingFeePercentage,
    tokenUpdateAuthority: p.tokenUpdateAuthority, migrationFeePercentage: 0, creatorMigrationFeePercentage: 0,
    migrationQuoteThreshold: p.migrationQuoteThreshold, lockedVestingConfig: { ...p.lockedVesting },
    preMigrationTokenSupply: p.tokenSupply!.preMigrationTokenSupply, postMigrationTokenSupply: p.tokenSupply!.postMigrationTokenSupply,
    migratedCollectFeeMode: 0, migratedDynamicFee: 0, migratedPoolFeeBps: 0, migratedPoolBaseFeeMode: 0, enableFirstSwapWithMinFee: Number(p.enableFirstSwapWithMinFee),
    migratedCompoundingFeeBps: 0, poolCreationFee: new BN(0), sqrtStartPrice: p.sqrtStartPrice,
    // the account holds 20 curve slots; unused ones are zero
    curve: [...p.curve, ...Array.from({ length: 20 - p.curve.length }, () => ({ sqrtPrice: new BN(0), liquidity: new BN(0) }))],
    ...over,
  } as unknown as PoolConfig;
}

const DBC = config.solana.dbc.programId;
const SUPPLY = 1_000_000_000_000_000n;
const good = (): CoinFacts => ({
  mint: "Mint1111111111111111111111111111111111111111",
  mintInfo: { owner: TOKEN_2022_PROGRAM_ID.toBase58(), mintAuthority: null, freezeAuthority: null, supply: SUPPLY, decimals: 6, extensions: [ExtensionType.MetadataPointer, ExtensionType.TokenMetadata] },
  pool: { poolId: "P", creator: "C", configId: "Cfg", baseVault: "V" },
  config: { state: goodState(), owner: DBC.toBase58() },
  creatorBalance: SUPPLY / 100n,
  topHolders: Array.from({ length: 10 }, () => SUPPLY / 100n),
});
const statusOf = (f: CoinFacts) => Object.fromEntries(buildChecks(f, DBC).checks.map((c) => [c.id, c.status]));

describe("vaultsToSkip", () => {
  test("the graduated pool's real vault is skipped along with the curve and derived vaults, and nothing else", () => {
    const v = vaultsToSkip("curve", ["derivedA", "derivedB"], "realDamm");
    expect([...v].sort()).toEqual(["curve", "derivedA", "derivedB", "realDamm"]);
  });
  test("with no known pool nothing extra is skipped (the verify-coin command, an un-graduated coin)", () => {
    expect([...vaultsToSkip("curve", [], null)]).toEqual(["curve"]);
    expect(vaultsToSkip(null, [], null).size).toBe(0);
  });
  test("SNARKS shape: 34.9% in the real pool vault plus ten 2-3.5% wallets is a PASS only when that vault is skipped", () => {
    const supply = 1_000_000n; const accts = [349_000n, 35_000n, 31_000n, 31_000n, 30_000n, 26_000n, 26_000n, 24_000n, 24_000n, 23_000n, 20_000n];
    const names = ["realDamm", ...accts.slice(1).map((_, i) => `w${i}`)];
    const top = (skip: Set<string>) => accts.filter((_, i) => !skip.has(names[i]!)).slice(0, 10).reduce((a, b) => a + b, 0n) * 100n / supply;
    expect(top(vaultsToSkip("curve", ["wrongDerived"], null))).toBeGreaterThan(50n);
    expect(top(vaultsToSkip("curve", ["wrongDerived"], "realDamm"))).toBeLessThan(50n);
  });
});

describe("coin checks", () => {
  test("a coin set up the reviewed way passes all six", () => {
    const v = buildChecks(good(), DBC);
    expect(v.checks.length).toBe(6);
    expect(v.checks.map((c) => c.status)).toEqual(Array(6).fill("pass"));
    expect(v.allPass).toBe(true);
  });

  test("a coin launched with its own creator share (100%) passes the fee check, but a bare 100 with the menu setup's other fields still fails", () => {
    const f = good();
    f.config = { state: goodState({}, undefined, 100), owner: DBC.toBase58() };
    expect(statusOf(f).fee_config).toBe("pass");
    f.config = { state: goodState({ creatorTradingFeePercentage: 100 }), owner: DBC.toBase58() };
    expect(statusOf(f).fee_config).toBe("fail");
  });

  test("each check fails on its own bad input and the others are untouched", () => {
    const bad = (mut: (f: CoinFacts) => void) => { const f = good(); mut(f); return statusOf(f); };
    const only = (s: Record<string, string>, id: string) => expect(Object.entries(s).filter(([, v]) => v === "fail").map(([k]) => k)).toEqual([id]);
    only(bad((f) => { f.mintInfo!.mintAuthority = "Attacker"; }), "mint_authority");
    only(bad((f) => { f.mintInfo!.freezeAuthority = "Attacker"; }), "freeze_authority");
    only(bad((f) => { f.mintInfo!.extensions = [...f.mintInfo!.extensions, ExtensionType.TransferHook]; }), "token_extensions");
    only(bad((f) => { f.creatorBalance = SUPPLY / 4n; }), "creator_share");
    only(bad((f) => { f.topHolders = [SUPPLY / 3n, SUPPLY / 3n]; }), "top10_share");
    only(bad((f) => { f.config = { state: goodState({ creatorTradingFeePercentage: 40 }), owner: DBC.toBase58() }; }), "fee_config");
  });

  test("a plain token with no pool, an unreadable account and a config owned by another program all fail, never pass", () => {
    const noPool = good(); noPool.pool = null; noPool.config = null;
    expect(statusOf(noPool).fee_config).toBe("fail");
    const notMint = good(); notMint.mintInfo = null; notMint.pool = null; notMint.config = null; notMint.creatorBalance = null; notMint.topHolders = null;
    const v = buildChecks(notMint, DBC);
    expect(v.allPass).toBe(false);
    expect(v.checks.every((c) => c.status === "fail")).toBe(true);
    const wrongOwner = good(); wrongOwner.config = { state: goodState(), owner: TOKEN_2022_PROGRAM_ID.toBase58() };
    expect(statusOf(wrongOwner).fee_config).toBe("fail");
  });

  test("the top-ten line says what the left-out vaults hold and what counting them would show (38% vault plus nine wallets at 4% gives 74%)", () => {
    const f = good(); f.topHolders = [SUPPLY / 25n, SUPPLY / 25n, SUPPLY / 25n, SUPPLY / 25n, SUPPLY / 25n, SUPPLY / 25n, SUPPLY / 25n, SUPPLY / 25n, SUPPLY / 25n, SUPPLY / 25n]; f.skippedBalance = (SUPPLY * 38n) / 100n;
    const line = buildChecks(f, DBC).checks.find((c) => c.id === "top10_share")!.detail;
    expect(line).toContain("hold 40%");
    expect(line).toContain("The pool's vaults hold 38.0%");
    expect(line).toContain("would hold 74.0%");
    const none = good();
    expect(buildChecks(none, DBC).checks.find((c) => c.id === "top10_share")!.detail).not.toContain("The pool's vaults");
  });

  test("a coin with no supply or no wallet holders never passes the holder checks", () => {
    const f = good(); f.topHolders = [];
    expect(statusOf(f).top10_share).toBe("fail");
    const z = good(); z.mintInfo!.supply = 0n;
    expect(statusOf(z).top10_share).toBe("fail");
  });

  test("a mint whose fee after the window is not one of the five reviewed fees fails the fee check", () => {
    const f = good();
    f.config = { state: goodState({ poolFees: { baseFee: { ...buildConfigParams().poolFees.baseFee, cliffFeeNumerator: new BN(990000000), thirdFactor: new BN(100000000) }, dynamicFee: { initialized: 0 } } }), owner: DBC.toBase58() };
    expect(statusOf(f).fee_config).toBe("fail");
  });
});
