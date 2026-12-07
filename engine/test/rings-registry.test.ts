import { describe, expect, test } from "bun:test";
import { Keypair, PublicKey } from "@solana/web3.js";
import { USER_REGISTRY_PROGRAM, isRingsRegistered, registryRecordAddress } from "../src/rings/registry";

const owner = Keypair.generate().publicKey;
const rec = (o: PublicKey, disc = 1) => new Uint8Array([disc, ...o.toBytes(), 0, 0, 0]);
const conn = (acc: { owner: PublicKey; data: Uint8Array } | null) => ({ getAccountInfo: async () => acc });

describe("rings registry check", () => {
  test("the record address is a stable program-derived address", () => {
    expect(registryRecordAddress(owner).equals(registryRecordAddress(owner))).toBe(true);
    expect(PublicKey.isOnCurve(registryRecordAddress(owner).toBytes())).toBe(false);
  });
  test("registered record passes", async () => {
    expect(await isRingsRegistered(conn({ owner: USER_REGISTRY_PROGRAM, data: rec(owner) }), owner.toBase58())).toBe(true);
  });
  test("missing, foreign-owned, wrong tag or wrong owner all fail", async () => {
    const b = owner.toBase58();
    expect(await isRingsRegistered(conn(null), b)).toBe(false);
    expect(await isRingsRegistered(conn({ owner: Keypair.generate().publicKey, data: rec(owner) }), b)).toBe(false);
    expect(await isRingsRegistered(conn({ owner: USER_REGISTRY_PROGRAM, data: rec(owner, 2) }), b)).toBe(false);
    expect(await isRingsRegistered(conn({ owner: USER_REGISTRY_PROGRAM, data: rec(Keypair.generate().publicKey) }), b)).toBe(false);
  });
  test("a lookup error is not read as 'not registered' or 'registered': it throws", async () => {
    const bad = { getAccountInfo: async () => { throw new Error("429"); } };
    await expect(isRingsRegistered(bad, owner.toBase58())).rejects.toThrow("429");
  });
});
