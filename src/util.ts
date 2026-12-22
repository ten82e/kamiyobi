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
