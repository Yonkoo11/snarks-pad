// The one transaction a holder signs to sell: an exact transfer of their Solana ZEC to 1Click's deposit address (the account is created if it is
// missing). The holder is the fee payer and the only signer; the pad signs nothing and never loads the keeper key (INV-17: test/api-no-keeper.test.ts).
import { PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAccount, getAssociatedTokenAddressSync, getMint, TokenAccountNotFoundError, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { ZEC_MINT_MAINNET } from "../config";
import { getConnection, toUnsignedV0Base64, withPriorityFee } from "../solana";

export class OfframpTxError extends Error {
  constructor(public code: "insufficient_balance") {
    super(code);
  }
}

/** Unsigned base64 transaction moving exactly `amountZats` from the wallet's ZEC account to the deposit address's. */
export async function buildOfframpTransferTx(wallet: string, depositAddress: string, amountZats: bigint): Promise<string> {
  const conn = getConnection();
  const owner = new PublicKey(wallet);
  const deposit = new PublicKey(depositAddress);
  const mint = ZEC_MINT_MAINNET;
  const from = getAssociatedTokenAddressSync(mint, owner, false, TOKEN_PROGRAM_ID);
  const to = getAssociatedTokenAddressSync(mint, deposit, true, TOKEN_PROGRAM_ID); // the deposit address may be off the curve
  let have = 0n;
  try {
    have = (await getAccount(conn, from, "confirmed", TOKEN_PROGRAM_ID)).amount;
  } catch (err) {
    if (!(err instanceof TokenAccountNotFoundError)) throw err; // a failed read is not an empty wallet: the route answers chain_unavailable
    have = 0n; // no ZEC account at all
  }
  if (have < amountZats) throw new OfframpTxError("insufficient_balance");
  const decimals = (await getMint(conn, mint, "confirmed", TOKEN_PROGRAM_ID)).decimals;
  const ixs = [
    createAssociatedTokenAccountIdempotentInstruction(owner, to, deposit, mint, TOKEN_PROGRAM_ID),
    createTransferCheckedInstruction(from, mint, to, owner, amountZats, decimals, [], TOKEN_PROGRAM_ID),
  ];
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  return toUnsignedV0Base64(withPriorityFee(ixs), owner, blockhash, []);
}
