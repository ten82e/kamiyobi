// `guide.ts` が集めた数字を、それだけで読める 1 枚の読み物に組み立てる。
// 外部の CSS も `fetch` も要らない – ファイル 1 つで描き終わる。

import Recommender from "../site/recommender.ts";
import type { Guide } from "./guide.ts";
import { siteIconLink } from "./util.ts";
import { VISA_SOURCE } from "./visa-free.ts";

function esc(s: string): string {
  return s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );
}

/** 「2026-06-05」を「2026年6月5日」に直す。 */
function jaDay(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  return `${m[1]}年${Number(m[2])}月${Number(m[3])}日`;
}

const WEEKDAY_JA = ["日", "月", "火", "水", "木", "金", "土"];

/** 生成時刻（UTC の `...Z`）を JST の暦日と壁時計に直す。
 * `guide.ts` が塊と山の日付に使うのも JST の暦日で、他の頁も JST 基準。
 * UTC のまま出すと 15:00Z 以降に作った頁の日が日本人には一日古く見える
 * （`site/app.ts` の「データ生成」と同じ理由。2026-12-18 実測:
 * `--now 2026-08-09T23:30:00Z` の guide.html だけが「2026年8月9日」と
 * 「2026-08-09T23:30:00Z」を出し、upcoming.html は 08-10 を出していた）。
 * 読めない表記は null にして、その場合は元の値をそのまま見せる。 */
function jstStamp(iso: string): { day: string; clock: string } | null {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  const jst = new Date(at + 9 * 3_600_000);
  const day = jst.toISOString().slice(0, 10);
  const weekday = WEEKDAY_JA[jst.getUTCDay()] ?? "";
  return { day, clock: `${day}(${weekday}) ${jst.toISOString().slice(11, 16)}` };
}

/** `guide` を自己完結 HTML の文字列にする。 */
export function toGuideHtml(guide: Guide, baseUrl: string): string {
  const canonical = `${baseUrl.replace(/\/+$/, "")}/guide.html`;
  const stamp = jstStamp(guide.generated_at);
  const headerDay = stamp?.day ?? guide.generated_at.slice(0, 10);
  const clusters = guide.clusters.map((c) => {
    const span = c.start === c.end ? jaDay(c.start) : `${jaDay(c.start)}〜${jaDay(c.end)}`;
    /* 国の表示は画面と同じ正典入口（`Recommender.placeJa`）を通す。`guide.ts` が
     * `country` に置くのはビザ照合用の正典綴り（`USA`・`UK`）なので、この頁だけが
     * 国の原文を掲げていた（実測 2026-12-27 固定時計ビルド: guide.html の塊見出しが
     * 「Chicago、USA」「Glasgow、UK」「Bremen、Germany」で、同じ街を today.html・
     * upcoming.html・deadlines.ics は `placeJa` 経由の「シカゴ」ではなく都市名は
     * そのまま国の日本語だけ「アメリカ」「イギリス」「ドイツ」で並べていた）。
     * 市名の綴りは実物のまま（`guide.ts` の多数決）で、変えない。 */
    const where = [c.city, c.country ? Recommender.placeJa(c.country) : ""]
      .filter(Boolean)
      .join("、");
    /* メンバーは同じビルドで必ず出る 1 会議ぶん静的頁へ直接繋ぐ。conf.html?k= は
     * JS で HEAD 1 往復して c-page/ へ飛ぶ殻なので、JS の無い読み手は「読み込み中…」で
     * 止まる（2027-01-01 実測: guide.html の会議リンク 77 本が全部その殻行き）。 */
    return `<li>
      <span class="n">${c.members.length} 本</span>
      <strong>${esc(where)}</strong>
      <span class="when">${esc(span)}</span>
      <ul class="who">${c.members.map((m) => `<li><a href="c-page/${esc(m.k)}.html">${esc(m.n)}</a></li>`).join("")}</ul>
      ${c.rank ? `<p class="rank">${esc(c.rank)}</p>` : ""}
    </li>`;
  });

  const peaks = guide.peaks.map((p) => {
    const names = p.names.map((n) => esc(n)).join("、");
    const more = p.count > p.names.length ? `…ほか ${p.count - p.names.length} 件` : "";
    return `<li>
      <strong>${jaDay(p.day)}</strong>
      <span class="n">${p.count} 件</span>
      <p class="who">${names}${more}</p>
    </li>`;
  });

  const missing = guide.not_recorded.map((x) => esc(x)).join("・");
  const stampNote = stamp
    ? `生成時刻: ${esc(guide.generated_at)}（JST では ${esc(stamp.clock)}）`
    : `生成時刻: ${esc(guide.generated_at)}`;

  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>🐴 学会を選ぶ読み物 — 合同開催と締切の山</title>
<meta name="description" content="同じ街で日程が重なる会議、1 日に最も重なる締切、定番・穴場・国内・論文誌の件数、ビザなしで行ける会期。採択率・参加費はこの表が持っていません。">
${siteIconLink()}
<link rel="canonical" href="${esc(canonical)}">
<style>
:root{--fg:#1c1c1a;--muted:#6b6b66;--bg:#f8f8f6;--card:#fff;--line:#e4e4df;--accent:#2a7d5c;}
@media (prefers-color-scheme:dark){:root{--fg:#ececea;--muted:#9a9a94;--bg:#151513;--card:#1f1f1d;--line:#33332f;--accent:#7fc9a1;}}
*{box-sizing:border-box}
body{margin:0;font-family:"Hiragino Sans","Noto Sans JP",system-ui,sans-serif;color:var(--fg);background:var(--bg);line-height:1.8;max-width:34rem;font-size:15px}
header{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line);padding:.7rem 1rem .6rem}
h1{margin:0;font-size:1.05rem}
.sub{margin:.15rem 0 0;color:var(--muted);font-size:.8rem}
main{padding:1rem}
section{margin:0 0 2rem}
h2{font-size:.95rem;margin:0 0 .3rem;display:flex;align-items:baseline;gap:.4rem}
h2 .n{color:var(--accent);font-weight:700;font-size:1.2rem}
.lede{margin:.2rem 0 .8rem;color:var(--muted);font-size:.85rem}
ul{list-style:none;margin:0;padding:0}
li{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:.7rem .8rem;margin-bottom:.6rem}
li .n{display:inline-block;background:var(--accent);color:#fff;border-radius:999px;padding:.05rem .5rem;font-size:.78rem;font-weight:700;margin-right:.4rem}
.when{color:var(--muted);font-size:.82rem;margin-left:.3rem}
.who{margin:.4rem 0 0;font-size:.82rem;color:var(--fg)}
.who li{background:none;border:0;padding:0;margin:0;display:inline}
.who li:not(:last-child)::after{content:"・"}
.rank{margin:.3rem 0 0;font-size:.78rem;color:var(--muted)}
.gap{background:var(--card);border:1px dashed var(--line);border-radius:10px;padding:.7rem .8rem;font-size:.85rem;color:var(--muted)}
nav a{color:var(--accent)}
footer{padding:1rem;color:var(--muted);font-size:.78rem;border-top:1px solid var(--line)}
</style>
</head>
<body>
<header>
  <h1>🐴 学会を選ぶ読み物</h1>
  <p class="sub">${esc(jaDay(headerDay))} ・ 収録 ${guide.conference_count} 会議</p>
</header>
<main>
  <section>
    <h2><span class="n">${guide.trip_max}</span>本を、1 回の渡航で</h2>
    <p class="lede">これから開かれる会期の中で、同じ街で日程が重なる会議は行けば全部聴けます。高いのは往復の航空券だけで、中身は 1 回分出ます。</p>
    <ul>${clusters.join("")}</ul>
  </section>

  <section>
    <h2><span class="n">${guide.peaks.length ? guide.peaks[0].count : 0}</span>件が、同じ日に締切る</h2>
    <p class="lede">これからの締切で、1 日に最も多く重なる日。この日は誰にとっても修羅場です。</p>
    <ul>${peaks.join("")}</ul>
  </section>

  <section>
    <h2>定番・穴場・国内・論文誌</h2>
    <p class="lede">${guide.staple_count} 会議が 5 年以上続いています。${guide.niche_count} 件は穴場、${guide.domestic_count} 件は国内、${guide.journal_count} 件は論文誌です。</p>
  </section>

  <section>
    <h2>🛂 ビザなしで行けるか</h2>
    <p class="lede">収録した会期のうち <strong>${guide.visa_free_count} 件</strong>は、日本の旅券ならビザなしで渡航できます（要ビザ ${guide.visa_required_count} 件、会場名から国を判定できず ${guide.visa_unknown_count} 件）。そのうち ${guide.japan_hosted_count} 件は国内開催で、渡航そのものが要りません。</p>
    <p class="gap">出典: <a href="${esc(VISA_SOURCE.url)}">${esc(VISA_SOURCE.publisher)}「${esc(VISA_SOURCE.title)}」</a>（${esc(VISA_SOURCE.as_of)}）。一覧に載る国は短期滞在の上陸許可、インドネシア・タイ 15 日、ブルネイ・カタール 30 日、その他 90 日です。入国審査の可否や就労の可否はまた別の話。</p>
  </section>

  <section>
    <h2>この表が持っていないもの</h2>
    <p class="gap">${missing} は、公式ページに明記があっても集めていません。数字を推測で埋めないための割り切りです。</p>
  </section>

  <nav><a href="index.html">表を全部読む</a> / <a href="today.html">近い締切だけ</a></nav>
</main>
<footer>出典は各会議の公式ページ（<a href="data.json">data.json</a> に URL）。${stampNote}</footer>
</body>
</html>`;
}
