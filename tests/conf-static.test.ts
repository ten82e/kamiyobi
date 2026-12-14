import { describe, expect, test } from "vitest";
import type { ConfEntry } from "../src/conf-index.ts";
import {
  confStaticDescription,
  confStaticPath,
  confStaticTitle,
  toConfStaticHtml,
} from "../src/conf-static.ts";

const e: ConfEntry = {
  k: "osdi",
  a: "OSDI",
  n: "USENIX Symposium on Operating Systems Design and Implementation",
  l: "https://www.usenix.org/conference/osdi26",
  r: "A*",
  t: ["Systems"],
  e: [
    { y: 2025, p: "Boston, MA, USA", s: "2025-07-14", x: "2025-07-16", v: 1 },
    { y: 2024, p: "Santa Clara, CA, USA", s: "2024-05-08", x: "2024-05-10", v: 1 },
  ],
  d: [
    { k: "概要締切", u: "2026-12-02" },
    { k: "論文締切", u: "2026-12-09" },
  ],
};

describe("confStaticPath / title / description", () => {
  test("パスは索引の鍵そのもの", () => {
    expect(confStaticPath("osdi")).toBe("c-page/osdi.html");
  });

  test("title は会議名＋1 件の申告", () => {
    expect(confStaticTitle(e)).toBe("OSDI — 会議 1 件 | kamiyobi");
  });

  test("description は次の締切を先に言う（推測しない）", () => {
    expect(confStaticDescription(e, 733)).toBe(
      "OSDI。次の締切は 概要締切 2026年12月2日。収録 733 会議の 1 件を、締切・会期・ビザだけで開く。",
    );
  });

  test("締切が無い鍵は「今日以降」だけを言う", () => {
    const empty: ConfEntry = { ...e, d: [] };
    expect(confStaticDescription(empty, 733)).toContain("今日以降の締切は載っていません。");
  });
});

describe("toConfStaticHtml（fetch ゼロの 1 枚）", () => {
  const html = toConfStaticHtml(e, 733, "https://kamiyobi.example/");

  test("JS も fetch も無い – 開いた瞬間に読める", () => {
    expect(html).not.toContain("<script");
    expect(html).not.toContain("fetch(");
    expect(html).toContain('<html lang="ja">');
  });

  test("og は実値（共有した瞬間に締切が見える）", () => {
    expect(html).toContain('<meta property="og:title" content="OSDI — 会議 1 件 | kamiyobi">');
    expect(html).toContain('content="OSDI。次の締切は 概要締切 2026年12月2日。');
    expect(html).toContain(
      '<link rel="canonical" href="https://kamiyobi.example/c-page/osdi.html">',
    );
    expect(html).toContain('<meta name="twitter:card" content="summary">');
  });

  test("締切・会期・ビザは静的 HTML に焼き込む", () => {
    expect(html).toContain("近い締切 2 件");
    expect(html).toContain("概要締切 2026年12月2日");
    expect(html).toContain("論文締切 2026年12月9日");
    expect(html).toContain("2025年");
    expect(html).toContain("🛂 ビザなし");
    expect(html).toContain("収録 733 会議の 1 件。");
  });

  test("公式リンクは nofollow（外部計測に渡さない）", () => {
    expect(html).toContain('href="https://www.usenix.org/conference/osdi26" rel="nofollow"');
  });

  test("HTML 特殊文字は整える", () => {
    const odd: ConfEntry = { ...e, n: "A & B <c>" };
    expect(toConfStaticHtml(odd, 1, "")).toContain('<p class="sub">A &amp; B &lt;c&gt;</p>');
  });
});
