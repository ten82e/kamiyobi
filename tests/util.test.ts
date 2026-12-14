import { expect, it } from "vitest";
import { toStringArray, validNow } from "../src/util.ts";

it("falls back to the current time for missing or invalid Date values", () => {
  const before = Date.now();
  for (const now of [null, undefined, new Date(NaN), new Date("not a date")])
    expect(validNow(now).getTime()).toBeGreaterThanOrEqual(before);
  const after = Date.now();
  expect(validNow(undefined).getTime()).toBeLessThanOrEqual(after + 5_000);
});

it("keeps an explicitly supplied valid Date unchanged", () => {
  const fixed = new Date("2026-08-09T00:00:00Z");
  expect(validNow(fixed)).toBe(fixed);
  expect(validNow(fixed).getTime()).toBe(fixed.getTime());
});

it("keeps only trimmed non-empty entries from an array", () => {
  expect(toStringArray([" a ", null, undefined, "", "  ", "b", 0, false, true])).toEqual([
    "a",
    "b",
    "0",
    "false",
    "true",
  ]);
});

it("treats a lone string as one entry and ignores blank or non-string scalars", () => {
  expect(toStringArray(" x ")).toEqual(["x"]);
  expect(toStringArray("")).toEqual([]);
  expect(toStringArray("   ")).toEqual([]);
  expect(toStringArray(null)).toEqual([]);
  expect(toStringArray(undefined)).toEqual([]);
  expect(toStringArray(42)).toEqual([]);
});
