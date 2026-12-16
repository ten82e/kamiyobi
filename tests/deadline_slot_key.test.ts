import { expect, it } from "vitest";
import { deadlineSlotKey } from "../src/merge.ts";
import type { Deadline } from "../src/model.ts";

// src/merge.ts の deadlineSlotKey（kind + round + 正規化 track を \0 で結ぶ
// 論理スロット鍵。mergeDeadlineSlots / history / cli のスロット照合が依拠する）は
// 今まで直接検査されていなかった（2026-12-16 実測 – tests 配下に
// deadlineSlotKey を呼ぶ検査は無かった）。falsy 代替・track 正規化・
// 精度をまたぐ同鍵の契約を固定する。

function exact(overrides: Record<string, unknown>): Deadline {
  return {
    kind: "paper",
    label: "Submission",
    round: 1,
    comment: null,
    at_utc: new Date("2026-09-01T23:59:59Z"),
    tz_raw: "UTC",
    ...overrides,
  } as Deadline;
}

it("substitutes other and round 1 for falsy kind or round", () => {
  const key = deadlineSlotKey(exact({ kind: "", round: 0 }));
  expect(key.split("\0")).toEqual(["other", "1", ""]);
  // round: 0 は String(round || 1) で 1 に丸められるため、round: 1 と同スロット。
  expect(deadlineSlotKey(exact({ round: 0 }))).toBe(deadlineSlotKey(exact({ round: 1 })));
});

it("slugs an explicit track and keeps the trimmed raw value when slugging empties", () => {
  expect(deadlineSlotKey(exact({ track: "Main Track" })).split("\0")[2]).toBe("main-track");
  // 空白のみの track は falsy なので label 由来（汎用ラベル → ""）に落ちる。
  expect(deadlineSlotKey(exact({ track: "   " })).split("\0")[2]).toBe("");
  // slug が空になる記号だけの track は trim 生値がそのまま残る。
  expect(deadlineSlotKey(exact({ track: "!!!" })).split("\0")[2]).toBe("!!!");
});

it("strips round words and generic labels from the label-derived track", () => {
  // 「Round 2」は除去され paper-deadline は汎用扱い → ""。
  expect(deadlineSlotKey(exact({ label: "Round 2 Paper Deadline" })).split("\0")[2]).toBe("");
  expect(deadlineSlotKey(exact({ label: "Regular Paper Submission" })).split("\0")[2]).toBe("");
  // 固有名の track はそのまま slug される。
  expect(deadlineSlotKey(exact({ label: "Workshop Track" })).split("\0")[2]).toBe("workshop-track");
});

it("keys the same slot across exact and date-only precisions", () => {
  const exactKey = deadlineSlotKey(exact({ kind: "abstract", round: 2, track: "demo" }));
  const dateOnlyKey = deadlineSlotKey({
    kind: "abstract",
    label: "Submission",
    round: 2,
    track: "demo",
    comment: null,
    precision: "date-only",
    local_date: "2026-09-01",
  } as unknown as Deadline);
  expect(dateOnlyKey).toBe(exactKey);
  // kind・round・track のどれか一つでも違えば別スロット。
  expect(deadlineSlotKey(exact({ kind: "paper" }))).not.toBe(exactKey);
  expect(deadlineSlotKey(exact({ round: 3 }))).not.toBe(exactKey);
  expect(deadlineSlotKey(exact({ track: "poster" }))).not.toBe(exactKey);
});
