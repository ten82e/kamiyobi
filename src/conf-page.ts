// `conf-index.json` を 1 往復して、`?k=` で指された 1 会議だけをその場で描く。
// 頁のシェルは小さく、重い `index.html`（gzip 244 KB）を待たない。

/** `conf.html` の自己完結 HTML（`conf-index.json` を同じ場所に `fetch` する）。 */
export function toConfHtml(baseUrl: string): string {
  const canonical = `${baseUrl.replace(/\/+$/, "")}/conf.html`;
  /* 描画は最小の JS だけ。`esc` は文字列を HTML に混ぜる前に掛ける。 */
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>会議 1 件 — kamiyobi</title>
<meta name="description" content="1 つの国際会議・論文誌を、近い締切と会期だけで軽く開く。">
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
  <h2 id="ed-h">過去の会期</h2>
  <ul id="ed"></ul>
  <p class="hint" id="hint"></p>
</main>
<footer><a href="index.html">表を全部読む</a> / <a href="today.html">近い締切だけ</a> / <a href="guide.html">読み物</a></footer>
<script>
/* 軽い索引を 1 往復して、\`?k=\` の会議だけを描く。 */
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
function day(ja){var m=/^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(ja);return m?(m[1]+"年"+(+m[2])+"月"+(+m[3])+"日"):ja;}
function render(c,i){
  document.title=c.a+" — 会議 1 件";
  document.getElementById("a").textContent=c.a;
  document.getElementById("sub").textContent=c.n;
  var meta=[];
  if(c.r)meta.push('<span class="badge">'+esc(c.r)+'</span>');
  (c.t||[]).forEach(function(t){meta.push('<span class="tag">'+esc(t)+'</span>');});
  if(c.l)meta.push(' <a href="'+esc(c.l)+'">公式</a>');
  document.getElementById("meta").innerHTML=meta.join("");
  var dl=c.d||[];
  document.getElementById("dl-h").textContent=dl.length?("近い締切 "+dl.length+" 件"):"近い締切";
  document.getElementById("dl").innerHTML=dl.map(function(x){
    return '<li><span class="d">'+esc(x.k)+' '+day(x.u)+'</span><span class="p"></span></li>';
  }).join("")||'<li><span class="hint">今日以降の締切は載っていません。</span></li>';
  var ed=c.e||[];
  document.getElementById("ed").innerHTML=ed.map(function(x){
    return '<li><span class="d">'+x.y+'年</span><span class="p">'+esc(x.p||"")+(x.v===1?"　🛂 ビザなし":x.v===0?"　🛂 要ビザ":"")+(x.s?("　"+day(x.s)+"〜"+day(x.x||x.s)):"")+'</span></li>';
  }).join("")||'<li><span class="hint">会期の記録はありません。</span></li>';
  var known=i.confs.map(function(x){return x.k;});
  document.getElementById("hint").textContent=known.indexOf(c.k)<0?"この key は見つかりませんでした。":"収録 "+i.count+" 会議の 1 件。";
}
function pick(idx){
  var q=new URLSearchParams(location.search).get("k")||"";
  var key=q.trim().toLowerCase();
  var hit=idx.confs.filter(function(c){return c.k.toLowerCase()===key;})[0]
    ||idx.confs.filter(function(c){return (c.a||"").toLowerCase()===key;})[0];
  if(!hit){
    document.getElementById("a").textContent=q||"?";
    document.getElementById("hint").textContent="収録 "+idx.count+" 会議にこの key はありません。";
    return;
  }
  /* 静的頁 c-page/<key>.html が本体（fetch ゼロ・gzip 1.7 KB）。シェルは入口だけ務める。 */
  location.replace("c-page/"+hit.k+".html");
}
fetch("conf-index.json").then(function(r){return r.json();}).then(pick).catch(function(){
  document.getElementById("a").textContent="読み込めなかった";
});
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
