// Read-only view of Base (chain 8453) for the X Money route: a creator's USDC and ETH balances before a Peer order is prepared, and the receipt
// of the deposit transaction they sent, fetched here so the order is finalized from what the chain says and never from logs a client posted.
// Plain JSON-RPC over fetch: the engine signs nothing on Base and holds no key, so it needs no wallet library.

export const BASE_CHAIN_ID = 8453;
export const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
/** Peer's escrow on Base: the only contract a prepared order's transactions may call (checked before the page is told to sign). */
export const PEER_ESCROW = "0x777777779d229cdf3110e9de47943791c26300ef";
/** USDC has 6 decimals: 1 USDC = 1_000_000 units. */
export const USDC_UNIT = 1_000_000n;
/** ETH a Base address should hold before approve + createDeposit are sent (gas on Base is a few cents; this is ~$0.50 headroom at 2026 prices). */
export const BASE_MIN_GAS_WEI = 200_000_000_000_000n; // 0.0002 ETH

export const isEvmAddress = (v: unknown): v is string => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);
export const isTxHash = (v: unknown): v is string => typeof v === "string" && /^0x[0-9a-fA-F]{64}$/.test(v);

/** Function selectors of the only calls a Peer cash order or withdraw makes (computed from the @zkp2p/sdk escrow ABI and ERC-20 approve, 2026-11-12). */
export const PEER_SELECTOR = { approve: "0x095ea7b3", createDeposit: "0x1abcbe63", withdrawDeposit: "0x33289a46", pruneExpiredIntents: "0x3abb7c06" } as const;

/** What the creator is about to sign: an order of exactly this many USDC base units, or the withdraw of exactly this order. */
export type PeerExpect = { kind: "order"; amountUsdc: bigint } | { kind: "withdraw"; depositId: string };

/** Argument word `i` (32 bytes after the 4-byte selector) as a number, or null when the data is too short. */
export function argWord(data: string, i: number): bigint | null {
  const start = 10 + i * 64;
  if (!/^0x[0-9a-fA-F]*$/.test(data) || data.length < start + 64) return null;
  return BigInt("0x" + data.slice(start, start + 64));
}

/** The onchain deposit number from a Peer deposit id: plain digits, or the SDK's composite `<escrow>_<digits>`; null for any other escrow or shape. */
export function peerDepositNumber(depositId: string): bigint | null {
  const m = /^(?:(0x[0-9a-fA-F]{40})_)?(\d{1,78})$/.exec(depositId);
  const digits = m?.[2];
  if (!m || digits === undefined) return null;
  if (m[1] && m[1].toLowerCase() !== PEER_ESCROW) return null;
  return BigInt(digits);
}

/**
 * Why these calls are not the ones Peer documents, or null when they are. Decoded, not just addressed: an order is exactly
 * [approve(Peer's escrow, this order's amount) on Base USDC, createDeposit on the escrow]; a withdraw is withdrawDeposit(this deposit
 * number) on the escrow, at most preceded by pruneExpiredIntents(the same number). The approve is the money bound: the escrow can pull no
 * more than it, whatever the deposit tuple says. Callers check chain, value and hex shape before this.
 */
export function peerCallsProblem(calls: readonly { to: string; data: string }[], expect: PeerExpect): string | null {
  type Call = { to: string; data: string };
  const is = (c: Call | undefined, to: string, selector: string): c is Call => !!c && c.to.toLowerCase() === to && c.data.slice(0, 10).toLowerCase() === selector;
  if (expect.kind === "order") {
    if (calls.length !== 2) return "an order is two calls";
    const [a, c] = calls;
    if (!is(a, BASE_USDC, PEER_SELECTOR.approve)) return "first call is not a Base USDC approve";
    if (argWord(a.data, 0) !== BigInt(PEER_ESCROW)) return "approve spender is not Peer's escrow";
    if (argWord(a.data, 1) !== expect.amountUsdc) return "approve amount is not this order's";
    if (!is(c, PEER_ESCROW, PEER_SELECTOR.createDeposit)) return "second call is not createDeposit on Peer's escrow";
    // one struct argument (IEscrow.CreateDepositParams): word 0 its offset (0x20), then token, amount, range min, range max, offsets...
    if (argWord(c.data, 0) !== 32n || argWord(c.data, 1) !== BigInt(BASE_USDC)) return "deposit token is not Base USDC";
    if (argWord(c.data, 2) !== expect.amountUsdc) return "deposit amount is not this order's";
    return null;
  }
  const id = peerDepositNumber(expect.depositId);
  if (id === null) return "deposit id is not a Peer deposit id";
  if (calls.length === 0 || calls.length > 2) return "a withdraw is one or two calls";
  const last = calls[calls.length - 1];
  if (!is(last, PEER_ESCROW, PEER_SELECTOR.withdrawDeposit) || argWord(last.data, 0) !== id) return "last call is not withdrawDeposit of this order";
  const first = calls[0];
  if (calls.length === 2 && (!is(first, PEER_ESCROW, PEER_SELECTOR.pruneExpiredIntents) || argWord(first.data, 0) !== id)) return "first call is not pruneExpiredIntents of this order";
  return null;
}

export interface BaseLog {
  address: string;
  topics: string[];
  data: string;
  blockNumber?: string;
  transactionHash?: string;
  logIndex?: string;
}

export interface BaseReceipt {
  transactionHash: string;
  status: "success" | "reverted";
  logs: BaseLog[];
  from: string;
  to: string | null;
}

export interface BaseReader {
  /** USDC units (6 decimals) the address holds. */
  usdcBalance(address: string): Promise<bigint>;
  /** Wei the address holds. */
  ethBalance(address: string): Promise<bigint>;
  /** The mined receipt, or null while the transaction is unknown or still pending. */
  receipt(txHash: string): Promise<BaseReceipt | null>;
}

const hexBig = (v: unknown): bigint => (typeof v === "string" && /^0x[0-9a-fA-F]*$/.test(v) ? BigInt(v === "0x" ? "0x0" : v) : 0n);

export function makeBaseReader(rpcUrl: string, fetchFn: typeof fetch = fetch): BaseReader {
  let id = 0;
  async function call<T>(method: string, params: unknown[]): Promise<T> {
    const res = await fetchFn(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Base RPC ${method}: HTTP ${res.status}`);
    const body = (await res.json()) as { result?: T; error?: { message?: string } };
    if (body.error) throw new Error(`Base RPC ${method}: ${body.error.message ?? "error"}`);
    return body.result as T;
  }
  return {
    async usdcBalance(address) {
      // ERC-20 balanceOf(address): selector 0x70a08231 then the address left-padded to 32 bytes.
      const data = "0x70a08231" + address.slice(2).toLowerCase().padStart(64, "0");
      return hexBig(await call<string>("eth_call", [{ to: BASE_USDC, data }, "latest"]));
    },
    async ethBalance(address) {
      return hexBig(await call<string>("eth_getBalance", [address, "latest"]));
    },
    async receipt(txHash) {
      const r = await call<Record<string, unknown> | null>("eth_getTransactionReceipt", [txHash]);
      if (!r || typeof r !== "object") return null;
      const logs = Array.isArray(r.logs) ? (r.logs as BaseLog[]) : [];
      return {
        transactionHash: String(r.transactionHash ?? txHash),
        status: r.status === "0x1" ? "success" : "reverted",
        logs,
        from: String(r.from ?? ""),
        to: typeof r.to === "string" ? r.to : null,
      };
    },
  };
}
