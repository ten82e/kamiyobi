// `?k=` を 1 会議ぶんの静的頁 `c-page/<key>.html` へ飛ばす入口。
// 頁のシェルは小さく、重い `index.html` も索引も先には引かない。

import { siteIconLink } from "./util.ts";

/** `data.json` の `legacy_key_redirects` と同じ形の旧 key → 現在の key。 */
type LegacyKeys = Record<string, string>;

const KEY_SHAPE = /^[a-z0-9][a-z0-9.-]*$/;

/** 頁に埋める JS リテラル。key の形のやつだけ通す（注入・`</script>` 避け）。 */
function redirectLiteral(legacyKeys: LegacyKeys): string {
  return Object.entries(legacyKeys ?? {})
    .filter(([from, to]) => KEY_SHAPE.test(from) && KEY_SHAPE.test(String(to)))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([from, to]) => `'${from}':'${String(to)}'`)
    .join(",");
}

/** `conf.html` の自己完結 HTML（既定の道は `c-page/` への HEAD 1 往復だけ）。 */
export function toConfHtml(baseUrl: string, legacyKeys: LegacyKeys = {}): string {
  const canonical = `${baseUrl.replace(/\/+$/, "")}/conf.html`;
  /* 描画は静的頁 `c-page/<key>.html` が済ませる。シェルがするのは飛び先の確認だけ。 */
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>会議 1 件 — kamiyobi</title>
<meta name="description" content="1 つの国際会議・論文誌を、近い締切と会期だけで軽く開く。">
${siteIconLink()}
<link rel="canonical" href="${esc(canonical)}">
<style>
:root{--fg:#1c1c1a;--muted:#6b6b66;--bg:#f8f8f6;--card:#fff;--line:#e4e4df;--accent:#2a7d5c;}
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
footer{padding:1rem 0;color:var(--muted);font-size:.78rem;border-top:1px solid var(--line);margin:0 -1rem;padding-left:1rem;padding-right:1rem}
</style>
</head>
<body>
<header>
  <h1><span class="a" id="a">読み込み中…</span></h1>
  <p class="sub" id="sub"></p>
</header>
<main>
  <div id="meta"></div>
  <h2 id="dl-h">近い締切</h2>
  <ul id="dl"></ul>
  <h2 id="ed-h">会期</h2>
  <ul id="ed"></ul>
  <p class="hint" id="hint"></p>
</main>
<footer><a href="index.html">表を全部読む</a> / <a href="today.html">近い締切だけ</a> / <a href="guide.html">読み物</a></footer>
<script>
/* 本体は静的頁 c-page/<key>.html（fetch ゼロ）。シェルは入口だけ:
   索引 conf-index.json を先に引かず、HEAD 1 往復で静的頁の有る無しだけを見て飛ぶ。
   頁が無い時（打ち間違い・略称で指された時）だけ索引 conf-index.json を
   1 往復引いて正しい key に引き直し、引けなければその場で告げる。 */
/* 場面に合った題・見出し・但し書きを同じ一か所で立てる（見出しだけの更新だと
   タブが「会議 1 件」のまま残り、何を言われている頁か分からない）。 */
function say(tab,h1,hint){
  document.title=tab+" — kamiyobi";
  document.getElementById("a").textContent=h1;
  document.getElementById("hint").textContent=hint;
}
function pick(idx){
  var q=new URLSearchParams(location.search).get("k")||"";
  var key=q.trim().toLowerCase();
  var hit=idx.confs.filter(function(c){return c.k.toLowerCase()===key;})[0]
    ||idx.confs.filter(function(c){return (c.a||"").toLowerCase()===key;})[0];
  if(!hit){
    say("会議が見つからない",q.trim(),"収録 "+idx.count+" 会議に key・略称のどちらでも「"+key+"」に来る物はありません。下の「表を全部読む」から選んでください。");
    return;
  }
  location.replace("c-page/"+hit.k+".html");
}
function lookup(){
  fetch("conf-index.json").then(function(r){return r.json();}).then(pick).catch(function(){
    document.getElementById("a").textContent="読み込めなかった";
  });
}
/* 旧 key → 現在の key の写像（data.json の legacy_key_redirects と同じ中身を
   ビルドが埋める）。旧 key の静的頁は無いので、HEAD を吹く前にここで立て替える。
   埋めなかった頃は data.json に載っている旧 key が「この key はありません」に
   落ちていた（2026-12-21 実測: acm-bdiot-2026 → bdiot-2026 ら 14 件）。 */
var LEGY={${redirectLiteral(legacyKeys)}};
var key=(new URLSearchParams(location.search).get("k")||"").trim().toLowerCase();
var leg=Object.prototype.hasOwnProperty.call(LEGY,key)?LEGY[key]:"";
if(leg){location.replace("c-page/"+leg+".html");}
/* key が付いていない開き方（conf.html をそのまま開く・?k= を空で付ける）。
   sitemap.xml に conf.html が入っているのでこの道は実在する。今まで索引
   conf-index.json を引いた挙げ句に見出し「?」と「収録 N 会議にこの key は
   ありません。」を出しており、key を打っていない人に打ち間違いを告げていた
   （2026-12-28 実測: 固定時計ビルドで fetch 1 往復 + 見出し「?」）。 */
else if(!key){
  say("会議の key が付いていません","会議の key が付いていません","この頁は conf.html?k=<key> の形で 1 会議の頁へ飛びます。key が分からない時は下の「表を全部読む」から選んでください。");
}
/* key の形（小英数で始まり . と - を挟める）の時だけ直接飛びを試し、
   それ以外（略称・空白混じり）は索引へ回す。試して外れても lookup に落ちる。 */
else if(/^[a-z0-9][a-z0-9.-]*$/.test(key)){
  fetch("c-page/"+key+".html",{method:"HEAD"}).then(function(r){
    if(r.ok)location.replace("c-page/"+key+".html");else lookup();
  },lookup);
}else{
  lookup();
}
</script>
</body>
</html>`;
}

/** HTML に埋める文字列を最小限に整える。 */
function esc(s: string): string {
  return s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );
}
