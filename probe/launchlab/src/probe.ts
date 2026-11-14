// F-031 probe: LaunchLab launch with a non-SOL quote + Token-2022 transfer fee, then harvest withheld fees.
//
// Env:
//   CLUSTER   devnet (default) | local   (local = solana-test-validator started by scripts/localnet.sh)
//   CONFIG    LaunchLab global config (decides the quote mint). Default: devnet SOL config 7ZR4...
//   FEE_BPS   transfer fee in basis points (default 100 = 1%)
//   BUY       quote amount (raw units) for the create+buy (default 0.05 SOL / 0.05 ZEC scaled by decimals)
//   RAISE     totalFundRaisingB in raw quote units (default 10x BUY, so the curve does not graduate)
// Payer: the Solana CLI default keypair (~/.config/solana/id.json). Never printed.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  Connection, Keypair, PublicKey, Transaction, sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, NATIVE_MINT, getMint, getTransferFeeConfig, getAccount,
  getTransferFeeAmount, getOrCreateAssociatedTokenAccount, createTransferCheckedWithFeeInstruction,
  createWithdrawWithheldTokensFromAccountsInstruction, calculateEpochFee, getAssociatedTokenAddressSync, mintTo,
} from "@solana/spl-token";
import {
  Raydium, TxVersion, DEV_LAUNCHPAD_PROGRAM, LAUNCHPAD_PROGRAM, LaunchpadConfig, PlatformConfig,
  getPdaPlatformId, getPdaLaunchpadPoolId, getPdaLaunchpadVaultId, getPdaLaunchpadAuth,
} from "@raydium-io/raydium-sdk-v2";
import BN from "bn.js";

const CLUSTER = process.env.CLUSTER ?? "devnet";
const RPC = CLUSTER === "local" ? "http://127.0.0.1:8899" : "https://api.devnet.solana.com";
// local validator runs the MAINNET LaunchLab binary at its mainnet address (see scripts/localnet.sh)
const PROGRAM = CLUSTER === "local" ? LAUNCHPAD_PROGRAM : DEV_LAUNCHPAD_PROGRAM;
const CONFIG = new PublicKey(process.env.CONFIG ??
  (CLUSTER === "local" ? "E2fd24QycuwszEK8WyU8CgtCfp5bUkTMenUthzgShJxA" : "7ZR4zD7PYfY2XxoG1Gxcy2EgEeGYrpxrwzPuwdUBssEt"));
// CPMM config the platform points migrations at (devnet index 0 / mainnet index 0 cloned locally)
const CP_CONFIG = new PublicKey(CLUSTER === "local" ? "D4FPEruKEHrG5TenZ2mpDGEfu1iUvTiqBxvpU8HLBvC2" : "5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy");
const FEE_BPS = Number(process.env.FEE_BPS ?? 100);

const conn = new Connection(RPC, "confirmed");
const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config/solana/id.json"), "utf8"))));
const log: Record<string, unknown> = { cluster: CLUSTER, program: PROGRAM.toBase58(), config: CONFIG.toBase58(), payer: payer.publicKey.toBase58(), txs: {} as Record<string, string> };
const txs = log.txs as Record<string, string>;
const out = (k: string, v: unknown) => { log[k] = v; console.log(k, typeof v === "object" ? JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x)) : v); };

async function ensurePlatform(raydium: Raydium): Promise<PublicKey> {
  const platformId = getPdaPlatformId(PROGRAM, payer.publicKey).publicKey;
  const existing = await conn.getAccountInfo(platformId);
  if (existing) {
    const p = PlatformConfig.decode(existing.data);
    out("platform_existing", { platformId: platformId.toBase58(), transferFeeExtensionAuth: p.transferFeeExtensionAuth.toBase58(), feeRate: p.feeRate.toString() });
    return platformId;
  }
  const { execute } = await raydium.launchpad.createPlatformConfig({
    programId: PROGRAM,
    platformAdmin: payer.publicKey,
    platformClaimFeeWallet: payer.publicKey,
    platformLockNftWallet: payer.publicKey,
    platformVestingWallet: payer.publicKey,
    cpConfigId: CP_CONFIG,
    // the key question for (b): the platform names who controls the Token-2022 transfer fee
    transferFeeExtensionAuth: payer.publicKey,
    creatorFeeRate: new BN(0),
    migrateCpLockNftScale: { platformScale: new BN(0), creatorScale: new BN(0), burnScale: new BN(1000000) },
    feeRate: new BN(1000), // 0.1% platform share of each curve trade
    name: "snarks-probe",
    web: "https://example.invalid",
    img: "https://example.invalid/i.png",
    txVersion: TxVersion.LEGACY,
  });
  const { txId } = await execute({ sendAndConfirm: true });
  txs.createPlatformConfig = txId;
  out("platform_created", { platformId: platformId.toBase58(), txId });
  return platformId;
}

async function main() {
  const raydium = await Raydium.load({ connection: conn, owner: payer, cluster: "devnet", disableLoadToken: true, disableFeatureCheck: true, blockhashCommitment: "confirmed" });
  const cfgInfo = await conn.getAccountInfo(CONFIG);
  if (!cfgInfo) throw new Error(`global config ${CONFIG.toBase58()} not found on ${CLUSTER}`);
  const configInfo = LaunchpadConfig.decode(cfgInfo.data);
  const quote = configInfo.mintB;
  const quoteMint = await getMint(conn, quote, "confirmed", TOKEN_PROGRAM_ID);
  out("quote", { mint: quote.toBase58(), decimals: quoteMint.decimals, requires_platform_auth: cfgInfo.data[243] });

  if (CLUSTER === "local") {
    // local only: fund the payer with SOL and test ZEC (the cloned mint's authority was rewritten to the payer)
    await conn.confirmTransaction(await conn.requestAirdrop(payer.publicKey, 100e9), "confirmed");
    const qAta = await getOrCreateAssociatedTokenAccount(conn, payer, quote, payer.publicKey, false, "confirmed");
    txs.mintTestQuote = await mintTo(conn, payer, quote, qAta.address, payer, 10n * 10n ** BigInt(quoteMint.decimals));
    out("local_quote_funded", { ata: qAta.address.toBase58(), amount: `10 x 10^${quoteMint.decimals}` });
  }

  const platformId = await ensurePlatform(raydium);

  const unit = new BN(10).pow(new BN(quoteMint.decimals));
  const buy = new BN(process.env.BUY ?? unit.divn(20).toString()); // 0.05 quote
  const raise = new BN(process.env.RAISE ?? buy.muln(10).toString());
  const mintKp = Keypair.generate();
  const mintA = mintKp.publicKey;
  out("mintA", mintA.toBase58());

  const create = await raydium.launchpad.createLaunchpad({
    programId: PROGRAM,
    platformId,
    configId: CONFIG,
    configInfo,
    mintA,
    decimals: 6,
    mintBDecimals: quoteMint.decimals,
    mintBProgram: TOKEN_PROGRAM_ID,
    name: "Snarks Probe",
    symbol: "SNPRB",
    uri: "https://example.invalid/meta.json",
    migrateType: "cpmm",
    supply: new BN("1000000000000000"), // 1e9 tokens, 6 dp
    totalSellA: new BN("793100000000000"),
    totalFundRaisingB: raise,
    transferFeeExtensionParams: { transferFeeBasePoints: FEE_BPS, maxinumFee: new BN("1000000000000000") },
    buyAmount: buy,
    slippage: new BN(500),
    createOnly: false,
    extraSigners: [mintKp],
    txVersion: TxVersion.LEGACY,
  });
  const created = await create.execute({ sequentially: true });
  created.txIds.forEach((t, i) => (txs[`createLaunchpad_${i}`] = t));
  out("created", { txIds: created.txIds, poolId: create.extInfo.address.poolId.toBase58() });

  // mint A's Token-2022 fee config: who can withdraw withheld fees?
  const mA = await getMint(conn, mintA, "confirmed", TOKEN_2022_PROGRAM_ID);
  const tfc = getTransferFeeConfig(mA);
  out("mintA_transfer_fee_config", {
    transferFeeConfigAuthority: tfc?.transferFeeConfigAuthority?.toBase58(),
    withdrawWithheldAuthority: tfc?.withdrawWithheldAuthority?.toBase58(),
    bps: tfc?.newerTransferFee.transferFeeBasisPoints, launchlabAuthPda: getPdaLaunchpadAuth(PROGRAM).publicKey.toBase58(),
  });

  // second buy through the curve (a Token-2022 transfer from vault A -> buyer, fee withheld in buyer ATA)
  const poolId = getPdaLaunchpadPoolId(PROGRAM, mintA, quote).publicKey;
  const b2 = await raydium.launchpad.buyToken({
    programId: PROGRAM, mintA, mintAProgram: TOKEN_2022_PROGRAM_ID, mintB: quote, mintBProgram: TOKEN_PROGRAM_ID,
    buyAmount: buy.divn(2), slippage: new BN(500), txVersion: TxVersion.LEGACY,
  });
  const b2r = await b2.execute({ sendAndConfirm: true });
  txs.buy2 = b2r.txId;
  out("buy2", b2r.txId);

  // wallet-to-wallet transfer so a second account holds withheld fees
  const payerAta = getAssociatedTokenAddressSync(mintA, payer.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const holder = Keypair.generate().publicKey;
  const holderAta = await getOrCreateAssociatedTokenAccount(conn, payer, mintA, holder, false, "confirmed", undefined, TOKEN_2022_PROGRAM_ID);
  const bal = (await getAccount(conn, payerAta, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
  const amt = bal / 4n;
  const epoch = BigInt((await conn.getEpochInfo()).epoch);
  const fee = calculateEpochFee(tfc!, epoch, amt);
  const tTx = new Transaction().add(createTransferCheckedWithFeeInstruction(payerAta, mintA, holderAta.address, payer.publicKey, amt, 6, fee, [], TOKEN_2022_PROGRAM_ID));
  txs.transfer = await sendAndConfirmTransaction(conn, tTx, [payer], { commitment: "confirmed" });
  out("transfer", { amount: amt.toString(), expectedFee: fee.toString(), tx: txs.transfer });

  // what is withheld where
  const vaultA = getPdaLaunchpadVaultId(PROGRAM, poolId, mintA).publicKey;
  const sources = { payerAta, holderAta: holderAta.address, vaultA };
  const withheld: Record<string, string> = {};
  for (const [k, a] of Object.entries(sources)) withheld[k] = (getTransferFeeAmount(await getAccount(conn, a, "confirmed", TOKEN_2022_PROGRAM_ID))?.withheldAmount ?? 0n).toString();
  out("withheld_before_harvest", withheld);

  // harvest: the withdraw-withheld authority pulls fees out of holder accounts into its own ATA
  const auth = tfc!.withdrawWithheldAuthority!;
  if (!auth.equals(payer.publicKey)) {
    out("harvest_skipped", `withdrawWithheldAuthority is ${auth.toBase58()}, not our key; we cannot sign a harvest`);
  } else {
    const feeAta = payerAta; // fee authority's own account for this mint
    const from = [payerAta, sources.holderAta, vaultA].filter((a, i) => withheld[Object.keys(sources)[i]] !== "0");
    const before = (await getAccount(conn, feeAta, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
    const hTx = new Transaction().add(createWithdrawWithheldTokensFromAccountsInstruction(mintA, feeAta, payer.publicKey, [], from, TOKEN_2022_PROGRAM_ID));
    txs.harvest = await sendAndConfirmTransaction(conn, hTx, [payer], { commitment: "confirmed" });
    const after = (await getAccount(conn, feeAta, "confirmed", TOKEN_2022_PROGRAM_ID));
    const w2: Record<string, string> = {};
    for (const [k, a] of Object.entries(sources)) w2[k] = (getTransferFeeAmount(await getAccount(conn, a, "confirmed", TOKEN_2022_PROGRAM_ID))?.withheldAmount ?? 0n).toString();
    const harvested = after.amount - before;
    out("harvest", { tx: txs.harvest, harvestedFrom: from.map((a) => a.toBase58()), feeAtaGain: harvested.toString(), withheld_after: w2 });

    // convert the harvested tax into the quote asset by selling it back into the curve
    const quoteAta = getAssociatedTokenAddressSync(quote, payer.publicKey, false, TOKEN_PROGRAM_ID);
    const qBefore = quote.equals(NATIVE_MINT) ? BigInt(await conn.getBalance(payer.publicKey)) : (await getAccount(conn, quoteAta, "confirmed")).amount;
    const s = await raydium.launchpad.sellToken({
      programId: PROGRAM, mintA, mintAProgram: TOKEN_2022_PROGRAM_ID, mintB: quote, mintBProgram: TOKEN_PROGRAM_ID,
      sellAmount: new BN(harvested.toString()), slippage: new BN(500), txVersion: TxVersion.LEGACY,
    });
    txs.sellHarvestedToQuote = (await s.execute({ sendAndConfirm: true })).txId;
    const qAfter = quote.equals(NATIVE_MINT) ? BigInt(await conn.getBalance(payer.publicKey)) : (await getAccount(conn, quoteAta, "confirmed")).amount;
    out("sell_harvested_to_quote", { tx: txs.sellHarvestedToQuote, soldBase: harvested.toString(), quoteDelta: (qAfter - qBefore).toString(), note: quote.equals(NATIVE_MINT) ? "SOL delta includes tx fees/rent" : "raw quote units" });
  }
  const vaultB = getPdaLaunchpadVaultId(PROGRAM, poolId, quote).publicKey;
  out("pool_quote_vault", { vaultB: vaultB.toBase58(), balance: (await getAccount(conn, vaultB, "confirmed")).amount.toString() });

  mkdirSync(new URL("../results", import.meta.url).pathname, { recursive: true });
  const f = new URL(`../results/${CLUSTER}-${Date.now()}.json`, import.meta.url).pathname;
  writeFileSync(f, JSON.stringify(log, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2));
  console.log("wrote", f);
  if (quote.equals(NATIVE_MINT)) console.log("note: quote is wSOL on this run");
}

main().then(() => process.exit(0)).catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  if (e?.logs) console.error(e.logs.join("\n"));
  mkdirSync(new URL("../results", import.meta.url).pathname, { recursive: true });
  writeFileSync(new URL(`../results/${CLUSTER}-FAILED-${Date.now()}.json`, import.meta.url).pathname, JSON.stringify({ ...log, error: String(e?.message ?? e), logs: e?.logs }, null, 2));
  process.exit(1);
});
