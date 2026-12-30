import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { site } from "./built_golden_shared.ts";

const TABLE_TAGS = ["table", "thead", "tbody", "tr", "th", "td", "caption"] as const;

/** 静的な HTML（`<style>` と `<script>` を落とした本体）を返す。 */
function body(name: string): string {
  const html = readFileSync(join(site, name), "utf8");
  const noScript = html.replace(/<script\b[\s\S]*?<\/script>/g, " ");
  const noStyle = noScript.replace(/<style\b[\s\S]*?<\/style>/g, " ");
  return noStyle.replace(/<!--[\s\S]*?-->/g, " ");
}

function rows(src: string): string[] {
  return [...src.matchAll(/<tr\b[\s\S]*?<\/tr>/g)].map((m) => m[0]);
}

function cellText(cell: string): string {
  return cell
    .replace(/^<t[hd]\b[^>]*>/, "")
    .replace(/<\/t[hd]>$/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/[\s\u00a0]+/g, " ")
    .replace(/↕/g, "")
    .trim();
}

describe("一覧の表が閉じ要素まで揃った HTML で出る（第 279 回）", () => {
  it("表を組み立てる要素の開きと閉きが、両ページで対応している", () => {
    for (const name of ["index.html", "upcoming.html"]) {
      const src = body(name);
      for (const tag of TABLE_TAGS) {
        const open = (src.match(new RegExp(`<${tag}\\b`, "g")) || []).length;
        const close = (src.match(new RegExp(`</${tag}>`, "g")) || []).length;
        expect(open, `${name}: <${tag}> が閉じていない（開き ${open} / 閉じ ${close}）`).toBe(
          close,
        );
      }
    }
  });

  it("既定画面の見出しは 7 個の列で、1 個ずつ閉じている", () => {
    const src = body("index.html");
    const head = rows(src)[0];
    expect(head, "先頭の行（見出し）がない").toBeTruthy();
    const cells = [...head.matchAll(/<th\b[\s\S]*?<\/th>/g)].map((m) => cellText(m[0]));
    expect(cells, "見出しの列が 7 個に読めない（閉じ忘れで中身が混ざった可能性がある）").toEqual([
      "残り",
      "日時（JST）",
      "会議",
      "種別",
      "ランク",
      "会期",
      "開催地",
    ]);
  });

  it('見出しの列はすべて行の先頭（scope="col"）を名乗っている', () => {
    const head = rows(body("index.html"))[0];
    const ths = [...head.matchAll(/<th\b[^>]*>/g)].map((m) => m[0]);
    expect(ths.length).toBe(7);
    for (const th of ths) {
      expect(th, `列見出しが scope を持たない: ${th.slice(0, 60)}`).toContain('scope="col"');
    }
  });

  it("並び順を切り替えられる列の数と印が崩れていない", () => {
    const head = rows(body("index.html"))[0];
    const sortable = [...head.matchAll(/<th\b[^>]*data-sort="([a-z]+)"[^>]*>/g)].map((m) => m[1]);
    expect(sortable).toEqual(["rem", "date", "conf", "rank", "event"]);
    // 押せる列には読み上げ向けの状態（aria-sort）が必ず付いている（閉じ忘れの修正で消えていない）。
    // 押せない列（種別・開催地）は状態を出さないのが正しい。
    expect((head.match(/aria-sort="/g) || []).length, "aria-sort が揃っていない").toBe(5);
    for (const th of [...head.matchAll(/<th\b[^>]*>/g)].map((m) => m[0])) {
      if (th.includes("data-sort=")) {
        expect(th, `押せる列が状態を出していない: ${th.slice(0, 60)}`).toContain("aria-sort=");
      }
    }
  });

  it("直近の締切と会期の表は、すべての行が 10 列持っている", () => {
    const src = body("upcoming.html");
    const list = rows(src);
    expect(list.length, "行がない（組み立てが壊れた）").toBeGreaterThan(100);
    // 見出しの行（`scope="col"` を持つ行）は別扱いで、そちらも同じ數であることを見る。
    const headRow = list.find((r) => r.includes('scope="col"'));
    expect(headRow, "見出しの行がない").toBeTruthy();
    expect(
      [...String(headRow).matchAll(/<th\b[\s\S]*?<\/th>/g)].map((m) => cellText(m[0])),
      "列の名が変わった",
    ).toEqual([
      "日付",
      "残り",
      "会議",
      "種別",
      "ラウンド",
      "推定",
      "開催地",
      "会期",
      "状態",
      "ランク",
    ]);
    const data = list.filter((r) => r.includes("<td"));
    expect(data.length, "データの行がない").toBeGreaterThan(100);

    const bad = data.filter((r) => (r.match(/<t[hd]\b/g) || []).length !== 10);
    expect(bad.slice(0, 2), `${bad.length} 行が 10 列でない`).toEqual([]);
  });
});

it("直近の頁の先頭の但し書きは、全角括弧が開いたまま終わらない", () => {
  /* 2026-12-30 実測: 「← 締切の一覧に戻る（同じ収録内容の一覧で、…出します。機械が読む形の…」で
   * 開いた括弧が、この頁のどこでも閉じられていなかった（開き 3 / 閉じ 2）。読み上げでは閉じが
   * 聞こえず、人が読むと一文が尽きないまま次の文へ進む。ここは収録データと無関係な固定文なので、
   * 數えて確かめられる。 */
  const lead = /<p id="top">[\s\S]*?<\/p>/.exec(body("upcoming.html"))?.[0] ?? "";
  expect(lead, "先頭の但し書き（p#top）が読めない").toBeTruthy();
  const 文 = lead
    .replace(/<[^>]+>/g, "")
    .replace(/[\s\u00a0]+/g, " ")
    .trim();
  const 開き = (文.match(/（/g) || []).length;
  const 閉じ = (文.match(/）/g) || []).length;
  expect(開き, `全角括弧が閉じていない（開き ${開き} / 閉じ ${閉じ}）: ${文}`).toBe(閉じ);
});

it("直近の表は、Markdown と HTML で同じ行を持つ（片方だけ落とさない）", () => {
  /* `upcoming.html` は `upcoming.md` から組む（同じ表を二度作らない）。組み替えで行が
   * 落ちると、**JavaScript を使えない讀者だけが締切を見落とす**（2026-10-17 實測:
   * md も html も 1,128 行。ただし數へ方 — md は `|` で始まる行、html は `<tr>` — が
   * 違ふので、突き合わせて置く）。 */
  const md = readFileSync(join(site, "upcoming.md"), "utf8");
  const md行 = md
    .split("\n")
    .filter((l) => l.startsWith("|"))
    .filter((l) => !/^\|\s*-{2,}/.test(l)).length;
  const html行 = rows(body("upcoming.html")).length;
  expect(md行, "md の行が 100 未満（前提が崩れた）").toBeGreaterThan(100);
  expect(html行, "HTML の行が md と違う（組み替えで落ちている）").toBe(md行);
});
