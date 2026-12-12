import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import Recommender from "../site/recommender.ts";
import { builtSite } from "./built_site.ts";

const 基準 = Date.parse("2026-08-09T00:00:00Z");

function 品書(): string[] {
  return (
    Recommender.candidateRows(
      JSON.parse(readFileSync(join(builtSite(), "catalog.json"), "utf8")) as unknown as never,
    ) as unknown as Array<{ hay: string }>
  ).map((行) => String(行.hay));
}

const 全 = 品書();

function 列(q: string): Set<string> {
  return new Set(全.filter((行) => Recommender.searchMatcher(q, 基準)(行) === true));
}

function 対称差(x: Set<string>, y: Set<string>): number {
  let n = 0;
  for (const a of x) if (!y.has(a)) n += 1;
  for (const b of y) if (!x.has(b)) n += 1;
  return n;
}

describe("時刻の語と単位・幅の語尾を離って打つと詰め形と同じ行に出る（第 464 回）", () => {
  /* [空格で打つ形, 詰め形, 検査用ビルドで測つた行数] */
  const 組: Array<[string, string, number]> = [
    ["17 時 以降", "17時以降", 221],
    ["17 時以降", "17時以降", 221],
    ["17時 以降", "17時以降", 221],
    ["23 時 59 分 以降", "23時59分以降", 221],
    ["23時 59 分 以降", "23時59分以降", 221],
    ["9 時 30 分 以降", "9時30分以降", 232],
    ["9時 30分 以降", "9時30分以降", 232],
    ["午後 5 時 以降", "午後5時以降", 221],
    ["午後5 時 以降", "午後5時以降", 221],
    ["午後 5時 以降", "午後5時以降", 221],
    ["午後 5時30分 以降", "午後5時30分以降", 221],
    ["JST 17時 以降", "JST 17時以降", 221],
    ["17 時 JST 以降", "17時 JST 以降", 221],
    ["午前 9 時 以降", "午前9時以降", 232],
    ["17:00 以降", "17:00以降", 221],
    ["12 時 以降", "12時以降", 231],
    ["1 時 以降", "1時以降", 292],
    ["0 時 以降", "0時以降", 292],
    ["正午 以降", "正午以降", 231],
    ["午後 以降", "午後以降", 231],
    ["ごご 5 時 以降", "ごご5時以降", 221],
    ["17 時 から", "17時から", 221],
    ["17時 から", "17時から", 221],
    ["17 時 より", "17時より", 221],
    ["17 時 前", "17時前", 71],
    ["17 時 前に", "17時前に", 71],
    ["17時 前に", "17時前に", 71],
    ["17 時", "17時", 0],
    ["9 時", "9時", 0],
    ["23 時 59 分", "23時59分", 221],
    ["9 時 30 分", "9時30分", 0],
    ["午後 5 時", "午後5時", 0],
    ["午前 9 時", "午前9時", 0],
    ["午前 中", "午前中", 61],
    ["17 時 以降 です", "17時以降", 221],
    ["来月 から", "来月から", 418],
    ["8 月 から", "8月から", 454],
  ];
  for (const [空格, 詰め, 件] of 組) {
    it(`「${空格}」は「${詰め}」と一字も違わない行が出て ${件} 件`, () => {
      expect(列(詰め).size, 詰め).toBe(件);
      expect(対称差(列(空格), 列(詰め)), 空格).toBe(0);
    });
  }
  /* 0 件固定の 5 組（凍結品書 477 行・基準時計 2026-08-09、2026-12-12 実測）は
   * 上の対称差だけでは両側空になる。件数を空格・詰めの両側で 0 と張った上で、
   * 合成行で空格形・詰め形（芯）の両方が入る行・外の行を組ごとに見る。
   * 6 組目だった `17 時 JST 以降` は帯が解けるようになったので下の専用の張りへ移した。 */
  for (const [空格, 詰め, 入る, 外] of [
    [
      "17 時",
      "17時",
      ["ai 17:30 deadline", "hpc 17:00", "sec 17:59"],
      ["ai 16:59 deadline", "hpc 18:00", "sec 12:00", "ai 09:30 deadline"],
    ],
    [
      "9 時",
      "9時",
      ["ai 09:30 deadline", "hpc 09:00", "sec 09:59"],
      ["ai 08:59 deadline", "hpc 10:00", "sec 17:30"],
    ],
    [
      "9 時 30 分",
      "9時30分",
      ["ai 09:30 deadline", "hpc 09:30"],
      ["ai 09:31 deadline", "hpc 09:29", "sec 09:00", "ai 17:30 deadline"],
    ],
    [
      "午後 5 時",
      "午後5時",
      ["ai 17:30 deadline", "hpc 17:00", "sec 17:59"],
      ["ai 16:59 deadline", "hpc 18:00", "ai 05:30 deadline"],
    ],
    [
      "午前 9 時",
      "午前9時",
      ["ai 09:30 deadline", "hpc 09:00", "sec 09:59"],
      ["ai 08:59 deadline", "hpc 10:00", "sec 21:30"],
    ],
  ] as Array<[string, string, Array<string>, Array<string>]>) {
    it(`「${空格}」は 0 件の侭、合成行では「${詰め}」と同じくその時刻にだけ当たる`, () => {
      expect(列(空格).size, 空格).toBe(0);
      expect(列(詰め).size, 詰め).toBe(0);
      for (const 形 of [空格, 詰め]) {
        const 当 = Recommender.searchMatcher(形, 基準);
        for (const 行 of 入る) expect(当(行), `${形} が『${行}』に当たらない`).toBe(true);
        for (const 行 of 外) expect(当(行), `${形} が『${行}』に当たってしまう`).toBe(false);
      }
    });
  }
  it("「17 時 JST 以降」はゾーンの語を飛ばして帯が効く（第 42 回の乖離を修正）", () => {
    /* 時刻と `以降` の間にゾーン語が入ると帯が解けなかった乖離（2026-12-12 実測で
     * ピン固定）を修正: ゾーンの語は其侭残し、語尾だけを手前の時刻へ継ぐ。
     * 品書では `JST 17時以降`・`17時以降 JST` と同じ 221 件、案内も帯で出る。 */
    expect(列("17 時 JST 以降").size).toBe(221);
    expect(列("17時 JST 以降").size).toBe(221);
    const 入る = ["hpc 17:30 deadline (jst)", "hpc 23:59 deadline (jst)", "ai 17:30 JST deadline"];
    for (const 形 of ["17時 JST 以降", "17 時 JST 以降", "JST 17時以降", "17時以降 JST"]) {
      const 当 = Recommender.searchMatcher(形, 基準);
      for (const 行 of 入る) expect(当(行), `${形} が『${行}』に当たらない`).toBe(true);
      expect(当("hpc 16:59 deadline (jst)"), `${形} が外の行に当たる`).toBe(false);
      expect(当("hpc 17:30 deadline (utc)"), `${形} が外の行に当たる`).toBe(false);
    }
    /* 芯の単独形は同じ行で正しく効く: `17時 JST` は 17 時台の JST 行だけ、
     * `17時以降` は帯の行に当たる。 */
    expect(Recommender.searchMatcher("17時 JST", 基準)("hpc 17:30 deadline (jst)")).toBe(true);
    expect(Recommender.searchMatcher("17時 JST", 基準)("hpc 23:59 deadline (jst)")).toBe(false);
    expect(Recommender.searchMatcher("17時 JST", 基準)("hpc 17:30 deadline (utc)")).toBe(false);
    expect(Recommender.relativeDayNotes("17時 JST 以降", 基準)[0]).toContain(
      "17:00〜23:59（17時以降）",
    );
  });
  it("ゾーンを挟む形は他の時刻・語尾・ゾーンでも同じく解け、時刻の文法が受けない語尾は其侭", () => {
    /* 凍結品書 477 行・基準時計 2026-08-09、2026-12-13 実測。件数はゾーンを
     * 外した形（`17:30以降` 等）とゾーンの語の交わり – UTC/GMT は品書に該当行が
     * 無いので 0 件だが、合成行では UTC の行にだけ当たる。 */
    for (const [形, 件] of [
      ["17:30 JST 以降", 221],
      ["17時30分 JST 以降", 221],
      ["午後5時 JST 以降", 221],
      ["午後 5時 JST 以降", 221],
      ["9時30分 JST から", 232],
      ["17時 JST より", 221],
      ["17時 JST 前", 71],
      ["17時 JST 前に", 71],
      ["正午 JST 以降", 231],
      ["午後 JST 以降", 231],
      ["17時 日本時間 以降", 221],
      ["17時 AoE 以降", 201],
      ["17時 UTC 以降", 0],
      ["明日 17時 JST 以降", 2],
    ] as Array<[string, number]>) {
      expect(列(形).size, 形).toBe(件);
    }
    const utc = Recommender.searchMatcher("17時 UTC 以降", 基準);
    expect(utc("hpc 17:30 deadline (utc)")).toBe(true);
    expect(utc("hpc 17:30 deadline (jst)")).toBe(false);
    expect(utc("hpc 16:59 deadline (utc)")).toBe(false);
    /* 時刻の文法が受けない語尾・相手は寄せない（従来の断りと 0 件を其侭届ける）。 */
    for (const 形 of ["17時 JST まで", "17時 JST 以内", "17時 JST 台", "8月22日 JST 以降"]) {
      expect(列(形).size, 形).toBe(0);
    }
  });
  it("ゾーンを時刻に繋げた形（`17時JST以降`）も空格形と同じく帯が効く", () => {
    /* 第 51 回の残存（2026-12-13 実測）: ゾーンを繋げると割る所が無く、
     * 時形・コロン形とも 0 件だった（コロン形の `23:59JST締切` = 177 件と対照的）。
     * `splitQueryToken` で空格形と同じ語の並びに割る – 帯の語尾は時刻へ
     * 継いだ形が時刻の文法で解ける時だけ継ぐ。凍結品書 477 行・基準時計
     * 2026-08-09、2026-12-13 実測。 */
    for (const [形, 件] of [
      ["17時JST以降", 221],
      ["17時 JST以降", 221],
      ["17時JSTから", 221],
      ["17時JSTより", 221],
      ["17時JST前", 71],
      ["17時JST前に", 71],
      ["17時JST以降に", 221],
      ["23:59JST以降", 221],
      ["17:30JST以降", 221],
      ["午後5時JST以降", 221],
      ["9時30分JST以降", 232],
      ["正午JST以降", 231],
      ["午後JST以降", 231],
      ["17時日本時間以降", 221],
      ["17時AoE以降", 201],
      ["17時UTC以降", 0],
      ["23:59JST締切", 177],
      ["23:59JST論文締切", 111],
    ] as Array<[string, number]>) {
      expect(列(形).size, 形).toBe(件);
    }
    /* ゾーンは繋げても絞りとして効く（UTC の行は JST の形に当たらない）。 */
    for (const 形 of ["17時JST以降", "17時 JST以降"]) {
      const 当 = Recommender.searchMatcher(形, 基準);
      expect(当("hpc 17:30 deadline (jst)"), `${形} が入る行に当たらない`).toBe(true);
      expect(当("hpc 23:59 deadline (jst)"), `${形} が入る行に当たらない`).toBe(true);
      expect(当("hpc 16:59 deadline (jst)"), `${形} が外の行に当たる`).toBe(false);
      expect(当("hpc 17:30 deadline (utc)"), `${形} が外の行に当たる`).toBe(false);
    }
    const utc = Recommender.searchMatcher("17時UTC以降", 基準);
    expect(utc("hpc 17:30 deadline (utc)")).toBe(true);
    expect(utc("hpc 17:30 deadline (jst)")).toBe(false);
    /* 締切の語尾を繋げた形は空格形と同じ行に当たる（合成行は種別の語を含む形で見る）。 */
    for (const 形 of ["17時JST締切", "17時 JST 締切", "17時JST 締切"]) {
      const 当 = Recommender.searchMatcher(形, 基準);
      expect(当("hpc 17:30 締切 (jst)"), `${形} が入る行に当たらない`).toBe(true);
      expect(当("hpc 17:30 締切 (utc)"), `${形} が外の行に当たる`).toBe(false);
      expect(当("hpc 16:59 締切 (jst)"), `${形} が外の行に当たる`).toBe(false);
    }
    expect(Recommender.relativeDayNotes("17時JST以降", 基準)[0]).toContain(
      "17:00〜23:59（17時以降）",
    );
    /* 時刻の文法が受けない語尾・相手は繋げても寄せない（空格形と同じ断りと 0 件）。 */
    for (const 形 of [
      "17時JSTまで",
      "17時JST以内",
      "17時JST台",
      "17時JST締め切り",
      "25時JST以降",
      "午前12時JST以降",
      "8月22日JST以降",
    ]) {
      expect(列(形).size, 形).toBe(0);
    }
  });
  it("日付の頭を付けた三重繋げ形（`9月15日17時JST以降`）も空格形と同じ行に出る", () => {
    /* 第 52 回の残存（2026-12-13 実測）: 日付＋時刻＋ゾーン＋帯尾を全部繋げると
     * 割る所が無く 0 件だった（空格形 `9月15日 17時 JST 以降` は 5 件）。
     * `splitQueryToken` で日付の頭（`解ける日語かJa` で解ける時だけ）を離し、
     * 残りを第 52 回の時刻＋ゾーンの目に通す。締切尾は空格形が解ける形
     * （`23:59 JST 締切` = 4 件）だけ繋げ形も解け、空格形が解けない形
     * （`17時 JST 締切`）は繋げ形も寄せない。凍結品書 477 行・基準時計
     * 2026-08-09、2026-12-13 実測。 */
    for (const [繋げ, 空格, 件] of [
      ["9月15日17時JST以降", "9月15日 17時 JST 以降", 5],
      ["9月15日午後5時JST以降", "9月15日 午後5時 JST 以降", 5],
      ["9月15日17時JST前", "9月15日 17時 JST 前", 1],
      ["9月15日17時JST前に", "9月15日 17時 JST 前に", 1],
      ["9月15日17時JSTから", "9月15日 17時 JST から", 5],
      ["9月15日17時JSTより", "9月15日 17時 JST より", 5],
      ["9月15日17時JST以降に", "9月15日 17時 JST 以降に", 5],
      ["9月15日17:30JST以降", "9月15日 17:30 JST 以降", 5],
      ["9月15日9時30分JST以降", "9月15日 9時30分 JST 以降", 5],
      ["9月15日正午JST以降", "9月15日 正午 JST 以降", 5],
      ["9月15日17時日本時間以降", "9月15日 17時 日本時間 以降", 5],
      ["9月15日17時AoE以降", "9月15日 17時 AoE 以降", 4],
      ["2026年9月15日17時JST以降", "2026年9月15日 17時 JST 以降", 5],
      ["9/1517時JST以降", "9/15 17時 JST 以降", 5],
      ["明日17時JST以降", "明日 17時 JST 以降", 2],
      ["9月15日23:59JST締切", "9月15日 23:59 JST 締切", 4],
    ] as Array<[string, string, number]>) {
      expect(列(繋げ).size, 繋げ).toBe(件);
      expect(対称差(列(繋げ), 列(空格)), 繋げ).toBe(0);
    }
    /* 日付もゾーンも繋げても絞りとして効く（合成行: 入る行は JST の同日、
     * UTC の行・前後の時刻・別の日は外れる）。 */
    for (const 形 of ["9月15日17時JST以降", "9月15日 17時 JST 以降"]) {
      const 当 = Recommender.searchMatcher(形, 基準);
      expect(当("ai 2026年9月15日 17:30 deadline (jst)"), `${形} が入る行に当たらない`).toBe(true);
      expect(当("ai 2026年9月15日 17:30 deadline (utc)"), `${形} が外の行に当たる`).toBe(false);
      expect(当("ai 2026年9月15日 16:59 deadline (jst)"), `${形} が外の行に当たる`).toBe(false);
      expect(当("ai 2026年9月16日 17:30 deadline (jst)"), `${形} が外の行に当たる`).toBe(false);
    }
    /* 空格形が解けない形は繋げ形も寄せない（両側 0 を張る – 片側だけ見ると
     * 両側空で通ってしまう）。日付単独＋ゾーン（`8月22日JST以降`）も対象外のまま。 */
    for (const [繋げ, 空格] of [
      ["9月15日17時JST締切", "9月15日 17時 JST 締切"],
      ["9月15日午後5時JST締切", "9月15日 午後5時 JST 締切"],
      ["9月15日17時JST論文締切", "9月15日 17時 JST 論文締切"],
      ["9月15日17時JST", "9月15日 17時 JST"],
      ["9月15日17時UTC以降", "9月15日 17時 UTC 以降"],
      ["9月15日17時JSTまで", "9月15日 17時 JST まで"],
      ["9月15日17時JST以内", "9月15日 17時 JST 以内"],
      ["9月15日17時JST台", "9月15日 17時 JST 台"],
      ["9月15日17時JST締め切り", "9月15日 17時 JST 締め切り"],
      ["9月15日25時JST以降", "9月15日 25時 JST 以降"],
      ["9月15日午前12時JST以降", "9月15日 午前12時 JST 以降"],
      ["9月32日17時JST以降", "9月32日 17時 JST 以降"],
      ["13月1日17時JST以降", "13月1日 17時 JST 以降"],
    ] as Array<[string, string]>) {
      expect(列(繋げ).size, 繋げ).toBe(0);
      expect(列(空格).size, 空格).toBe(0);
    }
    expect(列("8月22日JST以降").size).toBe(0);
  });
});

describe("その方の機械が解かない単位・語尾は寄せない（第 464 回 – 締切の推測はしない）", () => {
  it("時刻の `まで` は寄せない – その時刻を含むか決まれない（第 333 回）", () => {
    expect(列("17 時 まで").size).toBe(0);
    expect(列("17時 まで").size).toBe(0);
    expect(列("17時まで").size).toBe(0);
  });
  it("時の語のない分数（`30 分` `5 分 後` `1 時間`）は寄せない侭", () => {
    expect(列("30 分").size).toBe(0);
    expect(列("30分").size).toBe(0);
    expect(列("5 分 後").size).toBe(0);
    expect(列("1 時間").size).toBe(0);
  });
  it("相対日から開いた幅（`来週 から` `明日 から`）は詰め形と同じ行に出る（第 476 回）", () => {
    for (const [離, 繋] of [
      ["来週 から", "来週から"],
      ["来週 より", "来週より"],
      ["明日 から", "明日から"],
      ["3 日 から", "3日から"],
    ]) {
      expect([離, 列(離).size]).toEqual([離, 列(繋).size]);
      expect([離, 列(離).size > 0]).toEqual([離, true]);
      expect(Recommender.relativeDayNotes(離, 基準), `「${離}」に案内が残つた`).toEqual([]);
    }
  });
  it("日付の語でない物に語尾を繋がない（`ml から` `ml より` `ml 前`）", () => {
    expect(列("ml から").size).toBe(0);
    expect(列("ml より").size).toBe(0);
    expect(列("ml 前").size).toBe(0);
    expect(列("ml前").size).toBe(0);
    /* `論文 前` は語のかけ算（10 件）の侭 – 寄せた `論文前`（0 件）をその方の機械が
     * 解かないので寄せない。*/
    expect(列("論文 前").size).toBe(10);
    expect(列("論文前").size).toBe(0);
  });
  it("語尾を単独で打つ形はその侭 0 行（その語を探している）", () => {
    expect(列("から").size).toBe(0);
    expect(列("より").size).toBe(0);
    expect(列("前").size).toBe(12);
  });
});

describe("件数欄は打たれた空格の侭を名乗り、別な帯を書かない（第 464 回）", () => {
  it("時刻の語尾を離つた形は、その範囲を打たれた侭の名前で書く", () => {
    const 文 = Recommender.relativeDayNotes("17 時 以降", 基準);
    expect(文.length).toBe(1);
    expect(文[0].startsWith("17 時 以降 = 17:00〜23:59（17時以降） の締切")).toBe(true);
    expect(Recommender.relativeDayNotes("正午 以降", 基準)[0]).toContain(
      "正午 以降 = 12:00〜23:59（正午以降）",
    );
  });
  it("冠を離つた形は冠の帯だけを書かない – その時刻からの帯を書く", () => {
    const 文 = Recommender.relativeDayNotes("午後 5 時 以降", 基準);
    expect(文[0].startsWith("午後 5 時 以降 = 17:00〜23:59（午後5時以降）")).toBe(true);
    expect(文[0]).not.toMatch(/^午後 = /);
  });
  it("分を離つた形もその分からの帯を書く", () => {
    expect(
      Recommender.relativeDayNotes("9 時 30 分 以降", 基準)[0].startsWith(
        "9 時 30 分 以降 = 09:30〜23:59（9時30分以降）",
      ),
    ).toBe(true);
    expect(
      Recommender.relativeDayNotes("23 時 59 分 以降", 基準)[0].startsWith(
        "23 時 59 分 以降 = 23:59〜23:59（23時59分以降）",
      ),
    ).toBe(true);
  });
  it("単位だけを離した形はその時分の幅を書く（詰め形と同じ解き方）", () => {
    expect(Recommender.relativeDayNotes("17 時", 基準)[0]).toContain("17 時 = 17:00〜17:59");
    expect(Recommender.relativeDayNotes("9 時", 基準)[0]).toContain("9 時 = 09:00〜09:59");
  });
  it("解けた形の件数欄は範囲を書き、打ち直しの導きを出さない（第 447 回の見張り）", () => {
    const 文 = JSON.stringify(Recommender.relativeDayNotes("17 時 以降", 基準));
    expect(文).toContain("17:00〜23:59");
    expect(文).not.toContain("繋げて打ってください");

    expect(列("17 時 以降").size).toBeGreaterThan(0);
  });
  it("語尾だけの打ち方はその侭打ち直しの導きが出る（第 447 回 – 起点が本当にない形）", () => {
    expect(String(Recommender.uiWordNoteJa("以降"))).toContain("繋げて打ってください");
    expect(列("以降").size).toBe(0);
  });
});

describe("それ以外の検索は動かない（第 464 回 – 対照）", () => {
  const 対: Array<[string, number]> = [
    ["論文 の締切", 300],
    ["ml の会議", 19],
    ["第 2 週", 26],
    ["8 月 第 2 週", 26],
    ["8 月 と 9 月", 283],
    ["来週", 43],
    ["来週 まで", 43],
    ["来週 いっぱい", 43],
    ["来月 中", 178],
    ["年内 中", 32],
    ["来月 以降", 418],
    ["8 月 22 日 まで", 60],
    ["12月31日まで", 452],
    ["正午", 1],
    ["午後", 231],
    ["午前", 61],
    ["時刻", 185],
    ["17時 JST 以降", 221],
    ["17 時 JST", 0],
    ["9時30分以降", 232],
    ["来週 まで です", 43],
    ["8 月 中", 118],
    ["来年 中", 150],
  ];
  for (const [語, 件] of 対) {
    it(`「${語}」は ${件} 件の侭`, () => {
      expect(列(語).size, 語).toBe(件);
    });
  }
});

describe("直した形がビルド成果物に残る（第 464 回）", () => {
  const 物 = readFileSync(join(builtSite(), "recommender.js"), "utf8");

  it("検索側の単位寄せに時刻の目が四つある – 解ける形だけ詰める", () => {
    expect(物.split(`clockTimeTermsJa(\`\${prev}\${token}\${次々}\`)`).length - 1).toBe(2);
    /* 時の語・冠の後ろが繋がれた形・分の語 – 二語で済む目は三つ、三語寄せる目は二つ */
    expect(物.split(`clockTimeTermsJa(\`\${prev}\${token}\`)`).length - 1).toBe(3);
    expect(物.split("/^[時]/.test(token)").length - 1).toBe(2);
    expect(物.split("/^[分]/.test(次々)").length - 1).toBe(1);
    expect(物.split("/^[0-9]{1,2}時(?:[0-9]{1,2}分|半)?$/").length - 1).toBe(2);
  });
  it("案内側にも同じ四つの目がある – 解くのは寄せた形、名乗りは打たれた侭", () => {
    expect(物.split(`clockTimeTermsJa(\`\${前.解}\${token}\${次}\`)`).length - 1).toBe(2);
    expect(物.split(`clockTimeTermsJa(\`\${前.解}\${token}\`)`).length - 1).toBe(3);
    expect(物.split("clockTimeTermsJa(解 || token)").length - 1).toBe(1);
    /* 三語をまとめて飛ばす目は第 466 回の数値の相対日にもあるので、それごと数える
     * （宣言 1・読み 1・戻し 1・`true` を立てる所 3 – 実測で張る）。*/
    expect(物.split("次を飛ばす").length - 1).toBe(6);
    expect(物.split("次を飛ばす = true").length - 1).toBe(3);
  });
  it("語の表の目に時刻の境界が増えた", () => {
    expect(物.split("clockTimeTermsJa(語) !== null").length - 1).toBe(1);
    expect(物.match(/幅の語尾を継いだ形が解けるJa\(/g)?.length).toBe(3);
  });
  it("幅の語尾の表に測つて解ける語尾だけ – `から` `より` `前` を足し `いっぱい` `この先` は载せない", () => {
    const 宣言 = 物.match(/const 幅の語尾の語Ja = [\s\S]{0,220}?;/g) ?? [];
    expect(宣言.length).toBe(1);
    for (const 語尾 of [
      "(?:までに|まで",
      "|中に|中",
      "|以内",
      "|以降|以後|以来",
      "|前に|前",
      "|より|から",
    ]) {
      expect(宣言[0], 語尾).toContain(語尾);
    }
    for (const 語尾 of ["|いっぱい", "|この先"]) {
      expect(宣言[0], 語尾).not.toContain(語尾);
    }
  });
});
