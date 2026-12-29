import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import Recommender from "../site/recommender.ts";
import { TOPIC_QUERY_ALIASES_JA } from "../site/topic-aliases.ts";
import { publicClockGuard, REPO_ROOT } from "./helpers.ts";

/* public/ は検証用の固定時計で建てる（別の時計の物を読むと窓がずれて分からない失敗に成る）。
 * builtSite() の箱庭品書は ee942cd で凍った入力なので、検索系の収録（ECIR・SIGIR-AP・CHIIR 等）が
 * 入っておらず、行数の実測が公開カタログと合わない（retrieval が箱庭では 2 行、公開では 40 行）。
 * 寄せの目的が「公開で行数を拾えていなかった語を拾えるようにする」なので、測る物も公開の品書にする。 */
publicClockGuard();

const 基準 = Date.parse("2026-08-09T00:00:00Z");

function 品書(): Array<{ hay: string }> {
  const catalog = JSON.parse(
    readFileSync(join(REPO_ROOT, "public", "catalog.json"), "utf8"),
  ) as unknown as never;
  return Recommender.candidateRows(catalog) as unknown as Array<{ hay: string }>;
}

function 行列表(語: string): Array<{ hay: string }> {
  const matches = Recommender.searchMatcher(語, 基準);
  return 品書().filter((row) => matches(String(row.hay)) === true);
}

function 対称差(a: string, b: string): number {
  const x = new Set(行列表(a).map((r) => r.hay));
  const y = new Set(行列表(b).map((r) => r.hay));
  return [...x].filter((k) => !y.has(k)).length + [...y].filter((k) => !x.has(k)).length;
}

/** 第 365 回に足した条目（日本語の打ち方 → 収録の原文の表記 – 足す前は日本語だけが行数を
 *  拾えていなかった。最低行数は足した直後の実測（知識 24・ロボティック 41・性能 112・
 *  ストレージ 6・論理 4・圧縮 2・遺伝的アルゴリズム 3・意味論 9）から、収録が
 *  日めくりで減っても落ちない余裕を見た線。`検索` は既有の `検索技術`→`retrieval` と
 *  同一組に膨らむので置いていない（topic-aliases.ts の注に実測付きで残す）。 */
const 主題の寄せ: Array<[string, string, number]> = [
  ["知識", "knowledge", 20],
  ["ロボティック", "robot", 35],
  ["性能", "performance", 95],
  ["ストレージ", "storage", 5],
  ["論理", "logic", 3],
  ["圧縮", "compression", 1],
  ["遺伝的アルゴリズム", "genetic", 2],
  ["意味論", "semantic", 7],
];

describe("主題の日本語の打ち方と収録の原文の行数", () => {
  it("その方の原文の表記と一字も違わない行集合になり、一行以上出る", () => {
    for (const [日本語, 原文, 最低] of 主題の寄せ) {
      expect(対称差(日本語, 原文), `\`${日本語}\` が \`${原文}\` と違う行を出した`).toBe(0);
      const 出る = 行列表(日本語).length;
      expect(出る, `\`${日本語}\` の行が ${出る} 行（最低 ${最低} 行）`).toBeGreaterThanOrEqual(
        最低,
      );
    }
  });

  it("行が出る語を収録に無いと言わない（「収録にない」を噓にしない）", () => {
    for (const [日本語] of 主題の寄せ) {
      expect(Recommender.uiWordNoteJa(日本語), `\`${日本語}\` に案内が乗った`).toBe("");
      const 寄せの案内 = Recommender.querySynonymNotes(日本語).join(" ");
      expect(寄せの案内, `\`${日本語}\` を収録に無い語と言った`).not.toMatch(
        /収録にありません|収録データにありません/,
      );
    }
  });

  it("表の条目は打ち方と寄せ先の組の重複が無い", () => {
    /* `モノのインターネット` は IoT と internet of things の 2 行へ寄せる（同じ打ち方・違う
     * 寄せ先は意図的）。打ち方だけの重複を見ると既有の意図に当たるので、組で数える。 */
    const 組 = TOPIC_QUERY_ALIASES_JA.map((行) => 行.join("\u0000"));
    expect(組.length - new Set(組).size, "同じ打ち方・同じ寄せ先が 2 行ある").toBe(0);
    for (const [日本語, 原文] of 主題の寄せ) {
      expect(TOPIC_QUERY_ALIASES_JA, `\`${日本語}\` → \`${原文}\` が表に無い`).toContainEqual([
        日本語,
        原文,
      ]);
    }
  });
});
