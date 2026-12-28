/** 引数の現在時刻が有効な Date でなければ現在時刻で代替する（各モジュール共通の入口処理）。 */
export function validNow(now: Date | null | undefined): Date {
  return now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
}

/**
 * 会議名を収録用に通す最小の整形。上流 YAML に `DRAS  2026` のように
 * 語間に空白が 2 つ以上続く名前が実在し、そのままでは締切カレンダー
 * (deadlines.ics)、upcoming.md、c-page、data.csv に空きが写る。
 * キー化 (slug) も結合時の照合 (identityToken) も元々空白を詰めるため、
 * ここで詰めても収録の対応関係は動かない。
 */
export function cleanTitle(val: unknown): string {
  return String(val ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

export function toStringArray(val: unknown): string[] {
  if (Array.isArray(val)) {
    return val
      .filter((x) => x !== null && x !== undefined)
      .map((x) => String(x).trim())
      .filter(Boolean);
  }
  if (typeof val === "string" && val.trim() !== "") {
    return [val.trim()];
  }
  return [];
}

/**
 * サイト自前のアイコン（`icon.svg`）への `<link rel="icon">`。これが無い頁は
 * ブラウザが `/favicon.ico` を試しに行くだけでタブの絵文字が出ない（実測 2026-12-28:
 * 公開面の 773 頁のうち 4 頁だけ持っていて、`guide.html`・`conf.html`・
 * `c-page/` の 769 頁はタブに何も出ず、`/favicon.ico` と `/c-page/favicon.ico` は
 * どちらも 404 で返る）。
 * `depth` はその頁から `icon.svg` までの階層（`c-page/<key>.html` は 1）。
 * 置き場所を絶対 URL にしない – `index.html`・`upcoming.html`・`today.html` と
 * 同じ相対の書き方で、`file://` のプレビューでも壊れない。
 */
export function siteIconLink(depth = 0): string {
  return `<link rel="icon" type="image/svg+xml" href="${"../".repeat(depth)}icon.svg">`;
}
