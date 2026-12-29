// 1 会議ぶんの HTML を、ビルド時に組み立てる（`c-page/<key>.html`）。
// `conf.html` はシェル＋ `conf-index.json` を JS で引くので（gzip 実測は `llms.txt` が書く）、
// 「開いた瞬間に読める」は実は fetch 待ちだった。静的頁はそれを 0 にする。
//
// 中身は `conf-page.ts` のシェルが受け取る入口と同じ姿（シェルはすぐここへ飛ぶ）。
// `<title>` と `og:` を実値で出すため、
// 共有（X / Slack / LINE）したときに「OSDI — 論文締切 2026年12月9日」が先に出る。

import Recommender from "../site/recommender.ts";
import type { ConfDeadline, ConfEdition, ConfEntry } from "./conf-index.ts";
import { siteIconLink } from "./util.ts";

/** `c-page/<key>.html` の相対パス（`conf-index.json` の `k` をそのまま使う）。 */
export function confStaticPath(key: string): string {
  return `c-page/${key}.html`;
}

/** 静的頁の `<title>`。`sameName` は略称が収録内で他の会議と重なっている時の旗 –
 *  略称だけだと同名の別会議と `<title>` も `og:title` もバイト一致のままになる
 *  （実測 2026-12-29 固定時計ビルド: `FSE`（Fast Software Encryption と ACM
 *  International Conference on the Foundations of Software Engineering）と
 *  `SEC`（ACM/IEEE Symposium on Edge Computing と IFIP International Information
 *  Security Conference）の 4 頁が、タブ・ブックマーク・検索結果・共有カードで
 *  区別できなかった）。重なった頁だけ正式名を添えて分ける。 */
export function confStaticTitle(e: ConfEntry, sameName = false): string {
  const 誰 = sameName && e.n && e.n !== e.a ? `（${e.n}）` : "";
  return `${e.a}${誰} — 会議 1 件 | kamiyobi`;
}

/** 略称が 2 会議以上で重なっている略称の集合（title の正式名を添えるかの判定）。 */
export function duplicatedConfAbbrevs(confs: readonly ConfEntry[]): Set<string> {
  const 回数 = new Map<string, number>();
  for (const e of confs) 回数.set(e.a, (回数.get(e.a) ?? 0) + 1);
  return new Set([...回数].filter(([, n]) => n > 1).map(([a]) => a));
}

/** `og:description` / `meta description` — 次の**提出締切**を先に言う。 */
export function confStaticDescription(e: ConfEntry, count: number): string {
  const dl = e.d ?? [];
  /* 次の「締切」を締切でない日で言うのは誤り（第 893 回に MCP の `venue_info` で直した
   * 同じ誤りが静的頁に残っていた）。実測 2026-12-22 固定時計ビルド: `c-page` の
   * 25 頁が `og:description` で「次の締切は 採否通知 …」と共有していた – 読み手には
   * 「その日までに何を出す」という案内に読める。提出締切を先に言い、提出締切の無い
   * 頁だけ次の予定として言う。 */
  const 提出 = dl.find((x) => !x.o);
  const 先 = 提出
    ? `次の締切は ${提出.k} ${dayText(提出.u)}${提出.m ? "（推定）" : ""}${
        提出.z ? `（${Recommender.timeUnconfirmedLabelJa()}）` : ""
      }。`
    : dl.length
      ? `今日以降に提出締切はありません（次の予定は ${dl[0].k} ${dayText(dl[0].u)}${
          dl[0].m ? " – 推定" : ""
        }${dl[0].z ? ` – ${Recommender.timeUnconfirmedLabelJa()}` : ""}）。`
      : "今日以降の締切は載っていません。";
  return `${e.a}。${先}収録 ${count} 会議の 1 件を、締切・会期・ビザだけで開く。`;
}

/** `c-page/<key>.html` の自己完結 HTML（fetch なし・JS なし）。
 *  `today` は JST の暦日（`YYYY-MM-DD`）。会期を「これから」と「過去」に割る基準で、
 *  ビルドの時計から渡す（頁の中で別の時計を読まない）。
 *  `generatedAt` は同じ時計の読み（`2026-08-09T00:00:00Z（JST では 2026-08-09(日) 09:00）`）。
 *  「近い締切」「これからの会期」はすべてビルドの時刻で決まる値なので、頁はその時刻を
 *  自分で言わないといけない – `upcoming.html`・`guide.html`・`index.html` は生成時刻を
 *  掲げているのに、この頁だけは 767 頁すべて何も書いていなかった
 *  （2026-12-28 実測 – 固定時計ビルド。共有された頁が何時の写しかを言わない）。
 *  時計が渡されない時は時刻を断定しない（`today` が無い時に会期を「会期」に畳むのと同じ）。
 *  `sameName` は略称が収録内で他の会議と重なっている旗（title に正式名を添える）。 */
export function toConfStaticHtml(
  e: ConfEntry,
  count: number,
  today: string,
  baseUrl = "",
  generatedAt = "",
  sameName = false,
): string {
  const base = baseUrl.replace(/\/+$/, "");
  const canonical = `${base}/c-page/${esc(e.k)}.html`;
  const desc = confStaticDescription(e, count);
  const title = confStaticTitle(e, sameName);
  const dl = e.d ?? [];
  const ed = e.e ?? [];
  const badges: string[] = [];
  if (e.r) badges.push(`<span class="badge">${esc(e.r)}</span>`);
  /* 主題の札は画面・AI と同じ正本で起こす。索引 `t` は `data.json` の
   * `conferences[].tags` と同じ上流の原表記（機械が引く語）なのでそのまま置くが、
   * 頁にそのまま並べると人間向けの語にならない（実測 2026-12-27 固定時計ビルド:
   * `c-page` の 246 頁 391 個が `machine-learning`・`niche` のまま並んでいた）。
   * 画面の詳細（`app.ts`）と MCP の `venue_info` は `Recommender.topicTagsJa` で
   * 「機械学習」「穴場」に起こし、構造タグ 4 種（`journal`・`domestic-jp`・
   * `sensys`・`virtual-execution`）は主題として出さない – この 4 種は同じビルドで
   * 79 頁 81 個そのまま出ていた。國內の札は画面・MCP と同じ「国内」。 */
  const 國內 = String(Recommender.domesticTagLabelJa(e.t) ?? "");
  if (國內) badges.push(`<span class="tag">${esc(國內)}</span>`);
  for (const t of Recommender.topicTagsJa(e.t)) badges.push(`<span class="tag">${esc(t)}</span>`);
  if (e.l) badges.push(` <a href="${esc(e.l)}" rel="nofollow">公式</a>`);
  /* 頁の末尾に「何時の写しか」を書く。上の塊の名前（「近い締切」「これからの会期」）も
   * 締切の並びもビルドの時刻で決まるので、時刻の無い頁はいつ開いても「今」に
   * 見えてしまう（`upcoming.html`・`guide.html` は同じ値を先頭に掲けている）。 */
  const 写し = generatedAt
    ? `この頁の生成時刻は ${esc(generatedAt)}。「これからの会期」と「過去の会期」もこの時刻で割っています。`
    : "";
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="article">
<meta property="og:url" content="${esc(canonical)}">
<meta name="twitter:card" content="summary">
<link rel="canonical" href="${esc(canonical)}">
${siteIconLink(1)}
<style>${CSS}</style>
</head>
<body>
<header>
  <h1><span class="a">${esc(e.a)}</span></h1>
  ${e.n && e.n !== e.a ? `<p class="sub">${esc(e.n)}</p>` : ""}
</header>
<main>
  <div id="meta">${badges.join("")}</div>
  <h2>${dlHeading(dl)}</h2>
  <ul>${dlRows(dl) || `<li><span class="hint">今日以降の締切は載っていません。</span></li>`}</ul>${estimationNote(dl)}
  ${editionSections(ed, today)}
  <p class="hint">収録 ${count} 会議の 1 件。${写し}</p>
</main>
<footer><a href="${base}/index.html">表を全部読む</a> / <a href="${base}/today.html">近い締切だけ</a> / <a href="${base}/guide.html">読み物</a></footer>
</body>
</html>`;
}

/** 塊の名前。締切でない日が混じる塊を「近い締切 N 件」とは呼ばない
 *  （採否通知・査読結果公開・反論期間開始は出稿の締切ではない）。 */
function dlHeading(dl: ConfDeadline[]): string {
  if (!dl.length) return "近い締切";
  return dl.some((x) => x.o) ? `これからの日程 ${dl.length} 件` : `近い締切 ${dl.length} 件`;
}

/** 締切の行（索引 `d` を近い順にそのまま並べる）。
 *  上流が推定とした日は「推定」の札を添える – `deadlines.ics`・`upcoming.md`・
 *  `today.html` は同じ日を推定と書いており、この頁だけ確定した締切として並べると
 *  公式で裏の取れていない日を「その日までに何を出す」と案内することになる
 *  （実測 2026-12-22 固定時計ビルド: 38 頁 58 行）。
 *  日付のみ（時刻未確認）の行も同じ頁だけ札が無く、不確かな時刻を確定として並べていた
 *  （実測 2026-12-27 固定時計ビルド: 208 行）。語は画面・MCP と同じ正本入口から取る。 */
function dlRows(dl: ConfDeadline[]): string {
  const 時刻未確認 = String(Recommender.timeUnconfirmedLabelJa());
  return dl
    .map(
      (x) =>
        `<li><span class="d">${esc(x.k)} ${dayText(x.u)}${
          x.m ? `<span class="mk">推定</span>` : ""
        }${x.z ? `<span class="mk">${esc(時刻未確認)}</span>` : ""}</span><span class="p"></span></li>`,
    )
    .join("");
}

/** 推定・時刻未確認の行を 1 つでも掲げる頁だけ、その語の意味を但し書きで添える
 *  （`upcoming.md` の列の説明と同じ事を、頁の中で完結して書く）。 */
function estimationNote(dl: ConfDeadline[]): string {
  let note = "";
  if (dl.some((x) => x.m)) {
    note += `\n  <p class="hint">「推定」と書いた日は前年までの実績から機械的に置いた未確認の値で、公式の発表ではありません。</p>`;
  }
  if (dl.some((x) => x.z)) {
    note += `\n  <p class="hint">「${Recommender.timeUnconfirmedLabelJa()}」と書いた日は、その日であることだけを確認できて、何時までに出すかが公式に出ていません。</p>`;
  }
  return note;
}

/** 会期が終る日（終わりの書けない版は始まり）。日付の無い版は空文字。 */
function editionLastDay(x: ConfEdition): string {
  return x.x ?? x.s ?? "";
}

const NO_EDITION = `<li><span class="hint">会期の記録はありません。</span></li>`;

/** 会期を掲げる塊を組む。終わりが今日以降の版を「過去の会期」に混ぜると、
 *  まだ開かれていない会期を過去のこととして読ませる
 *  （2026-12-18 実測 – 固定時計のビルドで 763 頁のうち 569 頁・627 行が
 *  先の会期を「過去の会期」に載せていた）。割る基準の日付が無い時は、
 *  過去とも未来とも言える名前だけに落とす。 */
function editionSections(ed: ConfEdition[], today: string): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : "";
  if (!day) return `<h2>会期</h2>\n  <ul>${edRows(ed) || NO_EDITION}</ul>`;
  const blocks: string[] = [];
  const upcoming = ed.filter((x) => editionLastDay(x) >= day);
  const past = ed.filter((x) => editionLastDay(x) < day);
  if (upcoming.length) blocks.push(`<h2>これからの会期</h2>\n  <ul>${edRows(upcoming)}</ul>`);
  if (past.length) blocks.push(`<h2>過去の会期</h2>\n  <ul>${edRows(past)}</ul>`);
  if (!blocks.length) blocks.push(`<h2>会期</h2>\n  <ul>${NO_EDITION}</ul>`);
  return blocks.join("\n  ");
}

/** 会期の行（`🛂` は外務省の査証免除リストで判定した値だけを出す）。 */
function edRows(ed: ConfEdition[]): string {
  return ed
    .map((x) => {
      const v = x.v === 1 ? "　🛂 ビザなし" : x.v === 0 ? "　🛂 要ビザ" : "";
      return `<li><span class="d">${x.y}年</span><span class="p">${esc(placeShown(x.p))}${v}${editionSpan(x)}</span></li>`;
    })
    .join("");
}

/** 開催地の表示（画面・`upcoming.md`・`deadlines.ics`・MCP と同じ正本）。
 *  索引 `conf-index.json` の `p` は上流の原表記のまま運び、頁に起こす時だけ寄せる。
 *  素で並べていた固定時計ビルドでは 2,593 版のうち 2,550 版（589 頁）が
 *  「Lille, France」のまま残り、同じ版を出す `upcoming.md`・画面・ICS の
 *  「Lille, フランス」と食い違っていた（2026-12-26 実測）。`Virtual`・`TBD` も
 *  同じ入口で「オンライン」「未定」に寄る。 */
function placeShown(place: string | undefined): string {
  const raw = String(place ?? "").trim();
  if (!raw) return "";
  return String(Recommender.placeJa(Recommender.placeWithPrefectureJa(raw)) ?? raw).trim();
}

/** 会期の「いつ」。確かさの札（`q`）を画面・CSV・MCP と同じ語で添える。
 *  1 日だけの会期は 1 日で書く。`guide.html`（`src/guide-page.ts`）、`feed.json`
 *  （`src/feed.ts`）、画面（`Recommender.meetingRangeJa`）は開始日と終了日が同じ時
 *  に 1 日分として出すのに、静的頁だけ「同じ日〜同じ日」と期間のように並べていた
 *  （実測 2026-12-24 – 固定時計ビルドの `c-page` 106 頁 129 行。
 *  `accml` は「2027年1月19日〜2027年1月19日」）。 */
function editionSpan(x: ConfEdition): string {
  if (!x.s) return "";
  /* 月のみ判明の `s`・`x` は候補範囲の端（月の初め・末日）で、公式が出した日ではない。
   * ここだけ「2026年12月1日〜2026年12月31日」と確定した会期のように並べると、同じ版を
   * 画面・CSV・MCP は「2026-12（月のみ判明）」と出すので頁同士が食い違う
   * （2026-12-26 実測 – 固定時計ビルドの `c-page` 10 頁。`ieice-sita` の公式表記は
   * `December 2026`）。SPEC「公式根拠と複数会期」は `month-only` を月まで、
   * `unverified` を日付未確認と一覧・詳細・CSV・MCP で同じように保たせる。 */
  if (x.q === "month") {
    const from = monthText(x.s);
    const to = x.x ? monthText(x.x) : "";
    const span = to && to !== from ? `${from}〜${to}` : from;
    return `　${span}（月のみ判明）`;
  }
  const note = x.q === "unverified" ? "（日付未確認）" : "";
  /* 会期が飛ぶ版は区間ごとに並べる。`s`・`x`（区間外端）だけ掲げると、公式が
   * 出していない区間外の日も連続開催だったかのように見える
   * （2026-12-26 実測 – 固定時計ビルドの `c-page` 3 版。`sigmod` は公式
   * "May 31 and June 2-4, 2026" が「2026年6月2日〜2026年6月4日」、
   * `ecir` はオンライン日の 2023年3月31日が落ち、`probml` は週次 6 回が
   * 「2021年2月17日」1 日）。画面・MCP の文が出る式
   * （`Recommender.eventCellJa`）と同じく、各区間を ` / ` で結び、回に付いた
   * 表記を（　）で添える。 */
  if (x.g?.length) {
    const spans = x.g
      .map((seg) => {
        const span =
          seg.x && seg.x !== seg.s ? `${dayText(seg.s)}〜${dayText(seg.x)}` : dayText(seg.s);
        return span + (seg.l ? `（${esc(seg.l)}）` : "");
      })
      .join(" / ");
    return `　${spans}${note}`;
  }
  return x.x && x.x !== x.s
    ? `　${dayText(x.s)}〜${dayText(x.x)}${note}`
    : `　${dayText(x.s)}${note}`;
}

/** `YYYY-MM-DD` を「YYYY年M月」に寄せる（月のみ判明の欄）。読めなければそのまま。 */
function monthText(ja: string): string {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(ja);
  return m ? `${m[1]}年${+m[2]}月` : ja;
}

/** `YYYY-MM-DD` を日本語の日付に寄せる（`conf-page.ts` の `day()` と同じ）。 */
function dayText(ja: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ja);
  return m ? `${m[1]}年${+m[2]}月${+m[3]}日` : ja;
}

const CSS = `:root{--fg:#1c1c1a;--muted:#6b6b66;--bg:#f8f8f6;--card:#fff;--line:#e4e4df;--accent:#2a7d5c;}
@media (prefers-color-scheme:dark){:root{--fg:#ececea;--muted:#9a9a94;--bg:#151513;--card:#1f1f1d;--line:#33332f;--accent:#7fc9a1;}}
*{box-sizing:border-box}
body{margin:0;font-family:"Hiragino Sans","Noto Sans JP",system-ui,sans-serif;color:var(--fg);background:var(--bg);line-height:1.8;max-width:34rem;font-size:15px;padding:0 1rem}
header{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line);margin:0 -1rem;padding:.7rem 1rem .6rem}
h1{margin:0;font-size:1.15rem;display:flex;align-items:baseline;gap:.4rem;flex-wrap:wrap}
h1 .a{font-weight:700}
.sub{margin:.15rem 0 0;color:var(--muted);font-size:.8rem}
main{padding:1rem 0 2rem}
.badge{display:inline-block;background:var(--accent);color:#fff;border-radius:999px;padding:.05rem .5rem;font-size:.75rem;font-weight:700;margin-right:.3rem}
.tag{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:.02rem .45rem;font-size:.72rem;color:var(--muted);margin:.1rem .25rem .1rem 0}
h2{font-size:.9rem;margin:1.4rem 0 .4rem;color:var(--muted)}
ul{list-style:none;margin:0;padding:0}
li{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:.55rem .7rem;margin-bottom:.45rem;display:flex;justify-content:space-between;gap:.6rem;align-items:baseline}
li .d{font-weight:700;white-space:nowrap}
li .p{color:var(--muted);font-size:.82rem;text-align:right}
a{color:var(--accent)}
.hint{color:var(--muted);font-size:.85rem}
.mk{color:#a4552c;font-size:.72rem;margin-left:.35rem;font-weight:400}
@media (prefers-color-scheme:dark){.mk{color:#d99a63}}
footer{padding:1rem 0;color:var(--muted);font-size:.78rem;border-top:1px solid var(--line);margin:0 -1rem;padding-left:1rem;padding-right:1rem}`;

/** HTML に埋める文字列を最小限に整える（`conf-page.ts` と同じ規則）。 */
function esc(s: string): string {
  return s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );
}
