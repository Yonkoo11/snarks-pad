// "Is this key registered in the Helius Rings user registry?" Read-only: one account lookup, no signing.
// Program id from helius-labs/privacy-rings program-libs/user-registry-interface/src/lib.rs (docs/registry_program.md
// still shows an older id that does not exist on mainnet). Layout from that doc: record PDA seeds ["zolana/registry/v0", owner],
// owned by the registry program, data = discriminator byte 1, then the borsh UserRecord (owner first, 32 bytes).
import { PublicKey } from "@solana/web3.js";

export const USER_REGISTRY_PROGRAM = new PublicKey("regy3WAeRXMYuMYxr5iK3Bf9Arr3PcxGxyzAddbiqDQ");
const SEED = Buffer.from("zolana/registry/v0");

export function registryRecordAddress(owner: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([SEED, owner.toBuffer()], USER_REGISTRY_PROGRAM)[0];
}

type Lookup = { getAccountInfo(a: PublicKey): Promise<{ owner: PublicKey; data: Uint8Array } | null> };

/** True only for a record owned by the registry program, discriminator 1, naming exactly this owner. A lookup error throws (fail closed). */
export async function isRingsRegistered(conn: Lookup, ownerBase58: string): Promise<boolean> {
  const owner = new PublicKey(ownerBase58);
  const acc = await conn.getAccountInfo(registryRecordAddress(owner));
  if (!acc || !acc.owner.equals(USER_REGISTRY_PROGRAM) || acc.data.length < 33 || acc.data[0] !== 1) return false;
  return Buffer.from(acc.data.subarray(1, 33)).equals(owner.toBuffer());
}
