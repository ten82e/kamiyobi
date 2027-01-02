/**
 * スマホで気軽に読むための軽い口（`feed.json` と `today.html`）。
 *
 * 画面（`index.html`）も `data.json` も gzip で数百 KB（実数は索引 `llms.txt` が
 * 測って書く。本文に固定値は置かない）。次の締切を
 * 1 行確かめたいだけの人がスマホで開くと、その一歩目に 1 MB 近い転送と、その後の
 * 意味検索（`embeddings.json`、数 MB）の用意が要る。ここは「今日」と「直近」だけを
 * 数十 KB で出し、カードをめくるだけで読める形にする。
 *
 * 正本は `build` が持つ `DataRecord` で、`upcoming.md` と同じ組から作る。日付の
 * 読み（今日は JST の暦日）も `toUpcomingMd` と揃える — 同じ時刻に別の日を指す表が
 * 二つあると、朝の日本で読む人がどちらを信じるか決められない。
 */

import Recommender from "../site/recommender.ts";
import type { DataRecord } from "./build.ts";
import { dateOnlyDeadlineDay } from "./model.ts";

/** カードに出す 1 件。鍵は短く保つ（同じ内容を二度書かない）。 */
export interface FeedItem {
  /** 会議の名前（年を添えた形）。 */
  t: string;
  /** 行き先。 */
  u: string;
  /** 暦日（`2026-08-09` の形）。時刻の分かる行は JST、日付のみの締切は公式の日その日
   * （`deadlines.ics`・`upcoming.md` と同じ日）。 */
  d: string;
  /** 残り日数。今日は 0、過ぎた日は負。時刻を持たない行だけ日単位で丸める。 */
  n: number;
  /** 種別の語（「論文締切」「開催」など）。 */
  k: string;
  /** 会期の範囲（2 日以上行く行だけ。1 日の会期には付かず、`d` の日がその日）。 */
  s?: string;
  /** 開催地（分かる時だけ）。画面・`upcoming.md`・ICS と同じ日本語に寄せた表記。 */
  p?: string;
  /** ランクの短い要約（「CCF A」など）。 */
  r?: string;
  /** 推定・要確認の印。 */
  e?: boolean;
  /** その行が会議そのもの（締切ではなく会期）か。 */
  v?: boolean;
  /** 日付のみ（時刻未確認）の締切に true。`upcoming.md` の「（時刻未確認）」と
   *  同じ確かさを、この口を読む機械にも伝える（2026-12-27 実測 – 固定時計ビルドの
   *  30 日窓 262 件のうち 66 件が、確かさの札なしで確定の締切として並んでいた）。 */
  z?: boolean;
}

export interface Feed {
  /** 生成時刻。 */
  generated_at: string;
  /** この口の読み方。 */
  note: string;
  /** 何日先まで入れたか。 */
  days: number;
  /** 今日の JST の暦日。 */
  today: string;
  /** 締切と会期。日の近い順。 */
  items: FeedItem[];
}

const JST_MS = 9 * 3_600_000;

/** JST の暦日を `YYYY-MM-DD` にする（`toUpcomingMd` の `today` と同じ作り）。 */
function jstDay(at: Date): string {
  const shifted = new Date(at.getTime() + JST_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** 二つの暦日の差（日）。`YYYY-MM-DD` 同士なので UTC で数えて構わない。 */
function dayGap(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

/** ランクの三つの一覧から、カードに載せる短い要約を作る。 */
function rankShort(rank: unknown): string {
  if (!rank || typeof rank !== "object") return "";
  const r = rank as Record<string, unknown>;
  const words: string[] = [];
  for (const [key, label] of [
    ["ccf", "CCF"],
    ["core", "CORE"],
    ["thcpl", "THCPL"],
  ] as const) {
    const value = r[key];
    if (typeof value !== "string" || !value.trim()) continue;
    const v = value.trim();
    // `N` は「その一覧に載っているが評価なし」— 札を増やさず落とす。
    if (v === "N") continue;
    words.push(`${label} ${v}`);
  }
  return words.join("・");
}

/**
 * 「今日から何日先まで」を出す口（`feed.json`・`today.html`）の窓。既定は 30 日 —
 * スマホで見る人が一度に気にする範囲に合わせる（1 年先まで入れると件数だけで重くなる）。
 * 窓の日数を数える組みはこの定数だけを見る（索引 `llms.txt` の説明もこれを読む）。
 * 実数を書き写した箇所は 2026-12-19 の gzip 実測と同じ仕方で古くなる。
 */
export const FEED_WINDOW_DAYS = 30;

/**
 * `feed.json` の中身を組む。
 *
 * `days` は「今日から何日先まで」か（既定は `FEED_WINDOW_DAYS`）。
 */
export function buildFeed(
  records: DataRecord[] | null | undefined,
  now: Date,
  days = FEED_WINDOW_DAYS,
): Feed {
  const today = jstDay(now);
  const rawDays = Number(days);
  const span =
    Number.isFinite(rawDays) && Number.isInteger(rawDays) && rawDays > 0
      ? rawDays
      : FEED_WINDOW_DAYS;
  const items: FeedItem[] = [];
  for (const rec of records ?? []) {
    if (!rec || typeof rec !== "object") continue;
    const { conf, edition: ed } = rec;
    if (!conf || !ed) continue;
    const at = rec.all_day ? rec.start : rec.deadline ? rec.start : rec.end;
    /* 日付のみの締切は rec.start が不確実窓の最早の瞬間（UTC+14 側で日めくりした前日
     * 10:00Z）で、公式の暦日ではない。これを jstDay にかけていると、同じ締切の
     * `deadlines.ics`・`upcoming.md`・`conf-index.json`（#1116 で修正済み）より 1 日
     * 早く並ぶ（2026-12-22 実測 – 固定時計ビルドの 30 日窓の締切 66 行のうち 64 行が
     * ics と別日で、CogFinTech 2026 の概要締切は公式 2026-08-15 が d=2026-08-14・
     * n=5）。公式が書いた暦日をそのまま使う。窓の最早が昨日だった行（＝公式には今日
     * 締切）は従来 `gap < 0` で落ちていて、**当日の締切が today.html から消える**
     * のも同じ原因で、これでも直る。 */
    const dateOnlyDay = dateOnlyDeadlineDay(rec.deadline);
    const day = dateOnlyDay || jstDay(at);
    const gap = dayGap(today, day);
    // 過ぎた日は出さない（今日から先だけ）。遠い日も切る。
    if (gap < 0 || gap > span) continue;
    const link = ed.link || conf.link || "";
    const item: FeedItem = {
      // 会議名は画面・CSV・upcoming.md・ICS と同じ組み立て式（年を添えた形）。
      // ここだけ素の `conf.title` だと、固定時計ビルドの today.html で 157/262 件が
      // `WACV`・`EDBT` のように年無しになり、同じ締切の upcoming.md `WACV 2027` と
      // 食い違った（2026-12-18 実測。修正後は年をタイトルに持つ `HUST-26` ら 9 件だけ）。
      t: Recommender.titleWithYearJa(String(conf.title ?? conf.key ?? ""), ed.year),
      u: String(link),
      d: day,
      n: gap,
      k: String(rec.kind_label ?? rec.kind_ja ?? ""),
    };
    /* `all_day` は日付のみの締切でも true なので、「会期そのもの」の印には使えない。
     * この写し方では日付のみの締切 66 行が `v: true`（会期そのもの）と誤標された
     * （2026-12-22 実測 – feed.json を読む機械が締切を会期として数える）。 */
    if (rec.type === "event") item.v = true;
    if (rec.estimated) item.e = true;
    /* 時刻未確認の締切は `upcoming.md`（日付列に「（時刻未確認）」）・画面（公式表記列の
     * 「時刻未確認」札）・MCP（date-only の行に倒計時を出さない）が同じ確かさを保っているが、
     * この口だけ札が無く、不確実性区間の最早を数えた `n` が確定の残り日数として並んでいた
     * （2026-12-27 実測 – 固定時計ビルドの 30 日窓 262 件のうち 66 件）。 */
    if (dateOnlyDay) item.z = true;
    const rank = rankShort(conf.rank);
    if (rank) item.r = rank;
    const startDay = jstDay(rec.start);
    const endDay = jstDay(rec.end);
    /* 会期（event）の日付範囲はその会議の開かれている日そのものなので、カードの
     * 「いつ」の本体。締切行の start〜end は不確実窓（公式日 ±1 日）で、期間では
     * 無い。これを載せると「概要締切が 3 日続く」と誤読される（2026-12-22 実測 –
     * CogFinTech 2026 が today.html で 2026-08-14〜2026-08-16、upcoming.md は
     * 2026-08-15 の 1 日だけ）。 */
    if (rec.type === "event" && startDay !== endDay) item.s = `${startDay}〜${endDay}`;
    /* 開催地は画面・`upcoming.md`・`deadlines.ics`・MCP と同じ正本（`placeJa` +
     * 県名の補い）を呼ぶ。ここに `ed.place` をそのまま載せていたため、固定時計ビルドの
     * `today.html` は 219 件のうち 213 件が原表記のまま残り、同じ締切の `upcoming.md`
     * 「Lille, フランス」に対して「Lille, France」と食い違った（2026-12-26 実測）。
     * `feed.json` は `today.html` が抱えるのと同じ中身を運ぶ口なので、頁側で寄せ直しても
     * 機械が読む側のズレは消えない。原表記が必要な受け手は `data.json` を使う。 */
    const place = String(
      Recommender.placeJa(Recommender.placeWithPrefectureJa(ed.place)) ?? "",
    ).trim();
    if (place) item.p = place;
    items.push(item);
  }
  items.sort((a, b) => a.d.localeCompare(b.d) || a.t.localeCompare(b.t));
  return {
    generated_at: now.toISOString(),
    note:
      `今日から ${span} 日先までの締切と会期だけを、日の近い順に並べた軽い口。` +
      `${span} 日より先の日はこの口に入らない – 収録している今後の日付は deadlines.ics、` +
      "版と締切の全部は data.json にある。" +
      "日付は日本時間の暦日で、時刻の出ていない締切は公式に出た日そのもの。" +
      "日付のみ（時刻未確認）の締切の行には z が付く。" +
      "残り（n）は今日を 0 とした日数。",
    days: span,
    today,
    items,
  };
}
