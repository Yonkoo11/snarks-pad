// The safety checks of one coin, worked out from the chain alone. The pure part (`buildChecks`) turns what was read into pass / fail rows; the reading part
// (`readCoinFacts`) is the only code that talks to the chain. The site route (GET /api/coins/:mint/checks) and the `verify-coin` command both call
// `runCoinChecks`, so they cannot disagree. Read-only: no signing, no database, no keeper key (INV-17).
import { PublicKey, type Connection } from "@solana/web3.js";
import { ExtensionType, TOKEN_2022_PROGRAM_ID, getExtensionTypes, getMint } from "@solana/spl-token";
import { deriveDammV2PoolAddress, deriveDammV2TokenVaultAddress, feeNumeratorToBps, type DynamicBondingCurveClient, type PoolConfig } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { feeAfterWindow, verifyConfigState } from "../dbc/config";
import { viewCpAmm } from "../dbc/cpAmm";
import { REVIEWED_CONFIG, acceptedCreatorPercentages, isCreatorPercentage, reviewedTier } from "../dbc/reviewed";

export type CheckId = "mint_authority" | "freeze_authority" | "token_extensions" | "creator_share" | "top10_share" | "fee_config";
export type CheckStatus = "pass" | "fail";

export interface Check {
  id: CheckId;
  label: string;
  status: CheckStatus;
  /** One plain sentence with the value the status rests on. */
  detail: string;
}

export interface ChecksView {
  mint: string;
  /** All six checks pass. A coin that cannot be read at all is an error, never a pass. */
  allPass: boolean;
  checks: Check[];
  /** What is shown for information and is not a pass/fail (a pot and a next round are the pad's own bookkeeping, not facts a stranger can recompute from the mint alone). */
  notes: string[];
  limits: string[];
}

/** Largest share of the supply the creator may hold, and the largest share the ten biggest wallets may hold together (pool vaults left out). Our own bars, not an industry standard. */
export const CREATOR_SHARE_MAX_PCT = 20;
export const TOP10_SHARE_MAX_PCT = 50;

/** Extensions a Meteora DBC mint is created with. Anything else can freeze, tax, redirect or take a holder's tokens, or hide who holds them. */
export const ALLOWED_EXTENSIONS: readonly ExtensionType[] = [ExtensionType.MetadataPointer, ExtensionType.TokenMetadata];

export interface CoinFacts {
  mint: string;
  /** null when the account is not a mint at all. */
  mintInfo: { owner: string; mintAuthority: string | null; freezeAuthority: string | null; supply: bigint; decimals: number; extensions: ExtensionType[] } | null;
  /** null when no Meteora DBC pool is found for the mint. */
  pool: { poolId: string; creator: string; configId: string; baseVault: string } | null;
  /** null when the pool's config account could not be read as a DBC config. */
  config: { state: PoolConfig; owner: string } | null;
  creatorBalance: bigint | null;
  /** The largest token accounts of the mint with their balances, pool vaults already removed. */
  topHolders: bigint[] | null;
  /** What the left-out vaults hold together, so the page can say what leaving them out changes. Absent or 0n when none were in the largest accounts. */
  skippedBalance?: bigint;
}

/** Tells the reader what leaving the vaults out changes, because other sites (GeckoTerminal) count the pool as a holder and show a bigger number. */
function vaultNote(f: CoinFacts, supply: bigint): string {
  const v = f.skippedBalance ?? 0n;
  if (v <= 0n || f.topHolders === null) return "";
  const counted = pct([...f.topHolders, v].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0)).slice(0, 10).reduce((a, b) => a + b, 0n), supply);
  return `. The pool's vaults hold ${pct(v, supply).toFixed(1)}%. Counted as a holder, as some sites do, the ten biggest would hold ${counted.toFixed(1)}%`;
}

const pct = (part: bigint, whole: bigint): number => (whole <= 0n ? 0 : Number((part * 1_000_000n) / whole) / 10_000);

export function buildChecks(f: CoinFacts, dbcProgram: PublicKey): ChecksView {
  const checks: Check[] = [];
  const m = f.mintInfo;
  const add = (id: CheckId, label: string, pass: boolean, detail: string) => checks.push({ id, label, status: pass ? "pass" : "fail", detail });

  add("mint_authority", "Nobody can mint more", m !== null && m.mintAuthority === null,
    m === null ? "this address is not a token mint" : m.mintAuthority === null ? "the mint authority is gone" : `the mint authority is still ${m.mintAuthority}: more coins can be created`);
  add("freeze_authority", "Nobody can freeze your coins", m !== null && m.freezeAuthority === null,
    m === null ? "this address is not a token mint" : m.freezeAuthority === null ? "there is no freeze authority" : `${m.freezeAuthority} can freeze any holder's coins`);
  const extra = m ? m.extensions.filter((e) => !ALLOWED_EXTENSIONS.includes(e)).map((e) => ExtensionType[e] ?? String(e)) : [];
  add("token_extensions", "No hidden token powers", m !== null && m.owner === TOKEN_2022_PROGRAM_ID.toBase58() && extra.length === 0,
    m === null ? "this address is not a token mint"
      : m.owner !== TOKEN_2022_PROGRAM_ID.toBase58() ? `the coin is not a Token-2022 mint (owner ${m.owner}), so it was not made by the pad`
      : extra.length === 0 ? "only the name and picture extensions are present" : `extra extensions: ${extra.join(", ")}`);

  const supply = m?.supply ?? 0n;
  if (f.creatorBalance === null || m === null) add("creator_share", `The creator holds at most ${CREATOR_SHARE_MAX_PCT}%`, false, "the creator's holding could not be worked out");
  else {
    const p = pct(f.creatorBalance, supply);
    add("creator_share", `The creator holds at most ${CREATOR_SHARE_MAX_PCT}%`, p <= CREATOR_SHARE_MAX_PCT, `the creator holds ${p}% of the supply`);
  }
  if (f.topHolders === null || m === null || supply <= 0n || f.topHolders.length === 0) add("top10_share", `The ten biggest wallets hold at most ${TOP10_SHARE_MAX_PCT}%`, false, "the biggest holders could not be read, or the coin has no supply or no wallet holders");
  else {
    const p = pct(f.topHolders.slice(0, 10).reduce((a, b) => a + b, 0n), supply);
    add("top10_share", `The ten biggest wallets hold at most ${TOP10_SHARE_MAX_PCT}%`, p <= TOP10_SHARE_MAX_PCT, `the ten biggest holders (this coin's own Meteora vaults left out, every other account counted) hold ${p}%${vaultNote(f, supply)}`);
  }

  if (f.pool === null) add("fee_config", "Fees are fixed and match the reviewed setup", false, "no Meteora bonding-curve pool exists for this coin");
  else if (f.config === null) add("fee_config", "Fees are fixed and match the reviewed setup", false, `the pool's config ${f.pool.configId} could not be read`);
  else if (f.config.owner !== dbcProgram.toBase58()) add("fee_config", "Fees are fixed and match the reviewed setup", false, `the config is owned by ${f.config.owner}, not the Meteora program`);
  else {
    const fee = feeNumeratorToBps(feeAfterWindow(f.config.state.poolFees.baseFee as never) as never);
    const tier = reviewedTier(fee);
    if (!tier) add("fee_config", "Fees are fixed and match the reviewed setup", false, `the fee after the launch window is ${fee / 100}%, which is not one of the five reviewed fees`);
    else {
      const st = f.config.state;
      let problems = verifyConfigState(st, st.feeClaimer, tier.bps, acceptedCreatorPercentages(tier.bps));
      // A coin launched with its own creator share (0-100%) is a reviewed setup too: every field is still held to the tier's spec with that share applied.
      const typed = Number(st.creatorTradingFeePercentage);
      if (problems.length > 0 && isCreatorPercentage(typed) && verifyConfigState(st, st.feeClaimer, tier.bps, [typed], typed).length === 0) problems = [];
      add("fee_config", "Fees are fixed and match the reviewed setup", problems.length === 0,
        problems.length === 0 ? `the ${fee / 100}% fee setup matches the reviewed one field by field and sits in a Meteora config account that has no way to change it`
          : `${problems.length} fields differ from the reviewed setup, first: ${problems[0]}`);
    }
  }

  return {
    mint: f.mint,
    allPass: checks.every((c) => c.status === "pass"),
    checks,
    notes: [
      "The payout pot and the next payout round are the pad's own schedule; they are shown beside this card on the site and are not a check.",
      "A payout to a shielded address is visible on Zcash only as a transaction and its size. Its amounts are hidden from everyone but the recipient, who confirms the output in their own wallet.",
    ],
    limits: [
      "The fee claimer is read from the config itself. The check shows the setup is the reviewed one, not that the claimer is the pad's vault: compare it with the address on the Treasury page.",
      `The ${CREATOR_SHARE_MAX_PCT}% and ${TOP10_SHARE_MAX_PCT}% bars are the pad's own choice. The creator share counts only token accounts owned by the creator's wallet; coins moved to other wallets the creator controls are not visible. The top-ten check reads the 20 largest accounts the node returns.`,
      `The reviewed setup is the one in the public repo (quote mint ${REVIEWED_CONFIG.quoteMintMainnet}).`,
    ],
  };
}

/** Everything the checks need, read from the chain. A read that fails throws: an unreachable node is not a failed coin. */
/** The accounts the top-ten share leaves out: the curve's base vault, the vault derived from the config, and the vault of the DAMM v2 pool the coin really graduated into (`dammVault`, when the caller knows that pool). */
export function vaultsToSkip(baseVault: string | null, derived: string[], dammVault: string | null): Set<string> {
  const out = new Set<string>(derived);
  if (baseVault) out.add(baseVault);
  if (dammVault) out.add(dammVault);
  return out;
}

export async function readCoinFacts(conn: Connection, dbc: DynamicBondingCurveClient, mintStr: string, dammPool: string | null = null): Promise<CoinFacts> {
  const mint = new PublicKey(mintStr);
  const acct = await conn.getAccountInfo(mint, "confirmed");
  let mintInfo: CoinFacts["mintInfo"] = null;
  if (acct && (acct.owner.equals(TOKEN_2022_PROGRAM_ID) || acct.owner.toBase58() === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")) {
    const programId = acct.owner;
    const mi = await getMint(conn, mint, "confirmed", programId);
    mintInfo = {
      owner: programId.toBase58(), mintAuthority: mi.mintAuthority?.toBase58() ?? null, freezeAuthority: mi.freezeAuthority?.toBase58() ?? null,
      supply: mi.supply, decimals: mi.decimals, extensions: programId.equals(TOKEN_2022_PROGRAM_ID) ? getExtensionTypes(mi.tlvData) : [],
    };
  }
  const poolAcc = mintInfo ? await dbc.state.getPoolByBaseMint(mint) : null;
  const ps = poolAcc?.account.poolState;
  const pool = poolAcc && ps ? { poolId: poolAcc.publicKey.toBase58(), creator: ps.creator.toBase58(), configId: ps.config.toBase58(), baseVault: ps.baseVault.toBase58() } : null;
  let config: CoinFacts["config"] = null;
  if (pool) {
    const state = await dbc.state.getPoolConfig(pool.configId);
    const info = state ? await conn.getAccountInfo(new PublicKey(pool.configId), "confirmed") : null;
    config = state && info ? { state, owner: info.owner.toBase58() } : null;
  }
  let creatorBalance: bigint | null = null;
  let topHolders: bigint[] | null = null;
  let skippedBalance = 0n;
  if (mintInfo) {
    const programId = new PublicKey(mintInfo.owner);
    const creator = pool ? new PublicKey(pool.creator) : null;
    if (creator) {
      // every token account the creator owns for this mint, not just the usual one; a failed read throws, it never counts as zero
      const held = await conn.getParsedTokenAccountsByOwner(creator, { mint }, "confirmed");
      creatorBalance = held.value.reduce((sum, a) => sum + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
    }
    const largest = await conn.getTokenLargestAccounts(mint, "confirmed");
    // only this coin's own Meteora vaults are left out: the bonding-curve base vault and the token vault of the DAMM v2 pool it migrates into (derived from its config; both mint orders tried).
    // Accounts owned by the shared DAMM v2 authority are NOT skipped: that authority also owns every other DAMM pool's vaults, where a creator could park supply.
    // The derived address is not the graduated pool's (SNARKS: the real pool held 34.9% and the check read 61% "fail" with it counted), so a caller that knows the real pool passes it and its own vault is read off the pool account.
    const derived: string[] = [];
    if (pool && config) {
      const quote = new PublicKey(String(config.state.quoteMint));
      for (const [a, b] of [[mint, quote], [quote, mint]] as [PublicKey, PublicKey][]) derived.push(deriveDammV2TokenVaultAddress(deriveDammV2PoolAddress(new PublicKey(pool.configId), a, b), mint).toBase58());
    }
    let dammVault: string | null = null;
    if (dammPool) {
      const dp = await viewCpAmm().fetchPoolState(new PublicKey(dammPool));
      if (dp.tokenAMint.equals(mint)) dammVault = dp.tokenAVault.toBase58();
      else if (dp.tokenBMint.equals(mint)) dammVault = dp.tokenBVault.toBase58();
    }
    const vaults = vaultsToSkip(pool ? pool.baseVault : null, derived, dammVault);
    const rows: bigint[] = [];
    for (const l of largest.value) {
      if (vaults.has(l.address.toBase58())) { skippedBalance += BigInt(l.amount); continue; }
      rows.push(BigInt(l.amount));
    }
    topHolders = rows;
  }
  return { mint: mintStr, mintInfo, pool, config, creatorBalance, topHolders, skippedBalance };
}

export async function runCoinChecks(conn: Connection, dbc: DynamicBondingCurveClient, mint: string, dbcProgram: PublicKey, dammPool: string | null = null): Promise<ChecksView> {
  return buildChecks(await readCoinFacts(conn, dbc, mint, dammPool), dbcProgram);
}
