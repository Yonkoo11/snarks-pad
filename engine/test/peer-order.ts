// Test helper: encode an EscrowV2.createDeposit the way Peer's SDK does for a snarks X Money order, with any field overridden.
// The engine now decodes the whole struct (depositProblem), so refusal tests need real calldata, not a token/amount prefix with a junk tail.
import { encodeFunctionData } from "viem";
import { CHAINLINK_ORACLE_ADAPTER } from "@zkp2p/sdk";
import { BASE_USDC, CREATE_DEPOSIT_ABI, PEER_ORDER } from "../src/swap/baseRpc";

export type OrderParams = {
  token: string; amount: bigint; intentAmountRange: { min: bigint; max: bigint }; paymentMethods: string[];
  paymentMethodData: { intentGatingService: string; payeeDetails: string; data: string }[];
  currencies: { code: string; minConversionRate: bigint; oracleRateConfig: { adapter: string; adapterConfig: string; spreadBps: number; maxStaleness: number } }[][];
  delegate: string; intentGuardian: string; retainOnEmpty: boolean;
};

export const ZERO_ADDRESS = "0x" + "00".repeat(20);
/** Peer's Chainlink oracle adapter on Base, from the SDK; a price term, not pinned by the engine. */
export const CHAINLINK_ADAPTER: string = CHAINLINK_ORACLE_ADAPTER;

/** The order the SDK prepared for kolLored at 1,329,047 units on 2026-11-15 (decoded then), as the engine's pinned constants. */
export function realOrder(amount: bigint): OrderParams {
  return {
    token: BASE_USDC,
    amount,
    intentAmountRange: { min: amount < 1_000_000n ? amount : 1_000_000n, max: amount },
    paymentMethods: [PEER_ORDER.xmoneyMethod],
    paymentMethodData: [{ intentGatingService: PEER_ORDER.gatingService, payeeDetails: "0x" + "5b".repeat(32), data: "0x" }],
    currencies: [[{ code: PEER_ORDER.usd, minConversionRate: 1n, oracleRateConfig: { adapter: CHAINLINK_ADAPTER, adapterConfig: "0x", spreadBps: 0, maxStaleness: 86400 } }]],
    delegate: ZERO_ADDRESS,
    intentGuardian: PEER_ORDER.intentGuardian,
    retainOnEmpty: false,
  };
}

export function encodeOrder(params: OrderParams): string {
  // viem's types for a nested tuple[][] are stricter than the plain object; the shape is asserted by the SDK ABI test.
  return encodeFunctionData({ abi: CREATE_DEPOSIT_ABI, functionName: "createDeposit", args: [params as never] });
}

/** createDeposit calldata for `amount`, with `patch` applied on top of the real order. */
export const orderData = (amount: bigint, patch: Partial<OrderParams> = {}) => encodeOrder({ ...realOrder(amount), ...patch });
