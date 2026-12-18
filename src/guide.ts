// 会議を選ぶときの「読み物」を、収録済みの数だけで組み立てる。
// 採択率・参加費のような未収録の情報は、ここで勝手に作らず「持っていない」と書く。
// ビザだけは外務省の公式な一覧で判定できる（`src/visa-free.ts`）。

import type { DataRecord } from "./build.ts";
import type { Conference } from "./model.ts";
import { countryFromPlace, VISA_FREE } from "./visa-free.ts";

/** 同じ都市で日程が重なる会議を 1 塊にまとめる（推移的に連結）。 */
export interface CoLocationCluster {
  /** 会場の都市（`place` の末尾の市名）。 */
  city: string;
  /** 国（`place` の末尾から 2 番目）。 */
  country: string;
  /** 塊の最初の日は JST の暦日。 */
  start: string;
  /** 塊の最後の日は JST の暦日。 */
  end: string;
  /** 塊に並ぶ会議（`title` または `acronym`）。 */
  members: { k: string; n: string }[];
  /** 塊の主催格（CCF/CORE/THCPL の最上位を要約）。 */
  rank?: string;
}

/** 1 日に締切が最も重なる日。 */
export interface DeadlinePeak {
  day: string;
  count: number;
  /** その日に締切を持つ会議（多い順、最高 N 件）。 */
  names: string[];
}

/** 読み物が並べる数字の全体。 */
export interface Guide {
  /** 記事を作った UTC 時刻（ISO）。 */
  generated_at: string;
  /** 合同開催の塊（大きい順、最高 N 塊）。 */
  clusters: CoLocationCluster[];
  /** 1 回の渡航で参加できる最多の本数。 */
  trip_max: number;
  /** 締切が重なった日の上位。 */
  peaks: DeadlinePeak[];
  /** 5 年以上収録が続く定番の件数。 */
  staple_count: number;
  /** `niche` の穴場の件数。 */
  niche_count: number;
  /** 国内（`domestic-jp`）の件数。 */
  domestic_count: number;
  /** 論文誌（`journal`）の件数。 */
  journal_count: number;
  /** 収録した会議の総数。 */
  conference_count: number;
  /** 日本の旅券でビザなしで行ける会期の数（外務省の一覧で判定）。 */
  visa_free_count: number;
  /** 要ビザと判定した会期の数。 */
  visa_required_count: number;
  /** 会場名から国を判定できなかった会期の数。 */
  visa_unknown_count: number;
  /** 採択率・参加費のような、この表が持っていない事柄。 */
  not_recorded: string[];
}

const MAX_CLUSTERS = 12;
const MAX_PEAKS = 6;
const MAX_PEAK_NAMES = 8;

/** JST の暦日（`YYYY-MM-DD`）。 */
function jstDay(d: Date): string {
  const ms = d.getTime() + 9 * 3600_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** `place`（例: `Kyoto, Japan`）から市名と国名を分ける。 */
function splitPlace(place: string): { city: string; country: string } {
  const parts = place
    .split("/")
    .flatMap((seg) => seg.split(","))
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) return { city: "", country: "" };
  const city = parts[0];
  const country = parts.length > 1 ? parts[parts.length - 1] : "";
  return { city, country };
}

/** 等級の順序（画面の「ランク」選択欄 `RANK_GRADE_ORDER_JA` と同じ並び。0 が最上位）。 */
const GRADE_ORDER = ["A*", "A", "B", "C", "N"];

/** 等級を 1 つに要約する。表に無い値（例 `Tier 1`）は既知の等級が無い時だけ残す。 */
function bestGrade(grades: (string | undefined)[]): string | undefined {
  let known: string | undefined;
  let unknown: string | undefined;
  for (const g of grades) {
    if (!g) continue;
    const i = GRADE_ORDER.indexOf(g);
    if (i < 0) {
      if (unknown === undefined) unknown = g;
    } else if (known === undefined || i < GRADE_ORDER.indexOf(known)) {
      known = g;
    }
  }
  return known ?? unknown;
}

/** 等級の要約（`CCF A・CORE A*` の形）。値の無い等級は立てない。 */
function rankSummary(rank: Partial<Record<"ccf" | "core" | "thcpl", string>> | undefined): string {
  if (!rank) return "";
  const bits: string[] = [];
  if (rank.ccf) bits.push(`CCF ${rank.ccf}`);
  if (rank.core) bits.push(`CORE ${rank.core}`);
  if (rank.thcpl) bits.push(`THCPL ${rank.thcpl}`);
  return bits.join("・");
}

/** 2 つの日付範囲が重なるか。 */
function overlaps(aS: number, aT: number, bS: number, bT: number): boolean {
  return Math.max(aS, bS) <= Math.min(aT, bT);
}

/** 会期（`type === "event"`）の行だけ选出す。 */
interface EventRow {
  name: string;
  key: string;
  city: string;
  country: string;
  s: number;
  t: number;
  rank: DataRecord["conf"]["rank"] | undefined;
}

/** `records` から合同開催の塊を作る（同じ都市・日程が重なる者を連結）。 */
function collectClusters(records: DataRecord[]): CoLocationCluster[] {
  const rows: EventRow[] = [];
  for (const rec of records) {
    if (rec.type !== "event") continue;
    const place = (rec.edition?.place ?? "").trim();
    if (!place) continue;
    const { city, country } = splitPlace(place);
    /* 「Virtual」「Online」「TBD」は渡航先ではないので、1 回の渡航の話に混ぜない。 */
    if (!city || /^(virtual|online|tbd|web)$/i.test(city)) continue;
    rows.push({
      name: rec.conf.acronym || rec.conf.title,
      key: rec.conf.key,
      city: city.toLowerCase(),
      country,
      s: Date.parse(`${jstDay(rec.start)}T00:00:00Z`),
      t: Date.parse(`${jstDay(rec.end)}T00:00:00Z`),
      rank: rec.conf.rank,
    });
  }

  // Union-Find で「同じ都市で日程が重なる」を連結する。
  const parent = rows.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      if (rows[i].city === rows[j].city && overlaps(rows[i].s, rows[i].t, rows[j].s, rows[j].t))
        union(i, j);
    }
  }

  const groups = new Map<number, EventRow[]>();
  for (let i = 0; i < rows.length; i++) {
    const root = find(i);
    const list = groups.get(root) ?? [];
    list.push(rows[i]);
    groups.set(root, list);
  }

  const clusters: CoLocationCluster[] = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const start = Math.min(...list.map((r) => r.s));
    const end = Math.max(...list.map((r) => r.t));
    const seen = new Set<string>();
    const members: { k: string; n: string }[] = [];
    for (const r of list.sort((a, b) => a.s - b.s)) {
      if (seen.has(r.key)) continue;
      seen.add(r.key);
      members.push({ k: r.key, n: r.name });
    }
    clusters.push({
      city: list[0].city.replace(/^\w/, (c) => c.toUpperCase()),
      country: list[0].country,
      start: new Date(start).toISOString().slice(0, 10),
      end: new Date(end).toISOString().slice(0, 10),
      members,
      /* 主催格は並んだ順で最初の行ではなく、塊のメンバーの各等級の最上位。
       * 実測 2026-12-18（固定時計ビルド）: 12 塊のうち Haifa 2022・Atlanta 2027・
       * Lisbon 2026 の 3 塊が、メンバーに CCF A / CORE A* を抱えるのに先頭行の
       * 「CCF B・CORE A・THCPL B」だけを掲げていた。 */
      rank: rankSummary({
        ccf: bestGrade(list.map((r) => r.rank?.ccf)),
        core: bestGrade(list.map((r) => r.rank?.core)),
        thcpl: bestGrade(list.map((r) => r.rank?.thcpl)),
      }),
    });
  }
  clusters.sort((a, b) => b.members.length - a.members.length || a.start.localeCompare(b.start));
  return clusters.slice(0, MAX_CLUSTERS);
}

/** `records` の締切から、1 日に最も重なる日上位を作る。 */
function collectPeaks(records: DataRecord[]): DeadlinePeak[] {
  const byDay = new Map<string, Set<string>>();
  for (const rec of records) {
    if (rec.type !== "deadline") continue;
    const day = jstDay(rec.start);
    const set = byDay.get(day) ?? new Set<string>();
    set.add(rec.conf.acronym || rec.conf.title);
    byDay.set(day, set);
  }
  return [...byDay.entries()]
    .map(([day, set]) => ({
      day,
      count: set.size,
      names: [...set].slice(0, MAX_PEAK_NAMES),
    }))
    .sort((a, b) => b.count - a.count || a.day.localeCompare(b.day))
    .slice(0, MAX_PEAKS);
}

/** `records` から読み物の数字を揃える。`allConfs`（収録一覧）を渡すと、締切も会期も
 *  無く `records` に 1 行も残らない会議（常時受付ジャーナルなど）も収録数・定番・
 *  穴場・国内・論文誌に数える。載せないと `guide.html` の「収録 N 会議」が
 *  `data.json` より 31 少ない 732 を指した（`conf-index.json` と同じ欠陥、2026-12-18 実測）。 */
export function buildGuide(
  records: DataRecord[],
  nowUtc: Date,
  allConfs: readonly Conference[] = [],
): Guide {
  const yearsByConf = new Map<string, Set<number>>();
  const tagged = {
    niche: new Set<string>(),
    domestic: new Set<string>(),
    journal: new Set<string>(),
  };
  const addTags = (key: string, tags: string[] | undefined): void => {
    if (!tags) return;
    if (tags.includes("niche")) tagged.niche.add(key);
    if (tags.includes("domestic-jp")) tagged.domestic.add(key);
    if (tags.includes("journal")) tagged.journal.add(key);
  };
  /* 収録一覧を先に座席だけ置く。レコードを持つ会議は下のループで同じ座席を使う。 */
  for (const conf of allConfs) {
    if (!conf || typeof conf !== "object") continue;
    if (typeof conf.key !== "string" || !conf.key) continue;
    const years = yearsByConf.get(conf.key) ?? new Set<number>();
    for (const ed of conf.editions ?? []) {
      if (typeof ed?.year === "number" && ed.year > 0) years.add(ed.year);
    }
    yearsByConf.set(conf.key, years);
    addTags(conf.key, conf.tags);
  }
  for (const rec of records) {
    const key = rec.conf.key;
    const years = yearsByConf.get(key) ?? new Set<number>();
    const year = rec.edition?.year;
    if (typeof year === "number" && year > 0) years.add(year);
    yearsByConf.set(key, years);
    addTags(key, rec.conf.tags);
  }
  let staple = 0;
  for (const years of yearsByConf.values()) if (years.size >= 5) staple++;

  /* ビザは外務省の公式な一覧で判定する。国を特定できない会期は「不明」と数える。 */
  let visaFree = 0;
  let visaRequired = 0;
  let visaUnknown = 0;
  for (const rec of records) {
    if (rec.type !== "event" || !rec.edition?.place) continue;
    const country = countryFromPlace(rec.edition.place);
    if (!country) visaUnknown++;
    else if (country === "Japan" || VISA_FREE.includes(country)) visaFree++;
    else visaRequired++;
  }

  const clusters = collectClusters(records);
  const conferenceCount = yearsByConf.size || records.length;
  return {
    generated_at: nowUtc.toISOString().replace(/\.\d{3}Z$/, "Z"),
    clusters,
    trip_max: clusters.reduce((m, c) => Math.max(m, c.members.length), 0),
    peaks: collectPeaks(records),
    staple_count: staple,
    niche_count: tagged.niche.size,
    domestic_count: tagged.domestic.size,
    journal_count: tagged.journal.size,
    conference_count: conferenceCount,
    visa_free_count: visaFree,
    visa_required_count: visaRequired,
    visa_unknown_count: visaUnknown,
    not_recorded: ["採択率", "参加費", "学生・会員割引", "レセプション", "賞"],
  };
}
