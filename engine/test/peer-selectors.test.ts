import { describe, expect, test } from "bun:test";
import { encodeFunctionData, toFunctionSelector, type Abi, type AbiFunction } from "viem";
import escrowV2 from "@zkp2p/contracts-v2/abis/base/EscrowV2.json";
import * as peerAddresses from "@zkp2p/contracts-v2/addresses";
import { lookups as methodLookups } from "@zkp2p/contracts-v2/paymentMethods";
import { currencies } from "@zkp2p/contracts-v2/currencies";
import { getGatingServiceAddress } from "@zkp2p/sdk";
import { BASE_CHAIN_ID, BASE_USDC, CREATE_DEPOSIT_ABI, PEER_ESCROW, PEER_ORDER, PEER_SELECTOR, depositProblem, peerCallsProblem } from "../src/swap/baseRpc";
import { CHAINLINK_ADAPTER, ZERO_ADDRESS, orderData, realOrder } from "./peer-order";

// The engine refuses any Peer order whose calls it cannot decode (peerCallsProblem). The selectors it decodes against were hand-typed
// from the V1 Escrow ABI, so when Peer's SDK moved to EscrowV2 (createDeposit 0x1abcbe63 -> 0xab3532c8) every real listing on
// snarks.fun came back "peer_unavailable" (2026-11-15). These tests pin every constant to the SDK packages the engine actually calls.

const abi = escrowV2 as Abi;
const fn = (name: string): AbiFunction => {
  const f = abi.find((x) => x.type === "function" && x.name === name) as AbiFunction | undefined;
  if (!f) throw new Error(`EscrowV2 ABI has no ${name}`);
  return f;
};
const stripNames = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (k, x) => (k === "internalType" ? undefined : x)));

describe("Peer escrow constants come from the SDK packages", () => {
  test("the escrow address the engine pins is the SDK's Base EscrowV2 deployment", () => {
    expect(peerAddresses.base.contracts.EscrowV2.toLowerCase()).toBe(PEER_ESCROW);
  });

  test("createDeposit, withdrawDeposit and pruneExpiredIntents selectors match the ABI", () => {
    expect(toFunctionSelector(fn("createDeposit"))).toBe(PEER_SELECTOR.createDeposit);
    expect(toFunctionSelector(fn("withdrawDeposit"))).toBe(PEER_SELECTOR.withdrawDeposit);
    expect(toFunctionSelector(fn("pruneExpiredIntents"))).toBe(PEER_SELECTOR.pruneExpiredIntents);
  });

  test("the inline createDeposit ABI the engine decodes with is the SDK's, field for field", () => {
    expect(stripNames(CREATE_DEPOSIT_ABI[0].inputs)).toEqual(stripNames(fn("createDeposit").inputs));
    expect(toFunctionSelector(CREATE_DEPOSIT_ABI[0])).toBe(PEER_SELECTOR.createDeposit);
  });

  test("the pinned order fields are the SDK's: xmoney method, USD code, gating service, IntentGuardian", () => {
    expect((methodLookups as { nameToHash: Record<string, string> }).nameToHash.xmoney!.toLowerCase()).toBe(PEER_ORDER.xmoneyMethod);
    expect((currencies as { codeToHash: Record<string, string> }).codeToHash.USD!.toLowerCase()).toBe(PEER_ORDER.usd);
    expect(getGatingServiceAddress(BASE_CHAIN_ID).toLowerCase()).toBe(PEER_ORDER.gatingService);
    expect(peerAddresses.base.contracts.IntentGuardian.toLowerCase()).toBe(PEER_ORDER.intentGuardian);
  });
});

describe("depositProblem decodes the whole order", () => {
  const amount = 1329047n;

  test("the SDK-shaped order passes, encoded with the SDK ABI itself", () => {
    const viaSdkAbi = encodeFunctionData({ abi, functionName: "createDeposit", args: [realOrder(amount)] });
    expect(viaSdkAbi as string).toBe(orderData(amount));
    expect(depositProblem(viaSdkAbi, amount)).toBeNull();
    const approve = encodeFunctionData({
      abi: [{ type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] }],
      functionName: "approve",
      args: [PEER_ESCROW as `0x${string}`, amount],
    });
    expect(peerCallsProblem([{ to: BASE_USDC, data: approve }, { to: PEER_ESCROW, data: viaSdkAbi }], { kind: "order", amountUsdc: amount })).toBeNull();
  });

  test("a small order whose range min equals its amount passes", () => {
    expect(depositProblem(orderData(150_000n), 150_000n)).toBeNull();
  });

  test("every field that decides who controls the money is pinned", () => {
    const other20 = "0x" + "44".repeat(20);
    const other32 = "0x" + "44".repeat(32);
    const cases: [string, string, RegExp][] = [
      ["another amount", orderData(amount + 1n), /amount/],
      ["another token", orderData(amount, { token: other20 }), /token/],
      ["range max above the amount", orderData(amount, { intentAmountRange: { min: 1n, max: amount + 1n } }), /range/],
      ["range min above max", orderData(amount, { intentAmountRange: { min: amount + 1n, max: amount } }), /range/],
      ["another payment method", orderData(amount, { paymentMethods: [other32] }), /payment method/],
      ["two payment methods", orderData(amount, { paymentMethods: [PEER_ORDER.xmoneyMethod, other32] }), /payment method/],
      ["another gating service", orderData(amount, { paymentMethodData: [{ intentGatingService: other20, payeeDetails: other32, data: "0x" }] }), /gating/],
      ["another currency", orderData(amount, { currencies: [[{ ...realOrder(amount).currencies[0]![0]!, code: other32 }]] }), /currency/],
      ["two currencies", orderData(amount, { currencies: [[realOrder(amount).currencies[0]![0]!, realOrder(amount).currencies[0]![0]!]] }), /currency/],
      ["a delegate", orderData(amount, { delegate: other20 }), /delegate/],
      ["another guardian", orderData(amount, { intentGuardian: other20 }), /guardian/],
      ["no guardian", orderData(amount, { intentGuardian: ZERO_ADDRESS }), /guardian/],
      ["kept open after payout", orderData(amount, { retainOnEmpty: true }), /kept open/],
      ["truncated calldata", orderData(amount).slice(0, 200), /decode/],
      ["the V1 selector", "0x1abcbe63" + orderData(amount).slice(10), /decode/],
      ["not hex", "zz", /decode/],
    ];
    for (const [name, data, why] of cases) {
      const problem = depositProblem(data, amount);
      expect(problem, name).not.toBeNull();
      expect(problem, name).toMatch(why);
    }
  });

  test("price terms are not pinned: another oracle adapter, rate or staleness still passes", () => {
    const c = realOrder(amount).currencies[0]![0]!;
    expect(depositProblem(orderData(amount, { currencies: [[{ ...c, minConversionRate: 999n }]] }), amount)).toBeNull();
    expect(depositProblem(orderData(amount, { currencies: [[{ ...c, oracleRateConfig: { adapter: ZERO_ADDRESS, adapterConfig: "0x", spreadBps: 5, maxStaleness: 60 } }]] }), amount)).toBeNull();
    expect(CHAINLINK_ADAPTER).toMatch(/^0x[0-9a-f]{40}$/i);
  });
});
