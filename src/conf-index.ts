// 1 つの会議を開くのに `index.html`（gzip 244 KB）と `data.json`（同 619 KB）を
// 待たなくて済むよう、会議ごとの軽い索引を作る。1 会議あたり数百バイト。

import type { DataRecord } from "./build.ts";
import { countryFromPlace, VISA_FREE } from "./visa-free.ts";

/** 1 つの版（会期）。 */
export interface ConfEdition {
  y: number;
  p?: string;
  s?: string;
  x?: string;
  /** ビザ: 1 = 免除（自国含む）、0 = 要ビザ。判定できなければ無し。 */
  v?: number;
}

/** 1 つの締切。 */
export interface ConfDeadline {
  k: string;
  u: string;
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

/** 等級の要約。 */
function rankSummary(rank: DataRecord["conf"]["rank"] | undefined): string {
  if (!rank) return "";
  const bits: string[] = [];
  if (rank.ccf) bits.push(`CCF ${rank.ccf}`);
  if (rank.core) bits.push(`CORE ${rank.core}`);
  if (rank.thcpl) bits.push(`THCPL ${rank.thcpl}`);
  return bits.join("・");
}

/** `records` から会議ごとの軽い索引を組む。 */
export function buildConfIndex(records: DataRecord[], nowUtc: Date): ConfIndex {
  const today = jstDay(nowUtc);
  const byKey = new Map<
    string,
    {
      meta: DataRecord["conf"];
      editions: Map<number, ConfEdition>;
      dl: ConfDeadline[];
    }
  >();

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
      if (rec.start) cur.s = jstDay(rec.start);
      if (rec.end) cur.x = jstDay(rec.end);
      slot.editions.set(year, cur);
    }
    if (rec.type === "deadline" && rec.start) {
      const day = jstDay(rec.start);
      /* 過ぎた締切は「これから選ぶ」人には要らない。今日以降だけ残す。 */
      if (day >= today) {
        slot.dl.push({ k: rec.kind_label || rec.kind_ja || "締切", u: day });
      }
    }
  }

  const confs: ConfEntry[] = [];
  for (const [key, slot] of byKey) {
    const entry: ConfEntry = {
      k: key,
      a: slot.meta.acronym || slot.meta.title,
      n: slot.meta.title,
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
