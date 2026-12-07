import { expect, test } from "bun:test";
import { decide, GRANT, HAS_ENOUGH, MAX_PER_HOUR, RESERVE } from "../scripts/pmamm-gas-policy";

const ok = { valid: true, alreadyGranted: false, balance: 0, grantsLastHour: 0, sponsorBalance: 1e9 };

test("an empty valid wallet gets gas", () => expect(decide(ok)).toBeNull());
test("a bad wallet is refused first", () => expect(decide({ ...ok, valid: false, alreadyGranted: true })).toBe("bad_wallet"));
test("one grant per wallet", () => expect(decide({ ...ok, alreadyGranted: true })).toBe("already_sent"));
test("a wallet that already has gas gets none", () => { expect(decide({ ...ok, balance: HAS_ENOUGH })).toBe("has_gas"); expect(decide({ ...ok, balance: HAS_ENOUGH - 1 })).toBeNull(); });
test("the hourly cap holds", () => { expect(decide({ ...ok, grantsLastHour: MAX_PER_HOUR })).toBe("busy"); expect(decide({ ...ok, grantsLastHour: MAX_PER_HOUR - 1 })).toBeNull(); });
test("the sponsor keeps its reserve", () => { expect(decide({ ...ok, sponsorBalance: GRANT + RESERVE - 1 })).toBe("dry"); expect(decide({ ...ok, sponsorBalance: GRANT + RESERVE })).toBeNull(); });

import { rpcAllowed, RPC_MAX_BATCH } from "../scripts/pmamm-gas-policy";
const call = (method: string) => ({ jsonrpc: "2.0", id: 1, method, params: [] });
test("rpc: the calls the panel makes pass, alone or batched", () => { expect(rpcAllowed(call("getAccountInfo"))).toBeNull(); expect(rpcAllowed([call("getMultipleAccounts"), call("getLatestBlockhash")])).toBeNull(); });
test("rpc: account scans and unknown methods are refused, even inside a batch", () => { expect(rpcAllowed(call("getProgramAccounts"))).toBe("method_not_allowed"); expect(rpcAllowed([call("getBalance"), call("requestAirdrop")])).toBe("method_not_allowed"); });
test("rpc: junk and oversized batches are refused", () => { expect(rpcAllowed(null)).toBe("method_not_allowed"); expect(rpcAllowed({ method: 5 })).toBe("method_not_allowed"); expect(rpcAllowed([])).toBe("bad_batch"); expect(rpcAllowed(Array.from({ length: RPC_MAX_BATCH + 1 }, () => call("getSlot")))).toBe("bad_batch"); });

import { needs, USDC_GRANT, USDC_MIN, USDC_RESERVE } from "../scripts/pmamm-gas-policy";
const funded = { ...ok, balance: HAS_ENOUGH, usdcBalance: USDC_MIN, sponsorUsdc: 1e9 };
test("usdc: a wallet with gas but no practice dollars still gets a grant", () => { expect(needs({ balance: HAS_ENOUGH, usdcBalance: 0 })).toEqual({ sol: false, usdc: true }); expect(decide({ ...funded, usdcBalance: 0 })).toBeNull(); });
test("usdc: a wallet with both gets nothing", () => expect(decide(funded)).toBe("has_gas"));
test("usdc: the smallest bet is the line", () => { expect(decide({ ...funded, usdcBalance: USDC_MIN - 1 })).toBeNull(); expect(decide({ ...funded, usdcBalance: USDC_MIN })).toBe("has_gas"); });
test("usdc: the sponsor keeps its practice-dollar reserve", () => { expect(decide({ ...funded, usdcBalance: 0, sponsorUsdc: USDC_GRANT + USDC_RESERVE - 1 })).toBe("dry"); expect(decide({ ...funded, usdcBalance: 0, sponsorUsdc: USDC_GRANT + USDC_RESERVE })).toBeNull(); });
test("usdc: a low sponsor usdc balance does not block a gas-only grant", () => expect(decide({ ...ok, usdcBalance: USDC_MIN, sponsorUsdc: 0 })).toBeNull());
