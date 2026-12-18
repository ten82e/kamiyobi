import { expect, it } from "vitest";
import { toUpcomingHtml } from "../src/build.ts";

it("直近の一覧は生成時刻と対象期間だけを見せ、列の意味と但し書きを一つに畳んで表を先に出す", () => {
  const md = [
    "# 直近 180 日の締切と開催",
    "",
    "> 生成時刻: 2026-08-09T00:00:00Z",
    "> 対象期間: 2026-08-09 〜 2027-02-05",
    "> 日付列は締切の公式表記をそのまま載せる。",
    "",
    "> 列の意味: 「残り」は生成時刻からの残り。",
    "> 「AoE」は UTC-12 の時刻で締める締切です。",
    "",
    "| 日付 | 会議 |",
    "| --- | --- |",
    "| 2026-08-10 | DEMO 2026 |",
  ].join("\n");
  const html = toUpcomingHtml(md);
  const 畳み = html.match(/<details class="upcoming-notes">[\s\S]*?<\/details>/g) ?? [];
  // 引用の塊が二つあっても畳みは一つ。
  expect(畳み).toHaveLength(1);
  expect(畳み[0]).toContain("列の意味と但し書き");
  for (const 文 of ["日付列は締切の公式表記", "「残り」は生成時刻からの残り", "UTC-12"])
    expect(畳み[0], `但し書きが畳みに入っていない: ${文}`).toContain(文);
  // 生成時刻と対象期間は畳まずに見せる。
  expect(畳み[0]).not.toContain("生成時刻:");
  expect(畳み[0]).not.toContain("対象期間:");
  const 見える = html.replace(String(畳み[0]), "");
  expect(見える).toContain("生成時刻: 2026-08-09T00:00:00Z");
  expect(見える).toContain("対象期間: 2026-08-09");
  // 畳みは表より前（列の意味は表のうえにある – 表の caption と同じ約束）。
  expect(html.indexOf("upcoming-notes")).toBeLessThan(html.indexOf('id="upcoming-table"'));
});

it("但し書きの強調は HTML に落として出し、表の等級 A* は星のまま残す", () => {
  const md = [
    "# 直近 180 日の締切と開催",
    "",
    "> 生成時刻: 2026-08-09T00:00:00Z",
    "> 種別は日本語の名（『論文締切』など）。上流が同じ種別に**元の呼び名**を付けている行は、『論文締切: Paper submission』の様に後ろへ添える。",
    "",
    "| 日付 | 会議 | ランク |",
    "| --- | --- | --- |",
    "| 2026-08-10 | DEMO 2026 | CCF A・CORE A*・THCPL A |",
  ].join("\n");
  const html = toUpcomingHtml(md);
  // 星の並びをそのまま読ませない（2026-12-18 実測 – 生成した upcoming.html の但し書きの 1 行が
  // 生のマークダウンのまま出ていた）。
  expect(html).toContain("<strong>元の呼び名</strong>");
  expect(html.replace(/<style[\s\S]*?<\/style>/g, "")).not.toContain("**");
  // 上流の等級 1 個の星は強調ではない – その侭出す。
  expect(html).toContain("CCF A・CORE A*・THCPL A");
});
