/**
 * Autonomous Discovery Engine for Niche Conferences & Journals.
 *
 * This module searches external academic CFP sources (DBLP, wikiCFP, DBWorld,
 * EasyChair, OpenReview, IEEE ComSoc, IEICE, IPSJ) for niche conferences,
 * workshops, symposia, and journal Call for Papers in HPC, Systems, Networking,
 * AI, and Security.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { decode } from "html-entities";
import { dump as dumpYaml, load as loadYaml } from "js-yaml";
import { monthOf, repairTruncatedVenueName, slug } from "./model.ts";
import { localSourcePaths } from "./sources/local.ts";
import { validNow } from "./util.ts";

const ROOT = join(import.meta.dirname, "..");

// Domain-specific keywords for classifying niche venues
const DOMAIN_KEYWORDS: Record<string, string[]> = {
  hpc: [
    "hpc",
    "supercomputing",
    "parallel computing",
    "high performance",
    "interconnect",
    "cluster computing",
    "grid computing",
    "heterogeneous computing",
  ],
  systems: [
    "operating systems",
    "storage systems",
    "embedded systems",
    "real-time",
    "computer architecture",
    "cloud computing",
    "edge computing",
    "virtualization",
    "compiler",
    "code generation",
    "memory systems",
    "dependable systems",
  ],
  networking: [
    "computer networks",
    "network protocols",
    "programmable networks",
    "wireless networking",
    "sdn",
    "p4",
    "network management",
    "mobile computing",
    "optical networking",
  ],
  ai: [
    "machine learning",
    "artificial intelligence",
    "deep learning",
    "neural network",
    "sysml",
    "graph neural networks",
    "ai systems",
    "efficient ai",
    "robotics",
    "computer vision",
    "natural language",
    "llm",
    "nlp",
  ],
  security: [
    "system security",
    "network security",
    "privacy",
    "hardware security",
    "cryptography",
    "binary analysis",
    "confidential computing",
    "trustworthy ai",
    "cybersecurity",
  ],
  db: [
    "database",
    "data mining",
    "data management",
    "information retrieval",
    "big data",
    "knowledge discovery",
    "query processing",
  ],
  graphics: [
    "computer graphics",
    "multimedia",
    "visualization",
    "virtual reality",
    "augmented reality",
    "rendering",
    "animation",
  ],
  hci: [
    "human-computer interaction",
    "user interface",
    "ubiquitous computing",
    "interactive systems",
    "human factors",
  ],
  theory: [
    "theory",
    "theoretical",
    "algorithms",
    "computational complexity",
    "formal methods",
    "theoretical computer science",
    "discrete mathematics",
    "optimization",
  ],
};

// wikiCFP のカテゴリページ (?conference=<cat>) と kamiyobi カテゴリの対応。
const WIKICFP_CATEGORY_MAP: Record<string, string[]> = {
  hpc: [
    "parallel",
    "high performance",
    "hpc",
    "supercomputing",
    "cluster",
    "grid",
    "performance",
    "computational",
    "distributed",
    "multicore",
    "gpu",
    "heterogeneous",
    "accelerator",
  ],
  networking: [
    "networks",
    "networking",
    "communications",
    "internet",
    "wireless",
    "network",
    "telecommunications",
    "mobile",
    "ubiquitous",
    "pervasive",
    "sensor",
    "5g",
    "6g",
    "iot",
    "sdn",
    "routing",
    "optical",
  ],
  systems: [
    "systems",
    "architecture",
    "operating",
    "distributed",
    "embedded",
    "cloud",
    "edge",
    "compilers",
    "programming",
    "software",
    "dependability",
    "reliability",
    "blockchain",
    "cyber-physical",
    "safety",
    "storage",
    "hardware",
    "kernel",
    "virtualization",
    "real-time",
  ],
  ai: [
    "artificial",
    "machine",
    "deep",
    "neural",
    "intelligent",
    "cognitive",
    "fuzzy",
    "evolutionary",
    "robotics",
    "agents",
    "multi-agent",
    "pattern",
    "ai",
    "machine learning",
    "deep learning",
    "computer vision",
    "nlp",
    "data science",
  ],
  security: [
    "security",
    "cybersecurity",
    "privacy",
    "cryptography",
    "cyber",
    "trust",
    "forensics",
    "information security",
    "network security",
  ],
  db: [
    "database",
    "databases",
    "data",
    "big data",
    "knowledge",
    "semantic",
    "semantics",
    "ontologies",
    "ontology",
    "data mining",
    "information retrieval",
  ],
  graphics: ["graphics", "multimedia", "visualization", "image", "virtual reality"],
  hci: ["human", "human-computer", "interaction", "user interface"],
  theory: [
    "theory",
    "algorithms",
    "theoretical",
    "complexity",
    "formal",
    "verification",
    "logic",
    "optimization",
    "graph",
  ],
};

const DISCOVERY_CATEGORIES = new Set(Object.keys(DOMAIN_KEYWORDS));

/** Canonicalize raw/sub-domain categories to known taxonomy categories. */
export function canonicalizeCategories(rawCategories: string[]): string[] {
  const result = new Set<string>();
  for (const raw of rawCategories) {
    const lower = raw.trim().toLowerCase();
    if (!lower) continue;
    if (DISCOVERY_CATEGORIES.has(lower)) {
      result.add(lower);
      continue;
    }
    let mapped = false;
    for (const [canonical, subs] of Object.entries(WIKICFP_CATEGORY_MAP)) {
      if (subs.includes(lower)) {
        result.add(canonical);
        mapped = true;
        break;
      }
    }
    if (!mapped) {
      for (const [canonical, kws] of Object.entries(DOMAIN_KEYWORDS)) {
        if (kws.some((kw) => kw === lower || lower.includes(kw) || kw.includes(lower))) {
          result.add(canonical);
          mapped = true;
          break;
        }
      }
    }
    if (!mapped) {
      result.add(lower);
    }
  }
  return [...result];
}

export type CandidateStatus =
  | "discovered"
  | "reviewed"
  | "accepted"
  | "rejected"
  | "superseded"
  | "stale";

export interface CandidateEvidence {
  source: string;
  source_item_id: string | null;
  source_url: string;
  observed_at: string;
}

interface CandidateRegistry {
  schema: 2;
  candidates: Candidate[];
}

type CandidateArchiveDecision =
  | "expired"
  | "duplicate"
  | "out-of-scope"
  | "already-curated"
  | "no-official-evidence"
  | "no-reviewable-deadline"
  | "rejected"
  | "superseded";

interface CandidateArchiveRecord {
  fingerprint: string;
  decision: CandidateArchiveDecision;
  last_reviewed: string;
  source_url_hash: string;
}

interface CandidateLifecycleSplit {
  active: Candidate[];
  archive: CandidateArchiveRecord[];
}

interface CandidateFingerprintInput {
  source: string;
  sourceItemId: string | null;
  normalizedTitle: string;
  targetYear: number | null;
}

export interface Candidate {
  key: string;
  title: string;
  full_name: string;
  link: string;
  categories: string[];
  tags: string[];
  source_type: string; // 'conference' | 'journal' | 'special_issue'
  evidence_url: string;
  status: CandidateStatus;
  discovered_at: string;
  id?: string;
  source?: string;
  source_item_id?: string | null;
  first_seen_at?: string;
  last_seen_at?: string;
  evidence?: CandidateEvidence[];
  review_notes?: string;
  date_text: string;
  /** 開催年。パース時にタイトル等から判明した正しい年 (date_text は締切日で開催年と
   * 1 年ずれうるため、toYamlDict はこれを優先する)。無ければ date_text から導出。 */
  year?: number;
  /** レビュー締切順専用: EasyChair の生の提出締切テキスト (date_text が開催日のため)。 */
  submission_deadline_text?: string;
  place: string;
  deadlines: Array<Record<string, unknown>>;
}

const CANDIDATE_REGISTRY_SCHEMA = 2 as const;
const CANDIDATE_STALE_AFTER_DAYS = 90;

const CANDIDATE_STATUSES = new Set<CandidateStatus>([
  "discovered",
  "reviewed",
  "accepted",
  "rejected",
  "superseded",
  "stale",
]);

// レジストリ行の配列フィールド。discover は読み込み結果を同じファイルへ
// 書き戻すので、「在るのに配列でない」「要素の型が違う」を空・欠落へ化かすと
// その候補の締切・証拠・分類が上書きで消える（2026-12-11 実証: deadlines が
// mapping の行は締切 0 件で書き戻され、文字列要素も黙って落ちた）。欠落と
// null（YAML の `tags:`）は中身が無いので空として受け、中身の在る型外は中断する。
function registryList(value: unknown, location: string): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new TypeError(`candidate registry: ${location} must be an array`);
  }
  return value;
}

function stringList(value: unknown, location: string): string[] {
  return registryList(value, location).map((item, index) => {
    if (typeof item !== "string") {
      throw new TypeError(`candidate registry: ${location}[${index}] must be a string`);
    }
    return item;
  });
}

function mappingList(value: unknown, location: string): Array<Record<string, unknown>> {
  return registryList(value, location).map((item, index) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new TypeError(`candidate registry: ${location}[${index}] must be a mapping`);
    }
    return item as Record<string, unknown>;
  });
}

// スカラーも同じ決まり（2026-12-12 実証: review_notes の数値は脱落、id の
// 数値は fingerprint を再生成して archive との連続性が切れ、link の mapping は
// String() で "[object Object]" になって書き戻された）。欠落と null だけが
// 「無い」で、中身の在る型外は中断する。
function registryString(value: unknown, location: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new TypeError(`candidate registry: ${location} must be a string`);
  }
  return value;
}

function parsedCandidateYear(value: unknown): number | undefined {
  const numeric =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^(20\d{2})$/.test(value.trim())
        ? Number(value.trim())
        : Number.NaN;
  return Number.isInteger(numeric) && numeric >= 2020 ? numeric : undefined;
}

function yearFromText(value: string | null | undefined): number | undefined {
  const match = /\b(20\d{2})\b/.exec(String(value ?? ""));
  return match ? parsedCandidateYear(Number(match[1])) : undefined;
}

function candidateYear(candidate: Candidate): number | null {
  return (
    parsedCandidateYear(candidate.year) ??
    yearFromText(candidate.title) ??
    yearFromText(candidate.full_name) ??
    yearFromText(candidate.key) ??
    null
  );
}

function normalizeCandidateTitle(title: string | null | undefined): string {
  return String(title ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function candidateFingerprint(input: CandidateFingerprintInput): string {
  const payload = JSON.stringify([
    input.source.trim().toLowerCase(),
    input.sourceItemId?.trim() || null,
    input.normalizedTitle,
    input.targetYear,
  ]);
  return `candidate-${createHash("sha256").update(payload).digest("hex").slice(0, 24)}`;
}

function candidateSource(candidate: Candidate): string {
  const explicit = String(candidate.source ?? "").trim();
  if (explicit) return explicit.toLowerCase();
  const value = candidate.evidence_url || candidate.link;
  try {
    const host = new URL(value).hostname.toLowerCase();
    if (host.includes("wikicfp")) return "wikicfp";
    if (host.includes("dblp")) return "dblp";
    if (host.includes("openreview")) return "openreview";
    if (host.includes("dbworld")) return "dbworld";
    if (host.includes("easychair")) return "easychair";
    if (host.includes("comsoc")) return "comsoc";
    if (host.includes("ieice")) return "ieice";
    if (host.includes("ipsj")) return "ipsj";
    if (host) return host;
  } catch {
    // Candidate links are review input; a missing/invalid URL is still a candidate.
  }
  return "unknown";
}

function candidateSourceItemId(candidate: Candidate, source: string): string | null {
  const explicit = candidate.source_item_id?.trim();
  if (explicit) return explicit;
  try {
    const url = new URL(candidate.link || candidate.evidence_url);
    if (source === "wikicfp") return url.searchParams.get("eventid") || candidate.key || null;
    if (source === "openreview") return url.searchParams.get("id") || candidate.key || null;
    return candidate.key || url.pathname || null;
  } catch {
    return candidate.key || null;
  }
}

function candidateId(candidate: Candidate): string {
  if (candidate.id?.trim()) return candidate.id.trim();
  const source = candidateSource(candidate);
  return candidateFingerprint({
    source,
    sourceItemId: candidateSourceItemId(candidate, source),
    normalizedTitle: normalizeCandidateTitle(candidate.title || candidate.full_name),
    targetYear: candidateYear(candidate),
  });
}

function parseStatus(value: unknown): CandidateStatus {
  const status = String(value ?? "discovered") as CandidateStatus;
  return CANDIDATE_STATUSES.has(status) ? status : "discovered";
}

function evidenceList(value: unknown): CandidateEvidence[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
    .map((item) => ({
      source: String(item.source ?? "unknown"),
      source_item_id:
        item.source_item_id === null || item.source_item_id === undefined
          ? null
          : String(item.source_item_id),
      source_url: String(item.source_url ?? item.sourceUrl ?? ""),
      observed_at: String(item.observed_at ?? ""),
    }));
}

function candidateEvidence(candidate: Candidate, observedAt: string): CandidateEvidence {
  const source = candidateSource(candidate);
  return {
    source,
    source_item_id: candidateSourceItemId(candidate, source),
    source_url: candidate.evidence_url || candidate.link || "",
    observed_at: observedAt,
  };
}

function mergeEvidence(...lists: CandidateEvidence[][]): CandidateEvidence[] {
  const byIdentity = new Map<string, CandidateEvidence>();
  for (const evidence of lists.flat()) {
    const source = String(evidence.source || "unknown")
      .trim()
      .toLowerCase();
    const sourceItemId = evidence.source_item_id?.trim() || null;
    const sourceUrl = String(evidence.source_url || "").trim();
    if (!source && !sourceUrl && !sourceItemId) continue;
    const identity = JSON.stringify([source, sourceItemId, sourceUrl]);
    const previous = byIdentity.get(identity);
    byIdentity.set(identity, {
      source,
      source_item_id: sourceItemId,
      source_url: sourceUrl,
      observed_at: evidence.observed_at || previous?.observed_at || "",
    });
  }
  return [...byIdentity.values()].sort((a, b) =>
    JSON.stringify([a.source, a.source_item_id, a.source_url]).localeCompare(
      JSON.stringify([b.source, b.source_item_id, b.source_url]),
    ),
  );
}

function recordCandidate(candidate: Candidate, fallbackObservedAt = ""): Candidate {
  const discoveredAt = candidate.discovered_at || candidate.first_seen_at || fallbackObservedAt;
  const firstSeenAt = candidate.first_seen_at || discoveredAt;
  const lastSeenAt = candidate.last_seen_at || discoveredAt;
  const source = candidateSource(candidate);
  const sourceItemId = candidateSourceItemId(candidate, source);
  return {
    ...candidate,
    id: candidateId(candidate),
    source,
    source_item_id: sourceItemId,
    status: parseStatus(candidate.status),
    discovered_at: discoveredAt,
    first_seen_at: firstSeenAt,
    last_seen_at: lastSeenAt,
    evidence: mergeEvidence(
      evidenceList(candidate.evidence),
      candidate.evidence_url || candidate.link ? [candidateEvidence(candidate, lastSeenAt)] : [],
    ),
  };
}

export function makeCandidate(
  partial: Partial<Candidate> & {
    key: string;
    title: string;
    full_name: string;
    link: string;
    categories: string[];
  },
): Candidate {
  const year = partial.year;
  return {
    tags: ["niche"],
    source_type: "conference",
    evidence_url: "",
    status: "discovered",
    discovered_at: "",
    date_text: "",
    place: "",
    deadlines: [],
    ...partial,
    title: repairTruncatedVenueName(partial.title, year),
    full_name: repairTruncatedVenueName(partial.full_name, year),
  };
}

function candidateFromRecord(value: unknown, location: string): Candidate | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const editions = mappingList(record.editions, `${location}.editions`);
  // 候補は 1 edition のモデルで、書き戻しも 1 件しか出さない。2 件目以降を
  // 読まずに進むと、その年の締切が上書きで消える（2026-12-12 実証）。
  if (editions.length > 1) {
    throw new TypeError(
      `candidate registry: ${location}.editions must contain at most one edition`,
    );
  }
  const edition = editions[0] ?? {};
  const str = (row: Record<string, unknown>, field: string, at = location) =>
    registryString(row[field], `${at}.${field}`);
  const editionAt = `${location}.editions[0]`;
  const key = (str(record, "key") ?? "").trim();
  const fullName = str(record, "full_name");
  const title = (str(record, "title") ?? fullName ?? "").trim();
  if (!key || !title) return null;
  // 年は在るのに読めなければ、タイトル等からの導出へ化かさず中断する
  // （導出年は締切年と 1 年ずれうるので、書かれた年と違う年で書き戻される）。
  const yearAt =
    record.target_year !== undefined && record.target_year !== null
      ? `${location}.target_year`
      : record.year !== undefined && record.year !== null
        ? `${location}.year`
        : edition.year !== undefined && edition.year !== null
          ? `${editionAt}.year`
          : undefined;
  const year = parsedCandidateYear(record.target_year ?? record.year ?? edition.year);
  if (yearAt !== undefined && year === undefined) {
    throw new TypeError(`candidate registry: ${yearAt} must be a year`);
  }
  // 行側が在ればそちらが正で、edition 側は影になる（書き戻しでも行側だけが残る）。
  const deadlines =
    record.deadlines !== undefined && record.deadlines !== null
      ? mappingList(record.deadlines, `${location}.deadlines`)
      : mappingList(edition.deadlines, `${editionAt}.deadlines`);
  let categories = canonicalizeCategories(stringList(record.categories, `${location}.categories`));
  if (categories.length === 0 || (categories.length === 1 && categories[0] === "unknown")) {
    const textLower = `${title} ${fullName ?? ""}`.toLowerCase();
    const inferred: string[] = [];
    for (const [cat, keywords] of Object.entries(DOMAIN_KEYWORDS)) {
      if (keywords.some((kw) => textLower.includes(kw))) inferred.push(cat);
    }
    if (inferred.length > 0) categories = inferred;
  }
  // evidenceList 本体はメモリ上の候補にも使うので寛容なまま、レジストリ行の
  // 証拠スカラーだけここで確かめる（mapping の source_url が "[object Object]"
  // として証拠に残っていた）。
  const evidence = mappingList(record.evidence, `${location}.evidence`);
  evidence.forEach((item, index) => {
    const at = `${location}.evidence[${index}]`;
    str(item, "source", at);
    str(item, "source_item_id", at);
    str(item, "source_url", at) ?? str(item, "sourceUrl", at);
    str(item, "observed_at", at);
  });
  const firstSeenAt = str(record, "first_seen_at");
  return makeCandidate({
    key,
    title,
    full_name: fullName ?? title,
    link: str(record, "link") ?? str(edition, "link", editionAt) ?? "",
    categories,
    tags: stringList(record.tags, `${location}.tags`),
    source_type: str(record, "source_type") ?? "conference",
    evidence_url: str(record, "evidence_url") ?? "",
    status: parseStatus(record.status ?? record.state),
    discovered_at: str(record, "discovered_at") ?? firstSeenAt ?? "",
    id: str(record, "id"),
    source: str(record, "source"),
    source_item_id: str(record, "source_item_id"),
    first_seen_at: firstSeenAt,
    last_seen_at: str(record, "last_seen_at"),
    evidence: evidenceList(evidence),
    review_notes: str(record, "review_notes"),
    date_text: str(record, "date_text") ?? str(edition, "date_text", editionAt) ?? "",
    year,
    submission_deadline_text: str(record, "submission_deadline_text"),
    place: str(record, "place") ?? str(edition, "place", editionAt) ?? "",
    deadlines,
  });
}

/**
 * 既存レジストリの読み込み。discover はこの結果へ今回の候補をマージして
 * 同じファイル（と active/archive）へ書き戻すので、読めなかった部分を
 * 空・欠落として扱うと、そのまま上書きで消える（2026-12-11 実証:
 * candidates が配列でない／キー名がずれたファイルは 0 件扱いになり、
 * accepted/rejected のレビュー判断とメモごと今回分だけに置き換わった。
 * key/title を失った行の黙殺、id 重複の後勝ち潰し、status の打ち間違いを
 * discovered へ化かす経路も同じ消失だった）。欠落ファイルだけは
 * loadYamlFile の {} を初期状態として受け、存在するのに構造が壊れている
 * ものは書き戻しの前に中断する。
 */
export function parseCandidateRegistry(value: unknown): CandidateRegistry {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("candidate registry must contain a YAML mapping");
  }
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length === 0) {
    return { schema: CANDIDATE_REGISTRY_SCHEMA, candidates: [] };
  }
  if (
    record.schema !== undefined &&
    record.schema !== 1 &&
    record.schema !== CANDIDATE_REGISTRY_SCHEMA
  ) {
    throw new TypeError(`candidate registry schema ${String(record.schema)} is not supported`);
  }
  const field =
    record.candidates === undefined && record.conferences !== undefined
      ? "conferences"
      : "candidates";
  const rawCandidates = record[field];
  if (!Array.isArray(rawCandidates)) {
    throw new TypeError(`candidate registry: ${field} must be an array`);
  }
  const candidates: Candidate[] = [];
  const seenIds = new Set<string>();
  for (const [index, raw] of rawCandidates.entries()) {
    const status =
      raw && typeof raw === "object"
        ? ((raw as Record<string, unknown>).status ?? (raw as Record<string, unknown>).state)
        : undefined;
    if (
      status !== undefined &&
      status !== null &&
      !CANDIDATE_STATUSES.has(status as CandidateStatus)
    ) {
      throw new TypeError(
        `candidate registry: ${field}[${index}] has unknown status ${String(status)}`,
      );
    }
    const candidate = candidateFromRecord(raw, `${field}[${index}]`);
    if (candidate === null) {
      throw new TypeError(
        `candidate registry: ${field}[${index}] must be a mapping with key and title`,
      );
    }
    const recorded = recordCandidate(candidate);
    if (seenIds.has(recorded.id!)) {
      throw new TypeError(`candidate registry: duplicate candidate id ${recorded.id}`);
    }
    seenIds.add(recorded.id!);
    candidates.push(recorded);
  }
  return { schema: CANDIDATE_REGISTRY_SCHEMA, candidates };
}

/** Convert a candidate into data/extra.yaml format. */
export function toYamlDict(c: Candidate | null | undefined): Record<string, unknown> {
  if (!c || typeof c !== "object") return {};
  const entry: Record<string, unknown> = {
    key: c.key,
    title: c.title,
    full_name: c.full_name,
    link: c.link,
    categories: Array.isArray(c.categories) ? c.categories : [],
  };
  if (Array.isArray(c.tags) && c.tags.length > 0) entry.tags = c.tags;
  // EasyChair 候補は date_text が開催日。提出締切はレビュー順用に候補レベルで保持する。
  if (c.submission_deadline_text) entry.submission_deadline_text = c.submission_deadline_text;
  const editions: unknown[] = [];
  if (c.date_text || c.place || (Array.isArray(c.deadlines) && c.deadlines.length > 0)) {
    const m = /(20\d\d)/.exec(c.date_text || "");
    // 開催年がパース時に判明している場合は date_text（締切日）より優先する。
    // 締切が開催年の前年（秋締切等）だと date_text 由来の年が 1 年前にずれるため。
    let year = c.year && c.year >= 2020 ? c.year : m ? Number(m[1]) : null;
    if (year === null && Array.isArray(c.deadlines)) {
      for (const dl of c.deadlines) {
        if (typeof dl !== "object" || dl === null) continue;
        const dlm = /(20\d\d)/.exec(
          String(dl.date ?? dl.utc ?? dl.at_utc ?? dl.deadline ?? dl.local_date ?? ""),
        );
        if (dlm) {
          year = Number(dlm[1]);
          break;
        }
      }
    }
    if (year !== null) {
      const yearSuffix = String(year % 100).padStart(2, "0");
      const baseKey = c.key.replace(new RegExp(`[-_]?(?:${year}|${yearSuffix})$`), "");
      editions.push({
        year,
        id: `${baseKey || c.key}${yearSuffix}`,
        link: c.link,
        place: c.place || "",
        date_text: c.date_text || "",
        deadlines: Array.isArray(c.deadlines) ? c.deadlines : [],
      });
    }
  }
  entry.editions = editions;
  return entry;
}

function mergeCandidateFields(current: Candidate, incoming: Candidate): Candidate {
  const merged: Candidate = {
    ...current,
    id: current.id || incoming.id,
    key: incoming.key || current.key,
    title: incoming.title || current.title,
    full_name: incoming.full_name || current.full_name,
    link: incoming.link || current.link,
    categories: incoming.categories.length > 0 ? incoming.categories : current.categories,
    tags: incoming.tags.length > 0 ? incoming.tags : current.tags,
    source_type: incoming.source_type || current.source_type,
    evidence_url: incoming.evidence_url || current.evidence_url,
    date_text: incoming.date_text || current.date_text,
    place: incoming.place || current.place,
    deadlines: incoming.deadlines.length > 0 ? incoming.deadlines : current.deadlines,
    source: current.source || incoming.source,
    source_item_id: current.source_item_id ?? incoming.source_item_id ?? null,
  };
  if (incoming.year !== undefined) merged.year = incoming.year;
  if (incoming.submission_deadline_text) {
    merged.submission_deadline_text = incoming.submission_deadline_text;
  }
  if (current.review_notes !== undefined) merged.review_notes = current.review_notes;
  else if (incoming.review_notes !== undefined) merged.review_notes = incoming.review_notes;
  return merged;
}

function candidateSort(a: Candidate, b: Candidate): number {
  return `${a.key}\u0000${a.id ?? candidateId(a)}`.localeCompare(
    `${b.key}\u0000${b.id ?? candidateId(b)}`,
  );
}

function staleCandidate(candidate: Candidate, cutoff: number): Candidate {
  if (!Number.isFinite(cutoff)) return candidate;
  if (!["discovered", "reviewed", "stale"].includes(candidate.status)) return candidate;
  const lastSeen = Date.parse(candidate.last_seen_at || candidate.discovered_at);
  if (!Number.isFinite(lastSeen) || lastSeen >= cutoff) return candidate;
  return { ...candidate, status: "stale" };
}

/** Merge one discovery run into the persistent candidate registry without mutating either input. */
export function mergeCandidateRegistry(
  existing: CandidateRegistry | null | undefined,
  discovered: Candidate[] | null | undefined,
  observedAt: string,
): CandidateRegistry {
  const byId = new Map<string, Candidate>();
  for (const candidate of existing?.candidates ?? []) {
    const normalized = recordCandidate(candidate);
    byId.set(normalized.id!, normalized);
  }

  const incoming = Array.isArray(discovered) ? discovered : [];
  if (incoming.length === 0) {
    return { schema: CANDIDATE_REGISTRY_SCHEMA, candidates: [...byId.values()] };
  }

  const seenIds = new Set<string>();
  for (const candidate of incoming) {
    const normalized = recordCandidate(candidate, observedAt);
    const id = normalized.id!;
    seenIds.add(id);
    const previous = byId.get(id);
    if (!previous) {
      byId.set(id, {
        ...normalized,
        discovered_at: normalized.discovered_at || observedAt,
        first_seen_at: normalized.first_seen_at || normalized.discovered_at || observedAt,
        last_seen_at: observedAt || normalized.last_seen_at,
        evidence: mergeEvidence(normalized.evidence ?? [], [
          candidateEvidence(normalized, observedAt),
        ]),
      });
      continue;
    }
    const merged = mergeCandidateFields(previous, normalized);
    byId.set(id, {
      ...merged,
      id,
      status: previous.status === "stale" ? "discovered" : parseStatus(previous.status),
      discovered_at: previous.discovered_at || normalized.discovered_at || observedAt,
      first_seen_at:
        previous.first_seen_at || previous.discovered_at || normalized.first_seen_at || observedAt,
      last_seen_at: observedAt || previous.last_seen_at,
      evidence: mergeEvidence(previous.evidence ?? [], normalized.evidence ?? [], [
        candidateEvidence(normalized, observedAt),
      ]),
    });
  }

  const observed = Date.parse(observedAt);
  const cutoff = observed - CANDIDATE_STALE_AFTER_DAYS * 86_400_000;
  const candidates = [...byId.values()].map((candidate) =>
    seenIds.has(candidate.id!) ? candidate : staleCandidate(candidate, cutoff),
  );
  return { schema: CANDIDATE_REGISTRY_SCHEMA, candidates: candidates.sort(candidateSort) };
}

/** Serialize the persistent discovery registry; candidates are never publication-ready data. */
export function formatCandidateRegistry(registry: CandidateRegistry | null | undefined): string {
  const records = (registry?.candidates ?? [])
    .map((candidate) => recordCandidate(candidate))
    .sort(candidateSort)
    .map((candidate) => {
      const source = candidateSource(candidate);
      const record: Record<string, unknown> = {
        ...toYamlDict(candidate),
        id: candidate.id ?? candidateId(candidate),
        source,
        source_item_id: candidateSourceItemId(candidate, source),
        status: parseStatus(candidate.status),
        discovered_at: candidate.discovered_at || null,
        first_seen_at: candidate.first_seen_at || candidate.discovered_at || null,
        last_seen_at: candidate.last_seen_at || candidate.discovered_at || null,
        target_year: candidateYear(candidate),
        evidence: mergeEvidence(
          evidenceList(candidate.evidence),
          candidate.evidence_url || candidate.link
            ? [candidateEvidence(candidate, candidate.last_seen_at || candidate.discovered_at)]
            : [],
        ),
        evidence_url: candidate.evidence_url,
      };
      if (candidate.review_notes !== undefined) record.review_notes = candidate.review_notes;
      return record;
    });
  return dumpYaml(
    { schema: CANDIDATE_REGISTRY_SCHEMA, candidates: records },
    // noRefs: 候補配列が偶然オブジェクト参照を共有すると js-yaml が &ref_N/*ref_N
    // アンカーを出す。共有の有無は実行ごとの構築経路に依存し非決定的なため、
    // 常に展開してファイル全体の巨大な無意味差分を防ぐ。
    { skipInvalid: true, noRefs: true },
  ) as string;
}

/** Select the next reviewable deadline, or the most recent expired deadline. */
export function candidateDeadlineText(
  candidate:
    | {
        submission_deadline_text?: unknown;
        deadlines?: unknown;
        editions?: unknown;
        date_text?: unknown;
      }
    | null
    | undefined,
  now: Date = new Date(),
): string {
  if (!candidate) return "";
  if (candidate.submission_deadline_text) return String(candidate.submission_deadline_text);
  const firstEdition = Array.isArray(candidate.editions) ? candidate.editions[0] : null;
  const edition: Record<string, unknown> =
    firstEdition && typeof firstEdition === "object" ? firstEdition : {};
  const deadlines: unknown[] =
    Array.isArray(candidate.deadlines) && candidate.deadlines.length > 0
      ? candidate.deadlines
      : Array.isArray(edition.deadlines)
        ? edition.deadlines
        : [];
  if (deadlines.length === 0) return String(edition.date_text || candidate.date_text || "");
  const parsed = deadlines.flatMap((deadline) => {
    if (!deadline || typeof deadline !== "object") return [];
    const row = deadline as Record<string, unknown>;
    const text = String(row.date || row.utc || row.deadline || row.local_date || row.at_utc || "");
    const date = parseDeadlineText(text);
    return date ? [{ text, time: date.getTime(), future: deadlineIsFuture(text, now) }] : [];
  });
  parsed.sort(
    (left, right) =>
      Number(right.future) - Number(left.future) ||
      (left.future ? left.time - right.time : right.time - left.time) ||
      left.text.localeCompare(right.text),
  );
  // Explicit structured deadlines must not fall back to an event date.
  return parsed[0]?.text ?? "";
}

function candidateNameKeys(candidate: Candidate): string[] {
  return [candidate.title, candidate.full_name, candidate.key]
    .map((value) =>
      normalizeCandidateTitle(value)
        .replace(/\b20\d{2}\b/g, "")
        .trim(),
    )
    .filter(Boolean);
}

function candidateIsTracked(candidate: Candidate, tracked: Set<string>): boolean {
  return candidateNameKeys(candidate).some((key) => tracked.has(key));
}

function candidateHasOfficialUrl(candidate: Candidate): boolean {
  try {
    const url = new URL(candidate.link || "");
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    const host = url.hostname.toLowerCase();
    return !/(?:^|\.)(?:wikicfp|dbworld|cfpcalendar|conferencealerts)\./.test(host);
  } catch {
    return false;
  }
}

export function splitCandidateLifecycle(
  candidates: Candidate[] | null | undefined,
  now: Date,
  tracked: Set<string> = new Set(),
  previousArchive: CandidateArchiveRecord[] | null | undefined = undefined,
): CandidateLifecycleSplit {
  const safeNow = Number.isNaN(now.getTime()) ? new Date() : now;
  // 判定が変わっていないレコードは前回の last_reviewed を温存する。毎回再スタンプすると
  // 実行のたびに archive 全件が diff になり、夜間 data PR の実質変更が埋もれる。
  const previousReviewed = new Map(
    (previousArchive ?? [])
      // 手で編集された archive.json の破損要素 (null 等) でクラッシュしない。
      .filter(
        (record): record is CandidateArchiveRecord => Boolean(record) && typeof record === "object",
      )
      .map((record) => [
        `${record.fingerprint}\u0000${record.decision}\u0000${record.source_url_hash}`,
        record.last_reviewed,
      ]),
  );
  const sorted = [...(candidates ?? [])]
    .map((candidate) => recordCandidate(candidate))
    .sort(candidateSort);
  const active: Candidate[] = [];
  const archive: CandidateArchiveRecord[] = [];
  const seen = new Set<string>();
  for (const candidate of sorted) {
    const normalizedTitle = normalizeCandidateTitle(candidate.title || candidate.full_name).replace(
      /\b20\d{2}\b/g,
      "",
    );
    const duplicate = seen.has(`${normalizedTitle}\0${candidateYear(candidate) ?? ""}`);
    const deadlineText = candidateDeadlineText(candidate, safeNow);
    const date = parseDeadlineText(deadlineText);
    // status: rejected (人手の却下) / superseded (別候補へ置換) は終端状態。
    // 機械導出の判定より優先し、レビュー待ち行列 (active) へ戻さない。
    const decision: CandidateArchiveDecision | null =
      candidate.status === "rejected"
        ? "rejected"
        : candidate.status === "superseded"
          ? "superseded"
          : candidateIsTracked(candidate, tracked)
            ? "already-curated"
            : duplicate
              ? "duplicate"
              : candidate.categories.length > 0 &&
                  !candidate.categories.some((category) => DISCOVERY_CATEGORIES.has(category))
                ? "out-of-scope"
                : !candidateHasOfficialUrl(candidate)
                  ? "no-official-evidence"
                  : !date
                    ? "no-reviewable-deadline"
                    : !deadlineIsFuture(deadlineText, safeNow)
                      ? "expired"
                      : null;
    if (decision) {
      const fingerprint =
        candidate.id ??
        candidateFingerprint({
          source: candidateSource(candidate),
          sourceItemId: candidateSourceItemId(candidate, candidateSource(candidate)),
          normalizedTitle: normalizeCandidateTitle(candidate.title || candidate.full_name),
          targetYear: candidateYear(candidate),
        });
      const sourceUrlHash = createHash("sha256")
        .update(candidate.link || candidate.evidence_url || "")
        .digest("hex");
      archive.push({
        fingerprint,
        decision,
        last_reviewed:
          previousReviewed.get(`${fingerprint}\u0000${decision}\u0000${sourceUrlHash}`) ??
          safeNow.toISOString(),
        source_url_hash: sourceUrlHash,
      });
    } else {
      if (normalizedTitle) seen.add(`${normalizedTitle}\0${candidateYear(candidate) ?? ""}`);
      active.push(candidate);
    }
  }
  return { active, archive };
}

export function formatActiveCandidates(candidates: Candidate[] | null | undefined): string {
  const parsed = loadYaml(
    formatCandidateRegistry({ schema: CANDIDATE_REGISTRY_SCHEMA, candidates: candidates ?? [] }),
  ) as Record<string, unknown>;
  return dumpYaml(
    { schema: CANDIDATE_REGISTRY_SCHEMA, lifecycle: "active", candidates: parsed.candidates ?? [] },
    { skipInvalid: true, noRefs: true },
  ) as string;
}

export function formatCandidateArchive(
  records: CandidateArchiveRecord[] | null | undefined,
): string {
  return `${JSON.stringify({ schema: 1, lifecycle: "archive", records: records ?? [] }, null, 2)}\n`;
}

/**
 * 前回 archive の読み込み。判定の変わっていないレコードの last_reviewed 温存は
 * これだけが根拠で、discover は結果を同じファイルへ書き戻す。存在するのに
 * 読めない物を「前回なし」に化かすと、全件が今回時刻へ再スタンプされたうえで
 * 破損ファイルごと上書きされ、元の時刻はどこにも残らない（2026-12-11 実証:
 * 切り詰められた JSON と records が mapping の両方で温存が静かに失われた）。
 * 欠落だけを初回として受け、破損は書き戻しの前に中断する。
 */
export function loadCandidateArchive(path: string): CandidateArchiveRecord[] | undefined {
  if (!existsSync(path)) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (exc) {
    throw new Error(`cannot parse ${path}: ${String(exc)}`);
  }
  const records =
    parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>).records : undefined;
  if (!Array.isArray(records)) {
    throw new TypeError(`candidate archive ${path}: records must be an array`);
  }
  return records as CandidateArchiveRecord[];
}

/** Backwards-compatible formatter for a single discovery batch. */
export function formatCandidateYaml(candidates: Candidate[] | null | undefined): string {
  return formatCandidateRegistry(
    mergeCandidateRegistry({ schema: CANDIDATE_REGISTRY_SCHEMA, candidates: [] }, candidates, ""),
  );
}

/** Date.UTC は不正な年月日を繰り上げてしまうため、暦の妥当性を検証してから返す。 */
function validUtcDate(year: number, month: number, day: number): Date | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return d;
}

interface FoundDate {
  index: number;
  isoDate: string;
}

/** Extract structured deadline dates from text if ISO or standard date formats appear. */
export function extractDeadlinesFromText(
  text: string | null | undefined,
): Array<Record<string, unknown>> {
  if (!text) return [];
  const norm = String(text).normalize("NFKC");
  const found: FoundDate[] = [];

  const recordDate = (idx: number, y: number, m: number, d: number) => {
    const dt = validUtcDate(y, m, d);
    if (!dt) return;
    const isoDate = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    found.push({ index: idx, isoDate });
  };

  // 1. Japanese format: 2026年5月15日
  const reJp = /(\d{4})年(\d{1,2})月(\d{1,2})(?!\d)日?/g;
  let m: RegExpExecArray | null = null;
  while (true) {
    m = reJp.exec(norm);
    if (!m) break;
    recordDate(m.index, Number(m[1]), Number(m[2]), Number(m[3]));
  }

  // 2. ISO / Numeric Year First: 2026-05-15, 2026/05/15, 2026.05.15
  const reIso = /\b(20\d\d)[-/.](\d{1,2})[-/.](\d{1,2})(?=[T\s.,;:)|]|\b)/gi;
  while (true) {
    m = reIso.exec(norm);
    if (!m) break;
    recordDate(m.index, Number(m[1]), Number(m[2]), Number(m[3]));
  }

  // 3. Month Day Year: 'May 15, 2026', 'August 16th, 2026', 'Sept. 15, 2026', 'May-15-2026'
  const reMdy = /\b([a-zA-Z]{3,9})\.?[-/\s]+(\d{1,2})(?:st|nd|rd|th)?(?:,)?[-/\s]+(20\d\d)\b/gi;
  while (true) {
    m = reMdy.exec(norm);
    if (!m) break;
    const month = monthOf(m[1].slice(0, 3));
    if (month !== null) {
      recordDate(m.index, Number(m[3]), month, Number(m[2]));
    }
  }

  // 4. Day Month Year: '15 May 2026', '16th August, 2026', '15th of May 2026', '15-May-2026', '15/May/2026'
  const reDmy =
    /\b(\d{1,2})(?:st|nd|rd|th)?(?:[-/\s]+(?:of\s+)?|\s+of\s+)([a-zA-Z]{3,9})\.?(?:,)?[-/\s]+(20\d\d)\b/gi;
  while (true) {
    m = reDmy.exec(norm);
    if (!m) break;
    const month = monthOf(m[2].slice(0, 3));
    if (month !== null) {
      recordDate(m.index, Number(m[3]), month, Number(m[1]));
    }
  }

  // 5. European Numeric Day Month Year: '15.05.2026', '15/05/2026', '15-05-2026' or US '05/20/2026'
  const reEu = /\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d\d)\b/g;
  while (true) {
    m = reEu.exec(norm);
    if (!m) break;
    const p1 = Number(m[1]);
    const p2 = Number(m[2]);
    const y = Number(m[3]);
    if (p2 >= 1 && p2 <= 12 && p1 >= 1 && p1 <= 31) {
      recordDate(m.index, y, p2, p1);
    } else if (p1 >= 1 && p1 <= 12 && p2 > 12 && p2 <= 31) {
      recordDate(m.index, y, p1, p2);
    }
  }

  // Sort by appearance index in text
  found.sort((a, b) => a.index - b.index);

  // Deduplicate
  const matches: string[] = [];
  for (const item of found) {
    if (!matches.includes(item.isoDate)) {
      matches.push(item.isoDate);
    }
  }

  const deadlines: Array<Record<string, unknown>> = [];
  if (matches.length > 0) {
    deadlines.push({
      kind: "paper",
      label: "Submission Deadline",
      date: `${matches[0]} 23:59:00`,
      tz: "AoE",
    });
    if (matches.length > 1) {
      deadlines.push({
        kind: "notification",
        label: "Notification Date",
        date: `${matches[1]} 23:59:00`,
        tz: "AoE",
      });
    }
  }
  return deadlines;
}

interface WikiCfpEntry {
  key: string;
  title: string;
  full_name: string;
  link: string;
  categories: string[];
  date_text: string;
  place: string;
  year?: number;
}

/** wikiCFP カテゴリページをパースしてエントリ dict のリストを返す。 */
export function parseWikiCfpHtml(
  html: string | null | undefined,
  categories: string[] | null | undefined,
  minYear: number,
): WikiCfpEntry[] {
  if (!html) return [];
  const cats = Array.isArray(categories) ? categories : [];
  const rows = html.match(/<tr[^>]*>([\s\S]*?)<\/tr>/g) ?? [];
  const entries: WikiCfpEntry[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const m =
      /<a\b[^>]*?\bhref=(?:"([^"]*event\.showcfp[^"]*)"|'([^']*event\.showcfp[^']*)'|([^\s>]*event\.showcfp[^\s>]*))[^>]*>([\s\S]*?)<\/a>/i.exec(
        row,
      );
    if (!m) continue;
    const href = decode(m[1] ?? m[2] ?? m[3] ?? "");
    const title = decode((m[4] ?? "").replace(/<[^>]+>/g, "")).trim();
    // full name = イベント行の 2 番目の td
    const tds = row.match(/<td[^>]*>([\s\S]*?)<\/td>/g) ?? [];
    let fullName = "";
    for (const td of tds.slice(1)) {
      const txt = decode(td.replace(/<[^>]+>/g, " "))
        .replace(/\s+/g, " ")
        .trim();
      if (txt && !txt.includes("checkbox")) {
        fullName = txt;
        break;
      }
    }
    // ディテール行: when / where / deadline
    const detailTds = rows[i + 1].match(/<td[^>]*>([\s\S]*?)<\/td>/g) ?? [];
    if (detailTds.length < 3) continue;
    const cells = detailTds.map((c) =>
      decode(c.replace(/<[^>]+>/g, " "))
        .replace(/\u00a0|&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );
    const [when, where, deadline] = cells;
    if (!deadline || deadline === "N/A") continue;
    let year: number | undefined;
    const tm = /(?:20(\d\d)|['’](\d{2})\b)/.exec(title);
    if (tm) {
      year = tm[1] ? Number(`20${tm[1]}`) : Number(`20${tm[2]}`);
    } else {
      const wm = /(20\d\d)/.exec(when);
      if (wm) {
        year = Number(wm[1]);
      } else {
        const dm = /(20\d\d)/.exec(deadline);
        if (dm) year = Number(dm[1]);
      }
    }
    if (year !== undefined && year < minYear) continue;
    entries.push({
      key: slug(title),
      title: repairTruncatedVenueName(title, year),
      full_name: repairTruncatedVenueName(fullName, year),
      link: href.startsWith("http")
        ? href
        : `https://www.wikicfp.com${href.startsWith("/") ? "" : "/"}${href}`,
      categories: [...cats],
      date_text: deadline,
      place: where !== "" && where !== "N/A" ? where : "",
      year,
    });
  }
  return entries;
}

/** 'Aug 15, 2026 (Aug 1, 2026)', '31 December 2026', '15-May-2026', '2026/08/20' 形式の締切を Date に変換。 */
export function parseDeadlineText(dateText: string): Date | null {
  if (!dateText) return null;
  const norm = String(dateText).normalize("NFKC").trim();

  // 0. ISO-8601 instant: 2027-06-01T23:59:59.000Z / +09:00
  // YYYY-MM-DD の日直後が T だと \b が立たず、下の暦日正規表現が失敗する。
  if (/^20\d{2}-\d{2}-\d{2}T/i.test(norm)) {
    const iso =
      /^(20\d{2})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})/i.exec(
        norm,
      );
    // A timezone-less timestamp is not an instant: never use the host timezone.
    if (!iso || Number(iso[4]) > 23 || Number(iso[5]) > 59 || Number(iso[6] ?? 0) > 59) return null;
    const calendar = validUtcDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    const parsed = Date.parse(iso[0]);
    if (calendar && Number.isFinite(parsed)) return new Date(parsed);
    return null;
  }

  // 1. ISO / Numeric Year First: 2026-05-15, 2026/05/15, 2026.05.15
  let m = /\b(20\d\d)[-/.](\d{1,2})[-/.](\d{1,2})(?=[T\s.,;:)|]|\b)/i.exec(norm);
  if (m) return validUtcDate(Number(m[1]), Number(m[2]), Number(m[3]));

  // 2. Japanese date: 2026年5月15日, 2026年05月15日
  m = /(\d{4})年(\d{1,2})月(\d{1,2})(?!\d)日?/.exec(norm);
  if (m) return validUtcDate(Number(m[1]), Number(m[2]), Number(m[3]));

  // 3. Day Month Year: '15 May 2026', '15th of May, 2026', '15th of May 2026', '15th August, 2026', '15-May-2026', '15/May/2026'
  m =
    /\b(\d{1,2})(?:st|nd|rd|th)?(?:[-/\s]+(?:of\s+)?|\s+of\s+)([a-zA-Z]{3,9})\.?(?:,)?[-/\s]+(20\d\d)\b/i.exec(
      norm,
    );
  if (m) {
    const month = monthOf(m[2].slice(0, 3));
    if (month !== null) {
      return validUtcDate(Number(m[3]), month, Number(m[1]));
    }
  }

  // 4. Month Day Year: 'Aug 15, 2026', 'August 15th, 2026', 'Aug-15-2026', 'Aug 15'
  m = /\b([a-zA-Z]{3,9})\.?[-/\s]+(\d{1,2})(?:st|nd|rd|th)?(?:,)?(?:[-/\s]+(20\d\d))?\b/i.exec(
    norm,
  );
  if (m) {
    const month = monthOf(m[1].slice(0, 3));
    if (month !== null) {
      const year = m[3] ? Number(m[3]) : new Date().getUTCFullYear();
      return validUtcDate(year, month, Number(m[2]));
    }
  }

  // 5. Numeric Day Month Year ('15.08.2026') or Month Day Year ('08/15/2026')
  m = /\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d\d)\b/.exec(norm);
  if (m) {
    const p1 = Number(m[1]);
    const p2 = Number(m[2]);
    const year = Number(m[3]);
    if (p2 >= 1 && p2 <= 12 && p1 >= 1 && p1 <= 31) {
      return validUtcDate(year, p2, p1);
    }
    if (p1 >= 1 && p1 <= 12 && p2 > 12 && p2 <= 31) {
      return validUtcDate(year, p1, p2);
    }
  }

  return null;
}

export function deadlineIsFuture(
  dateText: string | null | undefined,
  today: Date | null = null,
): boolean {
  if (!dateText) return false;
  const d = parseDeadlineText(dateText);
  if (!d) return false;
  const now = validNow(today);
  if (/^20\d{2}-\d{2}-\d{2}T/i.test(String(dateText).normalize("NFKC").trim())) {
    return d.getTime() >= now.getTime();
  }
  const deadlineDay = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const todayDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return deadlineDay >= todayDay;
}

async function fetchText(url: string, userAgent: string, timeoutMs: number): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": userAgent },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

const DISCOVER_UA = "Mozilla/5.0 (kamiyobi-discoverer)";
const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** wikiCFP カテゴリページを取得してパースする(ネットワーク層)。 */
async function discoverFromWikiCfpUrls(
  canonicalCategory: string,
  categories: string[],
  minYear: number,
): Promise<WikiCfpEntry[]> {
  const entries: WikiCfpEntry[] = [];
  const today = new Date();
  for (const cat of categories) {
    const encoded = encodeURIComponent(cat);
    for (let page = 1; page <= 5; page++) {
      const url = `http://www.wikicfp.com/cfp/call?conference=${encoded}&page=${page}`;
      await sleep(400); // リクエスト過多での一時ブロック回避
      const html = await fetchText(url, DISCOVER_UA, 15_000);
      const pageEntries = parseWikiCfpHtml(html, [canonicalCategory], minYear);
      if (pageEntries.length === 0) break;
      const future = pageEntries.filter((e) => deadlineIsFuture(e.date_text, today));
      entries.push(...future);
    }
  }
  return entries;
}

interface DbworldRow {
  subject: string;
  href: string;
}

/** DBWorld アーカイブのメッセージ一覧から CFP 関連の (subject, URL) を返す。 */
export function parseDbworldHtml(html: string | null | undefined): DbworldRow[] {
  if (!html) return [];
  const out: DbworldRow[] = [];
  for (const row of html.match(/<TR\b[^>]*>[\s\S]*?<\/TR>/gi) ?? []) {
    const m = /<A\b[^>]*?\bHREF\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/A>/i.exec(
      row,
    );
    if (!m) continue;
    const href = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    const subject = decode(m[4].replace(/<[^>]+>/g, "")).trim();
    if (!href || /^job\s*:/i.test(subject)) continue;
    if (
      /call for (papers?|participation)|\bcfp\b|deadline|reminder|last call|special issue/i.test(
        subject,
      )
    ) {
      out.push({ subject, href });
    }
  }
  return out;
}

/** DBWorld subject から会議名を抽出し、(会議名, source_type) を返す。 */
export function cleanDbworldTitle(subject: string | null | undefined): [string, string] {
  if (!subject) return ["", "conference"];
  let t = subject.trim();
  t = t.replace(/[\u0080-\u009f]/g, (ch) => {
    const code = ch.charCodeAt(0);
    if (code === 0x92) return "'";
    if (code === 0x96 || code === 0x97) return "-";
    return " ";
  });
  t = t.replace(/^([[【〔][^\]】〕]*[\]】〕]\s*)+/, ""); // [DEADLINE EXTENDED], 【CFP】 等 (複数)
  // CFP / Deadline 接頭辞は重なる（Deadlines approaching: CFP: X）。
  for (let i = 0; i < 4; i++) {
    const prev = t;
    t = t.replace(/^(?:Last\s+)?(?:Call for Papers?|CfP|CFP)(?:\s+for)?\s*:?\s*/i, "");
    t = t.replace(
      /^(?:DEADLINE EXTENSION|Extended (?:Submission )?Deadline|Deadlines?\s+(?:Extended|Extension|Approaching|Reminder))\s*[:\-–]?\s*/i,
      "",
    );
    if (t === prev) break;
  }
  t = t.replace(/^\(\s*(?:submission\s+)?deadline\b.*\)$/i, "");
  t = t.replace(/\s*(?:[|:]\s*)?(?:Final\s+|Last\s+)?Call for\b.*$/i, "");
  t = t.replace(/\s*\|\|?.*$/, ""); // "|" 区切り以降
  t = t.replace(/\s*:\s*[^()]*\bDeadline\b.*$/i, "");
  t = t.replace(
    /\s*[-–]\s*(?:(?:new|extended|final|paper\s+submission|submission)\s+)?deadlines?\b.*$/i,
    "",
  );
  t = t.replace(/\s+Deadlines?\s+Extended\b.*$/i, "");
  t = t.replace(
    /\s*[(（][^)）]*\b(?:(?:(?:paper\s+)?submission\s+)?deadline|DDL\s+extended|extended)\b[^)）]*[)）]+\s*$/iu,
    "",
  );
  t = t
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[\s\-:|–]+|[\s\-:|–]+$/g, "");
  if (t.length < 4) return ["", "conference"];
  const sourceType = /special issue|transactions|journal/i.test(subject) ? "journal" : "conference";
  return [t, sourceType];
}

/** DBWorld メーリス public アーカイブから CFP 候補を抽出する。 */
async function discoverFromDbworld(minYear: number): Promise<Array<Record<string, unknown>>> {
  const url = "https://dbworld.sigmod.org/browse.html";
  const html = await fetchText(url, DISCOVER_UA, 20_000);

  const entries: Array<Record<string, unknown>> = [];
  for (const { subject, href } of parseDbworldHtml(html)) {
    const [cleaned, sourceType] = cleanDbworldTitle(subject);
    if (!cleaned) continue;
    const m = /(20\d\d)/.exec(cleaned);
    const year = m ? Number(m[1]) : undefined;
    if (year !== undefined && year < minYear) continue;
    const baseKey = slug(cleaned);
    const key =
      baseKey ||
      `dbworld-${year ?? "cfp"}-${createHash("sha256")
        .update(cleaned + href)
        .digest("hex")
        .slice(0, 6)}`;
    entries.push({
      key,
      title: cleaned,
      full_name: cleaned,
      link: href,
      categories: [], // タイトルからの自動判定は誤爆が多い。レビュー時付与
      source_type: sourceType,
      date_text: "",
      place: "",
      year,
    });
  }
  return entries;
}

interface EasyChairRow {
  title: string;
  full_name: string;
  place: string;
  date_text: string;
  start: string;
  topics: string[];
  url: string;
}

/** EasyChair Smart CFP 一覧 (easychair.org/cfp/) のテーブル行をパースする。 */
export function parseEasyChairCfpHtml(html: string | null | undefined): EasyChairRow[] {
  if (!html) return [];
  const out: EasyChairRow[] = [];
  for (const tbody of html.match(/<tbody>([\s\S]*?)<\/tbody>/g) ?? []) {
    for (const tr of tbody.match(/<tr[^>]*>([\s\S]*?)<\/tr>/g) ?? []) {
      const cells = tr.match(/<td[^>]*>([\s\S]*?)<\/td>/g) ?? [];
      if (cells.length < 5) continue;
      const m =
        /<a\b[^>]*?\bhref=(?:"(\/cfp\/[^"]+)"|'(\/cfp\/[^']+)'|(\/cfp\/[^\s>]+))[^>]*>([\s\S]*?)<\/a>/i.exec(
          cells[0] ?? "",
        );
      if (!m) continue;
      const path = (m[1] ?? m[2] ?? m[3] ?? "").trim();
      const text = (c: string): string => decode(c.replace(/<[^>]+>/g, "")).trim();
      const title = decode((m[4] ?? "").replace(/<[^>]+>/g, "")).trim();
      const topics =
        cells.length > 5
          ? [...(cells[5].match(/<span class="tag[^"]*">([^<]+)<\/span>/g) ?? [])].map((t) =>
              decode(t.replace(/<span class="tag[^"]*">/, "").replace(/<\/span>/, "")).trim(),
            )
          : [];
      out.push({
        title,
        full_name: text(cells[1] ?? "") || title,
        place: text(cells[2] ?? ""),
        date_text: text(cells[3] ?? ""),
        start: text(cells[4] ?? ""),
        topics,
        url: `https://easychair.org${path.startsWith("/") ? "" : "/"}${path}`,
      });
    }
  }
  return out;
}

/** EasyChair 候補がユーザー分野に属するか簡易判定する。 */
export function inDomain(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = ` ${text.toLowerCase()} `;
  return [
    "network",
    "wireless",
    "communication",
    "telecom",
    "internet",
    "mobile",
    "iot",
    "system",
    "distributed",
    "cloud",
    "edge",
    "embedded",
    "operating",
    "architecture",
    "storage",
    "virtualization",
    "compiler",
    "hpc",
    "supercomputing",
    "parallel",
    "cluster",
    "grid",
    "computational",
    "performance",
    "security",
    "cyber",
    "privacy",
    "cryptograph",
    "cryptolog",
    "trust",
    "database",
    "data ",
    "knowledge",
    "semantic",
    "ontolog",
    "intelligent",
    "artificial intelligence",
    "machine learning",
    "deep learning",
    "llm",
    "nlp",
    "vision",
    " ai ",
    "robotics",
    "automation",
  ].some((k) => t.includes(k));
}

/** EasyChair の行を候補エントリに変換する (純関数)。 */
export function easyChairEntriesFromRows(
  rows: EasyChairRow[] | null | undefined,
  minYear: number,
): Array<Record<string, unknown>> {
  if (!rows || !Array.isArray(rows)) return [];
  const entries: Array<Record<string, unknown>> = [];
  for (const e of rows) {
    if (!e.date_text) continue; // 締切未登録は候補にしない
    // 開催年はタイトルを優先する（wikiCFP 経路と同じ規約）。秋締切（締切が開催年の
    // 前年、例: DASFAA 2026 の締切 Oct 27, 2025）の会議を締切年で落とさない。
    const tm = /20\d\d/.exec(`${e.title} ${e.full_name}`);
    const dm = /(20\d\d)/.exec(e.date_text);
    const year = tm ? Number(tm[0]) : dm ? Number(dm[1]) : undefined;
    if (year !== undefined && year < minYear) continue;
    if (!inDomain(`${e.title} ${e.full_name} ${e.topics.join(" ")}`)) continue;
    entries.push({
      key: slug(e.title),
      title: repairTruncatedVenueName(e.title, year),
      full_name: repairTruncatedVenueName(e.full_name, year),
      link: e.url,
      categories: [], // レビュー時付与
      source_type: "conference",
      // 4 列目は提出締切、5 列目は開催日。
      // 開催日が無い行は締切を開催日として使う。
      date_text: e.start || e.date_text,
      submission_deadline_text: e.date_text,
      place: e.place,
      year,
    });
  }
  return entries;
}

/** EasyChair Smart CFP 一覧から締切登録済みの候補を抽出する。 */
async function discoverFromEasyChair(minYear: number): Promise<Array<Record<string, unknown>>> {
  const url = "https://easychair.org/cfp/";
  const html = await fetchText(url, DISCOVER_UA, 25_000);
  return easyChairEntriesFromRows(parseEasyChairCfpHtml(html), minYear);
}

/** IEEE ComSoc CFP ページのテーブルからオープン特集号を抽出する (純関数)。 */
export function parseComsocCfpHtml(
  html: string | null | undefined,
  journalName: string,
  pageUrl: string,
): Array<Record<string, unknown>> {
  if (!html) return [];
  const rows = html.match(/<tr[^>]*>([\s\S]*?)<\/tr>/g) ?? [];
  const entries: Array<Record<string, unknown>> = [];
  for (const row of rows.slice(1)) {
    // ヘッダ行をスキップ
    const cells = (row.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g) ?? []).map((c) =>
      decode(
        c
          .replace(/<[^>]+>/g, "")
          .replace(/\s+/g, " ")
          .trim(),
      ),
    );
    if (cells.length < 3 || !cells[0] || !cells[2]) continue;
    const [topic, , deadline] = cells;
    if (deadline.toLowerCase().includes("closed")) continue;
    if (
      topic.toLowerCase().startsWith("paper topic") ||
      deadline.toLowerCase().includes("deadline")
    ) {
      continue; // ヘッダ行 (一部ページは表内に繰り返す)
    }
    const title = `${topic}（${journalName} 特集号）`;
    const dm = /(20\d\d)/.exec(deadline);
    const baseSlug = slug(title);
    const key =
      baseSlug ||
      `comsoc-${dm ? dm[1] : "cfp"}-${createHash("sha256").update(title).digest("hex").slice(0, 6)}`;
    entries.push({
      key,
      title,
      full_name: title,
      link: pageUrl,
      categories: [],
      source_type: "special_issue",
      date_text: deadline,
      place: "",
      year: dm ? Number(dm[1]) : undefined,
    });
  }
  return entries;
}

/** IEEE ComSoc 誌のオープン特集号 CFP を候補化する (ネットワーク層)。 */
async function discoverFromComsocCfps(minYear: number): Promise<Array<Record<string, unknown>>> {
  const pages: Array<[string, string]> = [
    ["journals/ieee-tnsm", "IEEE TNSM"],
    ["journals/ieee-tccn", "IEEE TCCN"],
    ["magazines/ieee-network", "IEEE Network"],
    ["magazines/ieee-communications-magazine", "IEEE Communications Magazine"],
    ["magazines/ieee-wireless-communications", "IEEE Wireless Communications"],
  ];
  const entries: Array<Record<string, unknown>> = [];
  for (const [path, jname] of pages) {
    const url = `https://www.comsoc.org/publications/${path}/cfp`;
    await sleep(500);
    const html = await fetchText(url, DISCOVER_UA, 20_000);
    for (const e of parseComsocCfpHtml(html, jname, url)) {
      const dm = /(20\d\d)/.exec(String(e.date_text));
      if (dm && Number(dm[1]) < minYear) continue; // 過去締切
      entries.push(e);
    }
  }
  return entries;
}

/** IEICE 特集号 CFP 一覧 (journals.php) から締切付き特集号を抽出する (純関数)。 */
export function parseIeiceCfpHtml(
  html: string | null | undefined,
  pageUrl: string,
): Array<Record<string, unknown>> {
  if (!html) return [];
  const rows = html.match(/<tr[^>]*>([\s\S]*?)<\/tr>/g) ?? [];
  const entries: Array<Record<string, unknown>> = [];
  for (const row of rows.slice(1)) {
    // ヘッダ行をスキップ
    const cells = (row.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g) ?? []).map((c) =>
      decode(
        c
          .replace(/<[^>]+>/g, "")
          .replace(/\s+/g, " ")
          .trim(),
      ),
    );
    if (cells.length < 3 || !cells[0] || !cells[2]) continue;
    const [journal, deadline, section] = cells;
    if (!/^\d{4}-\d{1,2}-\d{1,2}$/.test(deadline)) continue;
    const title = `${section}（${journal} 特集号）`;
    const baseSlug = slug(title);
    const key =
      baseSlug ||
      `ieice-${deadline.replace(/[^0-9]/g, "")}-${createHash("sha256").update(title).digest("hex").slice(0, 6)}`;
    entries.push({
      key,
      title,
      full_name: title,
      link: pageUrl,
      categories: [],
      source_type: "special_issue",
      date_text: deadline,
      place: "",
      year: Number(deadline.slice(0, 4)),
    });
  }
  return entries;
}

/** IEICE 論文誌の特集号 CFP 一覧を候補化する (ネットワーク層)。 */
async function discoverFromIeiceCfps(minYear: number): Promise<Array<Record<string, unknown>>> {
  const url = "https://www.ieice.org/eng_r/information/schedule/journals.php";
  const entries: Array<Record<string, unknown>> = [];
  // IEICE はカスタム UA を 403 で拒否するため Mozilla 系 UA を使う
  const html = await fetchText(url, MAC_UA, 20_000);
  for (const e of parseIeiceCfpHtml(html, url)) {
    if (Number(e.year) < minYear) continue;
    entries.push(e);
  }
  return entries;
}

/** IPSJ 論文誌ジャーナルの特集論文募集リンクから締切付き特集号を抽出する (純関数)。 */
export function parseIpsjCfpHtml(
  html: string | null | undefined,
  pageUrl: string,
): Array<Record<string, unknown>> {
  if (!html) return [];
  const entries: Array<Record<string, unknown>> = [];
  for (const m of html.matchAll(/<a\b[^>]*href=["']?([^"'\s>]+)["']?[^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = m[1];
    const inner = m[2];
    const sm = /論文誌「([^」]+)」特集/.exec(inner);
    if (!sm) continue;
    const dm = /投稿(?:締切|〆切)[:：]\s*(\d{4})年(\d{1,2})月(\d{1,2})(?!\d)日?/.exec(inner);
    if (!dm) continue;
    const deadline = `${Number(dm[1]).toString().padStart(4, "0")}-${Number(dm[2]).toString().padStart(2, "0")}-${Number(dm[3]).toString().padStart(2, "0")}`;
    const title = `${decode(sm[1])}（IPSJ 論文誌 特集号）`;
    // key は CFP ファイル名由来 (ipsj-27-p) で一意化。
    const rawFname = url.split("/").pop()?.split(/[?#.]/)[0]?.toLowerCase() ?? "";
    const cleanFname = slug(rawFname);
    const fname =
      cleanFname && cleanFname !== "index" && cleanFname !== "cfp"
        ? cleanFname
        : createHash("sha256").update(url).digest("hex").slice(0, 6);
    entries.push({
      key: `ipsj-${fname}`,
      title,
      full_name: title,
      link: (() => {
        try {
          return new URL(url, pageUrl).href;
        } catch {
          return url;
        }
      })(),
      categories: [],
      source_type: "special_issue",
      date_text: deadline,
      place: "",
      year: Number(dm[1]),
    });
  }
  return entries;
}

/** IPSJ 論文誌ジャーナルの特集論文募集を候補化する (ネットワーク層)。 */
async function discoverFromIpsjCfps(minYear: number): Promise<Array<Record<string, unknown>>> {
  const url = "https://www.ipsj.or.jp/journal/index.html";
  const entries: Array<Record<string, unknown>> = [];
  const html = await fetchText(url, MAC_UA, 20_000);
  for (const e of parseIpsjCfpHtml(html, url)) {
    if (Number(e.year) < minYear) continue;
    entries.push(e);
  }
  return entries;
}

export class NicheDiscoverer {
  private readonly rootDir: string;
  private readonly discoveredAt: string;
  readonly knownKeys = new Set<string>();
  readonly discoveryFailures: string[] = [];
  private readonly knownTitles = new Set<string>();
  private discoveryAttempts = 0;
  private discoverySuccesses = 0;

  constructor(rootDir: string = ROOT, discoveredAt = new Date().toISOString()) {
    this.rootDir = rootDir;
    this.discoveredAt = discoveredAt;
    this.loadKnownVenues();
  }

  /** Load tracked keys and titles from config.yaml, the local canonical inputs, and snapshot. */
  private loadKnownVenues(): void {
    // 1. config.yaml taxonomy
    const configPath = join(this.rootDir, "config.yaml");
    try {
      const config = (loadYaml(readFileSync(configPath, "utf8")) as Record<string, unknown>) ?? {};
      const taxonomy = (config.taxonomy as Record<string, unknown>) ?? {};
      for (const catData of Object.values(taxonomy)) {
        if (typeof catData === "object" && catData !== null) {
          for (const v of ((catData as Record<string, unknown>).venues as string[] | null) ?? []) {
            this.knownKeys.add(slug(v));
          }
        }
      }
    } catch {
      // config.yaml が無い環境 (テスト) では空のまま
    }

    // 2. local canonical inputs (legacy extra.yaml is selected when they are absent)
    for (const path of localSourcePaths(this.rootDir)) {
      try {
        const local = (loadYaml(readFileSync(path, "utf8")) as Record<string, unknown>) ?? {};
        for (const c of (local.conferences as unknown[] | null) ?? []) {
          if (typeof c === "object" && c !== null) {
            const rec = c as Record<string, unknown>;
            if ("key" in rec) this.knownKeys.add(slug(String(rec.key)));
            if ("title" in rec) this.knownTitles.add(String(rec.title).toLowerCase());
            if ("full_name" in rec) this.knownTitles.add(String(rec.full_name).toLowerCase());
          }
        }
      } catch {
        // ファイルが無いテスト環境では空のまま
      }
    }

    // 3. data/snapshot.json
    const snapshotPath = join(this.rootDir, "data", "snapshot.json");
    try {
      const snap = JSON.parse(readFileSync(snapshotPath, "utf8")) as { conferences?: unknown[] };
      for (const c of snap.conferences ?? []) {
        if (typeof c === "object" && c !== null) {
          const rec = c as Record<string, unknown>;
          if ("key" in rec) this.knownKeys.add(slug(String(rec.key)));
          if ("title" in rec) this.knownTitles.add(String(rec.title).toLowerCase());
          if ("full_name" in rec) this.knownTitles.add(String(rec.full_name).toLowerCase());
        }
      }
    } catch {
      // 無ければ無視
    }
  }

  /** Check if candidate key or title is already in our repository. */
  isAlreadyTracked(keyOrTitle: string | null | undefined): boolean {
    if (!keyOrTitle) return false;
    const s = slug(keyOrTitle);
    if (!s) return false;
    if (this.knownKeys.has(s)) return true;
    if (this.knownTitles.has(keyOrTitle.toLowerCase())) return true;
    // 年付きタイトル (例: "CIDR 2027") は年を除いて比較
    const yearless = s.replace(/\b20\d\d\b/g, "").replace(/^-+|-+$/g, "");
    if (yearless && this.knownKeys.has(yearless)) return true;
    return false;
  }

  /** Classify candidate text into target categories. */
  classifyCategory(text: string | null | undefined): string[] {
    if (!text) return ["unknown"];
    const textLower = String(text).toLowerCase();
    const matched: string[] = [];
    for (const [cat, keywords] of Object.entries(DOMAIN_KEYWORDS)) {
      if (keywords.some((kw) => textLower.includes(kw))) matched.push(cat);
    }
    return matched.length > 0 ? matched : ["unknown"];
  }

  /** Query DBLP API for venue/publication candidates matching query. */
  async discoverFromDblp(query = "workshop", maxResults = 30): Promise<Candidate[]> {
    const url = `https://dblp.org/search/venue/api?q=${encodeURIComponent(query)}&format=json&h=${maxResults}`;
    const candidates: Candidate[] = [];
    const html = await fetchText(url, DISCOVER_UA, 10_000);
    const trimmed = html.trim();
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
      return [];
    }
    let data: {
      result?: { hits?: { hit?: Array<{ info?: Record<string, unknown> }> } };
    };
    try {
      data = JSON.parse(trimmed);
    } catch {
      return [];
    }
    const hits = data.result?.hits?.hit ?? [];
    for (const hit of hits) {
      const info = hit.info ?? {};
      const venueTitle = decode(String(info.venue ?? info.acronym ?? "")).trim();
      const venueUrl = String(info.url ?? "");
      const venueName = decode(String(info.acronym ?? venueTitle)).trim();

      if (!venueTitle || this.isAlreadyTracked(venueTitle)) continue;

      const candKey = slug(venueName || venueTitle);
      if (!candKey || this.isAlreadyTracked(candKey)) continue;

      const categories = this.classifyCategory(venueTitle);
      const sourceType =
        venueTitle.toLowerCase().includes("journal") ||
        venueTitle.toLowerCase().includes("transactions")
          ? "journal"
          : "conference";

      candidates.push(
        makeCandidate({
          key: candKey,
          title: venueName || venueTitle.toUpperCase(),
          full_name: venueTitle,
          link: venueUrl || `https://dblp.org/db/conf/${candKey}/index.html`,
          categories,
          tags: ["niche", sourceType],
          source_type: sourceType,
          evidence_url: venueUrl,
        }),
      );
      this.knownKeys.add(candKey);
    }
    return candidates;
  }

  /** Query OpenReview API v2 for venue candidates. */
  async discoverFromOpenreview(query = "workshop"): Promise<Candidate[]> {
    const url = "https://api2.openreview.net/venues";
    const candidates: Candidate[] = [];
    const html = await fetchText(url, DISCOVER_UA, 10_000);
    const data = JSON.parse(html) as { venues?: unknown[] };
    for (const v of data.venues ?? []) {
      if (typeof v !== "string") continue;
      if (!v.toLowerCase().includes(query.toLowerCase())) continue;
      const candKey = slug(v);
      if (!candKey || this.isAlreadyTracked(candKey) || this.isAlreadyTracked(v)) continue;

      const categories = this.classifyCategory(v);
      candidates.push(
        makeCandidate({
          key: candKey,
          title: v.split("/").pop()?.toUpperCase() ?? candKey,
          full_name: v,
          link: `https://openreview.net/group?id=${v}`,
          categories,
          tags: ["niche", "workshop", "openreview"],
          source_type: "conference",
          evidence_url: `https://openreview.net/group?id=${v}`,
        }),
      );
      this.knownKeys.add(candKey);
    }
    return candidates;
  }

  private addEntries(
    results: Candidate[],
    entries: Array<Record<string, unknown>>,
    tags: string[],
    evidenceUrl = "",
  ): void {
    for (const entry of entries) {
      const key = String(entry.key);
      if (this.isAlreadyTracked(key) || this.isAlreadyTracked(String(entry.full_name))) continue;
      const submissionDeadline = String(entry.submission_deadline_text ?? "");
      results.push(
        makeCandidate({
          key,
          title: String(entry.title),
          full_name: String(entry.full_name),
          link: String(entry.link),
          categories: entry.categories as string[],
          tags,
          source_type: String(entry.source_type),
          evidence_url: evidenceUrl,
          date_text: String(entry.date_text),
          ...(submissionDeadline ? { submission_deadline_text: submissionDeadline } : {}),
          place: String(entry.place),
          year: parsedCandidateYear(entry.year),
        }),
      );
      this.knownKeys.add(key);
    }
  }

  /** Run full autonomous discovery across multiple sources. */
  async runDiscovery(
    categories: string[] | null = null,
    minYear = new Date().getUTCFullYear(),
  ): Promise<Candidate[]> {
    const results: Candidate[] = [];
    this.discoveryFailures.length = 0;
    this.discoveryAttempts = 0;
    this.discoverySuccesses = 0;
    const collect = async <T extends unknown[]>(
      source: string,
      task: () => Promise<T>,
    ): Promise<T> => {
      this.discoveryAttempts += 1;
      try {
        const value = await task();
        this.discoverySuccesses += 1;
        return value;
      } catch (error) {
        this.discoveryFailures.push(`${source}: ${String(error)}`);
        return [] as unknown as T;
      }
    };

    // 1. DBLP queries
    const defaultDblpQueries = [
      "workshop",
      "symposium",
      "journal",
      "systems",
      "hpc",
      "networking",
      "security",
    ];
    const queries = categories
      ? [
          "workshop",
          "symposium",
          "journal",
          ...categories.filter((cat) =>
            [
              "systems",
              "hpc",
              "networking",
              "security",
              "ai",
              "db",
              "graphics",
              "hci",
              "theory",
            ].includes(cat),
          ),
        ]
      : defaultDblpQueries;
    for (const q of queries) {
      results.push(...(await collect(`dblp:${q}`, () => this.discoverFromDblp(q, 20))));
      await sleep(300);
    }

    // 2. OpenReview queries
    const orQueries = ["workshop", "symposium", `workshop ${minYear}`];
    for (const q of orQueries) {
      results.push(...(await collect(`openreview:${q}`, () => this.discoverFromOpenreview(q))));
      await sleep(200);
    }

    // 3. wikiCFP: 各 kamiyobi カテゴリの wikiCFP カテゴリ全部を取得。
    for (const [cat, wikicfpCats] of Object.entries(WIKICFP_CATEGORY_MAP)) {
      if (categories && !categories.includes(cat)) continue;
      const entries = await collect(`wikicfp:${cat}`, () =>
        discoverFromWikiCfpUrls(cat, wikicfpCats, minYear),
      );
      for (const entry of entries) {
        const candKey = entry.key;
        if (this.isAlreadyTracked(candKey) || this.isAlreadyTracked(entry.full_name)) continue;
        results.push(
          makeCandidate({
            key: candKey,
            title: entry.title,
            full_name: entry.full_name,
            link: entry.link,
            categories: canonicalizeCategories(entry.categories),
            tags: ["niche", "wikicfp"],
            source_type: /journal|transactions|letters/.test(entry.full_name.toLowerCase())
              ? "journal"
              : "conference",
            evidence_url: "https://www.wikicfp.com",
            date_text: entry.date_text,
            place: entry.place,
            year: entry.year,
          }),
        );
        this.knownKeys.add(candKey);
      }
    }

    // 4. DBWorld
    this.addEntries(
      results,
      await collect("dbworld", () => discoverFromDbworld(minYear)),
      ["niche", "dbworld"],
      "https://dbworld.sigmod.org/browse.html",
    );

    // 5. EasyChair Smart CFP
    this.addEntries(
      results,
      await collect("easychair", () => discoverFromEasyChair(minYear)),
      ["niche", "easychair"],
      "https://easychair.org/cfp/",
    );

    // 6. IEEE ComSoc 誌のオープン特集号 CFP
    this.addEntries(results, await collect("comsoc", () => discoverFromComsocCfps(minYear)), [
      "niche",
      "special-issue",
    ]);

    // 7. IEICE 論文誌の特集号 CFP
    this.addEntries(results, await collect("ieice", () => discoverFromIeiceCfps(minYear)), [
      "niche",
      "special-issue",
    ]);

    // 8. IPSJ 論文誌ジャーナルの特集論文募集
    this.addEntries(results, await collect("ipsj", () => discoverFromIpsjCfps(minYear)), [
      "niche",
      "special-issue",
    ]);

    if (this.discoveryAttempts > 0 && this.discoverySuccesses === 0) {
      throw new Error(`all discovery sources failed: ${this.discoveryFailures.join("; ")}`);
    }

    // 9. Known niche candidate registry (fallback / curated candidates)
    // 注意: ここへ足す seed は実在確認済みの会場に限り、date_text をテンプレートで
    // 合成しない (年を差し込んだ架空の締切は「公式で裏が取れた日付だけ」の契約に反し、
    // 年が変わるたび新 id でレビュー待ちへ湧き続ける)。resound (ドメイン未解決・実在の
    // 痕跡なし) と netpl (URL 404・2019 以降の開催記録なし) は 2026-09-06 の検証で
    // 除去した。復活の際は実 CFP の観測に基づいて discovery ソース経由で拾い直すこと。
    const curated = [
      makeCandidate({
        key: "taco-special",
        title: "ACM TACO Special Issues",
        full_name: "ACM Transactions on Architecture and Code Optimization Special Call for Papers",
        link: "https://dl.acm.org/journal/taco",
        categories: ["systems", "hpc"],
        tags: ["niche", "journal"],
        source_type: "journal",
      }),
    ];
    for (const cand of curated) {
      if (!this.isAlreadyTracked(cand.key) && !this.isAlreadyTracked(cand.title)) {
        results.push(cand);
        this.knownKeys.add(cand.key);
      }
    }

    // Filter by requested categories if specified
    if (categories) {
      return results
        .filter((c) => c.categories.some((cat) => categories.includes(cat)))
        .map((c) => ({ ...c, discovered_at: c.discovered_at || this.discoveredAt }));
    }
    return results.map((c) => ({ ...c, discovered_at: c.discovered_at || this.discoveredAt }));
  }
}

/** Format discovered candidates into YAML string compatible with extra.yaml. */
export function formatDiscoveredYaml(candidates: Candidate[] | null | undefined): string {
  const safeCandidates = Array.isArray(candidates) ? candidates : [];
  return dumpYaml(
    { conferences: safeCandidates.map(toYamlDict) },
    { skipInvalid: true, noRefs: true },
  ) as string;
}
