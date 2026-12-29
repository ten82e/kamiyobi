import { describe, expect, test } from "vitest";
import Recommender from "../site/recommender.ts";
import type { ConfEntry } from "../src/conf-index.ts";
import {
  confStaticDescription,
  confStaticPath,
  confStaticTitle,
  duplicatedConfAbbrevs,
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

  test("略称が収録内で重なる頁だけ title に正式名を添える（FSE・SEC の実測の再現）", () => {
    /* 実測 2026-12-29 固定時計ビルド: `c-page` の `<title>`/`og:title` が
     * `FSE — 会議 1 件 | kamiyobi` の 2 頁（Fast Software Encryption と ACM
     * International Conference on the Foundations of Software Engineering）と
     * `SEC — 会議 1 件 | kamiyobi` の 2 頁（ACM/IEEE Symposium on Edge Computing と
     * IFIP International Information Security Conference）でバイト一致だった。*/
    const fast: ConfEntry = { k: "fse-sc", a: "FSE", n: "Fast Software Encryption" };
    const found: ConfEntry = {
      k: "fse-se",
      a: "FSE",
      n: "ACM International Conference on the Foundations of Software Engineering",
    };
    expect([...duplicatedConfAbbrevs([fast, found, e])]).toEqual(["FSE"]);
    expect(confStaticTitle(fast, true)).toBe(
      "FSE（Fast Software Encryption） — 会議 1 件 | kamiyobi",
    );
    expect(confStaticTitle(found, true)).not.toBe(confStaticTitle(fast, true));
    /* 重複しない略称は旗を外すので従来通り（763 頁の title を動かさない）。 */
    expect(confStaticTitle(e, duplicatedConfAbbrevs([fast, found, e]).has(e.a))).toBe(
      "OSDI — 会議 1 件 | kamiyobi",
    );
    /* 正式名が略称と同じ会議は添える物が無いので素のまま（title は変えない）。 */
    const 同名: ConfEntry = { k: "x", a: "X", n: "X" };
    expect([...duplicatedConfAbbrevs([同名, { ...同名, k: "x2" }])]).toEqual(["X"]);
    expect(confStaticTitle(同名, true)).toBe("X — 会議 1 件 | kamiyobi");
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

  test("次の締切を採否通知で言わない（`c-page` 25 頁の実測の再現）", () => {
    /* 実測 2026-12-22（固定時計ビルド）: 索引の先頭が採否通知・査読結果公開・
     * 反論期間開始である 25 頁の `og:description` が「次の締切は 採否通知 …」と
     * 共有していた。その日に出稿で出す物は無いので、締切として案内するのは誤り。 */
    const 通知が先: ConfEntry = {
      ...e,
      d: [
        { k: "採否通知", u: "2026-08-09", o: 1 },
        { k: "論文締切", u: "2026-12-09" },
      ],
    };
    expect(confStaticDescription(通知が先, 733)).toContain("次の締切は 論文締切 2026年12月9日。");
    expect(confStaticDescription(通知が先, 733)).not.toContain("次の締切は 採否通知");
  });

  test("提出締切の無い頁は予定として言い、締切は無いと告げる", () => {
    const 予定のみ: ConfEntry = {
      ...e,
      d: [
        { k: "査読結果公開", u: "2026-09-01", o: 1 },
        { k: "反論期間開始", u: "2026-09-20", o: 1 },
      ],
    };
    expect(confStaticDescription(予定のみ, 733)).toContain(
      "今日以降に提出締切はありません（次の予定は 査読結果公開 2026年9月1日）。",
    );
  });
});

describe("toConfStaticHtml（fetch ゼロの 1 枚）", () => {
  /* 会期を「これから」と「過去」に割る基準の日付（ビルドの時計相当）。 */
  const 今日 = "2026-12-18";
  const html = toConfStaticHtml(e, 733, 今日, "https://kamiyobi.example/");

  /** 頁に並んだ主題の札（`<span class="tag">`）を並んだ順に返す。 */
  function 札(頁: string): string[] {
    return [...頁.matchAll(/<span class="tag">([^<]*)<\/span>/g)].map((m) => m[1]);
  }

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

  test("頁の末尾が生成時刻を言う – 何時の写しかを言わなかった 767 頁の再現", () => {
    /* 実測 2026-12-28（固定時計ビルド `--now 2026-08-09T00:00:00Z`）: `upcoming.html`・
     * `guide.html`・`index.html` は生成時刻を掲げるのに、`c-page/<key>.html` は
     * 767 頁すべて生成時刻を一言も書いていなかった。「近い締切 N 件」も
     * 「これからの会期／過去の会期」の分け方もビルドの時刻で決まる値なので、
     * 何時に作られた頁かを読者が確かめられず、いつ開いても「今」の値に見える。 */
    const 時計 = "2026-08-09T00:00:00Z（JST では 2026-08-09(日) 09:00）";
    const 頁 = toConfStaticHtml(e, 733, 今日, "", 時計);
    expect(頁).toContain(`<p class="hint">収録 733 会議の 1 件。この頁の生成時刻は ${時計}。`);
    expect(頁).toContain("「これからの会期」と「過去の会期」もこの時刻で割っています。");
    /* 時計を渡さない呼び出しでは時刻を断定しない（無いものを掲げない）。 */
    expect(toConfStaticHtml(e, 733, 今日, "")).not.toContain("この頁の生成時刻は");
  });

  test("推定の日は「推定」と添える – 頁だけ確定した締切として並べない（38 頁の実測の再現）", () => {
    /* 実測 2026-12-22（固定時計ビルド）: 同じ日を `deadlines.ics` は SUMMARY の
     * 「（推定）」、`upcoming.md` は「推定」列、`today.html`・`feed.json` は `e` で
     * 推定と書いていたのに、`c-page` の 38 頁 58 行は札も但し書きも無く、
     * `og:description` は提出の締切そのものとして掲げていた。 */
    const 推定を混ぜた: ConfEntry = {
      ...e,
      d: [
        { k: "概要締切", u: "2026-12-02", m: 1 },
        { k: "論文締切", u: "2026-12-09" },
      ],
    };
    expect(confStaticDescription(推定を混ぜた, 733)).toContain(
      "次の締切は 概要締切 2026年12月2日（推定）。",
    );
    const 頁 = toConfStaticHtml(推定を混ぜた, 733, 今日, "");
    expect(頁).toContain(`概要締切 2026年12月2日<span class="mk">推定</span>`);
    /* 札の意味を、頁の中で完結して書く（`upcoming.md` の列の説明と同じ事）。 */
    expect(頁).toContain("「推定」と書いた日は前年までの実績から機械的に置いた未確認の値");
    /* 提出締切の無い頁が推定を指している時は、同じ事を括弧の中で続ける。 */
    const 予定のみの推定: ConfEntry = {
      ...e,
      d: [{ k: "査読結果公開", u: "2026-09-01", o: 1, m: 1 }],
    };
    expect(confStaticDescription(予定のみの推定, 733)).toContain(
      "（次の予定は 査読結果公開 2026年9月1日 – 推定）。",
    );
    /* 推定を 1 つも含まない頁（`html` そのもの）は何も足さない。 */
    expect(html).not.toContain("推定");
  });

  test("日付のみの締切は「時刻未確認」の札 – 頁だけ札の無い 208 行の実測の再現", () => {
    /* 実測 2026-12-27（固定時計ビルド --now 2026-08-09T00:00:00Z）: 画面・
     * `upcoming.md`・MCP は同じ日を「時刻未確認」の札で出し、`feed.json` と
     * `today.html` も同じ日に `z` を載せていたのに、索引 `d` をそのまま掲げる
     * `c-page` だけが札も但し書きも無く、171 頁 208 行が確定の締切として並び、
     * 163 頁の `og:description` は「次の締切は …」とそのまま共有していた。 */
    const 語 = String(Recommender.timeUnconfirmedLabelJa());
    const 日付のみを混ぜた: ConfEntry = {
      ...e,
      d: [
        { k: "概要締切", u: "2026-12-02", z: 1 },
        { k: "論文締切", u: "2026-12-09" },
      ],
    };
    expect(confStaticDescription(日付のみを混ぜた, 733)).toContain(
      `次の締切は 概要締切 2026年12月2日（${語}）。`,
    );
    const 頁 = toConfStaticHtml(日付のみを混ぜた, 733, 今日, "");
    expect(頁).toContain(`概要締切 2026年12月2日<span class="mk">${語}</span>`);
    /* 推定を含まない頁にも、この札の意味だけを頁の中で完結して書く。 */
    expect(頁).toContain(`「${語}」と書いた日は、その日であることだけを確認できて`);
    expect(頁).not.toContain("「推定」と書いた日は");
    /* 提出締切の無い頁が日付のみを指している時は、推定と同じ言い回しで続ける。 */
    const 予定のみの日付のみ: ConfEntry = {
      ...e,
      d: [{ k: "採否通知", u: "2026-09-01", o: 1, z: 1 }],
    };
    expect(confStaticDescription(予定のみの日付のみ, 733)).toContain(
      `（次の予定は 採否通知 2026年9月1日 – ${語}）。`,
    );
    /* 日付のみを含まない頁（`html` そのもの）は何も足さない。 */
    expect(html).not.toContain(語);
  });

  test("締切でない日が混じる塊は「近い締切 N 件」と数えず、行は減らさない", () => {
    /* 同じ頁の `og:description` が締切でない日を「次の締切」と言った実測（2026-12-22）と
     * 同じ組。塊の名前だけ直し、行はそのまますぐ下に出す（黙って減らさない）。 */
    const 混在: ConfEntry = {
      ...e,
      d: [
        { k: "採否通知", u: "2026-08-09", o: 1 },
        { k: "概要締切", u: "2026-12-02" },
        { k: "論文締切", u: "2026-12-09" },
      ],
    };
    const 頁 = toConfStaticHtml(混在, 733, 今日, "");
    expect(頁).toContain("<h2>これからの日程 3 件</h2>");
    expect(頁).not.toContain("近い締切 3 件");
    expect(頁).toContain("採否通知 2026年8月9日");
    expect(頁.match(/<li>/g)?.length).toBe(3 + 2 /* 会期 2 件 */);
  });

  test("公式リンクは nofollow（外部計測に渡さない）", () => {
    expect(html).toContain('href="https://www.usenix.org/conference/osdi26" rel="nofollow"');
  });

  test("HTML 特殊文字は整える", () => {
    const odd: ConfEntry = { ...e, n: "A & B <c>" };
    expect(toConfStaticHtml(odd, 1, 今日, "")).toContain('<p class="sub">A &amp; B &lt;c&gt;</p>');
  });

  test("主題の札は画面・AI と同じ日本語（`c-page` 246 頁 391 個の実測の再現）", () => {
    /* 実測 2026-12-27（固定時計ビルド --now 2026-08-09T00:00:00Z）: 静的頁は索引の
     * `t` を素で並べ、246 頁 391 個の札が `machine-learning`・`niche` のような
     * 上流の原表記のままだった。画面の詳細（`app.ts` の `Recommender.topicTagsJa`）
     * と MCP の `venue_info` は同じタグを「機械学習」「穴場」に起こしており、
     * 頁だけ人間に読めない語を並べていた。上から 1 語残らず日本語に寄る。 */
    const 頁 = toConfStaticHtml(
      {
        ...e,
        t: ["machine-learning", "computer vision", "niche", "Systems"],
      },
      733,
      今日,
      "",
    );
    expect(札(頁)).toEqual(["機械学習", "コンピュータビジョン", "穴場", "システム"]);
    expect(頁).not.toContain("machine-learning");
    expect(頁).not.toContain("niche");
    /* 索引（機械が引く原表記）は直しのまま – 検索語 `tags` は `data.json` と同じ。 */
    expect(e.t).toEqual(["Systems"]);
  });

  test("構造タグは主題として出さず、國內は画面と同じ「国内」の札にする（79 頁 81 個の実測）", () => {
    /* 同じビルドで `journal` 23・`domestic-jp` 56・`sensys` 1・`virtual-execution` 1 の
     * 81 個がそのまま並んでいた。内 4 種は `TAG_HIDDEN_FROM_UI`（構造のタグ）で、
     * 画面も MCP も主題の札として出さない。國內だけは情報が落ちると困るので、
     * 画面・MCP と同じ語（`Recommender.domesticTagLabelJa` = 「国内」）を先に立てる。 */
    const 頁 = toConfStaticHtml(
      { ...e, t: ["journal", "domestic-jp", "sensys", "virtual-execution", "robotics"] },
      733,
      今日,
      "",
    );
    expect(札(頁)).toEqual(["国内", "ロボティクス"]);
    for (const 構造 of ["journal", "domestic-jp", "sensys", "virtual-execution"]) {
      expect(頁).not.toContain(構造);
    }
    /* 國內で無い頁（上の `html`）は何も足さない。 */
    expect(札(html)).toEqual(["システム"]);
  });

  test("略称と同じ正式名は載せない（`c-page` 全 763 頁が二度掲げた不具合の再現）", () => {
    /* 実測 2026-12-20（固定時計ビルド）: 索引の `n` が `title` を載せていた為、
     * 全 763 頁が h1 と `<p class="sub">` に同じ文字列を並べていた。 */
    const same: ConfEntry = { ...e, n: e.a };
    expect(toConfStaticHtml(same, 1, 今日, "")).not.toContain('<p class="sub">');
    /* 正式名が略称と違う時は、従来通り h1 の下に出す。 */
    expect(html).toContain(
      '<p class="sub">USENIX Symposium on Operating Systems Design and Implementation</p>',
    );
  });
});

/* 先の会期を「過去の会期」に載せていた回（2026-12-18 実測 – 固定時計のビルドで
 * 763 頁のうち 569 頁・627 行が、まだ開かれていない会期を過去として掲げていた）。 */
describe("toConfStaticHtml の会期（これからと過去を割る）", () => {
  const 今日 = "2026-12-18";
  const future: ConfEntry = {
    ...e,
    e: [
      { y: 2024, p: "Santa Clara, CA, USA", s: "2024-05-08", x: "2024-05-10", v: 1 },
      { y: 2025, p: "Boston, MA, USA", s: "2025-07-14", x: "2025-07-16", v: 1 },
      { y: 2027, p: "Tokyo, Japan", s: "2027-07-12", x: "2027-07-14", v: 1 },
    ],
  };
  const html = toConfStaticHtml(future, 733, 今日, "");

  /** `<h2>名前</h2>` から次の `<h2>` までの塊を返す（塊が無ければ null）。 */
  function 塊(name: string): string | null {
    const tag = `<h2>${name}</h2>`;
    const at = html.indexOf(tag);
    if (at < 0) return null;
    const rest = html.slice(at + tag.length);
    const next = rest.search(/<h2\b|<footer/);
    return next < 0 ? rest : rest.slice(0, next);
  }

  test("まだ開かれていない会期は「これからの会期」に掲げる", () => {
    expect(html).toContain("<h2>これからの会期</h2>");
    expect(塊("これからの会期")).toContain("2027年7月12日〜2027年7月14日");
    /* 開催地は画面・`upcoming.md`・ICS と同じ正本（国名だけ日本語に寄せる）。 */
    expect(塊("これからの会期")).toContain("Tokyo, 日本");
  });

  test("開催地は画面・upcoming.md・ICS と同じ正本に寄せる（c-page 2,550 版の実測の再現）", () => {
    /* 実測 2026-12-26（固定時計ビルド --now 2026-08-09T00:00:00Z）: 静的頁は索引の
     * `p` を素で並べ、2,593 版のうち 2,550 版（589 頁）が原表記のままだった。
     * 同じ版を `upcoming.md`・画面・`deadlines.ics` は `Recommender.placeJa` +
     * 県名の補い（SPEC §4.2 の「語は upcoming.md の開催地欄と同じ正本を呼ぶ」）で
     * 出すので、`edbt` は頁が「Lille, France」、一覧が「Lille, フランス」と
     * 食い違った。`Virtual`・`TBD` も同じ入口で「オンライン」「未定」に寄る。 */
    const 生: ConfEntry = {
      ...e,
      e: [
        { y: 2027, p: "Lille, France", s: "2027-04-06", x: "2027-04-09" },
        { y: 2028, p: "Virtual", s: "2028-04-06", x: "2028-04-09" },
        { y: 2029, p: "Philadelphia, Pennsylvania", s: "2029-04-06", x: "2029-04-09" },
      ],
    };
    const 頁 = 会期の塊(toConfStaticHtml(生, 9, 今日, ""));
    expect(頁).toContain("Lille, フランス　2027年4月6日〜2027年4月9日</span>");
    expect(頁).toContain("オンライン　2028年4月6日〜2028年4月9日</span>");
    expect(頁).toContain("Philadelphia, ペンシルベニア州　2029年4月6日〜2029年4月9日</span>");
    expect(頁).not.toContain("France");
  });

  test("月のみ判明は月まで、日付未確認は添える（`c-page` 11 行の実測の再現）", () => {
    /* 実測 2026-12-26（固定時計ビルド --now 2026-08-09T00:00:00Z）: 索引の `e` が
     * 確かさを持てなかった為、静的頁は月のみ判明 10 版を確定した期間として並べていた。
     * `ieice-sita` は公式 `December 2026` が「2026年12月1日〜2026年12月31日」、
     * `dasfaa` は画面・CSV・MCP の「日付未確認」の無い「2027年5月27日〜2027年5月30日」。
     * 同じ版を一覧・CSV・MCP が出る式（`Recommender.eventCellJa`）は
     * 「2026-12（月のみ判明）」「2027-05-27(木) 〜 2027-05-30(日)（日付未確認）」。 */
    const 確かさ: ConfEntry = {
      ...e,
      e: [
        { y: 2026, p: "Online", s: "2026-12-01", x: "2026-12-31", v: 1, q: "month" },
        { y: 2027, p: "Seoul, South Korea", s: "2027-05-27", x: "2027-05-30", q: "unverified" },
        { y: 2028, p: "Kyoto, Japan", s: "2028-05-27", x: "2028-05-30", v: 1 },
      ],
    };
    const 頁 = toConfStaticHtml(確かさ, 9, 今日, "");
    expect(頁).toContain("2026年12月（月のみ判明）");
    expect(頁).not.toContain("2026年12月1日");
    expect(頁).not.toContain("2026年12月31日");
    expect(頁).toContain("2027年5月27日〜2027年5月30日（日付未確認）");
    /* 確かさが決まっている版は今まで通り。 */
    expect(頁).toContain("2028年5月27日〜2028年5月30日</span>");
  });

  test("分割会期は区間ごとに並べる（`c-page` 3 版の実測の再現）", () => {
    /* 実測 2026-12-26（固定時計ビルド --now 2026-08-09T00:00:00Z）: 索引が最後の
     * 区間しか持たなかった為、静的頁は公式 "May 31 and June 2-4, 2026"（sigmod）を
     * 「2026年6月2日〜2026年6月4日」、ecir はオンライン日の 2023年3月31日を落とし、
     * probml の週次 6 回を「2021年2月17日」1 日として並べていた。画面・MCP の文が
     * 出る式（`Recommender.eventCellJa`）は各区間を ` / ` で結び、回に付いた表記を
     * （　）で添える。 */
    const 飛ぶ会期: ConfEntry = {
      ...e,
      e: [
        {
          y: 2023,
          p: "Dublin, Ireland / Online",
          s: "2023-03-31",
          x: "2023-04-05",
          g: [
            { s: "2023-03-31", x: "2023-03-31", l: "オンライン" },
            { s: "2023-04-03", x: "2023-04-05", l: "現地開催" },
          ],
        },
        {
          y: 2026,
          p: "Bangalore, India",
          s: "2026-05-31",
          x: "2026-06-04",
          g: [
            { s: "2026-05-31", x: "2026-05-31" },
            { s: "2026-06-02", x: "2026-06-04" },
          ],
        },
      ],
    };
    const 頁 = toConfStaticHtml(飛ぶ会期, 9, 今日, "");
    expect(頁).toContain("2026年5月31日 / 2026年6月2日〜2026年6月4日</span>");
    expect(頁).toContain("2023年3月31日（オンライン） / 2023年4月3日〜2023年4月5日（現地開催）");
    /* 区間外の日を連続開催だったかのように掲げない。 */
    expect(頁).not.toContain("2026年5月31日〜2026年6月4日");
  });

  test("過去の会期に先の日程を混ぜない", () => {
    const 過去 = 塊("過去の会期");
    expect(過去).not.toBeNull();
    expect(過去).toContain("2025年7月14日〜2025年7月16日");
    expect(過去).not.toContain("2027年");
  });

  test("これからの会期が無い頁は過去の会期だけを掲げる", () => {
    const past = toConfStaticHtml(
      { ...e, e: [{ y: 2025, s: "2025-07-14", x: "2025-07-16" }] },
      9,
      今日,
      "",
    );
    expect(past).not.toContain("これからの会期");
    expect(past).toContain("<h2>過去の会期</h2>");
  });

  test("会期の記録が全く無い頁は過去とも未来とも言わない", () => {
    const none = toConfStaticHtml({ ...e, e: [] }, 9, 今日, "");
    expect(none).toContain("<h2>会期</h2>");
    expect(none).toContain("会期の記録はありません。");
    expect(none).not.toContain("過去の会期");
  });

  test("割る基準の日付が無ければ過去の物として押し込まない", () => {
    const unknown = toConfStaticHtml(future, 9, "", "");
    expect(unknown).toContain("<h2>会期</h2>");
    expect(unknown).not.toContain("過去の会期");
    expect(unknown).toContain("2027年7月12日〜2027年7月14日");
  });

  test("1 日だけの会期は同じ日を 2 度並べない（`c-page` 106 頁 129 行の実測の再現）", () => {
    /* 実測 2026-12-24（固定時計ビルド --now 2026-08-09T00:00:00Z）: 索引の `e` が
     * `s` と `x` に同じ日を持つ 131 版のうち、静的頁に載る 106 頁 129 行が
     * `accml` の「2027年1月19日〜2027年1月19日」のように同じ日を期間として並べていた。
     * 同じ並びを `guide.html`（`src/guide-page.ts`）・`feed.json`（`src/feed.ts`）・
     * 画面（`Recommender.meetingRangeJa`）は 1 日分として出すので、頁同士が食い違う。 */
    const 一日だけ: ConfEntry = {
      ...e,
      e: [
        { y: 2027, p: "Glasgow, UK", s: "2027-01-19", x: "2027-01-19", v: 1 },
        { y: 2028, p: "Leeds, UK", s: "2028-01-17", x: "2028-01-19", v: 1 },
        { y: 2029, p: "Bath, UK", s: "2029-01-15" },
      ],
    };
    const 頁 = 会期の塊(toConfStaticHtml(一日だけ, 9, 今日, ""));
    expect(頁).toContain("Glasgow, イギリス　🛂 ビザなし　2027年1月19日</span>");
    expect(頁).not.toContain("2027年1月19日〜");
    /* 終了日が違う版は今まで通り期間で出す。 */
    expect(頁).toContain("Leeds, イギリス　🛂 ビザなし　2028年1月17日〜2028年1月19日</span>");
    /* 終了日が無い版も 1 日分（末尾に区切りを残さない）。 */
    expect(頁).toContain("Bath, イギリス　2029年1月15日</span>");
  });
});

/** 会期の塊だけを見やすく返す（`<span class="p">` の中身に行の全部が載る）。 */
function 会期の塊(html: string): string {
  const at = html.indexOf("<h2>これからの会期</h2>");
  expect(at).toBeGreaterThan(-1);
  return html.slice(at, html.indexOf("</ul>", at));
}
