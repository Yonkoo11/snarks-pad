// dbc/lut.ts and the lookup-table rule in dbc/cosign.ts (research/PHANTOM-WARNINGS.md 2026-11-13): a launch compiled with the instance's lookup table is
// co-signed whether the wallet kept the table or recompiled without it; a table the launch was not built with is refused, as is any table on a launch that
// was built with none. sharedKeys: the keys every sample names, never a signer or an invoked program.
import { describe, expect, test } from "bun:test";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { AddressLookupTableAccount, Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { cosignLaunch, holdLaunchKey } from "../src/dbc/cosign";
import { sharedKeys } from "../src/dbc/lutCreate";

const PROGRAM = Keypair.generate().publicKey;
const blockhash = () => bs58.encode(Keypair.generate().publicKey.toBytes());
const table = (addresses: PublicKey[]): AddressLookupTableAccount =>
  new AddressLookupTableAccount({
    key: Keypair.generate().publicKey,
    state: { deactivationSlot: BigInt("18446744073709551615"), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, authority: Keypair.generate().publicKey, addresses },
  });

function setup(builtWith: AddressLookupTableAccount[]) {
  const creator = Keypair.generate();
  const coin = Keypair.generate();
  const pool = Keypair.generate().publicKey;
  const shared = builtWith[0]?.state.addresses[0] ?? Keypair.generate().publicKey;
  const hash = blockhash();
  const ixs = [
    new TransactionInstruction({ programId: PROGRAM, keys: [{ pubkey: creator.publicKey, isSigner: true, isWritable: true }, { pubkey: coin.publicKey, isSigner: true, isWritable: true }, { pubkey: pool, isSigner: false, isWritable: true }, { pubkey: shared, isSigner: false, isWritable: false }], data: Buffer.from("create") }),
    new TransactionInstruction({ programId: PROGRAM, keys: [{ pubkey: pool, isSigner: false, isWritable: true }, { pubkey: shared, isSigner: false, isWritable: false }], data: Buffer.from("buy") }),
  ];
  const built = new TransactionMessage({ payerKey: creator.publicKey, recentBlockhash: hash, instructions: ixs }).compileToV0Message(builtWith);
  holdLaunchKey(coin, built, creator.publicKey, builtWith);
  const walletSigned = (tables: AddressLookupTableAccount[]) => {
    const msg = new TransactionMessage({ payerKey: creator.publicKey, recentBlockhash: hash, instructions: ixs }).compileToV0Message(tables);
    const tx = new VersionedTransaction(msg);
    tx.signatures[0] = nacl.sign.detached(msg.serialize(), creator.secretKey);
    return { b64: Buffer.from(tx.serialize()).toString("base64"), lookups: msg.addressTableLookups.length };
  };
  return { mint: coin.publicKey.toBase58(), shared, built, walletSigned };
}

const allSigned = (b64: string): boolean => {
  const tx = VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
  const m = tx.message.serialize();
  return tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).every((k, i) => nacl.sign.detached.verify(m, tx.signatures[i]!, k.toBytes()));
};

describe("co-sign with the instance's lookup table", () => {
  test("the built launch uses the table, and the wallet's copy with the same table is co-signed", () => {
    const lut = table([Keypair.generate().publicKey]);
    const s = setup([lut]);
    expect(s.built.addressTableLookups.length).toBe(1);
    const w = s.walletSigned([lut]);
    expect(w.lookups).toBe(1);
    expect(allSigned(cosignLaunch(s.mint, w.b64))).toBe(true);
  });

  test("a wallet that recompiled without the table (Phantom after adding its checks) is co-signed too", () => {
    const lut = table([Keypair.generate().publicKey]);
    const s = setup([lut]);
    const w = s.walletSigned([]);
    expect(w.lookups).toBe(0);
    expect(allSigned(cosignLaunch(s.mint, w.b64))).toBe(true);
  });

  test("a table the launch was not built with is refused, even one holding the same addresses", () => {
    const addr = Keypair.generate().publicKey;
    const lut = table([addr]);
    const foreign = table([addr]);
    const s = setup([lut]);
    const w = s.walletSigned([foreign]);
    expect(w.lookups).toBe(1);
    expect(() => cosignLaunch(s.mint, w.b64)).toThrow("tx_mismatch");
  });

  test("any table on a launch built without one is refused", () => {
    const s = setup([]);
    const w = s.walletSigned([table([s.shared])]);
    expect(w.lookups).toBe(1);
    expect(() => cosignLaunch(s.mint, w.b64)).toThrow("tx_mismatch");
  });
});

describe("sharedKeys", () => {
  const ix = (programId: PublicKey, keys: { pubkey: PublicKey; isSigner?: boolean }[]) =>
    new TransactionInstruction({ programId, keys: keys.map((k) => ({ pubkey: k.pubkey, isSigner: k.isSigner ?? false, isWritable: false })), data: Buffer.alloc(0) });

  test("keeps what every sample names, drops what varies, signers and invoked programs; adds the extras; sorted and unique", () => {
    const shared1 = new PublicKey("11111111111111111111111111111112");
    const shared2 = new PublicKey("11111111111111111111111111111113");
    const signerEverywhere = Keypair.generate().publicKey;
    const extra = Keypair.generate().publicKey;
    const a = [ix(PROGRAM, [{ pubkey: Keypair.generate().publicKey, isSigner: true }, { pubkey: shared2 }, { pubkey: shared1 }, { pubkey: signerEverywhere, isSigner: true }, { pubkey: PROGRAM }])];
    const b = [ix(PROGRAM, [{ pubkey: Keypair.generate().publicKey, isSigner: true }, { pubkey: shared1 }, { pubkey: shared2 }, { pubkey: signerEverywhere, isSigner: true }, { pubkey: PROGRAM }]), ix(PROGRAM, [{ pubkey: shared1 }])];
    const keys = sharedKeys([a, b], [extra, extra]).map((k) => k.toBase58());
    expect(keys).toEqual([shared1.toBase58(), shared2.toBase58(), extra.toBase58()].sort());
  });

  test("one sample is not enough to tell what varies", () => {
    expect(() => sharedKeys([[ix(PROGRAM, [{ pubkey: Keypair.generate().publicKey }])]])).toThrow("two or more");
  });
});
