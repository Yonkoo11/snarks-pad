import { describe, expect, test } from "bun:test";
import { requirePositions } from "../src/dbc/claim";
import type { CoinRow } from "../src/db";

const coin = { mint: "ABnpAh5jdjD78iAuzsSgT6y57m3hUKpxEKBeeYaddNvJ", dammPool: "DTTjGdeW1GFK3cvMngcHhUPimUoHbDospeb9MW7FMKki" } as CoinRow;

describe("requirePositions", () => {
  test("an empty position list on a graduated coin is an incomplete read, not a zero claim", () => {
    expect(() => requirePositions(coin, [])).toThrow(/incomplete read, will retry/);
    expect(() => requirePositions(coin, [])).toThrow(coin.mint);
  });
  test("a non-empty list passes through unchanged", () => {
    const positions = [{ a: 1 }, { a: 2 }];
    expect(requirePositions(coin, positions)).toBe(positions);
  });
});
