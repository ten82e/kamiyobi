import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import Recommender from "../site/recommender.ts";
import { builtSite } from "./built_site.ts";

const 基準 = Date.parse("2026-08-09T00:00:00Z");

function 列表入口() {
  const 品 = (
    Recommender.candidateRows(
      JSON.parse(readFileSync(join(builtSite(), "catalog.json"), "utf8")) as unknown as never,
    ) as unknown as Array<{ hay: string }>
  ).map((行) => String(行.hay));
  const 済 = new Map<string, Set<string>>();
  return (語: string): Set<string> => {
    if (!済.has(語)) {
      const 当 = Recommender.searchMatcher(語, 基準);
      済.set(語, new Set(品.filter((行) => 当(行) === true)));
    }
    return 済.get(語) as Set<string>;
  };
}

const 列 = 列表入口();

function 対称差(x: Set<string>, y: Set<string>): number {
  let n = 0;
  for (const a of x) if (!y.has(a)) n += 1;
  for (const b of y) if (!x.has(b)) n += 1;
  return n;
}

function 交差(x: Set<string>, y: Set<string>): Set<string> {
  return new Set([...x].filter((a) => y.has(a)));
}

describe("日の語に時刻を直に繋げた形が割れる（第 443 回）", () => {
  /* 凍結品書（477 行）＋固定時計 2026-08-09 の実測件数（2026-12-12 実測）:
   * 『明日』2 行に対し時刻側は『17時』『17時台』『5時半』が各 0 行、『正午』が
   * 1 行で、4 組とも複合形・交わりは 0 行 – 対称差だけでは空対空になる。
   * 件数を組ごとに張った上で、当たり方は合成行で形ごとに見る。 */
  for (const [語, 甲, 乙, 甲数, 乙数] of [
    ["明日17時", "明日", "17時", 2, 0],
    ["明日17時台", "明日", "17時台", 2, 0],
    ["明日5時半", "明日", "5時半", 2, 0],
    ["明日正午", "明日", "正午", 2, 1],
  ] as Array<[string, string, string, number, number]>) {
    it(`『${語}』は『${甲}』∩『${乙}』`, () => {
      expect(列(甲).size, 甲).toBe(甲数);
      expect(列(乙).size, 乙).toBe(乙数);
      expect(列(語).size, 語).toBe(0);
      expect(交差(列(甲), 列(乙)).size, 語).toBe(0);
      expect(対称差(列(語), 交差(列(甲), 列(乙))), 語).toBe(0);
    });
  }
  /* 合成行での入る・外（2026-12-12 実測）。品書の時刻は 0 埋め表記なので
   * 『5時半』の行は `05:30` で作る（`5:30` は単独の『5時半』でも当たらない）。 */
  for (const [語, 入る, 外] of [
    [
      "明日17時",
      ["2026年8月10日 17:30", "2026年8月10日 17:00 deadline", "2026年8月10日 17:59"],
      [
        "2026年8月11日 17:30",
        "2026年8月9日 17:30",
        "2026年8月10日 16:59",
        "2026年8月10日 18:30",
        "ai 17:30 deadline",
      ],
    ],
    [
      "明日17時台",
      ["2026年8月10日 17:30", "2026年8月10日 17:59"],
      ["2026年8月10日 18:00", "2026年8月11日 17:30", "2026年8月10日 16:59"],
    ],
    [
      "明日5時半",
      ["2026年8月10日 05:30"],
      ["2026年8月10日 05:45", "2026年8月11日 05:30", "2026年8月10日 17:30", "ai 05:30 deadline"],
    ],
    [
      "明日正午",
      ["2026年8月10日 12:00", "2026年8月10日 正午"],
      ["2026年8月11日 12:00", "2026年8月9日 12:00", "2026年8月10日 12:30", "2026年8月10日 17:30"],
    ],
  ] as Array<[string, Array<string>, Array<string>]>) {
    it(`『${語}』は合成行で明日のその時刻にだけ当たる`, () => {
      const 当 = Recommender.searchMatcher(語, 基準);
      for (const 行 of 入る) expect(当(行), `${語} が『${行}』に当たらない`).toBe(true);
      for (const 行 of 外) expect(当(行), `${語} が『${行}』に当たってしまう`).toBe(false);
    });
  }
  it("その方の語の案内もその場に出る（黙つた 0 行にしない）", () => {
    const 案内 = Recommender.relativeDayNotes("明日17時", 基準).join(" ");
    expect(案内).toContain("明日 = 2026年8月10日(月)");
    expect(案内).toContain("17時");
  });
  it("その日を決める複合語を頭に持つ形も割れる", () => {
    expect(対称差(列("来週月曜17時以降"), 交差(列("来週月曜"), 列("17時以降")))).toBe(0);
    const 案内 = Recommender.relativeDayNotes("来週火曜17時以降", 基準).join(" ");
    expect(案内).toContain("来週火曜 = 2026年8月11日(火)");
    expect(案内, "それより後の断りが残つている").not.toContain("この表の日と見つかりません");
  });
  it("他の語は割らない（第 423 回 – 頭が日の語の時にだけ割る）", () => {
    /* 割られたら 締切 ∩ 17時 の和集合に化ける – それと違う列表であることを張る。 */
    const 其のまま = 列("締切17時");
    const 割れた形 = new Set([...列("締切"), ...列("17時")]);
    expect(対称差(其のまま, 割れた形) > 0, "「締切17時」が割れた").toBe(true);
    expect(其のまま.size).toBe(0);
  });
});

describe("数値の月・年の近似語も断りが届く（第 443 回）", () => {
  for (const 語 of ["8月あたり", "3月ごろ", "2027年頃", "2026年あたり"]) {
    it(`『${語}』は 0 行の侭、幅の語の断り`, () => {
      expect(列(語).size, 語).toBe(0);
      const n = Recommender.uiWordNoteJa(語);
      expect(n, 語).toContain(`「${語}」`);
      expect(n, 語).toContain("では絞れません");
    });
  }
});

describe("直した形がビルド成果物に残る（第 443 回）", () => {
  const 物 = readFileSync(join(builtSite(), "recommender.js"), "utf-8");
  it("割りの尾に裸の時刻点と半と時台、頭に複合語の枝が入つている", () => {
    expect(
      物.split(
        /^(.+?)((?:(?:午前|午後|ごぜん|ごご)?(?:[0-9]{1,2}|[〇零一二三四五六七八九十]{1,3})時(?:[0-9]{1,2}分|半)?(?:以降|より|から|前|前に)?|正午|[0-9]{1,2}:[0-9]{2}(?:以降|より|から|前|前に)?)(?:に)?|[0-9]{1,2}時台|(?:(?:午前|午後|ごぜん|ごご)?[0-9]{1,2}(?::[0-9]{2})?(?:時(?:台)?)?(?:[-−ー~〜～－―‐](?:[0-9]{1,2}(?::[0-9]{2})?時?|午前|午後|正午)|台)?|(?:(?:午前|午後|ごぜん|ごご)?[0-9]{1,2}(?::[0-9]{2})?|正午)(?:まで|までに|前から)?)(?:に|で)?|午前中|午後中|午前|午後|正午|JST|UTC|GMT|jst|utc|gmt|日本時間|世界標準時|協定世界時)$/
          .source,
      ).length - 1,
    ).toBe(1);
    expect(物.split("pressedWeekdayJa(日付境界Ja[1]").length - 1).toBe(1);
  });
  it("幅の語の近似の頭に数値の月と年が入つている", () => {
    expect(物.split("[0-9]{1,2}月|今年").length - 1).toBe(1);
    expect(物.split("[0-9]{3,4}年)(?:頃").length - 1).toBe(1);
  });
});
