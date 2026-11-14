// F-037 probe: DBC fee_claimer = Squads v4 vault PDA. Keeper proposes the claim, owner (and backup) approve, keeper executes.
//   CLUSTER=devnet bun src/custody.ts            full run (resumes from .keys/state-<cluster>.json if present)
// Devnet/localnet only. Payer = Solana CLI default keypair (funds the stand-in wallets, is pool creator). No key is printed.
import fs from "node:fs";
import path from "node:path";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createMint, getAccount,
  getAssociatedTokenAddressSync, mintTo,
} from "@solana/spl-token";
import BN from "bn.js";
import {
  ActivationType, BaseFeeMode, CollectFeeMode, DammV2DynamicFeeMode, DynamicBondingCurveClient, MigratedCollectFeeMode,
  MigrationFeeOption, MigrationOption, SwapMode, TokenAuthorityOption, TokenDecimal, TokenType, buildCurveWithMarketCap,
  deriveDbcPoolAddress, deriveDbcPoolAuthority, deriveDammV2PoolAddress,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { CpAmm, getTokenProgram } from "@meteora-ag/cp-amm-sdk";
import { HERE, connection, loadOrCreateKey, loadPayer, saveResult, sleep } from "./common";
import {
  PERM, Sender, approveIx, closeVaultTx, configChange, executeVaultIx, programTreasury, proposeVaultTx, proposalStatus, sqds,
} from "./squads";

const cluster = process.env.CLUSTER ?? "devnet";
const conn = connection(cluster);
const payer = loadPayer();
const W = {
  payer, A: loadOrCreateKey("A-owner"), B: loadOrCreateKey("B-backup"), K: loadOrCreateKey("K-keeper"),
  K2: loadOrCreateKey("K2-keeper"), K3: loadOrCreateKey("K3-keeper-vote"), T: loadOrCreateKey("T-trader"),
};
const createKey = loadOrCreateKey("squads-create-key");
const attacker = loadOrCreateKey("attacker");
const DAMM_CONFIG = new PublicKey("7F6dnUcRuyM2TwR8myT1dYypFXpPSxqwKNSFNkxyNESd");
const DBC_ID = new PublicKey("dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN");
const DAMM_ID = new PublicKey("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG");
const U64_MAX = new BN("18446744073709551615");
const S = new Sender(conn, W);
const R: any = { cluster, at: new Date().toISOString(), squadsProgram: sqds.PROGRAM_ID.toBase58(), dbcProgram: DBC_ID.toBase58(), results: {} };
const statePath = path.join(HERE, ".keys", `state-${cluster}.json`);
const st: any = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : {};
const persist = () => fs.writeFileSync(statePath, JSON.stringify(st, null, 2));
const pk = (k: Keypair) => k.publicKey;

const [msPda] = sqds.getMultisigPda({ createKey: pk(createKey) });
const [vault] = sqds.getVaultPda({ multisigPda: msPda, index: 0 });

const ataOf = (mint: PublicKey, owner: PublicKey, prog = TOKEN_PROGRAM_ID) => getAssociatedTokenAddressSync(mint, owner, true, prog);
const bal = async (a: PublicKey) => BigInt((await getAccount(conn, a, "confirmed", TOKEN_PROGRAM_ID).catch(() => ({ amount: 0n }))).amount);
const only = (ixs: TransactionInstruction[], prog: PublicKey) => ixs.filter((i) => i.programId.equals(prog));
const others = (ixs: TransactionInstruction[], prog: PublicKey) => ixs.filter((i) => !i.programId.equals(prog));
const sum = (rows: any[]) => rows.reduce((a, r) => { for (const [k, v] of Object.entries(r.lamportDelta ?? {})) a[k] = (a[k] ?? 0) + (v as number); return a; }, {} as Record<string, number>);

async function fundAll() {
  const want: [Keypair, number][] = [[W.A, 0.08], [W.B, 0.03], [W.K, 0.1], [W.K2, 0.06], [W.K3, 0.06], [W.T, 0.08]];
  for (const [k, sol] of want) {
    if ((await conn.getBalance(pk(k))) >= sol * LAMPORTS_PER_SOL * 0.7) continue;
    await S.send(`fund ${pk(k).toBase58().slice(0, 6)}`, [SystemProgram.transfer({ fromPubkey: pk(payer), toPubkey: pk(k), lamports: sol * LAMPORTS_PER_SOL })], payer);
  }
}

// ---------------- 1. multisig ----------------
async function createMultisig() {
  if (await conn.getAccountInfo(msPda)) return;
  const row = await S.send("multisigCreateV2: A all, B all, K Initiate+Execute, threshold 2", [sqds.instructions.multisigCreateV2({
    treasury: await programTreasury(conn), creator: pk(W.A), multisigPda: msPda, configAuthority: null, threshold: 2, timeLock: 0,
    createKey: pk(createKey), rentCollector: pk(W.A),
    members: [{ key: pk(W.A), permissions: PERM.all }, { key: pk(W.B), permissions: PERM.all }, { key: pk(W.K), permissions: PERM.initiateExecute }],
  })], W.A, [createKey], "setup");
  R.results.multisigCreateSig = row.sig;
}

async function memberTable() {
  const m = await sqds.accounts.Multisig.fromAccountAddress(conn, msPda);
  return { threshold: m.threshold, members: m.members.map((x) => ({ key: x.key.toBase58(), mask: x.permissions.mask })) };
}

// ---------------- 2. DBC config (fee_claimer = vault) + pool + trades ----------------
async function quoteMint(): Promise<PublicKey> {
  const f = loadOrCreateKey("quote-mint");
  if (!(await conn.getAccountInfo(f.publicKey))) await createMint(conn, payer, pk(payer), null, 8, f, undefined, TOKEN_PROGRAM_ID);
  return pk(f);
}

async function setupPool(client: DynamicBondingCurveClient, quote: PublicKey) {
  if (st.pool) return;
  const ata = ataOf(quote, pk(W.T));
  await S.send("T quote ata", [createAssociatedTokenAccountIdempotentInstruction(pk(payer), ata, pk(W.T), quote)], payer);
  await mintTo(conn, payer, quote, ata, payer, 5_000n * 100_000_000n);
  const params = buildCurveWithMarketCap({
    token: { tokenType: TokenType.Token2022, tokenBaseDecimal: TokenDecimal.SIX, tokenQuoteDecimal: TokenDecimal.EIGHT,
      tokenAuthorityOption: TokenAuthorityOption.Immutable, totalTokenSupply: 1_000_000_000, leftover: 0 } as any,
    fee: { baseFeeParams: { baseFeeMode: BaseFeeMode.FeeSchedulerLinear, feeSchedulerParam: { startingFeeBps: 100, endingFeeBps: 100, numberOfPeriod: 0, totalDuration: 0 } },
      dynamicFeeEnabled: false, collectFeeMode: CollectFeeMode.QuoteToken, creatorTradingFeePercentage: 0, poolCreationFee: 0, enableFirstSwapWithMinFee: false },
    migration: { migrationOption: MigrationOption.MET_DAMM_V2, migrationFeeOption: MigrationFeeOption.FixedBps25,
      migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
      migratedPoolFee: { collectFeeMode: MigratedCollectFeeMode.QuoteToken, dynamicFee: DammV2DynamicFeeMode.Disabled, poolFeeBps: 0 } },
    liquidityDistribution: { partnerPermanentLockedLiquidityPercentage: 100, partnerLiquidityPercentage: 0, creatorPermanentLockedLiquidityPercentage: 0, creatorLiquidityPercentage: 0 },
    lockedVesting: { totalLockedVestingAmount: 0, numberOfVestingPeriod: 0, cliffUnlockAmount: 0, totalVestingDuration: 0, cliffDurationFromMigrationTime: 0 },
    activationType: ActivationType.Timestamp, initialMarketCap: 5, migrationMarketCap: 20,
  } as any);
  const cfg = Keypair.generate();
  const cfgRow = await S.send("createConfig: fee_claimer = Squads vault PDA", [...(await client.partner.createConfig({
    config: pk(cfg), feeClaimer: vault, leftoverReceiver: pk(payer), quoteMint: quote, payer: pk(payer), ...params } as any)).instructions], payer, [cfg], "setup");
  const base = Keypair.generate();
  const poolRow = await S.send("createPool + first buy (T)", [...(await client.creator.createPoolWithFirstBuy({
    createPoolParam: { name: "SNARKS custody", symbol: "SNKC", uri: "https://example.invalid/c.json", payer: pk(payer), poolCreator: pk(payer), config: pk(cfg), baseMint: pk(base) },
    firstBuyParam: { buyer: pk(W.T), buyAmount: new BN(2 * 100_000_000), minimumAmountOut: new BN(0), referralTokenAccount: null } })).instructions], payer, [base, W.T], "setup");
  const pool = deriveDbcPoolAddress(quote, pk(base), pk(cfg));
  Object.assign(st, { config: cfg.publicKey.toBase58(), base: pk(base).toBase58(), pool: pool.toBase58(), createConfigSig: cfgRow.sig, createPoolSig: poolRow.sig });
  persist();
}

async function trade(client: DynamicBondingCurveClient, label: string) {
  const pool = new PublicKey(st.pool);
  const base = new PublicKey(st.base);
  const swap = (amt: BN, b2q: boolean, l: string) => client.pool.swap({ owner: pk(W.T), pool, amountIn: amt, minimumAmountOut: new BN(0), swapBaseForQuote: b2q, referralTokenAccount: null })
    .then((tx) => S.send(`${label} ${l}`, [...tx.instructions], payer, [W.T], "trade"));
  await swap(new BN(100_000_000), false, "buy 1 ZEC-unit");
  const tAta = ataOf(base, pk(W.T), TOKEN_2022_PROGRAM_ID);
  const have = (await getAccount(conn, tAta, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
  await swap(new BN((have / 5n).toString()), true, "sell 1/5 of holdings");
}

// ---------------- 3. claim through the vault ----------------
async function dbcClaimIx(client: DynamicBondingCurveClient, receiver: PublicKey): Promise<{ prep: TransactionInstruction[]; claim: TransactionInstruction }> {
  const tx = await client.partner.claimPartnerTradingFeeToReceiver({
    feeClaimer: vault, payer: receiver, pool: new PublicKey(st.pool), maxBaseAmount: U64_MAX, maxQuoteAmount: U64_MAX, receiver });
  return { prep: others(tx.instructions, DBC_ID), claim: only(tx.instructions, DBC_ID)[0] };
}

type Who = { proposer: Keypair; approvers: Keypair[]; executor: Keypair };
async function vaultClaim(name: string, who: Who, inner: TransactionInstruction[], quote: PublicKey, receiverWallet: PublicKey, extra?: (idx: bigint) => Promise<void>) {
  const rAta = ataOf(quote, receiverWallet);
  const before = await bal(rAta);
  const first = S.steps.length;
  const { idx } = await proposeVaultTx(conn, S, msPda, vault, inner, who.proposer, name, `claim:${name}`);
  if (extra) await extra(idx);
  for (const a of who.approvers) await S.send(`${name}: approve #${idx} by ${pk(a).toBase58().slice(0, 6)}`, [approveIx(msPda, idx, pk(a))], a, [], `claim:${name}`);
  const status = await proposalStatus(conn, msPda, idx);
  const exe = await S.send(`${name}: vaultTransactionExecute #${idx} by ${pk(who.executor).toBase58().slice(0, 6)}`, [await executeVaultIx(conn, msPda, idx, pk(who.executor))], who.executor, [], `claim:${name}`);
  const received = (await bal(rAta)) - before;
  const gross = sum(S.steps.slice(first));
  await closeVaultTx(conn, S, msPda, idx, pk(W.A), payer, `claim:${name}`);
  const net = sum(S.steps.slice(first));
  return { name, transactionIndex: idx.toString(), proposalStatusBeforeExecute: status, executeSig: exe.sig, receivedQuoteRaw: received.toString(),
    lamportsByWalletBeforeRentRefund: gross, lamportsByWalletNetAfterClose: net };
}

async function prepAtas(client: DynamicBondingCurveClient, quote: PublicKey, keeper: Keypair) {
  const { prep } = await dbcClaimIx(client, pk(keeper));
  if (prep.length) await S.send(`create ${pk(keeper).toBase58().slice(0, 6)} token accounts`, prep, keeper, [], "setup");
}

// ---------------- main ----------------
async function main() {
  const client = DynamicBondingCurveClient.create(conn, "confirmed");
  await fundAll();
  await createMultisig();
  R.vault = vault.toBase58(); R.multisig = msPda.toBase58();
  R.membersAtStart = await memberTable();
  R.vaultLamports = await conn.getBalance(vault);
  const quote = await quoteMint(); R.quoteMint = quote.toBase58();
  await setupPool(client, quote);
  const cfgState = await client.state.getPoolConfig(new PublicKey(st.config));
  R.results.feeClaimerOnConfigIsVault = cfgState!.feeClaimer.equals(vault);
  Object.assign(R, { config: st.config, pool: st.pool, baseMint: st.base });
  await trade(client, "trade-1");
  const fm = await client.state.getPoolFeeMetrics(new PublicKey(st.pool));
  R.partnerQuoteFeeBeforeClaim1 = fm.current.partnerQuoteFee.toString();

  // ---- point 3 + 4a/4b: claim #1 by K (no Vote), threshold 2 => A and B both approve ----
  await prepAtas(client, quote, W.K);
  const kAta = ataOf(quote, pk(W.K));
  const c1 = await vaultClaim("claim1-K", { proposer: W.K, approvers: [W.B], executor: W.K }, [(await dbcClaimIx(client, pk(W.K))).claim], quote, pk(W.K), async (idx) => {
    await S.expectFail("N1 K approves own proposal (K has no Vote)", [approveIx(msPda, idx, pk(W.K))], W.K, [], "neg");
    await S.expectFail("N2 K executes with 0 approvals", [await executeVaultIx(conn, msPda, idx, pk(W.K))], W.K, [], "neg");
    await S.send(`claim1-K: approve #${idx} by A (1 of 2)`, [approveIx(msPda, idx, pk(W.A))], W.A, [], "claim:claim1-K");
    await S.expectFail("N3 K executes with only A approved (1 of 2)", [await executeVaultIx(conn, msPda, idx, pk(W.K))], W.K, [], "neg");
    R.results.proposalStatusAfterAOnly = await proposalStatus(conn, msPda, idx);
  });
  R.results.claim1 = c1;
  await sleep(500);

  // N4: receiver is fixed in the approved message. Propose a second claim, approve it, then try to redirect at execute time.
  await trade(client, "trade-2");
  const p2 = await proposeVaultTx(conn, S, msPda, vault, [(await dbcClaimIx(client, pk(W.K))).claim], W.K, "claim-redirect-test", "neg");
  for (const a of [W.A, W.B]) await S.send(`claim-redirect-test: approve #${p2.idx} by ${pk(a).toBase58().slice(0, 6)}`, [approveIx(msPda, p2.idx, pk(a))], a, [], "neg");
  const vtAcc = await sqds.accounts.VaultTransaction.fromAccountAddress(conn, sqds.getTransactionPda({ multisigPda: msPda, index: p2.idx })[0]);
  const keys = vtAcc.message.accountKeys.map((k) => k.toBase58());
  R.results.storedMessageContainsKeeperQuoteAta = keys.includes(kAta.toBase58());
  R.results.storedMessageContainsAttackerQuoteAta = keys.includes(ataOf(quote, pk(attacker)).toBase58());
  await S.send("create attacker quote ata", [createAssociatedTokenAccountIdempotentInstruction(pk(payer), ataOf(quote, pk(attacker)), pk(attacker), quote)], payer, [], "neg");
  const good = await executeVaultIx(conn, msPda, p2.idx, pk(W.K));
  const evil = new TransactionInstruction({ programId: good.programId, data: good.data,
    keys: good.keys.map((k) => (k.pubkey.equals(kAta) ? { ...k, pubkey: ataOf(quote, pk(attacker)) } : k)) });
  R.results.redirectAttemptSwappedAccount = good.keys.some((k) => k.pubkey.equals(kAta));
  await S.expectFail("N4 K executes approved claim with receiver swapped to attacker ATA", [evil], W.K, [], "neg");
  const att0 = await bal(ataOf(quote, pk(attacker)));
  const k0 = await bal(kAta);
  await S.send("claim2 (redirect test, honest execute) by K", [good], W.K, [], "neg");
  R.results.redirectTest = { attackerReceived: ((await bal(ataOf(quote, pk(attacker)))) - att0).toString(), keeperReceived: ((await bal(kAta)) - k0).toString() };
  await closeVaultTx(conn, S, msPda, p2.idx, pk(W.A), payer, "neg");

  // ---- 4c: A+B remove K, add K2 (config transaction); K loses access, K2 works ----
  const cfgIdx1 = await configChange(conn, S, msPda, [
    { __kind: "RemoveMember", oldMember: pk(W.K) }, { __kind: "AddMember", newMember: { key: pk(W.K2), permissions: PERM.initiateExecute } }],
    W.A, [W.A, W.B], W.A, "swap K->K2");
  R.results.configChange1Index = cfgIdx1.toString();
  R.membersAfterSwap1 = await memberTable();
  const kTry = new TransactionInstructionFactory();
  await S.expectFail("N5 removed K tries to create a vault transaction", await kTry.propose(client), W.K, [], "neg");
  await trade(client, "trade-3");
  await prepAtas(client, quote, W.K2);
  R.results.claim3 = await vaultClaim("claim3-K2", { proposer: W.K2, approvers: [W.A, W.B], executor: W.K2 }, [(await dbcClaimIx(client, pk(W.K2))).claim], quote, pk(W.K2));

  // ---- variant: keeper that may Vote, so claim = keeper + owner (backup B stays offline) ----
  await configChange(conn, S, msPda, [
    { __kind: "RemoveMember", oldMember: pk(W.K2) }, { __kind: "AddMember", newMember: { key: pk(W.K3), permissions: PERM.initiateVoteExecute } }],
    W.A, [W.A, W.B], W.A, "swap K2->K3(Vote)");
  R.membersAfterSwap2 = await memberTable();
  await trade(client, "trade-4");
  await prepAtas(client, quote, W.K3);
  R.results.claim4 = await vaultClaim("claim4-K3-vote", { proposer: W.K3, approvers: [W.K3, W.A], executor: W.K3 }, [(await dbcClaimIx(client, pk(W.K3))).claim], quote, pk(W.K3));

  await migrateAndClaimDamm(client, quote);
  R.steps = S.steps;
  console.log("saved", saveResult("squads-custody-" + cluster, R));
}

class TransactionInstructionFactory {
  async propose(client: DynamicBondingCurveClient): Promise<TransactionInstruction[]> {
    const idx = await (await import("./squads")).nextIndex(conn, msPda);
    const msg = new (await import("@solana/web3.js")).TransactionMessage({ payerKey: vault, recentBlockhash: (await conn.getLatestBlockhash()).blockhash,
      instructions: [(await dbcClaimIx(client, pk(W.K))).claim] });
    return [sqds.instructions.vaultTransactionCreate({ multisigPda: msPda, transactionIndex: idx, creator: pk(W.K), vaultIndex: 0, ephemeralSigners: 0, transactionMessage: msg })];
  }
}

// ---------------- 5. DAMM v2 position fee ----------------
async function migrateAndClaimDamm(client: DynamicBondingCurveClient, quote: PublicKey) {
  const pool = new PublicKey(st.pool), base = new PublicKey(st.base);
  const cfgState = await client.state.getPoolConfig(new PublicKey(st.config));
  const prog = async () => (await client.state.getPool(pool))!.poolState.quoteReserve.toNumber() / cfgState!.migrationQuoteThreshold.toNumber();
  for (let i = 0; i < 10 && (await prog()) < 1; i++)
    await S.send(`fill curve ${i}`, [...(await client.pool.swap2({ owner: pk(W.T), pool, swapMode: SwapMode.PartialFill, amountIn: new BN(10 * 100_000_000), minimumAmountOut: new BN(0), swapBaseForQuote: false, referralTokenAccount: null })).instructions], payer, [W.T], "migrate");
  R.curveProgress = await prog();
  await sleep(2000);
  const mig = await client.migration.migrateToDammV2({ payer: pk(payer), pool, dammConfig: DAMM_CONFIG });
  const migRow = await S.send("migrateToDammV2 (permissionless)", [...mig.transaction.instructions], payer, [mig.firstPositionNftKeypair, mig.secondPositionNftKeypair], "migrate");
  R.results.migrateSig = migRow.sig;
  const cp = new CpAmm(conn);
  const dammPool = deriveDammV2PoolAddress(DAMM_CONFIG, base, quote);
  const ps = await cp.fetchPoolState(dammPool);
  R.dammV2Pool = dammPool.toBase58();
  const swapTx = await cp.swap2({ payer: pk(W.T), pool: dammPool, poolState: ps, swapMode: 0 as any, amountIn: new BN(2 * 100_000_000), minimumAmountOut: new BN(0),
    inputTokenMint: quote, outputTokenMint: base, tokenAMint: ps.tokenAMint, tokenBMint: ps.tokenBMint, tokenAVault: ps.tokenAVault, tokenBVault: ps.tokenBVault,
    tokenAProgram: getTokenProgram(ps.tokenAFlag), tokenBProgram: getTokenProgram(ps.tokenBFlag), referralTokenAccount: null } as any);
  await S.send("DAMM v2 buy 2 ZEC-units (T)", [...swapTx.instructions], W.T, [], "migrate");
  const positions = await cp.getUserPositionByPool(dammPool, vault);
  R.results.dammPositionsOwnedByVault = positions.length;
  if (!positions.length) return;
  const p = positions[0];
  const build = await cp.claimPositionFee2({ owner: vault, receiver: pk(W.K3), pool: dammPool, position: p.position, positionNftAccount: p.positionNftAccount,
    tokenAVault: ps.tokenAVault, tokenBVault: ps.tokenBVault, tokenAMint: ps.tokenAMint, tokenBMint: ps.tokenBMint,
    tokenAProgram: getTokenProgram(ps.tokenAFlag), tokenBProgram: getTokenProgram(ps.tokenBFlag), feePayer: pk(W.K3) } as any);
  const prep = others(build.instructions, DAMM_ID);
  if (prep.length) await S.send("create K3 DAMM receiver token accounts", prep, W.K3, [], "setup");
  R.results.claimDamm = await vaultClaim("claim5-DAMM-K3-vote", { proposer: W.K3, approvers: [W.K3, W.A], executor: W.K3 }, only(build.instructions, DAMM_ID), quote, pk(W.K3));
}

main().catch((e) => { console.error(e); R.error = String(e); R.steps = S.steps; saveResult("squads-custody-error-" + cluster, R); process.exit(1); });
