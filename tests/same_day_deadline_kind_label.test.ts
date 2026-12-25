import { describe, expect, it } from "vitest";
import { recordsOf } from "../src/build.ts";
import type { Conference } from "../src/model.ts";

/**
 * 同じ版・同じ種別が同じ暦日に重なった行は、上流の呼び名を `kind_label` に続けて区別する
 * （一覧・`c-page`・`feed.json`・`deadlines.ics` はいずれも暦日と種別の語だけを出す）。
 *
 * 実データで起きていたこと（PacificVis 2027）: 自前の記録は AoE 23:59:00、上流の記録は
 * AoE 23:59:59 で、**瞬間だけ 59 秒違う**ため重ね判定が「別」と読み、両方が素の
 * 「概要締切」のまま並んだ。固定時計ビルドでは 2026年9月2日 の 概要締切 が 2 枚そのまま
 * 二重に出た（today.html の同一カード 1 組、`c-page/pacificvis.html` の同文 2 行）。
 */
const timed = (label: string, atUtc: string) => ({
  kind: "abstract",
  label,
  round: 1,
  track: "",
  comment: null,
  precision: "exact",
  at_utc: new Date(atUtc),
});

const conference = (deadlines: unknown[]): Conference =>
  ({
    key: "pacificvis",
    title: "PacificVis",
    categories: ["ai"],
    editions: [
      {
        id: "pacificvis27",
        year: 2027,
        date_text: "May 2027",
        place: "Busan, South Korea",
        link: "https://pacificvis2027.github.io/",
        estimated: false,
        deadlines,
      },
    ],
  }) as unknown as Conference;

describe("同じ暦日に重なる締切の区別", () => {
  it("JST の同じ暦日に重なる同じ種別なら、上流の呼び名を続ける", () => {
    const rows = recordsOf([
      conference([
        timed("Abstract (Journal Track)", "2026-09-02T11:59:00Z"),
        timed("Abstract submission", "2026-09-02T11:59:59Z"),
      ]),
    ]);
    expect(rows.map((row) => row.kind_label)).toEqual([
      "概要締切: Abstract (Journal Track)",
      "概要締切: Abstract submission",
    ]);
    // 表計算で語を選ぶ人所以の純粋な形はそのまま（`kind_label` だけ区別する）。
    expect(rows.map((row) => row.kind_ja)).toEqual(["概要締切", "概要締切"]);
  });

  it("別の暦日に並ぶ同じ種別には呼び名を足さない", () => {
    const rows = recordsOf([
      conference([
        timed("Abstract (Journal Track)", "2026-09-02T11:59:00Z"),
        timed("Abstract (Conference Track)", "2026-11-02T11:59:00Z"),
      ]),
    ]);
    expect(rows.map((row) => row.kind_label)).toEqual(["概要締切", "概要締切"]);
    expect(rows.map((row) => row.kind_note)).toEqual(["", ""]);
  });

  it("UTC で同日でも JST の暦日が違えば別の行として出す", () => {
    // 2026-09-02T15:00:00Z は JST では 9月3日 00:00。UTC の暦日で重ねないことを見る。
    const rows = recordsOf([
      conference([
        timed("Abstract (Journal Track)", "2026-09-02T11:59:00Z"),
        timed("Abstract (Conference Track)", "2026-09-02T15:00:00Z"),
      ]),
    ]);
    expect(rows.map((row) => row.kind_label)).toEqual(["概要締切", "概要締切"]);
  });
});
