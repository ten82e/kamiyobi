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
const 全 = 品書().map((行) => Recommender.kanaFold(行));
/* 行は kanaFold で一度だけ寄せて持つ – 照合式は渡されたtargetを毎回寄せるが、
 * kanaFold は畳み直しの幂等（幂等は下の 1 本で張る）なので同じ物が決まる。
 * 列() は 2026-12-23 まで行ごとに searchMatcher を作り直しており（searchMatcher が
 * hayMatches に勧める行ごとの検索語分解の直し直し）、データの増分でこの頁は
 * 180 秒の検査上限を越えた（Gate の実行前検査が切れた）。 */
function 列(文: string) {
  const 照合 = Recommender.searchMatcher(文, 基準);
  return new Set(全.filter((行) => 照合(行) === true));
}
function 日の案内(文: string) {
  return (Recommender.relativeDayNotes(文, 基準) || []).join("|");
}

describe("その年 ∧ その月以降で絞れている形は、その幅を名乗る（第 485 回）", () => {
  it("事前寄せの前提 – 行を畳み直しても動かぬ（幂等）", () => {
    /* この前提が崩れた日だけ、寄せ済み行を渡す速い道が噓をつく。全行で張る。 */
    for (const 行 of 全) expect(Recommender.kanaFold(行)).toBe(行);
  });
  it("その方の十六語から「絞り込まずにいます」が消えた", () => {
    const 噓: string[] = [];
    for (const 年 of ["今年", "来年", "去年", "2026年", "2027年"])
      for (const 月 of ["1月", "3月", "12月", "一月", "十二月"])
        for (const 尾 of ["から", "以降"]) {
          const 文 = `${年}${月}${尾}`;
          if (日の案内(文).includes("絞り込まずにいます")) 噓.push(文);
        }
    expect(噓, "その方の案内がそれでも行が出るのに絞り込まぬと書いている").toEqual([]);
  });
  it("案内がその月一日からの幅を書く（その方が絞れる範囲と合う – 第 413 回）", () => {
    expect(日の案内("今年1月から")).toContain("2026年1月1日以降のこと（その年の中まで）");
    expect(日の案内("今年12月から")).toContain("2026年12月1日以降のこと（その年の中まで）");
    /* 先の年（来年・明年・翌年）にそれより後を続けた形は、第 493 回にその年を割る目を入れたので、
     * 案内はその年の幅になる（月まで名乗る案内は今の年と過ぎた年にだけ出る）。*/
    expect(日の案内("来年1月以降")).toContain("来年 = 2027年");
    expect(日の案内("来年12月から")).toContain("来年 = 2027年");
    /* 第 495 回に数字の先の年を割る目を入れたので、この形は行が出て案内は黙る（離した形と同じ）。*/
    expect(列("2027年3月から").size).toBe(列("2027年 3月から").size);
    expect(日の案内("2027年3月から")).not.toContain("絞り込まずにいます");
    /* 漢数字の月も同じ幅（その方は算用数字に寄せてから解れる – 第 392 回）。*/
    expect(日の案内("今年一月から")).toContain("2026年1月1日以降のこと");
    expect(列("今年一月から").size).toBe(列("今年1月から").size);
  });
  it("その方の語が本当に絞れている（実測の件数で張る – 案内の幅と行が合う）", () => {
    expect(列("今年1月から").size).toBe(456);
    expect(列("今年1月 から").size).toBe(456);
    expect(列("今年一月から").size).toBe(456);
    expect(列("今年12月から").size).toBe(96);
    expect(列("今年 12月").size).toBe(96);
    expect(列("来年1月から").size).toBe(151);
    /* 第 493 回に先の年の語を割る目を入れたので、離した形と同じ行が出る。*/
    expect(列("来年12月から").size).toBe(30);
    expect(列("来年12月から").size).toBe(列("来年 12月から").size);
    expect(列("2027年3月から").size).toBe(104);
    /* その月以降はその年より広い幅にならぬ（今年1月以降 ⊇ 今年12月以降 – 行の包含関係）。*/
    const 今年一月から = 列("今年1月から");
    expect([...列("今年12月から")].every((行) => 今年一月から.has(行))).toBe(true);
  });
});

describe("その他の形は動かして居ない（第 352 回・第 369 回・第 413 回）", () => {
  it("その方で既に解れる形は無言の侭", () => {
    for (const 文 of [
      "12月から",
      "9月から",
      "3月から",
      "今年から",
      "来年度から",
      "明日から",
      "来週から",
    ]) {
      expect(日の案内(文), `「${文}」に案内が並んだ`).toBe("");
      expect(列(文).size > 0, `「${文}」が行を出さない`).toBe(true);
    }
  });
  it("その年と暦月が決まる形にはその方の幅を書き、それ以外は導きを出す", () => {
    expect(列("来年度3月から").size).toBe(76);
    expect(日の案内("来年度3月から")).toContain("来年度 = 2027年4月1日(木)");
    expect(日の案内("来年度3月から")).not.toContain("絞り込まずにいます");
    /* 同じ文を行が出る形に並べない事は其侭張る。その方が本当に絞れぬ形は、
     * その導きが出るとは別の頁で張る（`ml から` 等はそこ）。*/
    for (const 文 of ["今年1月から", "来年1月から", "今年12月から", "2027年3月から", "来年度3月"]) {
      expect(日の案内(文), `「${文}」に行と食い違う案内が並んだ`).not.toContain(
        "絞り込まずにいます",
      );
    }
  });
  it("第 470 回〜第 484 回の実測はこの回で変へて居ない", () => {
    expect(列("来年度末").size).toBe(4);
    expect(列("来年末").size).toBe(30);
    expect(列("今年末").size).toBe(96);
    expect(列("来月 末").size).toBe(178);
    expect(列("週 末").size).toBe(162);
    expect(列("明日以降").size).toBe(452);
    expect(列("来 上旬").size).toBe(68);
    expect(列("来月終わり").size).toBe(178);
    expect(列("ml から").size).toBe(0);
    expect(列("一 週間後").size).toBe(13);
    expect(列("半 年後").size).toBe(3);
    expect(列("締切時刻").size).toBe(182);
    expect(列("来月初め").size).toBe(0);
    expect(列("今年1月 から").size).toBe(456);
  });
});

describe("ビルド成果物に目がある事（第 466 回 – 成果物だけの検査でも捕まへる）", () => {
  const 物 = readFileSync(join(builtSite(), "recommender.js"), "utf8");
  it("その年と暦月の幅を名乗る案内が現れる", () => {
    expect(物.match(/年と暦月/g)?.length).toBeGreaterThan(1);
    expect(物).toContain("以降のこと（その年の中まで）");
    /* その方の導き（本当に絞れぬ形）は其侭残つている事。*/
    expect(物).toContain("検索欄では絞り込まずにいます");
  });
});
