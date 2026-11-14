// Claim to shielded: the credit is read from the confirmed transaction, never from the caller, and one signature is one credit.
import { describe, expect, test } from "bun:test";
import type { ParsedTransactionWithMeta } from "@solana/web3.js";
import { creditFromParsedTx, CreditError } from "../src/dbc/creatorCredit";
import * as db from "../src/db";
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";

const WALLET = "8HThzN1hiA7anDgN4xBkWFJSv6g2nmLcK6h65zUy8Pxa";
const OTHER = "11111111111111111111111111111112";
const KEEPER_ATA = "KeeperAta1111111111111111111111111111111111";
const MINT = "A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS";

const DBC = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
import { createHash } from "node:crypto";
import bs58 from "bs58";
const dataOf = (name: string) => bs58.encode(createHash("sha256").update(`global:${name}`).digest().subarray(0, 8));
const claimIx = { programId: { toBase58: () => DBC }, accounts: [{ toBase58: () => WALLET }], data: dataOf("claim_creator_trading_fee") };
const WALLET_ATA = getAssociatedTokenAddressSync(new PublicKey(MINT), new PublicKey(WALLET), false, TOKEN_PROGRAM_ID).toBase58();
type Ix = { source?: string; authority?: string; destination?: string; mint?: string; amount?: string; type?: string };
function tx(opts: { innerAt?: number; inner?: Ix[]; noClaim?: boolean; payer?: string; err?: unknown; ixs: Ix[]; pre?: string; post?: string }): ParsedTransactionWithMeta {
  return {
    meta: {
      err: opts.err ?? null,
      preTokenBalances: [{ owner: WALLET, mint: MINT, uiTokenAmount: { amount: opts.pre ?? "0" } }],
      postTokenBalances: [{ owner: WALLET, mint: MINT, uiTokenAmount: { amount: opts.post ?? "0" } }],
      innerInstructions: opts.inner ? [{ index: opts.innerAt ?? 0, instructions: opts.inner.map((i) => ({ parsed: { type: i.type ?? "transferChecked", info: { authority: i.authority ?? WALLET, destination: i.destination ?? KEEPER_ATA, mint: i.mint ?? MINT, tokenAmount: { amount: i.amount ?? "0" }, ...(i.source ? { source: i.source } : {}) } } })) }] : [],
    },
    transaction: {
      message: {
        accountKeys: [{ pubkey: { toBase58: () => opts.payer ?? WALLET }, signer: true }],
        instructions: [...(opts.noClaim ? [] : [claimIx]), ...opts.ixs.map((i) => ({
          parsed: { type: i.type ?? "transferChecked", info: { authority: i.authority ?? WALLET, destination: i.destination ?? KEEPER_ATA, mint: i.mint ?? MINT, tokenAmount: { amount: i.amount ?? "0" }, source: i.source ?? WALLET_ATA } },
        }))],
      },
    },
  } as unknown as ParsedTransactionWithMeta;
}
const code = (f: () => unknown) => {
  try { f(); } catch (e) { return (e as CreditError).code; }
  return "no error";
};

describe("creditFromParsedTx", () => {
  test("pays the sum of the creator's own transfers into the keeper's account", () => {
    expect(creditFromParsedTx(tx({ ixs: [{ amount: "700000" }, { amount: "300000" }] }), WALLET, KEEPER_ATA, MINT, [DBC])).toBe(1_000_000n);
  });
  test("wrong signer: someone else's transaction credits nobody", () => {
    expect(code(() => creditFromParsedTx(tx({ payer: OTHER, ixs: [{ amount: "5" }] }), WALLET, KEEPER_ATA, MINT, [DBC]))).toBe("not_signer");
  });
  test("a transfer signed by another authority, to another account, or of another coin is not counted", () => {
    const ixs = [{ authority: OTHER, source: "elsewhere", amount: "5" }, { destination: "x", amount: "5" }, { mint: "y", amount: "5" }, { type: "transfer", amount: "5" }];
    expect(code(() => creditFromParsedTx(tx({ ixs }), WALLET, KEEPER_ATA, MINT, [DBC]))).toBe("no_transfer");
  });
  test("a failed transaction credits nothing", () => {
    expect(code(() => creditFromParsedTx(tx({ err: { InstructionError: [0, "x"] }, ixs: [{ amount: "5" }] }), WALLET, KEEPER_ATA, MINT, [DBC]))).toBe("tx_failed");
  });
  test("hostile amounts (negative, decimal, huge, text) are ignored", () => {
    for (const amount of ["-5", "1.5", "9".repeat(30), "abc", ""]) {
      expect(code(() => creditFromParsedTx(tx({ ixs: [{ amount }] }), WALLET, KEEPER_ATA, MINT, [DBC]))).toBe("no_transfer");
    }
  });
});

describe("only claimed money counts", () => {
  test("a bare deposit from an existing balance credits nothing", () => {
    expect(code(() => creditFromParsedTx(tx({ pre: "1000", post: "0", ixs: [{ amount: "1000" }] }), WALLET, KEEPER_ATA, MINT, [DBC]))).toBe("no_transfer");
  });
  test("claim of 300 plus deposit of 1000 from a balance of 700 credits 300", () => {
    expect(creditFromParsedTx(tx({ pre: "700", post: "0", ixs: [{ amount: "1000" }] }), WALLET, KEEPER_ATA, MINT, [DBC])).toBe(300n);
  });
  test("claim fully deposited (balance unchanged) credits the whole amount", () => {
    expect(creditFromParsedTx(tx({ pre: "50", post: "50", ixs: [{ amount: "800000" }] }), WALLET, KEEPER_ATA, MINT, [DBC])).toBe(800_000n);
  });
});

describe("only a real claim by the wallet counts", () => {
  const ATA = getAssociatedTokenAddressSync(new PublicKey(MINT), new PublicKey(WALLET), false, TOKEN_PROGRAM_ID).toBase58();
  test("a deposit with no DBC/DAMM claim in the transaction credits nothing", () => {
    expect(code(() => creditFromParsedTx(tx({ noClaim: true, ixs: [{ amount: "1000000" }] }), WALLET, KEEPER_ATA, MINT, [DBC]))).toBe("no_claim");
  });
  test("a second signer refilling the wallet's account is refused", () => {
    expect(code(() => creditFromParsedTx(tx({ ixs: [{ authority: OTHER, destination: ATA, amount: "1000000" }, { amount: "1000000" }] }), WALLET, KEEPER_ATA, MINT, [DBC]))).toBe("foreign_funds");
  });
  test("a delegate spending from the wallet's account is refused", () => {
    expect(code(() => creditFromParsedTx(tx({ ixs: [{ authority: OTHER, source: ATA, destination: "z", amount: "5" }, { amount: "500000" }] }), WALLET, KEEPER_ATA, MINT, [DBC]))).toBe("foreign_funds");
  });
  test("a call to the claim program with another instruction (not a fee claim) is not a claim", () => {
    const t = tx({ ixs: [{ amount: "5" }] });
    (t.transaction.message.instructions[0] as unknown as { data: string }).data = dataOf("swap");
    expect(code(() => creditFromParsedTx(t, WALLET, KEEPER_ATA, MINT, [DBC]))).toBe("no_claim");
  });
  test("the DAMM claim_position_fee call counts as a claim", () => {
    const t = tx({ ixs: [{ amount: "5" }] });
    (t.transaction.message.instructions[0] as unknown as { data: string }).data = dataOf("claim_position_fee");
    expect(creditFromParsedTx(t, WALLET, KEEPER_ATA, MINT, [DBC])).toBe(5n);
  });
  test("a refill made through a CPI (inner instruction) is refused", () => {
    expect(code(() => creditFromParsedTx(tx({ innerAt: 1, inner: [{ authority: OTHER, destination: ATA, amount: "1000000" }], ixs: [{ amount: "1000000" }] }), WALLET, KEEPER_ATA, MINT, [DBC]))).toBe("foreign_funds");
  });
  test("a deposit drawn from another account (delegate) is not credited", () => {
    expect(code(() => creditFromParsedTx(tx({ ixs: [{ source: "StrangerAta1111111111111111111111111111111111", amount: "1000" }] }), WALLET, KEEPER_ATA, MINT, [DBC]))).toBe("no_transfer");
  });
  test("an inner payout under a non-claim instruction of the claim program is refused", () => {
    const t = tx({ innerAt: 1, inner: [{ authority: OTHER, destination: ATA, amount: "1000000" }], ixs: [{ amount: "1000000" }] });
    (t.transaction.message.instructions as unknown[]).splice(1, 0, { programId: { toBase58: () => DBC }, accounts: [], data: dataOf("swap") });
    expect(code(() => creditFromParsedTx(t, WALLET, KEEPER_ATA, MINT, [DBC]))).toBe("foreign_funds");
  });
  test("the claim program's own inner payout into the wallet's account is allowed", () => {
    const t = tx({ inner: [{ authority: OTHER, destination: ATA, amount: "1000000" }], ixs: [{ amount: "1000000" }] });
    expect(creditFromParsedTx(t, WALLET, KEEPER_ATA, MINT, [DBC])).toBe(1_000_000n);
  });
  test("a delegate approval or owner change on the wallet's account is refused", () => {
    const t = tx({ ixs: [{ amount: "5" }] });
    (t.transaction.message.instructions as unknown[]).push({ parsed: { type: "setAuthority", info: { account: ATA } } });
    expect(code(() => creditFromParsedTx(t, WALLET, KEEPER_ATA, MINT, [DBC]))).toBe("foreign_funds");
  });
  test("a claim instruction that does not involve the wallet is not a claim", () => {
    const t = tx({ ixs: [{ amount: "5" }] });
    (t.transaction.message.instructions[0] as unknown as { accounts: unknown[] }).accounts = [{ toBase58: () => OTHER }];
    expect(code(() => creditFromParsedTx(t, WALLET, KEEPER_ATA, MINT, [DBC]))).toBe("no_claim");
  });
});

describe("credits ledger", () => {
  const sig = `sig-${Date.now()}-${Math.random()}`;
  test("one signature is one credit; an open credit goes to exactly one epoch", () => {
    expect(db.insertCreatorCredit(sig, WALLET, 1_234n)).toBe(true);
    expect(db.insertCreatorCredit(sig, WALLET, 9_999n)).toBe(false); // replay
    const first = db.takeOpenCreatorCredits("epoch-credit-test-1");
    expect(first.get(WALLET)).toBeGreaterThanOrEqual(1_234n);
    expect(db.getCreatorCredit(sig)?.amountZats).toBe("1234");
    expect(db.getCreatorCredit(sig)?.epochId).toBe("epoch-credit-test-1");
    expect(db.takeOpenCreatorCredits("epoch-credit-test-2").get(WALLET)).toBeUndefined(); // not paid twice
  });
});
