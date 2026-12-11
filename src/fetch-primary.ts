/**
 * 一次ソースから締切を一発どりする (data/primary.yaml → data/primary_overrides.yaml)。
 *   node src/fetch-primary.ts            # dry-run（差分を表示）
 *   node src/fetch-primary.ts --apply    # primary_overrides.yaml に書き込む
 */

import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs as parseNodeArgs } from "node:util";
import { decode } from "html-entities";
import { dump as dumpYaml } from "js-yaml";
import { booleanValue, normalizeShortEquals, stringValue } from "./args.ts";
import {
  deadlineTrackKey,
  isNonPaperWorkshopLabel,
  isStandaloneNonPaperDeadline,
  monthOf,
  namedTimeZonePhraseOf,
  resolveTzStatus,
  roundOf,
  usTimeZonePhraseOf,
} from "./model.ts";
import { extractObservationTime } from "./sources/primary.ts";
import { loadYamlFile } from "./yaml-file.ts";

export let ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export function setRoot(root: string): void {
  ROOT = root;
}

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

const BLOCK_RE =
  /<(?:br|\/p|\/div|\/tr|\/td|\/th|\/li|\/h[1-6]|\/section|\/article|\/table|\/ul|\/ol|\/dl)[^>]*>/gi;
const DELETED_RE = /<(del|s|strike)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const TAG_RE = /<[^>]+>/g;
const TZ_RE =
  /\b(PDT|PST|EDT|EST|CDT|CST|MDT|MST|AKDT|AKST|HST|HAST|HADT|UTC(?:[+-]\d{1,2}(?::?\d{2})?)?|GMT(?:[+-]\d{1,2}(?::?\d{2})?)?|CET|CEST|WET|WEST|JST|KST|SGT|HKT|BOT|COT|FJT|GET|PKT|TRT|BRT|CAT|WAT|NZST|NZDT|WIB|WITA|WIT|IDT|MSK|CHST|EAT|SAST|ACST|ACDT|AEDT|AEST|AWST|AoE|PT|ET|CT|MT)\b|anywhere on (?:the )?(?:inhabited )?earth|\bJapan Standard Time\b|日本時間/gi;
const LABELS: Record<string, string> = {
  paper: "Paper submission",
  abstract: "Abstract submission",
  camera_ready: "Camera-ready submission",
  notification: "Notification",
  registration: "Registration",
  supplementary: "Supplementary material",
  rebuttal_end: "Rebuttal deadline",
  other: "Other deadline",
};

async function fetchPage(url: string, timeout = 30_000): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return await res.text();
}

export function toLines(htmlText: string | null | undefined): string[] {
  if (!htmlText) return [];
  let text = String(htmlText).replace(DELETED_RE, "").replace(BLOCK_RE, "\n").replace(TAG_RE, "");
  text = decode(text.replace(/&(?:ndash|mdash|minus);/gi, "-"), { scope: "strict" });
  text = text.replace(/[ \t\u00a0\u2000-\u200b]+/g, " ");
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

// 要旨提出開始は期限ではない。日付付きの提出ラベルと独立した見出しだけを受ける。
const ABSTRACT_DEADLINE_JA =
  /要旨(?:の)?(?:締切|〆切|期限|期日|提出(?=\s*(?:締切|〆切|期限|期日|[:：]?\s*(?:\d{4}(?:年|[-/.])|$))))/;

export function isDeadlineLine(text: string | null | undefined): boolean {
  const low = String(text ?? "").toLowerCase();
  return (
    low.includes("deadline") ||
    low.includes("due date") ||
    low.includes("due") ||
    low.includes("at the latest") ||
    low.includes("not later than") ||
    low.includes("no later than") ||
    low.includes("on or before") ||
    /\bcloses\b/.test(low) ||
    low.includes("closing date") ||
    low.includes("not be entertained after") ||
    low.includes("not entertained after") ||
    low.includes("not be considered after") ||
    low.includes("not considered after") ||
    low.includes("not be accepted after") ||
    low.includes("not accepted after") ||
    low.includes("must arrive") ||
    low.includes("submission") ||
    low.includes("submit") ||
    low.includes("drop-dead") ||
    low.includes("drop dead") ||
    low.includes("reach us by") ||
    low.includes("accepting papers until") ||
    low.includes("accept papers until") ||
    low.includes("received by") ||
    low.includes("receipt of") ||
    low.includes("last date") ||
    low.includes("cut-off") ||
    low.includes("cutoff") ||
    low.includes("締切") ||
    ABSTRACT_DEADLINE_JA.test(low) ||
    low.includes("〆切") ||
    low.includes("必着") ||
    low.includes("締め切り") ||
    low.includes("期限") ||
    low.includes("期日") ||
    low.includes("採否") ||
    low.includes("通知日")
  );
}

function kindOf(window: string | null | undefined): string {
  const low = String(window ?? "").toLowerCase();
  if (
    low.includes("abstract") ||
    low.includes("概要") ||
    ABSTRACT_DEADLINE_JA.test(low) ||
    low.includes("アブストラクト") ||
    low.includes("題目") ||
    low.includes("発表申込") ||
    low.includes("講演申込")
  ) {
    return "abstract";
  }
  if (
    low.includes("camera") ||
    /カメラ・?レディ/.test(low) ||
    low.includes("最終原稿") ||
    low.includes("採択原稿")
  ) {
    return "camera_ready";
  }
  if (
    low.includes("notification") ||
    low.includes("採否") ||
    low.includes("査読結果") ||
    low.includes("判定通知") ||
    low.includes("通知")
  ) {
    return "notification";
  }
  if (low.includes("registration") || low.includes("参加登録") || low.includes("事前登録")) {
    return "registration";
  }
  if (
    low.includes("supplementary") ||
    low.includes("appendix") ||
    low.includes("補足資料") ||
    low.includes("付録")
  ) {
    return "supplementary";
  }
  if (
    low.includes("rebuttal") ||
    low.includes("author response") ||
    low.includes("author_response") ||
    low.includes("反論") ||
    low.includes("リバッタル")
  ) {
    return "rebuttal_end";
  }
  if (isStandaloneNonPaperDeadline(low)) {
    return "other";
  }
  return isNonPaperWorkshopLabel(String(window ?? "")) ? "other" : "paper";
}

export interface PrimaryDeadline {
  kind: string;
  label: string;
  date: string;
  time?: string;
  tz?: string;
  round?: number;
  track?: string;
  sourceUrl?: string;
  sourceRevision?: string;
  contentHash?: string;
  retrievedAt?: string;
  verifiedAt?: string;
  rawExcerpt?: string;
  adapter?: string;
  structured?: boolean;
  selectorOrField?: string;
}

export interface PrimaryAdapter {
  id: string;
  structured: boolean;
  matches(url: URL): boolean;
  extract(document: string, year: number): PrimaryDeadline[];
}

function primarySlot(deadline: PrimaryDeadline): string {
  const kind = deadline.kind || "paper";
  return [
    kind,
    String(deadline.round ?? 1),
    deadlineTrackKey(deadline.label, kind, deadline.track),
  ].join("\0");
}

interface ExtractedDate {
  year: number;
  month: number;
  day: number;
}

export function parsePrimaryDate(window: string | null | undefined): ExtractedDate | null {
  if (!window) return null;
  const norm = String(window).normalize("NFKC");
  // 1. Japanese format: '2026年5月10日', '2026年05月10日'
  let m = /\b(\d{4})年(\d{1,2})月(\d{1,2})(?!\d)日?/.exec(norm);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { year, month, day };
    }
  }
  // 2. Month Day Year: 'May 10, 2026', 'August 16th, 2026', 'Sept. 15, 2026', 'May-10-2026'
  m =
    /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?[-/\s]+(\d{1,2})(?:st|nd|rd|th)?(?:,)?[-/\s]+(\d{4})\b/i.exec(
      norm,
    );
  if (m) {
    const month = monthOf(m[1].slice(0, 3)) ?? 0;
    const day = Number(m[2]);
    const year = Number(m[3]);
    return { year, month, day };
  }
  // 3. Day Month Year: '15 May 2026', '16th August 2026', '15th of May 2026', '1st October, 2026', '15-May-2026', '15/May/2026'
  m =
    /\b(\d{1,2})(?:st|nd|rd|th)?(?:[-/\s]+(?:of\s+)?|\s+of\s+)(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?(?:,)?[-/\s]+(\d{4})\b/i.exec(
      norm,
    );
  if (m) {
    const day = Number(m[1]);
    const month = monthOf(m[2].slice(0, 3)) ?? 0;
    const year = Number(m[3]);
    return { year, month, day };
  }
  // 4. Numeric Year Month Day: '2026-05-10', '2026/05/10', '2026.05.10'
  m = /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(norm);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { year, month, day };
    }
  }
  // 5. European Numeric Day Month Year: '15.05.2026', '15/05/2026', '15-05-2026'
  m = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/.exec(norm);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { year, month, day };
    }
  }
  return null;
}

// 会期日そのものを名指すラベル ("Workshop day" 等)。このラベルが導入する
// 日付はイベント当日であって締切ではない。geoindustry-2026 では一次抽出が
// "Workshop day" の値の日付を paper 締切と誤認し、health gate を block した。
const EVENT_DAY_LABEL_RE =
  /\b(?:workshop|conference|event|symposium|summit)\s+(?:days?|dates?)\b|開催日/i;

function sameExtractedDate(a: ExtractedDate | null, b: ExtractedDate | null): boolean {
  return a !== null && b !== null && a.year === b.year && a.month === b.month && a.day === b.day;
}

/** テキスト中で会期日ラベルが導入する日付 (ラベルの直後にある最初の日付)。 */
export function eventDayDateOf(text: string | null | undefined): ExtractedDate | null {
  if (!text) return null;
  const value = String(text);
  const m = EVENT_DAY_LABEL_RE.exec(value);
  if (!m) return null;
  // ラベルから少し先までにある最初の日付だけを、そのラベルの日付とみなす。
  return parsePrimaryDate(value.slice(m.index, m.index + m[0].length + 48));
}

export function extractDeadline(
  window: string | null | undefined,
  _year: number,
  kindHint = "",
): PrimaryDeadline | null {
  if (!window) return null;
  if (!isDeadlineLine(window) && !isDeadlineLine(kindHint)) return null;
  // 対象行 (kindHint) に日付が含まれている場合は隣接行の誤検出を避けるため優先
  const hintDate = kindHint ? parsePrimaryDate(kindHint) : null;
  const parsed = hintDate || parsePrimaryDate(window);
  if (!parsed) return null;
  // 日付の出所テキストで会期日ラベルが導入する日付は、締切として結びつけない。
  if (sameExtractedDate(eventDayDateOf(hintDate ? kindHint : window), parsed)) return null;
  const { year: extractedYear, month, day } = parsed;
  const dt = new Date(Date.UTC(extractedYear, month - 1, day));
  if (dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  const kind = kindOf(kindHint || window);
  const roundNo = roundOf(window, 1);
  let label = kind === "other" ? (kindHint || window).trim() : LABELS[kind];
  if (roundNo > 1) label = `Round ${roundNo} ${label}`;
  const timeSrc = kindHint && parsePrimaryDate(kindHint) ? kindHint : window;
  // Own dated row wins. A neighboring deadline's zone cannot fill a missing zone.
  const contextHasOtherDate = Boolean(kindHint && parsePrimaryDate(window.replace(kindHint, "")));
  let tz: string | undefined;
  TZ_RE.lastIndex = 0;
  const ownTz = TZ_RE.exec(timeSrc.normalize("NFKC"));
  TZ_RE.lastIndex = 0;
  const tzM = ownTz ?? (contextHasOtherDate ? null : TZ_RE.exec(window.normalize("NFKC")));
  if (tzM) {
    const raw = tzM[0];
    if (/^(?:bot|cot|get|cat|wat|wit|eat|wet|west)$/i.test(raw) && raw !== raw.toUpperCase()) {
      tz = undefined;
    } else {
      tz =
        raw.toLowerCase().includes("anywhere") || raw.toUpperCase() === "AOE"
          ? "AoE"
          : /^(?:日本時間|Japan Standard Time)$/i.test(raw)
            ? "JST"
            : raw.toUpperCase();
    }
  }
  if (!tz) {
    const phraseTz = usTimeZonePhraseOf(timeSrc) ?? usTimeZonePhraseOf(window);
    if (phraseTz) tz = phraseTz;
    else tz = namedTimeZonePhraseOf(window) ?? undefined;
  }
  // 日付を含む側の行から壁時計の時刻を取る。
  // 無ければ time を載せない。
  const obsTime = extractObservationTime(timeSrc);
  const out: PrimaryDeadline = {
    kind,
    label,
    date: `${extractedYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    round: roundNo,
  };
  if (obsTime) out.time = obsTime;
  if (tz) out.tz = tz;
  return out;
}

function extractAdapterDeadlines(document: string, year: number): PrimaryDeadline[] {
  const lines = toLines(document);
  return extractDeadlines(lines, year).map((deadline) => {
    const excerpt = lines.find((line) => {
      const parsed = extractDeadline(line, year, line);
      return parsed !== null && primarySlot(parsed) === primarySlot(deadline);
    });
    return excerpt ? { ...deadline, rawExcerpt: excerpt } : deadline;
  });
}

/** EasyChair exposes CFP deadlines as labelled table/list fields; keep that structure. */
function easyChairDeadlines(document: string, year: number): PrimaryDeadline[] {
  const blocks = document.match(/<(?:tr|li|p|div)[^>]*>[\s\S]*?<\/(?:tr|li|p|div)>/gi) ?? [];
  const out: PrimaryDeadline[] = [];
  for (const block of blocks) {
    const text = toLines(block).join(" ");
    if (!isDeadlineLine(text)) continue;
    const deadline = extractDeadline(text, year, text);
    if (!deadline) continue;
    const selectorOrField = /^<tr\b/i.test(block)
      ? "table-row:deadline"
      : /^<li\b/i.test(block)
        ? "list-item:deadline"
        : "content-block:deadline";
    const entry = { ...deadline, rawExcerpt: text, selectorOrField };
    if (!out.some((item) => primarySlot(item) === primarySlot(entry) && item.date === entry.date))
      out.push(entry);
  }
  return out;
}

export function pageTitleYear(htmlText: string | null | undefined): number | null {
  if (!htmlText) return null;
  const m = /<title[^>]*>(.*?)<\/title>/is.exec(htmlText);
  if (!m) return null;
  const title = decode(m[1], { scope: "strict" });
  const years = [...title.matchAll(/\b(20\d{2})\b/g)].map((x) => Number(x[1]));
  if (years.length === 0) {
    const shortYears = [...title.matchAll(/['’](\d{2})\b/g)]
      .map((x) => Number(x[1]))
      .filter((y) => y >= 20 && y <= 49)
      .map((y) => 2000 + y);
    years.push(...shortYears);
  }
  const uniqueYears = [...new Set(years)];
  return uniqueYears.length === 1 ? uniqueYears[0] : null;
}

export function pageYearMismatch(htmlText: string, registryYear: number): number | null {
  const titleYear = pageTitleYear(htmlText);
  return titleYear !== null && titleYear !== registryYear ? titleYear : null;
}

// 強い締切マーカー。これを持つ行の窓借用は従来通り resolver の管轄とし、
// 会期日ガードは「submission / submit に触れただけ」の弱い候補行にだけ効かせる。
const STRONG_DEADLINE_RE =
  /deadline|due|closing date|last date|cut-?off|締切|〆切|締め切り|必着|期限|期日/i;

function countDateMentions(line: string): number {
  return (
    (line.match(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}\b/gi)
      ?.length ?? 0) +
    (line.match(/\b\d{4}-\d{2}-\d{2}\b/g)?.length ?? 0) +
    (line.match(/\d{4}年\d{1,2}月\d{1,2}日/g)?.length ?? 0)
  );
}

/**
 * 弱い候補行 (自前の日付も強い締切マーカーも無い行) が窓から借りた日付の
 * 出所が、会期日の値行または会期レンジ行なら true。その日付はイベント当日
 * (または会期の範囲) であって締切ではない (geoindustry-2026 の誤認経路:
 * "Submission site" 行が "Workshop day" の値行の日付を、"Submit Now" 行が
 * 会期レンジのバナー行の日付を、それぞれ paper 締切として借りた)。
 */
function borrowsEventDate(
  lines: string[],
  i: number,
  lo: number,
  hi: number,
  entry: PrimaryDeadline,
  eventDayValueLines: ReadonlySet<number>,
): boolean {
  const ln = lines[i];
  if (parsePrimaryDate(ln) || STRONG_DEADLINE_RE.test(ln)) return false;
  const entryDate = parsePrimaryDate(entry.date);
  for (let j = lo; j < hi; j++) {
    if (j === i) continue;
    if (!sameExtractedDate(parsePrimaryDate(lines[j]), entryDate)) continue;
    return eventDayValueLines.has(j) || countDateMentions(lines[j]) >= 2;
  }
  return false;
}

export function extractDeadlines(
  lines: string[] | null | undefined,
  year: number,
): PrimaryDeadline[] {
  const out: PrimaryDeadline[] = [];
  if (!lines || !Array.isArray(lines)) return out;
  // 会期日ラベル行の値になっている行 (ラベルと日付が同行、またはラベル行の
  // 直後の日付行) を先に印す。その日付はイベント当日である。
  const eventDayValueLines = new Set<number>();
  for (let j = 0; j < lines.length; j++) {
    if (!EVENT_DAY_LABEL_RE.test(lines[j])) continue;
    if (parsePrimaryDate(lines[j])) {
      eventDayValueLines.add(j);
    } else if (
      j + 1 < lines.length &&
      parsePrimaryDate(lines[j + 1]) &&
      !isDeadlineLine(lines[j + 1])
    ) {
      eventDayValueLines.add(j + 1);
    }
  }
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (!isDeadlineLine(ln)) continue;
    const lo = Math.max(0, i - 1);
    const hi = Math.min(lines.length, i + 2);
    const window = lines.slice(lo, hi).join(" ");
    const entry = extractDeadline(window, year, ln);
    if (!entry) continue;
    if (borrowsEventDate(lines, i, lo, hi, entry, eventDayValueLines)) continue;
    if (!out.some((e) => JSON.stringify(e) === JSON.stringify(entry))) out.push(entry);
  }
  return out;
}

export const PRIMARY_ADAPTERS: PrimaryAdapter[] = [
  {
    id: "easychair-v1",
    structured: true,
    matches: (url) => url.hostname.toLowerCase().replace(/^www\./, "") === "easychair.org",
    extract: easyChairDeadlines,
  },
  {
    id: "generic-v1",
    structured: false,
    matches: () => true,
    extract: extractAdapterDeadlines,
  },
];

export function primaryAdapter(url: string): PrimaryAdapter {
  const parsed = new URL(url);
  return PRIMARY_ADAPTERS.find((adapter) => adapter.matches(parsed)) ?? PRIMARY_ADAPTERS.at(-1)!;
}

// 両入力とも strict に読む。破損した前回値 (primary_overrides.yaml) を
// 「前回値なし」と等価に扱うと、--apply の部分成功が取得失敗会議の締切枠ごと
// 上書きで消し、exit 0 で終わる（配列・スカラーは無警告。2026-12-11 実証）。
// 欠落だけが {}（初回実行）。conferences 自体の形も同じ理由で確かめる。
function conferencesOf(path: string): Record<string, any> {
  const conferences = loadYamlFile(path, { strict: true }).conferences;
  if (conferences === undefined) return {};
  if (conferences === null || typeof conferences !== "object" || Array.isArray(conferences)) {
    throw new Error(`cannot parse ${path}: conferences must be a YAML mapping`);
  }
  return conferences as Record<string, any>;
}

export async function runFetchPrimary(
  apply: boolean,
  registryPath = join(ROOT, "data", "primary.yaml"),
  outPath = join(ROOT, "data", "primary_overrides.yaml"),
): Promise<number> {
  const resolvedRegistry = isAbsolute(registryPath) ? registryPath : join(ROOT, registryPath);
  const resolvedOut = isAbsolute(outPath) ? outPath : join(ROOT, outPath);
  const registry = conferencesOf(resolvedRegistry);
  const previous = conferencesOf(resolvedOut);
  if (Object.keys(registry).length === 0) {
    process.stderr.write(`error: ${resolvedRegistry} に conferences が無い\n`);
    return 2;
  }
  const today = new Date().toISOString().slice(0, 10);
  const generated: Record<string, any> = {};
  for (const [key, conf] of Object.entries(registry).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    const url = conf.url;
    const year = conf.year;
    if (!url || !year) {
      process.stderr.write(`warning: ${key} に url/year が無いのでスキップ\n`);
      continue;
    }
    let deadlines: PrimaryDeadline[] = [];
    let pageHash = "";
    let observedAt = "";
    try {
      const page = await fetchPage(url);
      pageHash = createHash("sha256").update(page).digest("hex");
      observedAt = new Date().toISOString();
      const mismatch = pageYearMismatch(page, Number(year));
      if (mismatch !== null) {
        process.stderr.write(
          `warning: ${key}: title の開催年が ${mismatch} (registry: ${year})。前回値を維持\n`,
        );
        if (key in previous) generated[key] = previous[key];
        continue;
      }
      const pageYr = Number(year);
      const adapter = primaryAdapter(String(url));
      deadlines = adapter.extract(page, pageYr).map((deadline) => ({
        ...deadline,
        adapter: adapter.id,
        structured: adapter.structured,
        selectorOrField: deadline.selectorOrField ?? "deadline-text-window",
      }));
      // 収録の「締切」を正すのが目的なので、提出締切 (paper/abstract) だけを書く。
      deadlines = deadlines.filter((d) => d.kind === "paper" || d.kind === "abstract");
      const hint = conf.tz;
      for (const d of deadlines) {
        if (d.tz === undefined && hint) d.tz = String(hint);
        if (d.tz === undefined) delete d.tz;
        if (d.round === 1) delete d.round;
        // tz ヒントは「公式が明記した」場合だけ補完に使う。
        // 曖昧略称
        // (CST/BST 等) を載せても build 側の観測ゲートで落ちるため、ここで
        // 先に外して警告を出す (レジストリの tz を直す契機になる)。
        if (d.tz !== undefined && resolveTzStatus(d.tz).status !== "confirmed") {
          process.stderr.write(
            `warning: ${key}: tz ヒント "${d.tz}" が曖昧のため外した (registry の tz を公式表記に直すこと)\n`,
          );
          delete d.tz;
        }
      }
    } catch (exc) {
      process.stderr.write(
        `warning: ${key}: ${url} の取得に失敗 (${String(exc)}) — 前回値を維持\n`,
      );
      if (key in previous) generated[key] = previous[key];
      continue;
    }
    if (deadlines.length === 0) {
      process.stderr.write(`warning: ${key}: ${url} から締切を抽出できなかった — 前回値を維持\n`);
      if (key in previous) generated[key] = previous[key];
      continue;
    }
    const previousEdition =
      previous[key]?.editions?.[String(year)] &&
      typeof previous[key].editions[String(year)] === "object"
        ? previous[key].editions[String(year)]
        : {};
    const previousDeadlines = Array.isArray(previousEdition.deadlines)
      ? (previousEdition.deadlines as PrimaryDeadline[])
      : [];
    const previousBySlot = new Map(
      previousDeadlines.map((deadline) => [primarySlot(deadline), deadline]),
    );
    deadlines = deadlines.map((deadline) => {
      const held = previousBySlot.get(primarySlot(deadline));
      // generic extraction is a review-level observation: it may add a date-only
      // candidate but never silently replaces a previously exact official value.
      if (
        deadline.structured === false &&
        held?.structured === true &&
        held?.tz &&
        (held.time || /[ T]\d{1,2}:\d{2}/.test(String(held.date ?? "")))
      )
        return held;
      const unchanged = held?.contentHash === pageHash;
      const verifiedAt = unchanged && held.verifiedAt ? held.verifiedAt : observedAt;
      const retrievedAt = unchanged && held.retrievedAt ? held.retrievedAt : observedAt;
      return {
        ...deadline,
        sourceUrl: String(url),
        sourceRevision: pageHash,
        contentHash: pageHash,
        retrievedAt,
        verifiedAt,
        rawExcerpt:
          deadline.rawExcerpt ??
          `${deadline.label}: ${deadline.date}${deadline.time ? ` ${deadline.time}` : ""}${deadline.tz ? ` ${deadline.tz}` : ""}`,
      };
    });
    const merged = new Map(previousDeadlines.map((deadline) => [primarySlot(deadline), deadline]));
    for (const deadline of deadlines) merged.set(primarySlot(deadline), deadline);
    deadlines = [...merged.values()];
    const edition: Record<string, any> = { ...previousEdition, deadlines };
    for (const field of ["link", "place", "date_text", "event_start", "event_end"]) {
      if (conf[field]) edition[field] = conf[field];
    }
    const comment = `一次ソース (${url}) から自動抽出 (${today})`;
    generated[key] = {
      editions: { [String(year)]: edition },
      _comment: comment,
    };
  }
  if (Object.keys(generated).length === 0) {
    console.log("抽出できた会議が無い。primary_overrides.yaml は変更しない。");
    return 1;
  }
  // 生成ヘッダは YAML コメント行として書く（"#" キーにすると primary_overrides.yaml の
  // 1 行目がキー付きエントリになり、compare-head.ts の正規化でも除去されない）。
  const header =
    "# 自動生成。src/fetch-primary.ts が data/primary.yaml の一次ソースから抽出した。手で編集しない。抽出失敗した会議は前回値が維持される。";
  const yamlText = `${header}\n${dumpYaml({ conferences: generated }, { skipInvalid: true, noRefs: true })}`;
  if (apply) {
    writeFileSync(resolvedOut, yamlText, "utf8");
    console.log(`wrote ${resolvedOut} (${Object.keys(generated).length} conferences)`);
  } else {
    console.log(`--- dry-run: ${resolvedOut} (${Object.keys(generated).length} conferences) ---`);
    console.log(yamlText);
  }
  return 0;
}

interface PrimaryArgs {
  apply: boolean;
  registryPath: string;
  outPath: string;
  help: boolean;
}

export function parsePrimaryArgs(argv: string[] | null | undefined): PrimaryArgs {
  const { values, positionals } = parseNodeArgs({
    args: normalizeShortEquals(argv, { h: "help", a: "apply", r: "registry", o: "out" }),
    options: {
      help: { type: "boolean", short: "h" },
      apply: { type: "boolean", short: "a" },
      registry: { type: "string", short: "r" },
      out: { type: "string", short: "o" },
    },
    strict: false,
    allowPositionals: true,
  });
  return {
    apply: booleanValue(values.apply, false),
    registryPath: stringValue(values.registry) ?? join(ROOT, "data", "primary.yaml"),
    outPath: stringValue(values.out) ?? join(ROOT, "data", "primary_overrides.yaml"),
    help: Boolean(values.help || positionals.includes("help")),
  };
}

export async function main(
  argv: string[] | null | undefined = process.argv.slice(2),
): Promise<number> {
  const args = parsePrimaryArgs(argv);
  if (args.help) {
    console.log("usage: node src/fetch-primary.ts [--apply] [--registry <path>] [--out <path>]");
    return 0;
  }
  return await runFetchPrimary(args.apply, args.registryPath, args.outPath);
}

const isMain = Boolean(
  process.argv[1] &&
    (process.argv[1].endsWith("fetch-primary.ts") || process.argv[1].endsWith("fetch-primary.js")),
);
if (isMain) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(err);
      process.exitCode = 1;
    },
  );
}
