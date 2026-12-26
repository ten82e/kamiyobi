// 会議を選ぶときの「読み物」を、収録済みの数だけで組み立てる。
// 採択率・参加費のような未収録の情報は、ここで勝手に作らず「持っていない」と書く。
// ビザだけは外務省の公式な一覧で判定できる（`src/visa-free.ts`）。

import Recommender from "../site/recommender.ts";
import type { DataRecord } from "./build.ts";
import { type Conference, dateOnlyDeadlineDay } from "./model.ts";
import { canonicalCountry, countryFromPlace, VISA_FREE } from "./visa-free.ts";

/** 同じ都市で日程が重なる会議を 1 塊にまとめる（推移的に連結）。 */
export interface CoLocationCluster {
  /** 国（`place` の末尾から 2 番目）。 */
  country: string;
  /** 塊の街（`place` の末尾の市名）。綴りはメンバー多数の実物表記 –
   *  照合用の小文字化を戻しに使うと `Salt Lake City` が「Salt lake city」に
   *  化ける（実測 2026-12-23 固定時計ビルド: guide.html の 4 本塊がそう出ていた。
   *  `Rio de Janeiro` の語頭でない語も同じ理的に損なう）。 */
  city: string;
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

/** 読み物が並べる数字の全体。塊と山はビルドの時計以降（JST の暦日）だけを並べる。 */
export interface Guide {
  /** 記事を作った UTC 時刻（ISO）。 */
  generated_at: string;
  /** これから開かれる合同開催の塊（大きい順、最高 N 塊）。 */
  clusters: CoLocationCluster[];
  /** 1 回の渡航で参加できる最多の本数。 */
  trip_max: number;
  /** これからの締切で、重なった日の上位。 */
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
  /** ビザなしの内数として、日本で開かれる会期の数。
   * `Japan` は外務省の一覧に載らない（自国だから）ため、国内開催の会期は
   * ビザなしに数えられている。実測 2026-12-23: 固定時計ビルドの guide.html は
   * 「ビザなし 1909 件 … 56 件の国内開催も含みます」と書いていたが、56 は
   * `domestic-jp` の**会議**数で、この文の周りが数えているのは**会期**だった
   * （国内開催の会期は 133 で、国際会議の日本開催が 77 抜けていた）。
   * `domestic_count` を使い回さないこと。 */
  japan_hosted_count: number;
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

/** 上流が会場の末尾に足す参加形式の語（対面/online の別）。地名ではないので
 *  塊の街・国から落とす。実測 2026-12-20（固定時計ビルド）: `Mainz, Germany (hybrid)`
 *  の塊が国に `Germany (hybrid)` を掲げ、`Madrid / Online` は国が `Online` に
 *  なっていた（ビザ列が通す `countryFromPlace` だけが同じ後始末を持っていた）。
 *  国内会場の `…（石川県）／オンライン` も同じ形なので、全角の区切りと語も扱う。 */
const MODE_WORDS =
  "(?:online[- ]only|virtual[- ]only|online only|online|virtual|hybrid|オンラインのみ|オンライン|ハイブリッド)";
const MODE_STANDALONE = new RegExp(`^\\(?\\s*${MODE_WORDS}\\s*\\)?$`, "i");
const MODE_TAIL_PAREN = new RegExp(`\\s*[（(]\\s*${MODE_WORDS}\\s*[)）]\\s*$`, "i");
const MODE_TAIL_AND = new RegExp(`\\s+(?:and|&|／|/)\\s*${MODE_WORDS}\\s*$`, "i");

/** 末尾に残る参加形式だけ落として国名に戻る形にする。 */
function stripMode(part: string): string {
  return part.replace(MODE_TAIL_PAREN, "").replace(MODE_TAIL_AND, "").trim();
}

/** `place`（例: `Kyoto, Japan`）から市名と国名を分ける。
 *  `,` の他に `/`（全角を含む）と `;` も区切り（上流は `Sydney, Australia; Atlanta, USA`
 *  のように複数会場や参加形式をこれらで並べる）。standalone の参加形式の語は捨てる。 */
function splitPlace(place: string): { city: string; country: string } {
  const parts: string[] = [];
  for (const raw of place.split(/[/／,;]/)) {
    const part = raw.trim();
    if (part && !MODE_STANDALONE.test(part)) parts.push(part);
  }
  if (!parts.length) return { city: "", country: "" };
  // 末尾要素に残った `(Hybrid)`・` and Online` も国ではなく参加形式。
  // 国はビザ列と同じ入口（`canonicalCountry`）を通して正典の綴りに寄せる –
  // 同じ頁の塊ごとに `United States` と `USA` が揺れていた。
  const city = stripMode(parts[0]);
  const raw = parts.length > 1 ? stripMode(parts[parts.length - 1]) : "";
  const country = raw ? (canonicalCountry(raw) ?? raw) : "";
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

/** 等級の要約（`CCF A・CORE A*` の形）。値の無い等級は立てない。
 *  語は画面のランク列と同じ入口（`Recommender.rankPairLabelJa`）から取る –
 *  番兵 `N` は画面と同じ「評価なし」に換わる（`c-page` の札と同じ取り決め。
 *  実測 2026-12-20 固定時計ビルド: guide.html に `CCF N`・`THCPL N` が 3 個出ていた）。 */
function rankSummary(rank: Partial<Record<"ccf" | "core" | "thcpl", string>> | undefined): string {
  if (!rank) return "";
  const bits: string[] = [];
  if (rank.ccf) bits.push(Recommender.rankPairLabelJa(`ccf:${rank.ccf}`));
  if (rank.core) bits.push(Recommender.rankPairLabelJa(`core:${rank.core}`));
  if (rank.thcpl) bits.push(Recommender.rankPairLabelJa(`thcpl:${rank.thcpl}`));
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
  /** 照合用の小文字形（表示は `cityRaw` の多数決を使う）。 */
  city: string;
  /** `place` に書いてある通りの市名。 */
  cityRaw: string;
  country: string;
  s: number;
  t: number;
  rank: DataRecord["conf"]["rank"] | undefined;
}

/** `records` から合同開催の塊を作る（同じ都市・日程が重なる者を連結）。
 *  `today`（ビルド時計の JST の暦日）より前に終わった会期は落とす。この頁は
 *  「1 回の渡航で何本聴けるか」という計画のための頁なので、既に終わった会期は
 *  行き先として数えない（`c-page/<key>.html` の「これからの会期」と同じ基準日）。
 *  実測 2026-12-19（固定時計ビルド）: 並んだ 12 塊のうち 8 塊がビルドの日より
 *  前に終わっていた（Orlando 2023・Haifa 2022・Lisbon 2026 など）。 */
function collectClusters(records: DataRecord[], today: string): CoLocationCluster[] {
  const rows: EventRow[] = [];
  for (const rec of records) {
    if (rec.type !== "event") continue;
    const place = (rec.edition?.place ?? "").trim();
    if (!place) continue;
    const { city, country } = splitPlace(place);
    /* 「Virtual」「Online」「TBD」は渡航先ではないので、1 回の渡航の話に混ぜない。 */
    if (!city || /^(virtual|online|tbd|web)$/i.test(city)) continue;
    const endDay = jstDay(rec.end);
    /* 最後の日以来が経っている会期は、渡航先として並べない。 */
    if (endDay < today) continue;
    rows.push({
      name: rec.conf.acronym || rec.conf.title,
      key: rec.conf.key,
      city: city.toLowerCase(),
      cityRaw: city,
      country,
      s: Date.parse(`${jstDay(rec.start)}T00:00:00Z`),
      t: Date.parse(`${endDay}T00:00:00Z`),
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
    list.sort((a, b) => a.s - b.s);
    for (const r of list) {
      if (seen.has(r.key)) continue;
      seen.add(r.key);
      members.push({ k: r.key, n: r.name });
    }
    /* 表示の綴りはメンバーの多数決（同数なら会期の早い行）。照合用に小文字化した
     * 形から語頭だけ戻すと、複数の語からなる街の名が途中で小文字のまま残る
     * （`Salt Lake City` → 「Salt lake city」。`Rio de Janeiro` は語頭以外も直す
     * 綴りなので、実物表記をそのまま使うのが唯一壊れない戻し方）。 */
    const formCount = new Map<string, number>();
    let displayCity = list[0].cityRaw;
    let bestForm = 0;
    for (const r of list) {
      const n = (formCount.get(r.cityRaw) ?? 0) + 1;
      formCount.set(r.cityRaw, n);
      if (n > bestForm) {
        bestForm = n;
        displayCity = r.cityRaw;
      }
    }
    clusters.push({
      city: displayCity,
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

/** `records` の締切から、1 日に最も重なる日上位を作る。
 *  会期と同じく `today` より前の日は落とす – 過ぎた日は「これから」の修羅場では
 *  無い（実測 2026-12-19 の固定時計ビルドでは上位 6 日が全て先の日だったので、
 *  同じ規則で揃えるために落とす）。
 *  見出しは「同じ日に締切る」なので、その日になにも提出しない日（採否通知・公開日・
 *  rebuttal 開始日）は山に数えない – 基準の語は `data.csv` と同じ入口
 *  （`Recommender.kindDateFieldJa`）。実測 2026-12-21（固定時計ビルド）: 先頭の
 *  2026-09-29 は 19 件のうち 2 件（APSEC・HPCA）が採否通知だけで、`llms.txt` の
 *  「1 日に最も重なる締切」の宣言と食い違っていた。 */
function collectPeaks(records: DataRecord[], today: string): DeadlinePeak[] {
  const byDay = new Map<string, Set<string>>();
  for (const rec of records) {
    if (rec.type !== "deadline") continue;
    if (Recommender.kindDateFieldJa(rec.deadline?.kind) !== "締切") continue;
    /* 日付のみの締切は `rec.start` が不確実窓の最早の瞬間（UTC+14 側で日めくりした前日
     * 10:00Z）で、公式の暦日ではない。これをそのまま JST の暦日にすると、同じ締切の
     * `deadlines.ics`・`upcoming.md`・`feed.json`・`conf-index.json` が並べる日より
     * 1 日早い日に寄る（`feed.ts` と同じ直し）。実測 2026-12-26（固定時計ビルド）:
     * 「同じ日に締切る」行 5,066 件のうち 204 件が 1 日早い日に数えられていて、先頭の
     * 2026-08-15 は 17 件と出ていたが、公式の暦日で数え直すと 22 件重なる。
     * 公式に今日締切の行が前日の窓最早で `day < today` から落ちていたのも同じ原因。 */
    const day = dateOnlyDeadlineDay(rec.deadline) || jstDay(rec.start);
    if (day < today) continue;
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

  /* ビザは外務省の公式な一覧で判定する。国を特定できない会期は「不明」と数える。
   * 会場名その物が空の会期も「判定できず」に数える – 会場名が無くても国は決められないので、
   * 「不明」から落として三区分の合計を収録会期より少なくしない（実測 2026-12-20: 会場名が
   * 空の会期 6 件が素通りし、1858+302+450=2610 が収録会期 2616 と 6 件食い違っていた）。 */
  let visaFree = 0;
  let visaRequired = 0;
  let visaUnknown = 0;
  let japanHosted = 0;
  for (const rec of records) {
    if (rec.type !== "event") continue;
    const country = countryFromPlace(rec.edition?.place);
    if (country === "Japan") japanHosted++;
    if (!country) visaUnknown++;
    else if (country === "Japan" || VISA_FREE.includes(country)) visaFree++;
    else visaRequired++;
  }

  /* この頁の「これから」の基準日。塊と山はビルドの時計より前を並べない
   * （`c-page/<key>.html` の「これからの会期」と同じ JST の暦日）。 */
  const today = jstDay(nowUtc);
  const clusters = collectClusters(records, today);
  const conferenceCount = yearsByConf.size || records.length;
  return {
    generated_at: nowUtc.toISOString().replace(/\.\d{3}Z$/, "Z"),
    clusters,
    trip_max: clusters.reduce((m, c) => Math.max(m, c.members.length), 0),
    peaks: collectPeaks(records, today),
    staple_count: staple,
    niche_count: tagged.niche.size,
    domestic_count: tagged.domestic.size,
    journal_count: tagged.journal.size,
    conference_count: conferenceCount,
    visa_free_count: visaFree,
    visa_required_count: visaRequired,
    visa_unknown_count: visaUnknown,
    japan_hosted_count: japanHosted,
    not_recorded: ["採択率", "参加費", "学生・会員割引", "レセプション", "賞"],
  };
}
