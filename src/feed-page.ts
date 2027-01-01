/**
 * スマホで開く 1 枚（`today.html`）。
 *
 * `feed.json` を読む口も用意したが、この頁は**その場で中身を持つ**。理由は転送の
 * 段数 — 素の HTML 1 枚なら 4G のスマホでも 1 往復で描き終わり、`fetch` の待ちが
 * 無い。gzip で数百 KB ある `index.html` と `data.json`（実数は索引 `llms.txt` が
 * 測って書く）を埋め合わせに行かせない為に、ここだけは自己完結にする。
 *
 * 出すのは今日から先の締切と会期だけ。上部の札（chip）で種類を絞り込む。
 *
 * `generatedAt` はビルドの時計の読み（`2026-08-09T00:00:00Z（JST では 2026-08-09(日) 09:00）`）。
 * 「今日」「明日」「N 日後」はビルドの時刻で決まる値なので、頁は自分でその時刻を
 * 書く – `upcoming.html`・`guide.html`・`index.html`・`c-page` は生成時刻を掲げているのに、
 * この頁だけは JST の暦日しか書いていなかった（2026-12-28 実測 – 固定時計ビルド）。
 * 時計が渡されない時は時刻を断定しない（`c-page` の `generatedAt` 畳みと同じ）。
 */

import Recommender from "../site/recommender.ts";
import type { Feed, FeedItem } from "./feed.ts";

/** 属性に置ける形へ。 */
function attr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 残り日数の言い方。 */
function remaining(n: number): string {
  if (n === 0) return "今日";
  if (n === 1) return "明日";
  return `${n}日後`;
}

/** 種別の語だけ（上流の呼び名を落とした所）。
 * `feed.ts` の `k` は `kind_label` をそのまま載せる為、同じ年・同じ種別が重なる行は
 * 「論文締切: Paper submission」の様に上流の呼び名が `:` の後ろへ続く。上部の札と
 * `data-kind` をこの長い形そのままの完全一致にすると、カードの語頭が「論文締切」で
 * 同じでも「論文締切」の札がその行を取りこぼす（2026-12-19 固定時計ビルドで 4 件）。 */
function kindBase(k: string): string {
  const at = k.indexOf(":");
  return (at > 0 ? k.slice(0, at) : k).trim();
}

function card(item: FeedItem): string {
  const marks: string[] = [];
  if (item.e) marks.push("推定");
  const word = item.n === 0 || item.n === 1 ? remaining(item.n) : "";
  /* 時刻未確認の語は画面・MCP と同じ正本入口（`timeUnconfirmedLabelJa`）から取る。
   * `upcoming.md` は日付列に「（時刻未確認）」を載せているが、この頁とその口
   * （`feed.json`）には確かさが伝わらず、固定時計ビルドの 30 日窓 262 件のうち
   * 66 件が確定の締切として並んでいた（2026-12-27 実測）。 */
  if (item.z) marks.push(String(Recommender.timeUnconfirmedLabelJa()));
  const mark = marks.length ? `<span class="mk">${marks.join("・")}</span>` : "";
  const place = item.p ? `<span class="pl">${attr(item.p)}</span>` : "";
  const rank = item.r ? `<span class="rk">${attr(item.r)}</span>` : "";
  const span = item.s ? `<span class="sp">${attr(item.s)}</span>` : "";
  const href = item.u ? attr(item.u) : "";
  const body = `
      <span class="num"><b>${word || item.n}</b>${word ? "" : "<i>日後</i>"}</span>
      <span class="main">
        <span class="kind">${attr(item.k)}${mark}</span>
        <span class="title">${attr(item.t)}</span>
        <span class="meta">${span}${place}${rank}</span>
      </span>`;
  const tag = href
    ? `<a class="card" href="${href}" rel="noopener">${body}</a>`
    : `<div class="card">${body}</div>`;
  return `    <li data-kind="${attr(kindBase(item.k))}">${tag}</li>`;
}

export function toTodayHtml(feed: Feed, baseUrl = "", generatedAt = ""): string {
  const kinds = [...new Set(feed.items.map((i) => kindBase(i.k)))].filter(Boolean);
  /* 効いている札は `.chip.on` の塗りだけで示していた（実測 2027-01-01 – 固定時計ビルド）。
   * 塗りは目に見える人にだけ伝わる合図なので、`aria-pressed` を同じボタンに出す
   * （`index.html` の「締切まで 7 日以内」などのボタンと同じ約束）。 */
  const chips = ["すべて", ...kinds]
    .map(
      (k, index) =>
        `<button class="chip${index === 0 ? " on" : ""}" data-filter="${
          index === 0 ? "" : attr(k)
        }" type="button" aria-pressed="${index === 0 ? "true" : "false"}">${attr(k)}</button>`,
    )
    .join("");
  const today = feed.today;
  const count = feed.items.length;
  const canonical = baseUrl ? `<link rel="canonical" href="${attr(baseUrl)}/today.html">` : "";
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>近い締切 — ${attr(today)}</title>
<meta name="description" content="今日から ${feed.days} 日先までの学会・研究会の締切と会期を、日の近い順に読める軽い頁。">
<meta name="theme-color" content="#101418" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#f7f7f5" media="(prefers-color-scheme: light)">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="近い締切">
${canonical}
<link rel="icon" href="icon.svg">
<style>
:root{--bg:#f7f7f5;--fg:#1a1a18;--dim:#6b6b66;--line:#dededa;--card:#fff;--accent:#2f6f4e}
@media (prefers-color-scheme:dark){:root{--bg:#101418;--fg:#e8e8e4;--dim:#9a9a94;--line:#2c3238;--card:#171c21;--accent:#7fc9a1}}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;padding:0}
body{background:var(--bg);color:var(--fg);font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans","Noto Sans JP",sans-serif;font-size:16px;line-height:1.5;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom);max-width:34rem;margin:0 auto}
header{position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--line);padding:.6rem .9rem;z-index:2}
.hd{display:flex;align-items:baseline;gap:.55rem;justify-content:space-between}
h1{font-size:1rem;margin:0;font-weight:650;letter-spacing:.01em}
.hd .t{font-size:.8rem;color:var(--dim);font-variant-numeric:tabular-nums}
.chips{display:flex;gap:.4rem;overflow-x:auto;margin-top:.55rem;padding-bottom:.15rem;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chip{flex:0 0 auto;font:inherit;font-size:.8rem;padding:.3rem .7rem;border-radius:999px;border:1px solid var(--line);background:transparent;color:var(--dim)}
.chip.on{background:var(--accent);border-color:var(--accent);color:var(--bg)}
ul{list-style:none;margin:0;padding:.5rem .6rem 4rem}
li{margin:.45rem 0}
.card{display:flex;gap:.8rem;align-items:flex-start;padding:.85rem .8rem;background:var(--card);border:1px solid var(--line);border-radius:.8rem;text-decoration:none;color:inherit}
.card:active{transform:scale(.99)}
li.today .card{border-color:var(--accent);box-shadow:inset 3px 0 0 var(--accent)}
.num{flex:0 0 3.1rem;text-align:center;font-variant-numeric:tabular-nums;line-height:1.1}
.num b{display:block;font-size:1.5rem;font-weight:700}
.num i{font-size:.65rem;font-style:normal;color:var(--dim)}
.main{display:flex;flex-direction:column;gap:.15rem;min-width:0}
.kind{font-size:.72rem;color:var(--accent);font-weight:650;letter-spacing:.02em}
.title{font-size:.95rem;font-weight:560;word-break:break-word}
.meta{display:flex;flex-wrap:wrap;gap:.45rem;font-size:.75rem;color:var(--dim);margin-top:.1rem}
.meta span:empty{display:none}
.mk{color:#a4552c;font-size:.68rem;margin-left:.35rem}
@media (prefers-color-scheme:dark){.mk{color:#d99a63}}
footer{padding:.8rem .9rem 2rem;font-size:.75rem;color:var(--dim);border-top:1px solid var(--line)}
footer a{color:var(--dim)}
.empty{padding:2rem .9rem;color:var(--dim);font-size:.9rem}
</style>
</head>
<body>
<header>
  <div class="hd">
    <h1>近い締切</h1>
    <span class="t">${attr(today)} ・ ${count} 件</span>
  </div>
  <div class="chips" role="group" aria-label="予定の種類で絞り込む">${chips}</div>
</header>
<ul id="list">
${feed.items.map(card).join("\n")}
</ul>
<p class="empty" id="empty" hidden>この種類の予定は無い。</p>
<footer>
  今日から ${feed.days} 日先までの締切と会期。日付は日本時間の暦日で、時刻の出ていない締切は公式に出た日そのもの${
    feed.items.some((i) => i.z) ? "（「時刻未確認」の札付き）" : ""
  }。${
    generatedAt
      ? `<br>\n  この頁の生成時刻は ${attr(generatedAt)}。「今日」「明日」「N 日後」もこの時刻から数えています。`
      : ""
  }<br>
  全部を絞り込むなら <a href="index.html">一覧</a>、カレンダーに入れるなら
  <a href="deadlines.ics">購読</a>、機械が読むなら <a href="feed.json">feed.json</a>。
</footer>
<script>
(function () {
  var list = document.getElementById("list");
  var empty = document.getElementById("empty");
  var items = [].slice.call(list.children);
  items.forEach(function (li) {
    var n = li.querySelector(".num b");
    if (n && n.textContent === "今日") li.classList.add("today");
  });
  document.querySelectorAll(".chip").forEach(function (chip) {
    chip.addEventListener("click", function () {
      document.querySelectorAll(".chip").forEach(function (c) {
        c.classList.remove("on");
        c.setAttribute("aria-pressed", "false");
      });
      chip.classList.add("on");
      chip.setAttribute("aria-pressed", "true");
      var want = chip.getAttribute("data-filter");
      var shown = 0;
      items.forEach(function (li) {
        var show = !want || li.getAttribute("data-kind") === want;
        li.hidden = !show;
        if (show) shown++;
      });
      empty.hidden = shown > 0;
    });
  });
})();
</script>
</body>
</html>
`;
}

/** 残り日数の言い方（他の頁からも使えるように出す）。 */
export { remaining };
