// Audit O-1 on the real chain: the sniper's stack, bought after every window sample and before the claim, earns nothing.
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config } from "../src/config";
import { teamShareOfClaimBps } from "../src/dbc/tiers";
import { getConnection } from "../src/solana";

async function validatorUp(): Promise<boolean> {
  try {
    await getConnection().getVersion();
    return config.isLocal;
  } catch {
    return false;
  }
}

interface Outcome {
  creator: string; honest: string; sniper: string; harvest: { soldForZatsQuote: string; teamZats: string }[]; shares: Record<string, string>;
}

function attack(extraEnv: Record<string, string>): Outcome {
  const dir = mkdtempSync(join(tmpdir(), "snipe-"));
  const run = Bun.spawnSync(["bun", "test/helpers/snapshot-attack.ts"], {
    cwd: config.paths.engineRoot,
    env: { ...process.env, PAD_DB_FILE: join(dir, "snipe.sqlite"), ...extraEnv },
  });
  if (run.exitCode !== 0) throw new Error(run.stderr.toString().slice(-1500) + run.stdout.toString().slice(-500));
  return JSON.parse(run.stdout.toString().trim().split("\n").pop()!) as Outcome;
}

describe.if(await validatorUp())("snapshot sniping against a real coin", () => {
  test("control, the old single claim-time snapshot: the sniper takes most of the claim", () => {
    const out = attack({ SNIPE_CONTROL: "1", PAD_SNAPSHOT_MIN_SAMPLES: "0" });
    const sniper = BigInt(out.shares[out.sniper] ?? "0");
    const holdersPool = BigInt(out.harvest[0]!.soldForZatsQuote) - BigInt(out.harvest[0]!.teamZats);
    expect(sniper).toBeGreaterThan(holdersPool / 2n); // most of what the holders were to split
  }, 120_000);

  // Owner policy 2026-10-14 (f89a5b7): the weight is the claim-time balance alone; the window samples only gate the claim.
  // The sniper defence of audit O-1 was traded away on purpose (see snapshots.ts header), so a late buyer who holds at the claim IS paid.
  // What still holds: the claim runs (gate passed), the team keeps what leaves holders 25% of the whole fee (a0cf586; 58.33% of a 1% claim with the 25% creator share), and everything else goes to claim-time holders.
  test("a buyer that arrives after the window samples is paid on its claim-time balance; team per tier policy, holders split the rest", () => {
    const out = attack({ PAD_SNAPSHOT_MIN_SAMPLES: "3" });
    const claimed = BigInt(out.harvest[0]!.soldForZatsQuote);
    expect(claimed).toBeGreaterThan(0n);
    expect(BigInt(out.shares[out.sniper] ?? "0")).toBeGreaterThan(0n);
    const paid = BigInt(out.shares[out.honest] ?? "0") + BigInt(out.shares[out.creator] ?? "0") + BigInt(out.shares[out.sniper] ?? "0");
    const team = BigInt(out.harvest[0]!.teamZats);
    expect(team).toBe((claimed * BigInt(teamShareOfClaimBps(100))) / 10_000n);
    expect(paid + team).toBe(claimed);
  }, 120_000);
});
