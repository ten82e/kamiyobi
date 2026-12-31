// 1 つの会議を開くのに、gzip で数百 KB ある `index.html` と `data.json`（実数は
// 索引 `llms.txt` が測って書く）を待たなくて済むよう、会議ごとの軽い索引を作る。
// 1 会議あたり数百バイト。
// 載せるのは `records` に現れる会議だけではない。締切も会期も無い常時受付ジャーナル・
// 研究会は `records` に 1 行も残らないので、収録一覧（`allConfs`）を渡されて初めて
// 索引に入る。それが無いと `conf.html?k=` が `data.json` に在る key に対して
// 「収録 N 会議にこの key はありません」と嘘を言い、推薦カードの「1枚で読む」が空振りする
// （2026-12-17 実測 – 31 会議が抜けて 732 と出ていた）。

import Recommender from "../site/recommender.ts";
import type { DataRecord } from "./build.ts";
import type { Conference } from "./model.ts";
import { dateOnlyDeadlineDay } from "./model.ts";
import { countryFromPlace, VISA_FREE } from "./visa-free.ts";

/** 分割会期（`split-dates`）の 1 区間。公式の暦日と、回に付いた表記。 */
export interface ConfSegment {
  s: string;
  x: string;
  l?: string;
}

/** 1 つの版（会期）。 */
export interface ConfEdition {
  y: number;
  /** 開催地の上流の原表記（`Virtual` など）。頁（`c-page/<key>.html`）に起こす時だけ
   *  画面と同じ正本（`Recommender.placeJa` + 県名の補い）に寄せる。 */
  p?: string;
  s?: string;
  x?: string;
  /** 離れた開催日・週次セミナーを区間ごとに並べた物（`data.json` の `event_segments` 対応）。
   *  これがある版の `s`・`x` は区間外端（最初区の始まり・最後の区の終わり）だけで、
   *  日程の実は `g` にある。単一範囲の版には付けない。 */
  g?: ConfSegment[];
  /** ビザ: 1 = 免除（自国含む）、0 = 要ビザ。判定できなければ無し。 */
  v?: number;
  /** 会期の確かさのうち、但し書きの要る 2 種だけ運ぶ。
   *  `"month"` = 月のみ判明（`s`・`x` は候補範囲の端で、公式が日を出した日ではない）、
   *  `"unverified"` = 日は出ているが未確認。それ以外（確定した範囲・1 日）は無し。 */
  q?: "month" | "unverified";
}

/** 1 つの締切。 */
export interface ConfDeadline {
  k: string;
  u: string;
  /** 提出締切でない日（採否通知・査読結果公開・反論期間開始）に 1。無い日は提出の要る日。 */
  o?: number;
  /** 上流が推定とした日（前年までの実績から機械的に置いた未確認の値）に 1。 */
  m?: number;
  /** 日付のみ（時刻未確認）の締切に 1。日付は公式に出た暦日だが、何時までに
   *  出すかが公式に出ていない。画面・`upcoming.md`・`feed.json`/`today.html` は
   *  同じ確かさを「時刻未確認」の札で保っている（`feed.json` は 2026-12-27 実測）。 */
  z?: number;
}

/** 1 つの会議の軽い姿。 */
export interface ConfEntry {
  /** `catalog.json` の `key`。 */
  k: string;
  /** 略称。 */
  a: string;
  /** 正式名。 */
  n: string;
  /** 等級の要約（`CCF A・CORE A*`）。 */
  r?: string;
  /** 札（`niche`・`domestic-jp`・`journal` など）。 */
  t?: string[];
  /** 公式ページ。 */
  l?: string;
  /** 版（古い順、最高 8 件）。 */
  e?: ConfEdition[];
  /** `now` 以降の締切（近い順、最高 12 件）。 */
  d?: ConfDeadline[];
}

/** 会議ごとの軽い索引。 */
export interface ConfIndex {
  generated_at: string;
  /** 収録した会議の数。 */
  count: number;
  confs: ConfEntry[];
}

const MAX_EDITIONS = 8;
const MAX_DEADLINES = 12;

/** JST の暦日（`YYYY-MM-DD`）。 */
function jstDay(d: Date): string {
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

/** 静的頁が但し書きを要る 2 種だけ運ぶ確かさの札。其它（確定範囲・1 日・未発表）は無し。 */
function editionQualifier(precision: unknown): "month" | "unverified" | undefined {
  if (precision === "month-only") return "month";
  if (precision === "unverified") return "unverified";
  return undefined;
}

/** 上流原文の分割会期 `{start,end,label}` を索引の区間にする。公式暦日
 *  （`YYYY-MM-DD`）をそのまま送り、日に書けない値は捨てる（壊れた `end` は
 *  `start` を下限に 1 日区間へ畳む）。 */
function segmentDays(value: unknown): ConfSegment[] {
  const out: ConfSegment[] = [];
  if (!Array.isArray(value)) return out;
  for (const part of value as Array<Record<string, unknown>>) {
    const s = typeof part?.start === "string" ? part.start.trim() : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) continue;
    const end = typeof part?.end === "string" ? part.end.trim() : "";
    const x = /^\d{4}-\d{2}-\d{2}$/.test(end) && end >= s ? end : s;
    const label = typeof part?.label === "string" ? part.label.trim() : "";
    out.push(label ? { s, x, l: label } : { s, x });
  }
  return out;
}

/** 等級の要約（`CCF A・CORE A*`）。語は画面のランク列と同じ入口
 *  （`Recommender.rankPairLabelJa`）から取る。上流の `N` は等級でなく「一覧に載って
 *  いるが評価が無い」番兵なので、この頁の札は画面と同じ「評価なし」になる
 *  （実測 2026-12-20 固定時計ビルド: `c-page/<key>.html` の札に `CCF N`・`THCPL N` が
 *  184 頁 301 個そのまま出ていた）。値の無い等級は立てない。 */
function rankSummary(rank: DataRecord["conf"]["rank"] | undefined): string {
  if (!rank) return "";
  const bits: string[] = [];
  if (rank.ccf) bits.push(Recommender.rankPairLabelJa(`ccf:${rank.ccf}`));
  if (rank.core) bits.push(Recommender.rankPairLabelJa(`core:${rank.core}`));
  if (rank.thcpl) bits.push(Recommender.rankPairLabelJa(`thcpl:${rank.thcpl}`));
  return bits.join("・");
}

/** `records` から会議ごとの軽い索引を組む。`allConfs`（収録一覧）を渡すと、
 *  締切も会期も無く `records` に 1 行も残らない会議（常時受付ジャーナルなど）も
 *  名・等級・札・公式リンクだけで索引に載る。載せないと `conf.html?k=` が
 *  `data.json` に在る key を「収録に無い」と言い張る。 */
export function buildConfIndex(
  records: DataRecord[],
  nowUtc: Date,
  allConfs: readonly Conference[] = [],
): ConfIndex {
  const today = jstDay(nowUtc);
  const byKey = new Map<
    string,
    {
      meta: DataRecord["conf"];
      editions: Map<number, ConfEdition>;
      dl: ConfDeadline[];
    }
  >();

  /* 収録一覧を先に座席だけ置く。レコードを持つ会議は下のループで同じ座席を使う。 */
  for (const conf of allConfs) {
    if (!conf || typeof conf !== "object") continue;
    const key = typeof conf.key === "string" ? conf.key : "";
    if (!key || byKey.has(key)) continue;
    byKey.set(key, { meta: conf, editions: new Map(), dl: [] });
  }

  for (const rec of records) {
    const key = rec.conf.key;
    let slot = byKey.get(key);
    if (!slot) {
      slot = { meta: rec.conf, editions: new Map(), dl: [] };
      byKey.set(key, slot);
    }
    const ed = rec.edition ?? {};
    const year = typeof ed.year === "number" && ed.year > 0 ? ed.year : 0;
    if (year && rec.type === "event") {
      const cur = slot.editions.get(year) ?? { y: year };
      if (ed.place) cur.p = ed.place;
      if (rec.start) {
        cur.s = jstDay(rec.start);
        /* 確かさの札は、日を書いた行その物に付ける。`month-only` の `s`・`x` は
         * 候補範囲の端（月の初め・末日）で公式が出した日ではないのに、この索引を
         * 読む `c-page/<key>.html` はそれを確定した会期として並べていた
         * （2026-12-26 実測 – 固定時計ビルドで 11 行。`ieice-sita` は公式が
         * `December 2026` の月のみ判明なのに「2026年12月1日〜2026年12月31日」、
         * `dasfaa` は `unverified` なのに画面・CSV・MCP の「日付未確認」が落ちた）。
         * SPEC「公式根拠と複数会期」の「会期の確かさは一覧・詳細・CSV・ICS本文・
         * 直近一覧・MCP の文章でも保持する」に従う。 */
        const qualifier = editionQualifier(rec.edition?.event_date_precision);
        if (qualifier) cur.q = qualifier;
        else delete cur.q;
      }
      if (rec.end) cur.x = jstDay(rec.end);
      /* 会期が飛ぶ版（`split-dates`）は区間ごとにレコードが並ぶ
       * （`src/build.ts` の `recordsOf`）。同じ年へ畳むと最後の区間だけ残り、
       * 索引を読む静的頁が公式 "May 31 and June 2-4, 2026" を
       * 「2026年6月2日〜2026年6月4日」のように出してしまう
       * （2026-12-26 実測 – 固定時計ビルドの `c-page`: `sigmod` は 5 月 31 日が、
       * `ecir` は 2023-03-31 のオンライン日が落ち、`probml` は週次 6 回が
       * 「2021年2月17日」1 日になっていた）。各区間を `g` に運び、`s`・`x` は
       * 区間外端（終る日は「過去/これから」を割るのに使う）に揃える。 */
      const segs = segmentDays(ed.event_segments);
      if (segs.length) {
        cur.g = segs;
        cur.s = segs[0].s;
        /* 索引の日付は文字列（cmpStr と同じ比較）なので Math.max は使わない。 */
        let last = segs[0].x;
        for (const seg of segs) if (seg.x > last) last = seg.x;
        cur.x = last;
      }
      slot.editions.set(year, cur);
    }
    if (rec.type === "deadline" && rec.start) {
      /* 日付のみの行は公式に出た日をそのまま掲げる。`rec.start` は不確実性区間の
       * 最早で、JST に換算すると購読カレンダーや `upcoming.md` より 1 日早く見える
       * （`dateOnlyDeadlineDay` の実測注記 – CODS は公式 2026-10-06 が索引だけで
       * 2026-10-05 になっていた）。 */
      const dateOnlyDay = dateOnlyDeadlineDay(rec.deadline);
      const day = dateOnlyDay || jstDay(rec.start);
      /* 過ぎた締切は「これから選ぶ」人には要らない。今日以降だけ残す。 */
      if (day >= today) {
        const item: ConfDeadline = { k: rec.kind_label || rec.kind_ja || "締切", u: day };
        /* その日を何と呼ぶかは語の正本が決める（`data.json` の `date_field` と同じ
         * 呼び出し方）。採否通知・査読結果公開・反論期間開始のように、その日に出稿で
         * 何もしない日を締切として数えない為の札。種別名の文字列照合にすると、
         * 同じ年が重なった行の `採否通知: …` のような続き札で外れる。 */
        if (Recommender.kindDateFieldJa(rec.deadline?.kind) !== "締切") item.o = 1;
        /* 上流が推定とした日は、その旨を一緒に運ぶ – 画面は既定で隠すが、この索引を
         * 読む口（`c-page/<key>.html`）は隠さない。同じ日付を `deadlines.ics` は
         * SUMMARY の「（推定）」、`upcoming.md` は「推定」列、`today.html` と
         * `feed.json` は `e` で出す。実測 2026-12-22（固定時計ビルド）: 索引だけ札が
         * 無い為、`c-page` の 38 頁 58 行とその `og:description` が推定を確定した
         * 締切としてそのまま掲げていた。 */
        if (rec.estimated) item.m = 1;
        /* 日付のみ（時刻未確認）の締切も、その確かさを一緒に運ぶ – 画面・
         * `upcoming.md`・MCP は同じ日を「時刻未確認」の札で出し、`feed.json` と
         * `today.html` も 2026-12-27 に `z` を付けたが、この索引を読む `c-page` だけが
         * 札の無いまま残っていた。実測（固定時計ビルド --now 2026-08-09）: 索引 `d`
         * 1,119 件のうち 208 件が札なしで確定の締切として並び、171 頁がそのまま
         * 「近い締切」に、163 頁が `og:description` で共有していた。 */
        if (dateOnlyDay) item.z = 1;
        slot.dl.push(item);
      }
    }
  }

  const confs: ConfEntry[] = [];
  for (const [key, slot] of byKey) {
    const entry: ConfEntry = {
      k: key,
      a: slot.meta.acronym || slot.meta.title,
      /* 上の宣言も `llms.txt` の申告も `n` を正式名としているが、`title` を
       * 入れていた実測（2026-12-20 固定時計ビルド）では `c-page/<key>.html` の
       * 全 763 頁が h1 の略称をそのまま二度掲げ、正式名 (`full_name`) はどこにも
       * 出ていなかった。正式名を載せ、無い時だけ `title` に落ちる。 */
      n: slot.meta.full_name || slot.meta.title,
    };
    const rank = rankSummary(slot.meta.rank);
    if (rank) entry.r = rank;
    if (slot.meta.tags?.length) entry.t = [...slot.meta.tags].sort();
    if (slot.meta.link) entry.l = slot.meta.link;
    if (slot.editions.size) {
      entry.e = [...slot.editions.values()]
        .sort((a, b) => a.y - b.y)
        .slice(-MAX_EDITIONS)
        .map((e) => {
          const out: ConfEdition = { y: e.y };
          if (e.p) out.p = e.p;
          if (e.s) out.s = e.s;
          if (e.x) out.x = e.x;
          if (e.g?.length) out.g = e.g;
          if (e.q) out.q = e.q;
          /* 渡航の负担を、公式で裏が取れた一覧から判定する（推測しない）。 */
          const v = countryFromPlace(e.p);
          if (v) out.v = VISA_FREE.includes(v) || v === "Japan" ? 1 : 0;
          return out;
        });
    }
    if (slot.dl.length) {
      const seen = new Set<string>();
      entry.d = slot.dl
        .sort((a, b) => a.u.localeCompare(b.u) || a.k.localeCompare(b.k))
        .filter((d) => {
          const id = `${d.k}|${d.u}`;
          if (seen.has(id)) return false;
          seen.add(id);
          return true;
        })
        .slice(0, MAX_DEADLINES);
    }
    confs.push(entry);
  }

  confs.sort((x, y) => x.k.localeCompare(y.k));
  return {
    generated_at: nowUtc.toISOString().replace(/\.\d{3}Z$/, "Z"),
    count: confs.length,
    confs,
  };
}
