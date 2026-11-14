// F-031 post-graduation leg (devnet): after Raydium migrates a LaunchLab Token-2022 pool to CPMM,
// trade on the CPMM pool, then harvest the withheld transfer fee (from accounts, and via the mint like StonkFun does)
// and swap the harvested tax back into the quote asset on CPMM.
// Usage: bun src/post-grad.ts <mintA> <cpmmPoolId>
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Connection, Keypair, PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID, getMint, getTransferFeeConfig, getAccount, getTransferFeeAmount, getAssociatedTokenAddressSync,
  createHarvestWithheldTokensToMintInstruction, createWithdrawWithheldTokensFromMintInstruction,
  createWithdrawWithheldTokensFromAccountsInstruction,
} from "@solana/spl-token";
import { Raydium, TxVersion, CurveCalculator, FeeOn } from "@raydium-io/raydium-sdk-v2";
import BN from "bn.js";

const [mintArg, poolArg] = process.argv.slice(2);
if (!mintArg || !poolArg) throw new Error("usage: bun src/post-grad.ts <mintA> <cpmmPoolId>");
const mintA = new PublicKey(mintArg);
const conn = new Connection("https://api.devnet.solana.com", "confirmed");
const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config/solana/id.json"), "utf8"))));
const txs: Record<string, string> = {};
const res: Record<string, unknown> = { cluster: "devnet", mintA: mintArg, cpmmPool: poolArg, txs };
const show = (k: string, v: unknown) => { res[k] = v; console.log(k, JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x))); };

const raydium = await Raydium.load({ connection: conn, owner: payer, cluster: "devnet", disableLoadToken: true, disableFeatureCheck: true, blockhashCommitment: "confirmed" });

const tfc = () => getMint(conn, mintA, "confirmed", TOKEN_2022_PROGRAM_ID).then((m) => getTransferFeeConfig(m)!);
const t0 = await tfc();
show("mint_after_migration", { configAuthority: t0.transferFeeConfigAuthority.toBase58(), withdrawAuthority: t0.withdrawWithheldAuthority.toBase58(), bps: t0.newerTransferFee.transferFeeBasisPoints });

async function swap(inputMint: string, amount: BN, label: string) {
  const { poolInfo, poolKeys, rpcData } = await raydium.cpmm.getPoolInfoFromRpc(poolArg);
  const baseIn = inputMint === poolInfo.mintA.address;
  const r = CurveCalculator.swapBaseInput(amount, baseIn ? rpcData.baseReserve : rpcData.quoteReserve, baseIn ? rpcData.quoteReserve : rpcData.baseReserve,
    rpcData.configInfo!.tradeFeeRate, rpcData.configInfo!.creatorFeeRate, rpcData.configInfo!.protocolFeeRate, rpcData.configInfo!.fundFeeRate,
    rpcData.feeOn === FeeOn.BothToken || rpcData.feeOn === FeeOn.OnlyTokenB);
  const { execute } = await raydium.cpmm.swap({ poolInfo, poolKeys, inputAmount: amount, swapResult: r, slippage: 0.2, baseIn, txVersion: TxVersion.LEGACY });
  txs[label] = (await execute({ sendAndConfirm: true })).txId;
  show(label, { tx: txs[label], input: inputMint, amount: amount.toString() });
  return poolKeys!;
}

const SOL = "So11111111111111111111111111111111111111112";
const keys = await swap(SOL, new BN(20_000_000), "cpmm_buy_0.02SOL");          // token out -> fee withheld in our ATA
const ata = getAssociatedTokenAddressSync(mintA, payer.publicKey, false, TOKEN_2022_PROGRAM_ID);
const bal = (await getAccount(conn, ata, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
await swap(mintArg, new BN((bal / 10n).toString()), "cpmm_sell_10pct");         // token in -> fee withheld in the CPMM vault

const vault = new PublicKey(keys.mintA.address === mintArg ? keys.vault.A : keys.vault.B);
const wh = async (a: PublicKey) => (getTransferFeeAmount(await getAccount(conn, a, "confirmed", TOKEN_2022_PROGRAM_ID))?.withheldAmount ?? 0n);
show("withheld_before", { ourAta: await wh(ata), cpmmVault: await wh(vault), cpmmVaultAddr: vault.toBase58() });

// path 1 (StonkFun's pattern): permissionless harvest into the mint, then the withdraw authority pulls from the mint
const before = (await getAccount(conn, ata, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
txs.harvestToMint = await sendAndConfirmTransaction(conn, new Transaction().add(createHarvestWithheldTokensToMintInstruction(mintA, [vault], TOKEN_2022_PROGRAM_ID)), [payer], { commitment: "confirmed" });
const onMint = (await tfc()).withheldAmount;
txs.withdrawFromMint = await sendAndConfirmTransaction(conn, new Transaction().add(createWithdrawWithheldTokensFromMintInstruction(mintA, ata, payer.publicKey, [], TOKEN_2022_PROGRAM_ID)), [payer], { commitment: "confirmed" });
// path 2: withdraw straight from a holder account
txs.withdrawFromAccounts = await sendAndConfirmTransaction(conn, new Transaction().add(createWithdrawWithheldTokensFromAccountsInstruction(mintA, ata, payer.publicKey, [], [ata], TOKEN_2022_PROGRAM_ID)), [payer], { commitment: "confirmed" });
const after = (await getAccount(conn, ata, "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
show("harvest", { harvestToMint: txs.harvestToMint, withheldOnMintAfterHarvest: onMint, withdrawFromMint: txs.withdrawFromMint, withdrawFromAccounts: txs.withdrawFromAccounts, ataGain: after - before, withheld_after: { ourAta: await wh(ata), cpmmVault: await wh(vault) } });

// convert the harvested tax to the quote asset on CPMM
const harvested = after - before;
if (harvested > 0n) await swap(mintArg, new BN(harvested.toString()), "cpmm_sell_harvested_to_quote");

const f = new URL(`../results/devnet-postgrad-${Date.now()}.json`, import.meta.url).pathname;
writeFileSync(f, JSON.stringify(res, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2));
console.log("wrote", f);
process.exit(0);
