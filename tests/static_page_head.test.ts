import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { toUpcomingHtml } from "../src/build.ts";
import { site } from "./built_golden_shared.ts";
import { publicClockGuard, REPO_ROOT } from "./helpers.ts";

/* public/ は検証用の固定時計で建てる（別の時計の物を読むと窓がずれて分からない失敗に成る）。 */
publicClockGuard();

function page(name: string): string {
  return readFileSync(join(site, name), "utf8");
}

function headOf(src: string): string {
  const at = src.indexOf("</head>");
  expect(at, "head の終端が見当たらない").toBeGreaterThan(-1);
  return src.slice(0, at);
}

/** head に並ぶ `meta`・`link` の名前（`name` / `property` / `rel`）を一覧にする。 */
function headNames(head: string): string[] {
  const out: string[] = [];
  for (const m of head.matchAll(/<(?:meta|link)\b([^>]*)>/g)) {
    const attrs = m[1];
    for (const key of ["property", "name", "rel", "http-equiv"]) {
      const v = new RegExp(`${key}="([^"]*)"`).exec(attrs);
      if (v) out.push(v[1]);
    }
  }
  return out;
}

function contentOf(head: string, selector: string): string {
  const m = new RegExp(
    `<meta[^>]+(?:name|property|http-equiv)="${selector}"[^>]+content="([^"]*)"`,
  ).exec(head);
  return m ? m[1] : "";
}

/** ビルド後の表の列の名前（説明が実語を使っているかの突き合わせに使う）。 */
function columnsOf(name: string): string[] {
  const head = page(name).match(/<thead>[\s\S]*?<\/thead>/)?.[0] ?? "";
  return [...head.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) =>
    m[1].replace(/<[^>]*>/g, "").trim(),
  );
}

const REQUIRED_JA = [
  "description",
  "og:type",
  "og:site_name",
  "og:locale",
  "og:title",
  "og:description",
  "og:url",
  "twitter:card",
  "canonical",
  "icon",
  "theme-color",
  "Content-Security-Policy",
];

/* JavaScript なしの面（upcoming.html）は、表の前に 2 つの h2 を置く（但し書きの題と、表の題）。
 * 2026-10-23 実測: 見出しは h1 だけで、1,122 行の表に読み上げで飛ぶ手が無かった。 */
it("upcoming.html は、表の題を表の外の見出しとして持つ", () => {
  const html = page("upcoming.html");
  const 見出し = [...html.matchAll(/<h([12])\b[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => ({
    level: Number(m[1]),
    text: m[2].replace(/<[^>]+>/g, "").trim(),
  }));
  expect(見出し[0], "先頭が見出しでない").toMatchObject({ level: 1 });
  expect(
    見出し.filter((h) => h.level === 2).map((h) => h.text),
    "表の題と但し書きの題が無い（または h2 でない）",
  ).toEqual(
    expect.arrayContaining([
      expect.stringContaining("列の意味と但し書き"),
      expect.stringContaining("の一覧"),
    ]),
  );
  /* 表の題は `<table>` の中に置かない（不正な HTML になる）。 */
  const 表の題 = html.indexOf('class="only-sr"');
  const 表 = html.indexOf("<table");
  expect(表の題, "表の題が無い").toBeGreaterThan(-1);
  expect(表の題, "表の題が表の後ろにある").toBeLessThan(表);
});

describe("静的な一覧の入口情報（第 286 回）", () => {
  it("画面と同じ項目が、静的な一覧にも並んでいる", () => {
    const index = headNames(headOf(page("index.html")));
    const statics = headNames(headOf(page("upcoming.html")));
    /* 項目の集合を静的な側から見る（画面側に無い物が増えても構わないので、逆向きは
     * 要求しない – 静的な側は JavaScript を読まないため、不要な項目が有ってよい）。 */
    const missing = REQUIRED_JA.filter((n) => !statics.includes(n));
    expect(missing, `静的な一覧に無い項目: ${missing.join("・")}`).toEqual([]);
    // 画面だけが持っている物を列挙して、意図しない退化をここで気づけるようにする。
    const absent = [...new Set(index)].filter((n) => !statics.includes(n));
    expect(absent, `静的な一覧に無い画面の項目: ${absent.join("・")}`).toEqual([]);
  });

  it("説明は空でなく、日本語で、表の実語を使っている", () => {
    const up = page("upcoming.html");
    const head = headOf(up);
    const description = contentOf(head, "description");
    expect(
      description.length,
      "説明が空（検索結果とチャットのプレビューが白くなる）",
    ).toBeGreaterThan(40);
    expect(description, "説明に日本語が混じっていない").toMatch(/[ぁ-んァ-ヶ]/);
    expect(description.length, "説明が長すぎてプレビューで切れる").toBeLessThanOrEqual(200);
    // 説明文が表の実語（列の名前）を使う – 手写しでズレた説明を書かないため。
    const columns = columnsOf("upcoming.html").filter((c) => c.length >= 2);
    expect(columns.length, "列の名前が読めない（空振り防止）").toBeGreaterThan(3);
    const used = columns.filter((c) => description.includes(c));
    expect(
      used.length,
      `説明が列の名前を 1 つも参照していない: ${description}`,
    ).toBeGreaterThanOrEqual(3);
    // og の説明と同じ物を書く（2 か所で別の事を言わない）。
    expect(contentOf(head, "og:description"), "og の説明が画面の説明と違う").toBe(description);
    expect(contentOf(head, "og:title"), "og の見出しが title と違う").toBe(
      /<title[^>]*>([\s\S]*?)<\/title>/.exec(up)?.[1].trim() ?? "",
    );
    // 生成のたびに変わる絶対時刻を head に焼き込まない（古くて噓の説明になる）。
    expect(description, "説明に生成時刻の絶対値が焼かれている").not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("自分の場所（og:url と canonical）が、画面と同じ基準から組み立っている", () => {
    const config = readFileSync("config.yaml", "utf8");
    const base = /site:\n[\s\S]*?\n\s*base_url:\s*(\S+)/.exec(config)?.[1] ?? "";
    expect(base, "config.yaml の site.base_url が読めない").not.toBe("");
    const head = headOf(page("upcoming.html"));
    expect(contentOf(head, "og:url"), "og:url が base_url からの組み立てになっていない").toBe(
      `${base}/upcoming.html`,
    );
    const canonical =
      /<link rel="canonical" href="([^"]+)"/.exec(headOf(page("upcoming.html")))?.[1] ?? "";
    expect(canonical, "canonical が og:url と違う場所を指している").toBe(contentOf(head, "og:url"));
    // 画面の場所（base_url その物）とは違う場所を指す（同じだと複製として扱われる）。
    const indexCanonical =
      /<link rel="canonical" href="([^"]+)"/.exec(headOf(page("index.html")))?.[1] ?? "";
    expect(indexCanonical, "画面の canonical が読めない").not.toBe("");
    expect(canonical, "静的な一覧が画面と同じ場所を自分の場所として名乗っている").not.toBe(
      indexCanonical,
    );
  });

  it("JavaScript を読まない頁に見合う締め方になっている", () => {
    const up = page("upcoming.html");
    const csp = contentOf(headOf(up), "Content-Security-Policy");
    expect(csp, "静的な一覧に CSP がない（画面にはある）").not.toBe("");
    expect(csp, "スクリプトを読まない頁なのに script を開いている").toMatch(/script-src\s+'none'/);
    /* 声明が実態と矛盾していないこと。ページに `script` が 1 本も無い事を、ここでも見る
     * （埋め込む様式は `style-src 'unsafe-inline'` で生かす – 画面と同じ様式を運んでいる）。 */
    expect(up.match(/<script\b/g) || [], "静的な一覧にスクリプトが混ざった").toHaveLength(0);
    expect(csp, "埋め込む様式が死んでいる（表が素の見た目になる）").toMatch(
      /style-src\s+'unsafe-inline'/,
    );
    expect(csp, "base の取り方が決まっていない").toMatch(/base-uri\s+'none'/);
  });

  it("tab とスマホの縁の色が、画面とずれていない", () => {
    /* 色を 2 か所に書くと片方だけ変わる。静的な一覧は画面の様式をそのまま運んでいるので、
     * theme-color の 2 値も画面（`site/template.html`）と一致するはず。 */
    const template = readFileSync("site/template.html", "utf8");
    const up = headOf(page("upcoming.html"));
    const values = (src: string): string[] =>
      [...src.matchAll(/<meta name="theme-color"[^>]*content="([^"]+)"/g)].map((m) => m[1]);
    const fromTemplate = values(template);
    const fromStatic = values(up);
    expect(fromTemplate.length, "画面に theme-color が 2 つない（空振り防止）").toBe(2);
    expect(fromStatic, "静的な一覧に theme-color が 2 つない").toEqual(fromTemplate);
    // アイコンの実体（リンク切れだと tab が無地になる）。
    expect(existsSync(join(site, "icon.svg")), "icon.svg が成果物にない").toBe(true);
    expect(up, "アイコンへのリンクが成果物にない").toContain('href="icon.svg"');
  });

  it("利用者に出る文に、日本語でない語（支那語）を混ぜない", () => {
    /* `upcoming.md` / `upcoming.html` の末尾が「静的な**スナップショット**です」と書いていた
     *（2026-10-06 実測）。`スナップショット` は支那語で、日本語では「写し」「スナップショット」 –
     * 読む人はそこで止まる。`llms.txt` の `place-aliases.js` の説明にも `ファイル`（同じく支那語）が
     * 在つた。利用者に出る文からはこの二語を除く（内部の注は別 – この検べは生成物だけを見る）。*/
    for (const [名, 文] of [
      ["upcoming.md", readFileSync(join(site, "upcoming.md"), "utf8")],
      ["upcoming.html", readFileSync(join(site, "upcoming.html"), "utf8")],
      ["llms.txt", readFileSync(join(site, "llms.txt"), "utf8")],
    ] as Array<[string, string]>) {
      for (const 語 of ["快照", "檔案"]) {
        expect(文, `${名} に日本語で無い語が殘つて居る: ${語}`).not.toContain(語);
      }
    }
    /* 直した文が実際にある事（空振り防止）。 */
    expect(readFileSync(join(site, "upcoming.md"), "utf8")).toContain("静的な写し");
  });

  it("狭い画面のために、表へ飛ぶ道がある（第 725 回）", () => {
    /* 電話では冒頭の説明（列の意味と但し書き）が 1 画面近くを占めるので、表へ一 tapped で
     * 飛べる道を置いた。**飛び先が実際にある事**まで見る（href だけ書いて id が無い、を防ぐ）。 */
    const up = readFileSync(join(site, "upcoming.html"), "utf8");
    expect(up, "表へ飛ぶ道がない").toContain('class="skip-to-table"');
    expect(up, "飛び先の名が違う").toContain('href="#upcoming-table"');
    expect(up, "飛び先（表の id）がない").toContain('id="upcoming-table"');
    /* 説明は消して居ない（列の意味は表を読むのに要る）。 */
    expect(up, "説明を消した").toContain("列の意味");
  });

  it("同じ場所への行き先もリンクにする（生のマークダウンを頁に出さない）", () => {
    /* 絕対 URL だけをリンクに直していた為、`[絞り込みの効く一覧（\`index.html\`）](index.html)`
     * と `[締切の一覧に戻る](index.html)` の二つが**生のマークダウンの侭** upcoming.html の
     * 冒頭と末尾に出ていた（2026-10-06 実測 – 読者は括弧の並びを読まされ、行き先も押せなかつた）。*/
    const markdown =
      "# 直近 180 日の締切と開催\n\n> 同じ式を出す [絞り込みの効く一覧（`index.html`）](index.html) が早い。\n\n| 日付 |\n| --- |\n| 2026-09-01 |\n";
    const html = toUpcomingHtml(markdown, "<style>body{}</style>");
    expect(html, "相対の行き先がリンクになって居ない").toContain('<a href="index.html"');
    expect(html, "生のマークダウンが残つている").not.toContain("](index.html)");
    /* 危險な筋（`javascript:`）は素の侭にする（リンクにしない）。 */
    const bad = toUpcomingHtml("> [押す](javascript:alert(1)) と出る", "<style>body{}</style>");
    expect(bad, "javascript: をリンクにした").not.toContain('href="javascript:');
    /* 絕対 URL は今まで通りリンクにする（この回で緩めた門が效き過ぎて居ない事）。 */
    const absolute = toUpcomingHtml(
      "> [公式](https://example.test/a) を見る",
      "<style>body{}</style>",
    );
    expect(absolute, "絕対 URL がリンクになって居ない").toContain(
      '<a href="https://example.test/a" rel="noopener">公式</a>',
    );
  });

  /* 上の合成で変換の動きを見る。これは**配つてある物** – 合成の表に無い形（長い会議名・
   * URL の中の括弧・「|」を含む語）が実際の行にはある。変換が踓れて居ないかを本物で見る。 */
  it("upcoming.html は upcoming.md と同じ行を持っている（配つてある物）", () => {
    const md = join(REPO_ROOT, "public", "upcoming.md");
    const html = join(REPO_ROOT, "public", "upcoming.html");
    expect(
      existsSync(md) && existsSync(html),
      "検証に必要な生成物がありません。オフラインビルドを実行してください",
    ).toBe(true);
    const 行 = readFileSync(md, "utf8")
      .split("\n")
      .filter((l) => l.startsWith("|"))
      .slice(2); // 見出しと區切り線を外す
    const 頁 = readFileSync(html, "utf8");
    const tr = [...頁.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1]).slice(1);
    expect(行.length, "md の行が読めない（この検查が空振り）").toBeGreaterThan(1000);
    expect(tr.length, `md の ${行.length} 行に対して html が ${tr.length} 行しか無い`).toBe(
      行.length,
    );
    /* 会議名が両方で同数（変換で落として居ない）ので、行ごとに「<a …>名前</a>」があるかを見る。 */
    let 落ちた = 0;
    for (const l of 行) {
      /* 会議名は `[` や `]` を**含む**ことがある（実測: 「CODS 2026 [14th ACM IKDD …] 2026」）
       * ので、名前は「最初の ] 」では無く**URL の前の ]**で切る（greedy）。 */
      const m = /^\|.*?\[([\s\S]*)\]\((\S+)\)/.exec(l);
      if (!m) continue;
      const 名 = m[1].replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      if (!頁.includes(`>${名}</a>`)) 落ちた += 1;
    }
    expect(落ちた, `md にある會議名が html に出て居らないものが ${落ちた} 行ある`).toBe(0);
  });

  it("所在を渡さない組み立てでも、ページは壊れない（呼び出しの既定）", () => {
    /* `toUpcomingHtml` は所在（base_url）を渡さない呼び出し方も許す。そのときは
     * 「自分の場所」を書かないだけで、表と説明はそのまま出る（ビルドの組み立てが変わっても
     * ページが真っ白にならない事をここで止める）。 */
    const markdown =
      "# 直近 180 日の締切と開催\n\n| 日付 | 残り | 会議 |\n| --- | --- | --- |\n| 2026-09-01 | 23 日後 | 例会 |\n";
    const bare = toUpcomingHtml(markdown, "<style>body{}</style>");
    expect(bare).toContain("<!doctype html>");
    expect(bare).toContain("直近 180 日の締切と開催を一覧にしたページです");
    expect(bare).toContain("<th");
    expect(bare).not.toContain('rel="canonical"');
    const withBase = toUpcomingHtml(
      markdown,
      "<style>body{}</style>",
      "https://example.test/kamiyobi",
    );
    expect(withBase).toContain(
      '<link rel="canonical" href="https://example.test/kamiyobi/upcoming.html">',
    );
    // 説明文は同じ（所在の有無で中身が揺れない）。
    const desc = (src: string): string =>
      /<meta name="description" content="([^"]*)"/.exec(src)?.[1] ?? "";
    expect(desc(withBase), "所在の有無で説明が変わった").toBe(desc(bare));
  });
});

/* 人の開く頁はどれも自前のアイコンを持つ。無い頁はブラウザのタブとブックマークに
 * 絵が出ず、`/favicon.ico` を試しに行って 404 を受ける（実測 2026-12-28: 公開面の
 * 773 頁のうち `index.html`・`upcoming.html`・`today.html`・`404.html` の 4 頁だけが
 * 持っていて、`guide.html`・`conf.html`・`c-page/` の 769 頁が空白だった）。*/
it("public に並ぶ HTML は全て、自前のアイコンへの link を持つ", () => {
  const pub = join(REPO_ROOT, "public");
  const html: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith(".html")) html.push(p);
    }
  };
  walk(pub);
  expect(
    html.length,
    "public/ に HTML が見当たらない（先に固定時計で build する）",
  ).toBeGreaterThan(100);
  const 欠け: string[] = [];
  for (const file of html) {
    const shown = relative(pub, file);
    const head = headOf(readFileSync(file, "utf8"));
    let href = "";
    for (const m of head.matchAll(/<link\b([^>]*)>/g)) {
      const rel = /\brel="([^"]*)"/.exec(m[1])?.[1] ?? "";
      if (rel.split(/\s+/).includes("icon")) href = /\bhref="([^"]*)"/.exec(m[1])?.[1] ?? "";
    }
    if (!href) {
      欠け.push(`${shown}（icon への link が無い）`);
      continue;
    }
    /* `404.html` はどの階層の代理応答でも引けるよう絶対 URL で持つ。
     * それ以外は相対なので、その頁の階層から本当に辿れるところまで見る。 */
    if (/^https?:\/\//.test(href)) {
      if (!href.endsWith("/icon.svg"))
        欠け.push(`${shown}（絶対 URL が icon.svg を指さない: ${href}）`);
    } else if (!existsSync(resolve(dirname(file), href))) {
      欠け.push(`${shown}（${href} が辿れない）`);
    }
  }
  expect(欠け, `アイコンの出ない頁 ${欠け.length} 件`).toEqual([]);
});

/* タブ・ブックマーク・検索結果・共有カードに並ぶ `<title>` は、頁ごとに違わないと
 * 何の頁か区別できない。実測 2026-12-29 固定時計ビルド: `c-page` の 4 頁が
 * `FSE — 会議 1 件 | kamiyobi` / `SEC — 会議 1 件 | kamiyobi` の 2 組でバイト一致
 * （別会議なのに）。略称の重複は title の正式名で分ける決まりを、公開物全体で見る。 */
it("public に並ぶ HTML は全て、<title> が頁ごとに違う", () => {
  const pub = join(REPO_ROOT, "public");
  const html: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith(".html")) html.push(p);
    }
  };
  walk(pub);
  expect(
    html.length,
    "public/ に HTML が見当たらない（先に固定時計で build する）",
  ).toBeGreaterThan(100);
  const 枚下 = new Map<string, string[]>();
  for (const file of html) {
    const 題 = /<title>([^<]*)<\/title>/.exec(readFileSync(file, "utf8"))?.[1] ?? "";
    const 組 = 枚下.get(題) ?? [];
    組.push(relative(pub, file));
    枚下.set(題, 組);
  }
  const 重複 = [...枚下].filter(([, 頁]) => 頁.length > 1);
  expect(
    重複.map(([題, 頁]) => `${題} → ${頁.join(" / ")}`),
    `<title> が一致する頁がある`,
  ).toEqual([]);
});

/* 「学会を選ぶ読み物」（guide.html）へ誘う導線は三箇所（index.html の案内・guide.html 自身の
 * 説明・llms.txt の案内）で「同じ週に同じ街で開かれる」と言っていた。塊は `src/guide.ts` の
 * 連結（同じ街で会期が重なる物を推移的にまとめる）で作るので、週に収まらない実測が有る –
 * 2026-12-31 固定時計ビルド（--now 2026-08-09T00:00:00Z）の Bremen の塊は
 * 2026-08-13〜2026-08-21 の 9 暦日で、どの週にも入らない。頁の本文（`同じ街で日程が重なる
 * 会議は行けば全部聴けます`）が既に正しい言い方所以、そこへ揃える。 */
it("guide.html へ誘う導線は『同じ週』でなく会期の重複で言う", () => {
  const 面: Array<[string, string]> = [
    ["index.html の案内", page("index.html")],
    ["guide.html", page("guide.html")],
    ["llms.txt", readFileSync(join(site, "llms.txt"), "utf8")],
  ];
  const 導 = JSON.parse(readFileSync(join(site, "guide.json"), "utf8")) as {
    clusters: Array<{ start: string; end: string; members: unknown[] }>;
  };
  expect(導.clusters.length, "guide.json に塊が並ぶ").toBeGreaterThan(0);
  const 暦日 = (日: string): number => Date.parse(`${日}T00:00:00Z`);
  const 週を越える = 導.clusters.filter((c) => (暦日(c.end) - 暦日(c.start)) / 86_400_000 + 1 > 7);
  const 噓: string[] = [];
  for (const [名, 文] of 面) {
    /* 週に収まらない塊が一つでもある時、「同じ週」は噓になる。 */
    if (週を越える.length > 0 && 文.includes("同じ週")) 噓.push(`${名}が同じ週を言う`);
    if (!文.includes("同じ街で日程が重なる")) 噓.push(`${名}が会期の重複を言わない`);
  }
  expect(噓).toEqual([]);
});

/* guide.html の塊メンバーの会議リンクは `conf.html?k=<key>` を指していた。conf.html は
 * JS で HEAD を 1 往復して c-page/ へ飛ぶだけの殻で、JS を動かさない読み手（クローラ・
 * リーダー環境・fetch を止めたブラウザ）は「読み込み中…」のまま止まる。1 会議ぶん静的頁
 * `c-page/<key>.html` は同じビルドで全会議に必ず出る（build.ts が confIndex.confs を周る）
 * ので、殻を飛ばして直接繋ぐ。2027-01-01 固定時計ビルド実測: guide.html の会議リンク
 * 77 本がすべて JS 無しでは着地しない殻行きで、うち 77 本全部に対応する c-page が実在。 */
it("guide.html の会議リンクは JS の往復無しで着地する静的頁を指す", () => {
  const html = page("guide.html");
  const lists = [...html.matchAll(/<ul class="who">([\s\S]*?)<\/ul>/g)];
  expect(lists.length, "塊のメンバー一覧が無い").toBeGreaterThan(0);
  const links: string[] = [];
  for (const m of lists) {
    for (const a of m[1].matchAll(/<a href="([^"]+)">/g)) links.push(a[1]);
  }
  const 導 = JSON.parse(readFileSync(join(site, "guide.json"), "utf8")) as {
    clusters: Array<{ members: Array<{ k: string }> }>;
  };
  const 総 = 導.clusters.reduce((n, c) => n + c.members.length, 0);
  expect(links.length, "メンバーの数とリンクの数が違う").toBe(総);
  const 殻 = links.filter((h) => h.startsWith("conf.html"));
  expect(殻, `JS が無いと着地しない殻行きのリンク: ${殻.join(" / ")}`).toEqual([]);
  const 壊 = links.filter((h) => !/^c-page\/[a-z0-9][a-z0-9.-]*\.html$/.test(h));
  expect(壊, `静的頁の形でないリンク: ${壊.join(" / ")}`).toEqual([]);
  const 無し = [...new Set(links)].filter((h) => !existsSync(join(site, h)));
  expect(無し, `リンク先がビルドに無い: ${無し.join(" / ")}`).toEqual([]);
});
