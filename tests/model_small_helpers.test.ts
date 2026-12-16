/**
 * Small pure helpers in src/model.ts: DAY_MS, usTimeZonePhraseOf (#798),
 * isNonPaperWorkshopLabel, explicitDeadlineExtension, and deadlineSortTime —
 * none of which had direct unit tests.
 */

import { describe, expect, it } from "vitest";
import {
  DAY_MS,
  type DateOnlyDeadline,
  dateOnlyWindow,
  deadlineSortTime,
  type ExactDeadline,
  explicitDeadlineExtension,
  isNonPaperWorkshopLabel,
  usTimeZonePhraseOf,
} from "../src/model.ts";

describe("DAY_MS", () => {
  it("is exactly one day in milliseconds", () => {
    expect(DAY_MS).toBe(86_400_000);
  });
});

describe("usTimeZonePhraseOf", () => {
  it("abbreviates spelled-out US zones in upper case", () => {
    expect(usTimeZonePhraseOf("Deadline 5pm Pacific Time")).toBe("PT");
    expect(usTimeZonePhraseOf("eastern daylight time")).toBe("EDT");
    expect(usTimeZonePhraseOf("Central Standard Time")).toBe("CT");
    expect(usTimeZonePhraseOf("mountain time")).toBe("MT");
  });

  it("normalizes extra whitespace between the words", () => {
    expect(usTimeZonePhraseOf("pacific   standard  time")).toBe("PST");
  });

  it("returns null for non-US zones and near-misses", () => {
    expect(usTimeZonePhraseOf("Japan Standard Time")).toBeNull();
    expect(usTimeZonePhraseOf("Central Timezone")).toBeNull();
    expect(usTimeZonePhraseOf("no zone here")).toBeNull();
  });
});

describe("isNonPaperWorkshopLabel", () => {
  it("accepts workshop labels that propose rather than submit papers", () => {
    expect(isNonPaperWorkshopLabel("Workshop proposals due March 1")).toBe(true);
    expect(isNonPaperWorkshopLabel("PhD Symposium submissions")).toBe(true);
    expect(isNonPaperWorkshopLabel("Doctoral consortium deadline")).toBe(true);
    expect(isNonPaperWorkshopLabel("ワークショップ 募集")).toBe(true);
    expect(isNonPaperWorkshopLabel("博士コンソーシアム締切")).toBe(true);
  });

  it("rejects workshop labels that mention papers or manuscripts", () => {
    expect(isNonPaperWorkshopLabel("Workshop paper deadline")).toBe(false);
    expect(isNonPaperWorkshopLabel("Workshop manuscripts")).toBe(false);
    expect(isNonPaperWorkshopLabel("ワークショップ 論文提出")).toBe(false);
    expect(isNonPaperWorkshopLabel("博士コンソーシアム 原稿")).toBe(false);
  });

  it("rejects labels without a workshop keyword", () => {
    expect(isNonPaperWorkshopLabel("Paper proposals")).toBe(false);
    expect(isNonPaperWorkshopLabel("Camera-ready deadline")).toBe(false);
  });
});

describe("explicitDeadlineExtension", () => {
  it("recognizes Latin extension phrasing", () => {
    expect(explicitDeadlineExtension("Deadline extended to March 15")).toBe(true);
    expect(explicitDeadlineExtension("Extension announced")).toBe(true);
    expect(explicitDeadlineExtension("extends the round")).toBe(true);
    expect(explicitDeadlineExtension("New deadline: April 2")).toBe(true);
    expect(explicitDeadlineExtension("deadline changed without notice")).toBe(true);
  });

  it("recognizes Japanese extension keywords despite ASCII-only \\b", () => {
    expect(explicitDeadlineExtension("締切を延長しました")).toBe(true);
    expect(explicitDeadlineExtension("再延長のお知らせ")).toBe(true);
    expect(explicitDeadlineExtension("投稿期限の延期")).toBe(true);
  });

  it("returns false for unrelated or missing evidence", () => {
    expect(explicitDeadlineExtension("Camera-ready due Friday")).toBe(false);
    expect(explicitDeadlineExtension("")).toBe(false);
    expect(explicitDeadlineExtension(undefined)).toBe(false);
  });
});

describe("deadlineSortTime", () => {
  const exact: ExactDeadline = {
    kind: "paper",
    label: "Paper",
    at_utc: new Date(Date.UTC(2026, 7, 9, 23, 59)),
    tz_raw: "AoE",
    round: 1,
    comment: null,
  };
  const dateOnly: DateOnlyDeadline = {
    kind: "paper",
    label: "Paper",
    precision: "date-only",
    local_date: "2026-08-09",
    round: 1,
    comment: null,
  };

  it("returns the exact UTC instant for an exact deadline", () => {
    expect(deadlineSortTime(exact)).toBe(Date.UTC(2026, 7, 9, 23, 59));
  });

  it("returns the earliest possible UTC instant for a date-only deadline", () => {
    const window = dateOnlyWindow("2026-08-09");
    expect(window).not.toBeNull();
    expect(deadlineSortTime(dateOnly)).toBe(window!.earliestPossibleUtc.getTime());
  });

  it("falls back to MAX_SAFE_INTEGER when the local date cannot be parsed", () => {
    const broken: DateOnlyDeadline = { ...dateOnly, local_date: "not a date" };
    expect(dateOnlyWindow(broken.local_date)).toBeNull();
    expect(deadlineSortTime(broken)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("sorts an exact deadline before a later date-only one", () => {
    const earlyExact: ExactDeadline = { ...exact, at_utc: new Date(Date.UTC(2026, 7, 8, 1)) };
    expect(deadlineSortTime(earlyExact)).toBeLessThan(deadlineSortTime(dateOnly));
  });
});
