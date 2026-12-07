// Optional payout lane: Helius Privacy Rings, ZEC kept on Solana (asset 62 of the mainnet pool).
// OFF by default. Nothing in the live payout path imports this file. A private send hides the amount,
// not who paid whom (both Solana keys appear in the transaction), and a withdrawal is fully public.
// The planner is pure; the client is injected, so no test and no default run touches a network.
export const RINGS_PROGRAM = "ring1GaLCuJnkUMVkX2JeZLTTX17wKsV4fZmPVzXANW";

export function ringsLaneEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.RINGS_LANE === "1";
}

export interface RingsHolder {
  wallet: string;
  shareZats: bigint;
  /** Registry key the holder opted in with; null when they never registered one. */
  ringsKey: string | null;
}

export interface RingsPlan {
  pay: { wallet: string; ringsKey: string; zats: bigint }[];
  /** Holders not paid this round; their share stays owed. reason says why. */
  carry: { wallet: string; zats: bigint; reason: "not_registered" | "below_floor" | "over_batch_cap" }[];
}

export function planRingsPayouts(holders: RingsHolder[], opts: { floorZats: bigint; maxPerBatch: number }): RingsPlan {
  if (!Number.isInteger(opts.maxPerBatch) || opts.maxPerBatch < 0) throw new Error("maxPerBatch must be a non-negative integer");
  const plan: RingsPlan = { pay: [], carry: [] };
  // A wallet listed twice is one holder: shares are added, the first key wins. Nothing is skipped, so no share vanishes.
  const merged = new Map<string, RingsHolder>();
  for (const h of holders) {
    if (h.shareZats <= 0n) continue;
    const m = merged.get(h.wallet);
    if (m) m.shareZats += h.shareZats;
    else merged.set(h.wallet, { ...h });
  }
  for (const h of merged.values()) {
    if (!h.ringsKey) plan.carry.push({ wallet: h.wallet, zats: h.shareZats, reason: "not_registered" });
    else if (h.shareZats < opts.floorZats) plan.carry.push({ wallet: h.wallet, zats: h.shareZats, reason: "below_floor" });
    else if (plan.pay.length >= opts.maxPerBatch) plan.carry.push({ wallet: h.wallet, zats: h.shareZats, reason: "over_batch_cap" });
    else plan.pay.push({ wallet: h.wallet, ringsKey: h.ringsKey, zats: h.shareZats });
  }
  return plan;
}

/** Thrown before anything moved (unregistered or malformed key). Safe to skip that wallet and keep going. */
export class RingsRefused extends Error {}

export interface RingsClient {
  /** One private send. Throws RingsRefused when nothing was sent; any other throw means the outcome is unknown, so the caller must not resend. */
  send(ringsKey: string, zats: bigint): Promise<{ sig: string }>;
}

export interface RingsResult {
  sent: { wallet: string; sig: string }[];
  /** Refused before anything moved: still owed, safe to retry later. */
  refused: { wallet: string; error: string }[];
  /** First unknown outcome: that send may or may not have gone out, so it and everything after it is left alone. */
  halted: { wallet: string; error: string } | null;
}

export interface SendOpts {
  alreadySent?: ReadonlySet<string>;
  /** Called right after each confirmed send, before the next one starts. Persist here: a crash later must not forget it. */
  onSent?: (r: { wallet: string; sig: string }) => void | Promise<void>;
  /** A send that takes longer counts as an unknown outcome and halts the batch. */
  timeoutMs?: number;
}

/** Sequential on purpose: after one unknown outcome nothing else is sent, so a retry can never double-pay. */
export async function sendRingsPlan(plan: RingsPlan, client: RingsClient, o: SendOpts = {}): Promise<RingsResult> {
  const out: RingsResult = { sent: [], refused: [], halted: null };
  const timeoutMs = o.timeoutMs ?? 10 * 60_000;
  for (const p of plan.pay) {
    if (o.alreadySent?.has(p.wallet)) continue;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error(`no answer in ${timeoutMs} ms; outcome unknown`)), timeoutMs); });
      const { sig } = await Promise.race([client.send(p.ringsKey, p.zats), timeout]);
      const r = { wallet: p.wallet, sig };
      out.sent.push(r);
      await o.onSent?.(r);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      if (e instanceof RingsRefused) { out.refused.push({ wallet: p.wallet, error }); continue; }
      out.halted = { wallet: p.wallet, error };
      break;
    } finally { clearTimeout(timer); }
  }
  return out;
}
