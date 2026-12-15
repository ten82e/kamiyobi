import { describe, expect, it } from "vitest";
import { icsDayIso, icsNextDay, icsUidDayOf, icsUidSafe } from "../site/ics.ts";

describe("icsNextDay", () => {
  it("rolls a JST calendar day over month and year boundaries", () => {
    expect(icsNextDay("20261231")).toBe("20270101");
    expect(icsNextDay("20260131")).toBe("20260201");
    expect(icsNextDay("20280228")).toBe("20280229");
    expect(icsNextDay("20260228")).toBe("20260301");
  });

  it("returns the input unchanged when no numeric prefix exists", () => {
    expect(icsNextDay("abcd1234")).toBe("abcd1234");
    expect(icsNextDay("ab")).toBe("ab");
    expect(icsNextDay("")).toBe("");
    expect(icsNextDay("2026-12-31")).toBe("2026-12-31");
  });
});

describe("icsDayIso", () => {
  it("formats a plain eight-digit day and rejects anything else", () => {
    expect(icsDayIso("20261231")).toBe("2026-12-31");
    expect(icsDayIso("2026-12-31")).toBe("");
    expect(icsDayIso("2026123")).toBe("");
    expect(icsDayIso("")).toBe("");
  });
});

describe("icsUidSafe", () => {
  it("collapses unsafe runs to dashes and trims edge dashes", () => {
    expect(icsUidSafe("icsss 会議/2026")).toBe("icsss-2026");
    expect(icsUidSafe("---a.b_c-d---")).toBe("a.b_c-d");
    expect(icsUidSafe(null)).toBe("");
    expect(icsUidSafe(undefined)).toBe("");
  });

  it("caps the safe token at 96 characters", () => {
    expect(icsUidSafe("x".repeat(200))).toHaveLength(96);
  });
});

describe("icsUidDayOf", () => {
  it("prefers the JST calendar day of a supplied instant", () => {
    expect(icsUidDayOf(new Date("2026-12-15T20:00:00Z"), null)).toBe("20261216");
    expect(icsUidDayOf("2026-12-15T10:00:00Z", "20200101")).toBe("20261215");
  });

  it("falls back to a well-formed date-only string and drops the rest", () => {
    expect(icsUidDayOf(undefined, "2026-12-15")).toBe("20261215");
    expect(icsUidDayOf(new Date(NaN), "2026-12-15")).toBe("20261215");
    expect(icsUidDayOf("not a date", "2026/12")).toBe("");
    expect(icsUidDayOf(null, null)).toBe("");
  });
});
