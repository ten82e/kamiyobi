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

describe("日の語に帯を繋げても空格で打った人と一字も違わない（第 450 回）", () => {
  /* 凍結品書（477 行）＋基準時計 2026-08-09 の実測（2026-12-12）では、4 組中
   * 2 組が両側空（『明日午前中』『来週月曜午前中』、各 0/0）で、前は対称差 0
   * だけで見ていたので空振りだった。非空は『明日午後中』= 2、『9月15日午前中』
   * = 1。件数を両形で張った上で、合成行で形ごとに入る/外を見る（帯は時刻の
   * 時で切る: 午前中は 12:00 未満、午後中は 12:00 以降。『来週月曜』はこの
   * 仕組みでは直近の月曜 2026-08-10 に解ける – 『来週水曜正午』の既存合成行と
   * 同じ決まり）。 */
  for (const [繋げ, 空格, 件, 入る, 外] of [
    [
      "明日午前中",
      "明日 午前中",
      0,
      ["ict 2026年8月10日 09:30 deadline", "ict 2026年8月10日 11:59 deadline"],
      ["ict 2026年8月10日 15:00 deadline", "ict 2026年8月11日 09:30 deadline"],
    ],
    [
      "明日午後中",
      "明日 午後中",
      2,
      ["ict 2026年8月10日 12:00 deadline", "ict 2026年8月10日 15:00 deadline"],
      ["ict 2026年8月10日 09:30 deadline", "ict 2026年8月11日 15:00 deadline"],
    ],
    [
      "来週月曜午前中",
      "来週月曜 午前中",
      0,
      ["ict 2026年8月10日 09:30 deadline", "ict 2026年8月10日 11:59 deadline"],
      ["ict 2026年8月10日 15:00 deadline", "ict 2026年8月17日 09:30 deadline"],
    ],
    [
      "9月15日午前中",
      "9月15日 午前中",
      1,
      ["ict 2026年9月15日 09:30 deadline", "ict 2026年9月15日 11:59 deadline"],
      ["ict 2026年9月15日 12:00 deadline", "ict 2026年9月16日 09:30 deadline"],
    ],
  ] as Array<[string, string, number, string[], string[]]>) {
    it(`『${繋げ}』は案内が其の日と帯を名乗り、当たりは空格形と同一の ${件} 行で合成行でも同じ`, () => {
      const 案内 = Recommender.relativeDayNotes(繋げ, 基準).join(" ");
      expect(案内, 繋げ).toContain("正午");
      expect(列(繋げ).size, 繋げ).toBe(件);
      expect(列(空格).size, 空格).toBe(件);
      expect(対称差(列(繋げ), 列(空格)), 繋げ).toBe(0);
      for (const 形 of [繋げ, 空格]) {
        const 当 = Recommender.searchMatcher(形, 基準);
        for (const 行 of 入る) expect(当(行), `${形} が『${行}』に当たらない`).toBe(true);
        for (const 行 of 外) expect(当(行), `${形} が『${行}』に当たる`).toBe(false);
      }
    });
  }
  it("明日∩午前の帯は 0 行の侭 – 案内が出ても行を水増ししない（正直な 0）", () => {
    /* 対称差の「0 以上」は常真 – 両形とも品書では 0 行なので、合成行で
     * 同じ当たり方である事を見る。 */
    expect(列("明日午前中").size).toBe(0);
    expect(列("明日 午前 中").size).toBe(0);
    for (const 語 of ["明日午前中", "明日 午前 中"]) {
      const 当 = Recommender.searchMatcher(語, 基準);
      expect(当("ict 2026年8月10日 09:30 deadline"), 語).toBe(true);
      expect(当("ict 2026年8月10日 15:00 deadline"), 語).toBe(false);
    }
    const 明日 = 列("明日");
    const 午前 = 列("午前");
    const 掛 = new Set([...明日].filter((a) => 午前.has(a)));
    expect(列("明日午前中").size).toBe(掛.size);
  });
});

describe("日の語に時刻の幅を繋げても同じやうに絞れる（第 450 回）", () => {
  /* 凍結品書＋基準時計の実測（2026-12-12）では 3 組とも両側空（各 0/0）で、
   * 前は対称差 0 だけで見ていたので空振りだった。件数を両形で張った上で、
   * 合成行で形ごとに入る/外を見る（幅は両端の時を含む: 17:00-18:00 は
   * 18:59 まで入り 19:00 は外）。
   * 『9月15日正午-18:00』だけ事情が違う: 『正午』は帯の始端としては両形とも
   * 解けず（『正午-18:00』単独でも同じ、案内も出ない – 『正午〜18:00』と
   * 同じ一貫した扱いで欠陥ではない）、範囲内の合成行にも両形とも当たらない
   * 事をその侭に張る。数字形『9月15日12:00-18:00』は同じ合成行に当たる。 */
  for (const [繋げ, 空格, 件, 入る, 外] of [
    [
      "明日17:00-18:00",
      "明日 17:00-18:00",
      0,
      ["ict 2026年8月10日 17:30 deadline", "ict 2026年8月10日 18:59 deadline"],
      [
        "ict 2026年8月10日 16:59 deadline",
        "ict 2026年8月10日 19:00 deadline",
        "ict 2026年8月11日 17:30 deadline",
      ],
    ],
    [
      "来週月曜17時-19時",
      "来週月曜 17時-19時",
      0,
      ["ict 2026年8月10日 17:30 deadline", "ict 2026年8月10日 19:30 deadline"],
      [
        "ict 2026年8月10日 16:59 deadline",
        "ict 2026年8月10日 20:00 deadline",
        "ict 2026年8月17日 18:00 deadline",
      ],
    ],
    [
      "9月15日正午-18:00",
      "9月15日 正午-18:00",
      0,
      [],
      [
        "ict 2026年9月15日 12:00 deadline",
        "ict 2026年9月15日 13:00 deadline",
        "ict 2026年9月15日 17:30 deadline",
        "ict 2026年9月15日 18:30 deadline",
        "ict 2026年9月15日 11:00 deadline",
      ],
    ],
  ] as Array<[string, string, number, string[], string[]]>) {
    it(`『${繋げ}』は空格形と同一の当たり方で、案内が其の日を名乗る`, () => {
      expect(列(繋げ).size, 繋げ).toBe(件);
      expect(列(空格).size, 空格).toBe(件);
      expect(対称差(列(繋げ), 列(空格)), 繋げ).toBe(0);
      for (const 形 of [繋げ, 空格]) {
        const 当 = Recommender.searchMatcher(形, 基準);
        for (const 行 of 入る) expect(当(行), `${形} が『${行}』に当たらない`).toBe(true);
        for (const 行 of 外) expect(当(行), `${形} が『${行}』に当たる`).toBe(false);
      }
      /* 案内も空格形と一字違わない（暦日その物は案内欄に立たない – 第 446 回の実測。
       * 幅その物も案内欄に立たない形があるので「非空」では無く「空格形と一致」を張る）。*/
      const 欄 = (語: string) =>
        [...Recommender.relativeDayNotes(語, 基準), Recommender.dayRangeNoteJa(語)]
          .filter(Boolean)
          .join(" ");
      expect(欄(繋げ), 繋げ).toBe(欄(空格));
    });
  }
  it("正午の幅が解けないのは始端の語の問題 – 数字形の同じ幅は同じ合成行に当たる", () => {
    const 当 = Recommender.searchMatcher("9月15日12:00-18:00", 基準);
    expect(当("ict 2026年9月15日 13:00 deadline")).toBe(true);
    expect(当("ict 2026年9月15日 18:30 deadline")).toBe(true);
    expect(当("ict 2026年9月16日 13:00 deadline")).toBe(false);
  });
  it("合成の和暦行で – 明日∩帯の交わりに成る（コロン幅の注入はその侭）", () => {
    const 当 = Recommender.searchMatcher("明日9:00-17:00", 基準);
    expect(当("ict 2026年8月10日 09:30 deadline")).toBe(true);
    expect(当("ict 2026年8月10日 18:00 deadline")).toBe(false);
    expect(当("ict 2026年8月11日 09:30 deadline")).toBe(false);
  });
});

describe("それ以外の打ち方を壊して居ない（不動）", () => {
  /* 自分自身との対称差は常真で不動を何も張れていなかつた – 凍結した品書
   * （477 行）での実測件数を張る。0 行の語の当たり方は下の合成行で見る
   * （『明日の17時までに』は時刻までの絞り込みを断る決まりで正直な 0、
   * 『9月15日午後17:30』は品書にその日時の行が無い正直な 0 – 案内が 17:30 と
   * 書きながら語割り `[午後17][30]` で合成行にも当たらなかつた欠陥は直り、
   * 当たり方は下の合成行で見る）。 */
  for (const [語, 件] of [
    ["9時から17時", 11],
    ["17:00-18:00", 0],
    ["17時台", 0],
    ["明日午前", 0],
    ["8月22日17:30以降", 1],
    ["来週水曜正午", 0],
    ["23:59JST締切", 177],
    ["正午以降", 231],
    ["明日の17時までに", 0],
    ["9月15日午後17:30", 0],
  ] as Array<[string, number]>) {
    it(`『${語}』は元の当たり方の侭（${件} 行）`, () => {
      expect(列(語).size, 語).toBe(件);
    });
  }
  it("品書で 0 行の帯・時刻の語も、合成行ではその帯だけに当たる", () => {
    for (const [語, 入る, 外] of [
      ["17:00-18:00", "ai 17:30 deadline", "ai 19:00 deadline"],
      ["17時台", "ai 17:30 deadline", "ai 18:00 deadline"],
      ["明日午前", "ict 2026年8月10日 09:30 deadline", "ict 2026年8月10日 15:00 deadline"],
      ["来週水曜正午", "ict 2026年8月12日 12:00 deadline", "ict 2026年8月19日 12:00 deadline"],
      ["9月15日午後17:30", "ict 2026年9月15日 17:30 deadline", "ict 2026年9月15日 05:30 deadline"],
    ] as Array<[string, string, string]>) {
      const 当 = Recommender.searchMatcher(語, 基準);
      expect(当(入る), `${語} が帯の中の行に当たらない`).toBe(true);
      expect(当(外), `${語} が帯の外の行に当たる`).toBe(false);
    }
    /* 断る決まりの方は案内の文で張る（行 0 だけでは黙つた 0 と区別が付かない）。 */
    expect(Recommender.relativeDayNotes("明日の17時までに", 基準).join(" ")).toContain(
      "時刻までで絞り込む事は検索欄では出来ません",
    );
  });
});

describe("直した形がビルド成果物に残る（第 450 回）", () => {
  const 物 = readFileSync(join(builtSite(), "recommender.js"), "utf-8");
  it("割りの尾に幅の枝が一箇所、語の割りの語尾の表にも同じ幅が一箇所", () => {
    /* この回足した幅の枝と `まで等` の枝は割りの尾に各一箇所 – 別の所に写して
     * 居ない事（同じ話を二箇所に書くと片方だけ壊れる – 第 329 回の教訓）。 */
    expect(
      物.split("(?:[-−ー~〜～－―‐](?:[0-9]{1,2}(?::[0-9]{2})?時?|午前|午後|正午)|台)?").length - 1,
    ).toBe(1);
    expect(物.split("(?:まで|までに|前から)?").length - 1).toBe(1);
  });
});
