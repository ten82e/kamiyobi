/**
 * Core types, timezone resolution and date parsers.
 *
 * This module is the single place where upstream free-form values are turned
 * into structured data.  Nothing here throws on bad input: unparsable values
 * become `null` and a de-duplicated warning is written to stderr.
 */

export const DAY_MS = 86_400_000;

/** Anywhere on Earth: UTC-12. */
const AOE_OFFSET_MINUTES = -12 * 60;

export type DeadlineKind =
  | "abstract"
  | "paper"
  | "supplementary"
  | "notification"
  | "camera_ready"
  | "rebuttal_start"
  | "rebuttal_end"
  | "review_release"
  | "registration"
  | "other";

export const KINDS: readonly string[] = [
  "abstract",
  "paper",
  "supplementary",
  "notification",
  "camera_ready",
  "rebuttal_start",
  "rebuttal_end",
  "review_release",
  "registration",
  "other",
];

export type DeadlineConfidence = "official" | "aggregator" | "estimated";
export type EvidenceClass =
  "official-cfp" | "publisher" | "curated-manual" | "aggregator" | "assumption";

export type EvidenceField = "date" | "time" | "timezone" | "kind" | "round" | "track";

export type IdentityProvider =
  | "easychair"
  | "openreview"
  | "hotcrp"
  | "github-pages"
  | "acm"
  | "ieee"
  | "dedicated-domain"
  | "unknown";

export interface ProviderIdentity {
  provider: IdentityProvider;
  providerKey: string;
  strength: "explicit" | "provider-scoped" | "dedicated-domain" | "weak";
}

export type DeadlineChangeKind =
  | "unchanged"
  | "precision-upgrade"
  | "extension"
  | "pull-in"
  | "precision-downgrade"
  | "different-track"
  | "ambiguous";

export interface SupersededDeadline {
  value: string;
  precision: "exact" | "date-only";
  source: string;
  evidenceRef?: string;
  status: "superseded";
  supersededBy: string;
  reason: "official-extension" | "precision-upgrade" | "duplicate-promotion" | "manual-resolution";
  supersededAt: string;
  /** 旧 track (slot id 成分)。省略時は現行 row の track とみなす。空文字も有効。 */
  superseded_track?: string;
  /** 旧 round。省略時は現行 row の round とみなす。 */
  superseded_round?: number;
}

export type EventDatePrecision =
  "split-dates" | "exact-range" | "single-day" | "month-only" | "not-announced" | "unverified";

const EVENT_DATE_PRECISIONS = new Set<EventDatePrecision>([
  "split-dates",
  "exact-range",
  "single-day",
  "month-only",
  "not-announced",
  "unverified",
]);

/** Preserve source wording while making the amount of date knowledge explicit. */
export function eventDatePrecisionOf(
  explicit: unknown,
  dateText: string,
  start: Date | null,
  end: Date | null,
): EventDatePrecision {
  if (typeof explicit === "string" && EVENT_DATE_PRECISIONS.has(explicit as EventDatePrecision))
    return explicit as EventDatePrecision;
  const s = String(dateText ?? "").trim();
  if (parseEventSegments(s, start?.getUTCFullYear() ?? end?.getUTCFullYear() ?? 0).length)
    return "split-dates";
  if (/\b(?:tbd|tba|not announced|to be announced)\b|未定|未発表/i.test(s)) return "not-announced";

  const monthName =
    "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
  const hasMonth = new RegExp(`\\b${monthName}\\b|(?:1[0-2]|[1-9])月`, "i").test(s);
  // Keep calendar ordinals (May 15th / 15th of May). Strip leftover 15th-conference
  // ordinals so they do not count as a day-of-month.
  const hasOrdinalDateDay =
    new RegExp(`\\b${monthName}\\.?[-/\\s]+\\d{1,2}(?:st|nd|rd|th)\\b`, "i").test(s) ||
    new RegExp(
      `\\b\\d{1,2}(?:st|nd|rd|th)(?:\\s*[-\\u2010-\\u2015\\u2212~〜]\\s*\\d{1,2}(?:st|nd|rd|th))?(?:[-/\\s]+(?:of\\s+)?|\\s+of\\s+)${monthName}\\b`,
      "i",
    ).test(s);
  const cleanS = s
    .replace(/\s*[(（][^)）]*[)）]/gu, "")
    .replace(/\b\d+(?:st|nd|rd|th)\b/gi, "")
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, "");
  const hasDay =
    hasOrdinalDateDay ||
    /\d+\s*日/u.test(cleanS) ||
    /(?:^|[^\d])(?:[1-9]|[12]\d|3[01])(?!\s*月)(?:\D|$)/.test(cleanS);

  if (hasMonth && !hasDay) {
    return "month-only";
  }
  if (start && end) return start.getTime() === end.getTime() ? "single-day" : "exact-range";
  return "unverified";
}

export interface DeadlineEvidence {
  source_name: string;
  source_url: string;
  observed_at: string;
  original_value: string;
  confidence: DeadlineConfidence;
  /** Field-level provenance. Legacy snake_case fields above remain public JSON compatible. */
  sourceClass?: EvidenceClass;
  sourceUrl?: string;
  sourceRevision?: string | null;
  retrievedAt?: string;
  verifiedAt?: string | null;
  contentHash?: string | null;
  evidenceRef?: string;
  rawExcerpt?: string;
  verifiedFields?: EvidenceField[];
  adapter?: string;
  structured?: boolean;
  selectorOrField?: string;
}

/** Freshness is a property of an observed deadline, never of the whole venue. */
export interface DeadlineOrigin {
  source: string;
  sourceClass?: EvidenceClass;
  revision: string | null;
  fetchedAt: string | null;
  freshness: "fresh" | "cache-fallback" | "snapshot-fallback";
}

export interface DeadlineEvidenceFallback {
  sourceName: string;
  sourceClass: EvidenceClass;
  sourceUrl?: string;
  originalValue: string;
}

const EVIDENCE_CLASSES = new Set<EvidenceClass>([
  "official-cfp",
  "publisher",
  "curated-manual",
  "aggregator",
  "assumption",
]);
const EVIDENCE_FIELDS = new Set<EvidenceField>([
  "date",
  "time",
  "timezone",
  "kind",
  "round",
  "track",
]);

export function evidenceClassOf(item: Record<string, unknown> | null | undefined): string {
  if (!item) return "";
  return String(item.sourceClass ?? item.source_class ?? "").trim();
}

/** Normalize supplied field evidence without manufacturing verification metadata. */
export function deadlineEvidence(
  value: unknown,
  fallback?: DeadlineEvidenceFallback,
): DeadlineEvidence[] {
  const items = Array.isArray(value) ? value : value && typeof value === "object" ? [value] : [];
  const out = items
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => {
      const sourceName = String(item.source_name ?? item.sourceName ?? fallback?.sourceName ?? "");
      const sourceUrl = String(item.source_url ?? item.sourceUrl ?? fallback?.sourceUrl ?? "");
      const originalValue = String(
        item.original_value ?? item.rawExcerpt ?? fallback?.originalValue ?? "",
      );
      if (!sourceName && !sourceUrl && !originalValue) return null;
      const sourceClass = evidenceClassOf(item) || String(fallback?.sourceClass ?? "");
      const rawFields = Array.isArray(item.verifiedFields)
        ? item.verifiedFields
        : Array.isArray(item.verified_fields)
          ? item.verified_fields
          : [];
      const fields = rawFields
        .map((field) => String(field))
        .filter((field): field is EvidenceField => EVIDENCE_FIELDS.has(field as EvidenceField));
      const sourceRevision = item.sourceRevision ?? item.source_revision;
      const retrievedAt = item.retrievedAt ?? item.retrieved_at;
      const verifiedAt = item.verifiedAt ?? item.verified_at;
      const contentHash = item.contentHash ?? item.content_hash;
      const rawExcerpt = item.rawExcerpt ?? item.raw_excerpt;
      const selectorOrField = item.selectorOrField ?? item.selector_or_field;
      const evidence: DeadlineEvidence = {
        source_name: sourceName,
        source_url: sourceUrl,
        observed_at: String(item.observed_at ?? item.observedAt ?? ""),
        original_value: originalValue,
        confidence:
          item.confidence === "official" || item.confidence === "estimated"
            ? item.confidence
            : "aggregator",
        ...(EVIDENCE_CLASSES.has(sourceClass as EvidenceClass)
          ? { sourceClass: sourceClass as EvidenceClass }
          : {}),
        ...(sourceUrl ? { sourceUrl } : {}),
        ...(typeof sourceRevision === "string" ? { sourceRevision } : {}),
        ...(typeof retrievedAt === "string" ? { retrievedAt } : {}),
        ...(typeof verifiedAt === "string" ? { verifiedAt } : {}),
        ...(typeof contentHash === "string" ? { contentHash } : {}),
        ...(typeof item.evidenceRef === "string" || typeof item.evidence_ref === "string"
          ? { evidenceRef: String(item.evidenceRef ?? item.evidence_ref) }
          : {}),
        ...(typeof rawExcerpt === "string" ? { rawExcerpt } : {}),
        ...(typeof item.adapter === "string" ? { adapter: item.adapter } : {}),
        ...(typeof item.structured === "boolean" ? { structured: item.structured } : {}),
        ...(typeof selectorOrField === "string" ? { selectorOrField } : {}),
        ...(fields.length > 0 ? { verifiedFields: fields } : {}),
      };
      return evidence;
    })
    .filter((item): item is DeadlineEvidence => item !== null);
  if (out.length > 0 || !fallback) return out;
  return [
    {
      source_name: fallback.sourceName,
      source_url: fallback.sourceUrl ?? "",
      observed_at: "",
      original_value: fallback.originalValue,
      confidence: fallback.sourceClass === "assumption" ? "estimated" : "aggregator",
      sourceClass: fallback.sourceClass,
      ...(fallback.sourceUrl ? { sourceUrl: fallback.sourceUrl } : {}),
      ...(fallback.originalValue ? { rawExcerpt: fallback.originalValue } : {}),
    },
  ];
}

interface DeadlineBase {
  kind: DeadlineKind;
  label: string;
  round: number;
  /** Explicit normalized submission track; empty means the default track. */
  track?: string;
  comment: string | null;
  /** Raw candidate value retained for provenance during serialization. */
  raw_value?: string;
  evidence?: DeadlineEvidence[];
  origins?: DeadlineOrigin[];
  conflicts?: DeadlineConflict[];
  superseded_deadlines?: SupersededDeadline[];
  promotion_ref?: PromotionRef;
  selection_rule?: string;
  /** Optional re-verification tracking for curated deadlines. */
  verification?: VerificationState;
}

export interface ExactDeadline extends DeadlineBase {
  /** Omitted on legacy in-memory values; serialization always writes it. */
  precision?: "exact";
  /** tz-aware, always UTC. */
  at_utc: Date;
  tz_raw: string;
  local_date?: never;
}

export interface DateOnlyDeadline extends DeadlineBase {
  precision: "date-only";
  /** Official calendar date. Time and timezone are unknown. */
  local_date: string;
  at_utc?: never;
  tz_raw?: never;
}

export type Deadline = ExactDeadline | DateOnlyDeadline;

export function isDateOnlyDeadline(deadline: Deadline): deadline is DateOnlyDeadline {
  return deadline.precision === "date-only";
}

/** 日付のみ（時刻未確認）の締切が公式に出した暦日をそのまま返す。日付のみで無い時・
 *  値が読めない時は空文字。
 *
 *  表示・索引・集計でこの値の代わりに `dateOnlyWindow(...).earliestPossibleUtc` を
 *  JST の暦日へ換算すると、`deadlines.ics` の `DTSTART`・`upcoming.md` の日付列・
 *  `data.csv` の `deadline_local_date` が並べる同じ日より 1 日早く見える（最早の
 *  瞬間は UTC+14 側で日めくりした前日なので）。実測 2026-12-22（固定時計ビルド）:
 *  `conf-index.json` の `d` 1058 件のうち 189 件（と、それを読む `c-page/<key>.html`
 *  の `og:description`・`conf.html`）が 1 日早く、CODS 2026 は公式 2026-10-06 が
 *  索引だけで 2026-10-05、CogFinTech 2026 の概要締切は公式 2026-08-15 が
 *  2026-08-14 だった。`deadlineSpan` の `dayOf` と同じ決まり。 */
export function dateOnlyDeadlineDay(deadline: Deadline | null | undefined): string {
  if (!deadline || !isDateOnlyDeadline(deadline)) return "";
  const local = deadline.local_date;
  return typeof local === "string" && /^\d{4}-\d{2}-\d{2}$/.test(local) ? local : "";
}

export function isExactDeadline(deadline: Deadline): deadline is ExactDeadline {
  return !isDateOnlyDeadline(deadline);
}

/** 締切の並び順に使う時刻: 正確な締切はその時刻、日付のみの締切は取り得る最も早い UTC。 */
export function deadlineSortTime(deadline: Deadline): number {
  if (isExactDeadline(deadline)) return deadline.at_utc.getTime();
  return (
    dateOnlyWindow(deadline.local_date)?.earliestPossibleUtc.getTime() ?? Number.MAX_SAFE_INTEGER
  );
}

/** Normalized non-generic track shared by merge, health, and validation. */
export function deadlineTrackKey(
  label: string | null | undefined,
  kind: string,
  explicitTrack?: string | null,
): string {
  if (explicitTrack?.trim()) return slug(explicitTrack) || explicitTrack.trim();
  const type = slug(kind) || "other";
  const value = slug(String(label ?? "").replace(/\b(?:round|r)\s*\d+\b/gi, " "));
  const generic = new Set([
    "",
    type,
    `${type}-submission`,
    `${type}-deadline`,
    `${type}-submission-deadline`,
    "submission",
    "deadline",
  ]);
  const genericPaper = /^(?:(?:regular|full)-)?paper-(?:submission|deadline)(?:-deadline)?$/.test(
    value,
  );
  return generic.has(value) || genericPaper ? "" : value;
}

export interface DeadlineConflict {
  at_utc: Date;
  /** Present when the conflicting observation published only a calendar date. */
  local_date?: string;
  label: string;
  source: string;
  raw_value?: string;
  evidence?: DeadlineEvidence;
}

/** Tracks ongoing re-verification of curated deadlines against their official source. */
export interface VerificationState {
  /** Official URL that was checked (CFP page, conference site). */
  official_url: string;
  /** ISO 8601 timestamp of last verification attempt (success or failure). */
  last_attempt_at: string | null;
  /** ISO 8601 timestamp of last successful confirmation (content unchanged). */
  last_verified_at: string | null;
  /** ISO 8601 timestamp of next scheduled check. */
  next_check_at: string;
  /** SHA-256 hash of last-seen page content for change detection. */
  content_hash: string | null;
  /** Current verification status. */
  status:
    | "pending"
    | "verified"
    | "changed"
    | "retryable"
    | "source-unreachable"
    | "parser-failed"
    | "manual-required";
  page_id?: string;
  source_name?: string;
  source_class?: "official-cfp" | "publisher" | "official-homepage" | "aggregator" | "unknown";
  provider_identity?: ProviderIdentity;
  label_signature?: string;
  selector_or_field?: string;
  adapter?: string;
}

/**
 * Compute the next verification check time based on days until the deadline.
 *
 * Schedule:
 *  - >90 days: 7-day interval
 *  - 30-90 days: 3-day interval
 *  - 7-30 days: daily
 *  - <7 days: daily (high priority)
 *  - Past deadline: no further checks (return null)
 */
export function computeNextCheckAt(deadlineUtc: Date | null, now: Date): string | null {
  if (!deadlineUtc) return null;
  const msUntil = deadlineUtc.getTime() - now.getTime();
  if (msUntil <= 0) return null;
  const daysUntil = msUntil / (1000 * 60 * 60 * 24);
  let intervalDays: number;
  if (daysUntil > 90) intervalDays = 7;
  else if (daysUntil > 30) intervalDays = 3;
  else intervalDays = 1;
  const nextMs = now.getTime() + intervalDays * 24 * 60 * 60 * 1000;
  // Never schedule past the deadline itself
  const clampedMs = Math.min(nextMs, deadlineUtc.getTime() - 1);
  return new Date(clampedMs).toISOString();
}

type DeadlineChangeRecord = Record<string, unknown>;

function changePrecision(value: DeadlineChangeRecord): "exact" | "date-only" {
  return value.precision === "date-only" || value.local_date !== undefined ? "date-only" : "exact";
}

function changeKind(value: DeadlineChangeRecord): string {
  return String(value.kind ?? "other").trim() || "other";
}

function changeRound(value: DeadlineChangeRecord): number {
  const round = Number(value.round ?? 1);
  return Number.isInteger(round) && round > 0 ? round : 1;
}

function changeTrack(value: DeadlineChangeRecord): string {
  return deadlineTrackKey(
    String(value.label ?? ""),
    changeKind(value),
    typeof value.track === "string" ? value.track : "",
  );
}

function changeDate(value: DeadlineChangeRecord): string | null {
  if (changePrecision(value) === "date-only") {
    const local = String(value.local_date ?? value.date ?? "");
    return /^\d{4}-\d{2}-\d{2}$/.test(local) ? local : null;
  }
  const normalized =
    typeof value.date === "string" && typeof value.tz === "string"
      ? parseInstant(value.date, value.tz)
      : null;
  const raw =
    normalized ??
    (value.at_utc instanceof Date ? value.at_utc.toISOString() : (value.utc ?? value.date));
  const parsed = raw instanceof Date ? raw : new Date(String(raw ?? ""));
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function changeLocalDate(value: DeadlineChangeRecord): string | null {
  const raw = String(value.local_date ?? value.date ?? "");
  const local = /^(\d{4}-\d{2}-\d{2})/.exec(raw)?.[1];
  if (local) return local;
  const tzRaw =
    typeof value.tz_raw === "string" ? value.tz_raw : typeof value.tz === "string" ? value.tz : "";
  const utcDate =
    value.at_utc instanceof Date
      ? value.at_utc
      : typeof value.utc === "string"
        ? new Date(value.utc)
        : null;
  if (utcDate && Number.isFinite(utcDate.getTime()) && tzRaw && isConfirmedTimezone(tzRaw)) {
    const tz = resolveTz(tzRaw);
    if (tz.kind === "fixed") {
      return new Date(utcDate.getTime() + tz.offsetMinutes * 60_000).toISOString().slice(0, 10);
    }
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: tz.name,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(utcDate);
    } catch {
      // ignore invalid timezone name
    }
  }
  return changeDate(value)?.slice(0, 10) ?? null;
}

function changeTime(value: DeadlineChangeRecord): number | null {
  const parsedWithZone =
    typeof value.date === "string" && typeof value.tz === "string"
      ? parseInstant(value.date, value.tz)
      : null;
  if (parsedWithZone) return parsedWithZone.getTime();
  const raw = value.at_utc instanceof Date ? value.at_utc : (value.utc ?? value.date);
  if (raw instanceof Date) return raw.getTime();
  const parsed = new Date(String(raw ?? ""));
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
}

/** Classify a changed slot before any value is replaced. */
export function classifyDeadlineChange(
  previous: Deadline | Record<string, unknown>,
  next: Deadline | Record<string, unknown>,
): DeadlineChangeKind {
  const oldValue = previous as unknown as DeadlineChangeRecord;
  const newValue = next as unknown as DeadlineChangeRecord;
  if (
    changeKind(oldValue) !== changeKind(newValue) ||
    changeRound(oldValue) !== changeRound(newValue)
  )
    return "ambiguous";
  if (changeTrack(oldValue) !== changeTrack(newValue)) return "different-track";
  const oldPrecision = changePrecision(oldValue);
  const newPrecision = changePrecision(newValue);
  const oldDate = changeDate(oldValue);
  const newDate = changeDate(newValue);
  if (oldPrecision === newPrecision && oldDate !== null && oldDate === newDate) return "unchanged";
  if (oldPrecision === "date-only" && newPrecision === "exact") {
    const exactDate = changeLocalDate(newValue);
    return exactDate === oldDate ? "precision-upgrade" : "ambiguous";
  }
  if (oldPrecision === "exact" && newPrecision === "date-only") return "precision-downgrade";
  if (oldPrecision === "date-only" && newPrecision === "date-only") {
    if (oldDate === null || newDate === null) return "ambiguous";
    const oldMs = asDate(oldDate)?.getTime() ?? 0;
    const newMs = asDate(newDate)?.getTime() ?? 0;
    if (Math.abs(newMs - oldMs) > 30 * DAY_MS) return "ambiguous";
    return newDate > oldDate ? "extension" : "pull-in";
  }
  const oldTime = changeTime(oldValue);
  const newTime = changeTime(newValue);
  if (oldTime === null || newTime === null) return "ambiguous";
  if (Math.abs(newTime - oldTime) > 30 * DAY_MS) return "ambiguous";
  return newTime > oldTime ? "extension" : "pull-in";
}

export function explicitDeadlineExtension(evidence: string | undefined): boolean {
  // \b is ASCII-only, so the Japanese keywords sat inside the group's \b...\b
  // and never matched. Keep the Latin alternatives boundary-guarded and let
  // CJK keywords match without one (same lesson as countryFromPlace's
  // full-width comma fix).
  return /(?:\b(?:extend(?:ed|s|ing)?|extension|new deadline|deadline changed)\b|再延長|延長|延期)/i.test(
    evidence ?? "",
  );
}

export interface DeadlineEstimate {
  point_estimate: string;
  window_start: string;
  window_end: string;
  source_editions: number[];
  method: "median-interval";
  confidence: "low" | "medium";
}

/** Explicit, source-backed venue identifiers.  Missing fields never imply identity. */
export interface VenueIdentity {
  venueId?: string;
  dblpKey?: string;
  officialDomains?: string[];
  aliases?: string[];
  sourceIds?: Record<string, string>;
  providerIdentities?: ProviderIdentity[];
}

/** Explicit edition identity supplements the legacy public `edition_id` field. */
export interface EditionIdentity {
  editionId?: string;
  officialUrls?: string[];
  /** Identifiers are scoped to their upstream source and never cross-match by value alone. */
  sourceIds?: Record<string, string>;
}

/** Identity of one call for papers, distinct from a venue/edition label. */
export interface CallIdentity {
  seriesId: string;
  editionId: string;
  callId: string;
  parentEventId: string | null;
}

/** Stable reference from a published deadline to its promotion evidence. */
export interface PromotionRef {
  batch: string;
  resolution: string;
}

export interface EventSegment {
  start: string;
  end: string;
  label: string;
}

/** Human-reviewed association of a source date to this exact edition. */
export interface EventReview {
  edition_id: string;
  source_date_text: string;
  source_date_text_alternatives?: string[];
  source_start: string;
  source_end: string;
  source_url: string;
  reviewed_on: string;
  note: string;
  held_year?: number;
}

export interface Edition {
  /** Conference or workshop edition year, not the deadline's calendar year. */
  year: number;
  edition_id: string;
  link: string;
  place: string;
  date_text: string;
  event_date_precision?: EventDatePrecision;
  event_segments?: EventSegment[];
  event_review?: EventReview;
  /** Calendar dates kept as UTC midnights. */
  event_start: Date | null;
  event_end: Date | null;
  deadlines: Deadline[];
  estimated: boolean;
  estimate?: DeadlineEstimate;
  source: string;
  identity?: EditionIdentity;
  call_identity?: CallIdentity;
  legacy_ids?: string[];
}

export interface Conference {
  key: string;
  title: string;
  full_name: string;
  acronym?: string;
  scope?: string[];
  official_scope?: string[];
  official_scope_sources?: string[];
  paper_abstracts?: string[];
  keywords?: string[];
  link: string;
  rank: Record<string, string>;
  dblp: string | null;
  upstream_sub: string | null;
  tags: string[];
  categories: string[];
  editions: Edition[];
  sources: string[];
  identity?: VenueIdentity;
  /** Previous public keys retained when deterministic collision handling renames a venue. */
  legacy_keys?: string[];
  category_assignments?: CategoryAssignment[];
}

export interface CategoryAssignment {
  category: string;
  reason: "source-subfield" | "explicit-venue-rule" | "manual-review" | "name-keyword";
  evidence?: string;
}

// --------------------------------------------------------------------------
// warnings (aggregated; each distinct message is printed once)
// --------------------------------------------------------------------------

const WARNINGS = new Map<string, number>();

export interface WarningSummary {
  code: string;
  count: number;
  messages: string[];
}

// --------------------------------------------------------------------------
// structured warning identities
// --------------------------------------------------------------------------

/** Identity fields attached to each warning for identity-based comparison. */
export interface WarningIdentity {
  code: string;
  source: string;
  venueId: string | null;
  editionId: string | null;
  field: string;
  rawFamily: string;
}

/** Stable string key for set-diff comparison. */
export function warningIdentityKey(w: WarningIdentity): string {
  return [w.code, w.source, w.venueId ?? "", w.editionId ?? "", w.field, w.rawFamily].join("\0");
}

/** Infer the warning field from the message text. */
function inferField(message: string): string {
  if (/^unparsable deadline/.test(message)) return "deadline";
  if (/^unparsable event date/.test(message)) return "event_date";
  if (/timezone/.test(message)) return "timezone";
  if (/edition without/.test(message)) return "edition";
  if (/cannot parse/.test(message)) return "parse";
  if (/deadline fields/.test(message)) return "deadline";
  if (/date-only deadline/.test(message)) return "deadline";
  if (/primary\[/.test(message)) return "primary";
  if (/fetch of/.test(message)) return "fetch";
  if (/entry without/.test(message)) return "entry";
  if (/override edition/.test(message)) return "override";
  return "other";
}

/** Normalize the raw value family for a warning (strip URLs, numbers, quotes). */
function rawFamily(message: string): string {
  return message
    .replace(/"[^"]*"/g, '"<val>"')
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/\b\d+(?:\.\d+)?\b/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}

// Scoped warning context: callers may set source/venueId/editionId so that
// warnings generated during parsing carry identity metadata.
let _warningContext: {
  source?: string;
  venueId?: string | null;
  editionId?: string | null;
} = {};

/** Set the warning scope for subsequent warn() calls within this scope. */
export function setWarningContext(
  ctx: { source?: string; venueId?: string | null; editionId?: string | null } | null,
): void {
  _warningContext = ctx ?? {};
}

/** Clear the warning scope (revert to defaults). */
export function clearWarningContext(): void {
  _warningContext = {};
}

const _warningIdentities: WarningIdentity[] = [];

/** Return all recorded warning identities for the current build. */
export function warningIdentities(): WarningIdentity[] {
  return [..._warningIdentities];
}

/** Return the deduplicated identity keys (for set-diff in the health gate). */
export function warningIdentityKeys(): string[] {
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const w of _warningIdentities) {
    const key = warningIdentityKey(w);
    if (!seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return keys.sort();
}

/** Stable warning families; quoted values and counts must not create a new warning kind. */
export function warningCode(message: string): string {
  const rules: Array<[RegExp, string]> = [
    [/^unparsable event date\b/, "EVENT_DATE_UNSTRUCTURED"],
    [/^unparsable deadline\b/, "DEADLINE_UNSTRUCTURED"],
    [/^(?:unknown|conflicting) .*timezone\b/, "TIMEZONE_UNRESOLVED"],
    [/edition without a usable year/, "EDITION_YEAR_MISSING"],
    [/cannot parse\b/, "SOURCE_PARSE_FAILED"],
    [/deadline fields but every row was rejected/, "DEADLINE_PATCH_REJECTED"],
    [/date-only deadline requires/, "DATE_ONLY_INVALID"],
    [/primary\[.*outside edition window/, "PRIMARY_OUTSIDE_EDITION_WINDOW"],
    [/primary\[.*unconfirmed timezone/, "PRIMARY_TIMEZONE_UNCONFIRMED"],
    [/primary\[.*quarantined/, "PRIMARY_OBSERVATION_QUARANTINED"],
    [/fetch of .* failed/, "SOURCE_FETCH_CACHE_FALLBACK"],
    [/entry without key or title/, "SOURCE_ENTRY_INVALID"],
    [/override edition .* no accepted deadline/, "OVERRIDE_DEADLINE_REJECTED"],
  ];
  const known = rules.find(([pattern]) => pattern.test(message))?.[1];
  if (known) return known;
  const family = message
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/\b\d+(?:\.\d+)?\b/g, "#")
    .replace(/\s+/g, " ")
    .trim();
  let hash = 2166136261;
  for (const char of family) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return `UNCLASSIFIED_${(hash >>> 0).toString(16).padStart(8, "0").toUpperCase()}`;
}

export function warn(message: string): void {
  const n = (WARNINGS.get(message) ?? 0) + 1;
  WARNINGS.set(message, n);
  if (n === 1) {
    process.stderr.write(`warning: ${message}\n`);
  }
  // Record structured identity alongside the legacy message count.
  _warningIdentities.push({
    code: warningCode(message),
    source: _warningContext.source ?? "unknown",
    venueId: _warningContext.venueId ?? null,
    editionId: _warningContext.editionId ?? null,
    field: inferField(message),
    rawFamily: rawFamily(message),
  });
}

export function warningCounts(): Record<string, number> {
  return Object.fromEntries(WARNINGS);
}

export function warningSummaries(): WarningSummary[] {
  const grouped = new Map<string, WarningSummary>();
  for (const [message, count] of WARNINGS) {
    const code = warningCode(message);
    const held = grouped.get(code) ?? { code, count: 0, messages: [] };
    held.count += count;
    held.messages.push(message);
    grouped.set(code, held);
  }
  return [...grouped.values()]
    .map((entry) => ({ ...entry, messages: [...new Set(entry.messages)].sort(cmpStr) }))
    .sort((left, right) => cmpStr(left.code, right.code));
}

export function resetWarnings(): void {
  WARNINGS.clear();
  _warningIdentities.length = 0;
}

// --------------------------------------------------------------------------
// date helpers (calendar values are anchored at UTC midnight)
// --------------------------------------------------------------------------

export function addDays(d: Date | null | undefined, n: number): Date {
  const base = d instanceof Date && !Number.isNaN(d.getTime()) ? d : new Date(0);
  return new Date(base.getTime() + (Number(n) || 0) * DAY_MS);
}

/** The calendar day of `d` as a UTC midnight. */
export function dateOnly(d: Date | null | undefined): Date {
  const base = d instanceof Date && !Number.isNaN(d.getTime()) ? d : new Date(0);
  return new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()));
}

const PAD2 = (n: number): string => String(n).padStart(2, "0");

/** Compare strings by code point without locale-dependent collation. */
export function cmpStr(a: string | null | undefined, b: string | null | undefined): number {
  const sa = String(a ?? "");
  const sb = String(b ?? "");
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

/** 'YYYY-MM-DD' in UTC. */
export function fmtDate(d: Date | null | undefined): string {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return "";
  return `${d.getUTCFullYear()}-${PAD2(d.getUTCMonth() + 1)}-${PAD2(d.getUTCDate())}`;
}

/** strftime subset: %Y %m %d %H %M %S (UTC). */
export function fmtUTC(d: Date | null | undefined, pattern: string | null | undefined): string {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return "";
  const pat = String(pattern ?? "");
  return pat
    .replace(/%Y/g, String(d.getUTCFullYear()))
    .replace(/%m/g, PAD2(d.getUTCMonth() + 1))
    .replace(/%d/g, PAD2(d.getUTCDate()))
    .replace(/%H/g, PAD2(d.getUTCHours()))
    .replace(/%M/g, PAD2(d.getUTCMinutes()))
    .replace(/%S/g, PAD2(d.getUTCSeconds()));
}

/** Parse 'YYYY-MM-DD' (or a Date) into a UTC midnight, or null. */
export function asDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return dateOnly(value);
  const s = String(value).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (
      d.getUTCFullYear() !== Number(m[1]) ||
      d.getUTCMonth() !== Number(m[2]) - 1 ||
      d.getUTCDate() !== Number(m[3])
    ) {
      return null;
    }
    return d;
  }
  // Source snapshots retain parser-native ISO timestamps; normalize them to
  // the date-only representation used by the public JSON contract.
  // When an ISO timestamp lacks a timezone offset, treat it in UTC to avoid
  // machine-local environment shifts (e.g. JST vs UTC vs EDT).
  // Slash / US / English dates must not fall through to Date.parse: that is
  // local midnight and shifts the UTC calendar day in zones such as JST (#790).
  let iso: string;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(s)) {
    iso = `${s.replace(" ", "T")}Z`;
  } else if (
    /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(s)
  ) {
    iso = s.replace(" ", "T");
  } else {
    return null;
  }
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? dateOnly(new Date(parsed)) : null;
}

export interface DateOnlyWindow {
  earliestPossibleUtc: Date;
  latestPossibleUtc: Date;
}

export type DateOnlyState = "definitely-future" | "uncertain-on-date" | "definitely-past";
export type ExactDeadlineState = "future" | "past";

/** UTC interval in which an unknown timezone can still be on `localDate`. */
export function dateOnlyWindow(localDate: unknown): DateOnlyWindow | null {
  const day = asDate(localDate);
  if (day === null) return null;
  return {
    earliestPossibleUtc: new Date(day.getTime() - 14 * 3_600_000),
    latestPossibleUtc: new Date(day.getTime() + 36 * 3_600_000 - 1),
  };
}

export function dateOnlyState(localDate: unknown, now: Date): DateOnlyState | null {
  const window = dateOnlyWindow(localDate);
  if (window === null || !(now instanceof Date) || Number.isNaN(now.getTime())) return null;
  if (now.getTime() < window.earliestPossibleUtc.getTime()) return "definitely-future";
  if (now.getTime() <= window.latestPossibleUtc.getTime()) return "uncertain-on-date";
  return "definitely-past";
}

export function exactDeadlineState(atUtc: Date, now: Date): ExactDeadlineState | null {
  if (
    !(atUtc instanceof Date) ||
    Number.isNaN(atUtc.getTime()) ||
    !(now instanceof Date) ||
    Number.isNaN(now.getTime())
  )
    return null;
  return atUtc.getTime() >= now.getTime() ? "future" : "past";
}

// --------------------------------------------------------------------------
// slug
// --------------------------------------------------------------------------

/** Normalize a conference title into a key: 'IH&MMSec' -> 'ih-mmsec'. */
export function slug(title: string | null | undefined): string {
  return String(title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** wikiCFP / EasyChair の本文欠けで先頭年が 0xx、末尾年が 20 になった名前。 */
export function truncatedVenueName(value: string): boolean {
  return (
    /\b\p{L}{3,}\s+20$/u.test(value) ||
    /^0\d{2}\b/.test(value) ||
    /\b0\d{2}\s+(?:st|nd|rd|th)\b/i.test(value)
  );
}

/** 欠けた 20xx を、分かっている開催年または 20 世紀接頭辞で復元する。 */
export function repairTruncatedVenueName(value: string, year?: number | null): string {
  const text = String(value ?? "").trim();
  if (!truncatedVenueName(text)) return text;
  const y =
    typeof year === "number" && Number.isInteger(year) && year >= 2000 && year <= 2099
      ? year
      : null;
  const centuryYear = (yy: string): string =>
    y !== null && y % 100 === Number(yy) ? String(y) : `20${yy}`;
  let repaired = text
    .replace(/^0(\d{2})\b/, (_m, yy: string) => centuryYear(yy))
    .replace(/\b0(\d{2})\s+(?=(?:st|nd|rd|th)\b)/i, (_m, yy: string) => `${centuryYear(yy)} `);
  if (/\b\p{L}{3,}\s+20$/u.test(repaired) && y !== null) {
    repaired = repaired.replace(/\b20$/, String(y));
  }
  return repaired;
}

// --------------------------------------------------------------------------
// timezone
// --------------------------------------------------------------------------

const TZ_FIXED: Record<string, number> = {
  utc: 0,
  gmt: 0,
  ut: 0,
  z: 0,
  aoe: AOE_OFFSET_MINUTES,
  "anywhere on earth": AOE_OFFSET_MINUTES,
  "anywhere on the earth": AOE_OFFSET_MINUTES,
  "anywhere on inhabited earth": AOE_OFFSET_MINUTES,
  "anywhere on the inhabited earth": AOE_OFFSET_MINUTES,
};

/** Abbreviations whose standard/daylight meaning is explicit. */
const TZ_FIXED_ABBREVIATIONS: Record<string, number> = {
  pst: -8 * 60,
  pdt: -7 * 60,
  mst: -7 * 60,
  mdt: -6 * 60,
  est: -5 * 60,
  edt: -4 * 60,
  cet: 60,
  cest: 120,
  bot: 2 * 60,
  cot: -5 * 60,
  fjt: 12 * 60,
  get: 4 * 60,
  pkt: 5 * 60,
  trt: 3 * 60,
  brt: -3 * 60,
  cat: 2 * 60,
  wat: 60,
  nzst: 12 * 60,
  nzdt: 13 * 60,
  wib: 7 * 60,
  wita: 8 * 60,
  wit: 9 * 60,
  idt: 3 * 60,
  msk: 3 * 60,
  eat: 3 * 60,
  sast: 2 * 60,
  acst: 9 * 60 + 30,
  acdt: 10 * 60 + 30,
  wet: 0,
  west: 60,
  akst: -9 * 60,
  akdt: -8 * 60,
  hst: -10 * 60,
  hast: -10 * 60,
  hadt: -9 * 60,
  cdt: -5 * 60,
  chst: 10 * 60,
  aest: 10 * 60,
  aedt: 11 * 60,
  awst: 8 * 60,
};

const TZ_NAMED: Record<string, string> = {
  pt: "America/Los_Angeles",
  mt: "America/Denver",
  ct: "America/Chicago",
  et: "America/New_York",
  jst: "Asia/Tokyo",
  日本時間: "Asia/Tokyo",
  "japan standard time": "Asia/Tokyo",
  kst: "Asia/Seoul",
  sgt: "Asia/Singapore",
  hkt: "Asia/Hong_Kong",
};

/** Spelled-out US zone names that CFPs use instead of PT/ET. CST spelled out is CT, not ambiguous CST. */
const TZ_PHRASES: Record<string, string> = {
  "pacific time": "pt",
  "pacific daylight time": "pdt",
  "pacific standard time": "pst",
  "eastern time": "et",
  "eastern daylight time": "edt",
  "eastern standard time": "est",
  "central time": "ct",
  "central daylight time": "cdt",
  "central standard time": "ct",
  "mountain time": "mt",
  "mountain daylight time": "mdt",
  "mountain standard time": "mst",
};

const US_ZONE_PHRASE_RE =
  /\b((?:pacific|eastern|central|mountain)\s+(?:(?:daylight|standard)\s+)?time)\b/i;

/** Canonical abbreviation for a spelled-out US zone in free text, or null. */
export function usTimeZonePhraseOf(text: string): string | null {
  const match = US_ZONE_PHRASE_RE.exec(text);
  if (!match) return null;
  const alias = TZ_PHRASES[match[1].toLowerCase().replace(/\s+/g, " ")];
  return alias ? alias.toUpperCase() : null;
}

/**
 * CFP が略号の代わりに綴るゾーン名。
 * BST/CST 略号は曖昧のまま、綴りだけを確定値へ落とす（#808）。
 * US の Pacific/Eastern Time は #798。
 */
const TZ_SPELLED_PHRASES: Record<string, string> = {
  "british summer time": "Europe/London",
  "japan standard time": "jst",
  "korea standard time": "kst",
  "china standard time": "Asia/Shanghai",
  "central european time": "cet",
  "central european summer time": "cest",
  "greenwich mean time": "gmt",
  "singapore time": "sgt",
  "singapore standard time": "sgt",
  "hong kong time": "hkt",
  "hong kong standard time": "hkt",
};

const TZ_PHRASE_RE =
  /\b((?:british summer|japan standard|korea standard|china standard|central european(?: summer)?|greenwich mean|singapore(?: standard)?|hong kong(?: standard)?) time)(?!-)\b/i;
/** Canonical zone token for a spelled-out name in free text, or null. */
export function namedTimeZonePhraseOf(text: string): string | null {
  const match = TZ_PHRASE_RE.exec(text);
  if (!match) return null;
  const alias = TZ_SPELLED_PHRASES[match[1].toLowerCase().replace(/\s+/g, " ")];
  if (!alias) return null;
  return alias.includes("/") ? alias : alias.toUpperCase();
}

/** These abbreviations name different zones unless the source gives context. */
const TZ_AMBIGUOUS = new Set(["cst", "ist", "bst"]);

const TZ_OFFSET_RE = /^(?:utc|gmt)?\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/;

export type Tz = { kind: "fixed"; offsetMinutes: number } | { kind: "iana"; name: string };
export type TzResolution = { status: "confirmed"; tz: Tz } | { status: "unconfirmed" };

/** Classify whether an upstream zone is precise enough to publish as UTC. */
export function resolveTzStatus(tzRaw: string | null | undefined): TzResolution {
  if (tzRaw === null || tzRaw === undefined) return { status: "unconfirmed" };
  const raw = String(tzRaw).trim();
  const low = raw.toLowerCase();
  const phrase = low.replace(/\s+/g, " ");
  const spelled = TZ_SPELLED_PHRASES[phrase];
  if (spelled?.includes("/")) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: spelled });
      return { status: "confirmed", tz: { kind: "iana", name: spelled } };
    } catch {
      warn(`unknown IANA timezone ${JSON.stringify(spelled)}; observation rejected`);
      return { status: "unconfirmed" };
    }
  }
  const token = TZ_PHRASES[phrase] ?? spelled ?? low;

  if (!raw || TZ_AMBIGUOUS.has(token)) return { status: "unconfirmed" };
  if (token in TZ_FIXED) {
    return {
      status: "confirmed",
      tz: { kind: "fixed", offsetMinutes: TZ_FIXED[token] },
    };
  }
  if (token in TZ_FIXED_ABBREVIATIONS) {
    return {
      status: "confirmed",
      tz: { kind: "fixed", offsetMinutes: TZ_FIXED_ABBREVIATIONS[token] },
    };
  }
  if (token in TZ_NAMED) {
    return {
      status: "confirmed",
      tz: { kind: "iana", name: TZ_NAMED[token] },
    };
  }

  if (/^anywhere on (?:the )?(?:inhabited )?earth$/.test(phrase)) {
    return { status: "confirmed", tz: { kind: "fixed", offsetMinutes: AOE_OFFSET_MINUTES } };
  }
  if (phrase === "日本時間" || phrase === "japan standard time") {
    return { status: "confirmed", tz: { kind: "iana", name: TZ_NAMED.jst } };
  }

  const m = TZ_OFFSET_RE.exec(token);
  if (m) {
    const sign = m[1] === "-" ? -1 : 1;
    const hours = Number(m[2]);
    const minutes = Number(m[3] ?? 0);
    // Reject impossible numeric offsets (minute > 59, or |offset| >= 24 h)
    // instead of silently shifting the deadline; fall through to the
    // unknown-timezone warning and UTC fallback below.
    if (hours <= 23 && minutes <= 59) {
      return {
        status: "confirmed",
        tz: { kind: "fixed", offsetMinutes: sign * (hours * 60 + minutes) },
      };
    }
  }

  if (raw.includes("/")) {
    try {
      // Intl throws RangeError for unknown timezone names.
      new Intl.DateTimeFormat("en-US", { timeZone: raw });
      return { status: "confirmed", tz: { kind: "iana", name: raw } };
    } catch {
      warn(`unknown IANA timezone ${JSON.stringify(raw)}; observation rejected`);
      return { status: "unconfirmed" };
    }
  }

  warn(`unknown timezone ${JSON.stringify(raw)}; observation rejected`);
  return { status: "unconfirmed" };
}

/** Backward-compatible resolver for code that only needs a usable zone. */
export function resolveTz(tzRaw: string | null | undefined): Tz {
  const resolution = resolveTzStatus(tzRaw);
  return resolution.status === "confirmed" ? resolution.tz : { kind: "fixed", offsetMinutes: 0 };
}

/** Whether `parseInstant` will accept this zone as a confirmed instant. */
export function isConfirmedTimezone(tzRaw: string | null | undefined): boolean {
  return resolveTzStatus(tzRaw).status === "confirmed";
}

const DTF_CACHE = new Map<string, Intl.DateTimeFormat>();

function getDtf(tz: string): Intl.DateTimeFormat {
  let dtf = DTF_CACHE.get(tz);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour12: false,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    DTF_CACHE.set(tz, dtf);
  }
  return dtf;
}

/** Offset of `tz` at instant `utcMs`, in minutes. */
function tzOffsetMinutes(utcMs: number, tz: string): number {
  const dtf = getDtf(tz);
  const parts = dtf.formatToParts(new Date(utcMs));
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  let hour = get("hour");
  let day = get("day");
  // Some locales/engines render midnight as '24' with the next day.
  if (hour === 24) {
    hour = 0;
    day += 1;
  }
  const local = Date.UTC(get("year"), get("month") - 1, day, hour, get("minute"), get("second"));
  return (local - utcMs) / 60_000;
}

/** Convert a naive wall-clock time (UTC-ms components) into UTC via `tz`. */
function zonedTimeToUtc(
  parts: {
    y: number;
    m: number;
    d: number;
    h: number;
    min: number;
    s: number;
  },
  tz: string,
): Date {
  // candidate は常に naiveMs から引き直す。前回の candidate を引き直すと、
  // DST 遷移直後で offset が変わる場合に補正が積み重なり (二重補正)、
  // 正しい瞬間から 1 時間ずれる (#726)。guess は次の offset 推定のためだけに使う。
  const naiveMs = Date.UTC(parts.y, parts.m - 1, parts.d, parts.h, parts.min, parts.s);
  let guess = naiveMs;
  for (let i = 0; i < 3; i++) {
    const off = tzOffsetMinutes(guess, tz);
    const candidate = naiveMs - off * 60_000;
    if (tzOffsetMinutes(candidate, tz) === off) return new Date(candidate);
    guess = candidate;
  }
  return new Date(naiveMs - tzOffsetMinutes(guess, tz) * 60_000);
}

/** Apply a tz descriptor to a naive wall-clock instant (ms), returning UTC. */
export function applyTz(naiveMs: number, tz: Tz): Date {
  if (tz.kind === "fixed") return new Date(naiveMs - tz.offsetMinutes * 60_000);
  const d = new Date(naiveMs);
  const instant = zonedTimeToUtc(
    {
      y: d.getUTCFullYear(),
      m: d.getUTCMonth() + 1,
      d: d.getUTCDate(),
      h: d.getUTCHours(),
      min: d.getUTCMinutes(),
      s: d.getUTCSeconds(),
    },
    tz.name,
  );
  return new Date(instant.getTime() + d.getUTCMilliseconds());
}

// --------------------------------------------------------------------------
// instants
// --------------------------------------------------------------------------

interface Naive {
  y: number;
  m: number;
  d: number;
  h: number;
  min: number;
  s: number;
  ms: number;
}

const EMBEDDED_TIMEZONE_RE = /(Z|[+-]\d{2}:\d{2}|[+-]\d{4})$/i;

/** Canonical timezone carried by an ISO timestamp, if present. */
export function embeddedTimezone(text: unknown): string | null {
  const suffix = EMBEDDED_TIMEZONE_RE.exec(String(text ?? "").trim())?.[0];
  if (!suffix) return null;
  return suffix.toUpperCase() === "Z" ? "UTC" : `UTC${suffix}`;
}

/** 'YYYY-MM-DD[ HH:MM[:SS[.sss]]]' after replacing 'T' with a space. */
function parseNaive(s: string): Naive | null {
  let m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/.exec(s);
  if (m) {
    const rawFrac = m[7] ?? "";
    const ms = rawFrac ? Number(rawFrac.slice(0, 3).padEnd(3, "0")) : 0;
    return validTime(+m[4], +m[5], +m[6])
      ? { y: +m[1], m: +m[2], d: +m[3], h: +m[4], min: +m[5], s: +m[6], ms }
      : null;
  }
  m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(s);
  if (m) {
    return validTime(+m[4], +m[5], 0)
      ? { y: +m[1], m: +m[2], d: +m[3], h: +m[4], min: +m[5], s: 0, ms: 0 }
      : null;
  }
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) {
    return { y: +m[1], m: +m[2], d: +m[3], h: 23, min: 59, s: 59, ms: 0 };
  }
  return null;
}

/** Reject out-of-range wall-clock time components (00:00–23:59:59). */
function validTime(h: number, min: number, s: number): boolean {
  return h <= 23 && min <= 59 && s <= 59;
}

function naiveToMs(n: Naive): number | null {
  const ms = Date.UTC(n.y, n.m - 1, n.d, n.h, n.min, n.s, n.ms);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== n.y ||
    check.getUTCMonth() !== n.m - 1 ||
    check.getUTCDate() !== n.d
  ) {
    return null; // e.g. Feb 30
  }
  return ms;
}

/**
 * 未発表マーカー (TBD / TBA / To be announced) と状態語 (Extended など) は
 * パース失敗ではなく、日付がこの field で表現できない正常な状態。
 * warning を出さずに null を返す (raw observation には元値が残る)。
 */
export function isNonDateMarker(text: unknown): boolean {
  if (text === null || text === undefined) return false;
  const s = String(text).trim().toLowerCase().replace(/[.:]$/, "");
  return s === "tbd" || s === "tba" || s === "to be announced" || s === "extended";
}

// --------------------------------------------------------------------------
// announcement status
// --------------------------------------------------------------------------

/** How a source value relates to a concrete date. */
export type AnnouncementStatus = "announced" | "not-announced" | "source-marker-invalid";

/** Classify a raw text value as announced / unannounced / invalid marker. */
export function classifyAnnouncementStatus(text: unknown): AnnouncementStatus {
  if (text === null || text === undefined || text === "") return "announced";
  const s = String(text).trim().toLowerCase().replace(/[.:]$/, "");
  if (s === "tbd" || s === "tba" || s === "to be announced") return "not-announced";
  if (s === "extended") return "source-marker-invalid";
  return "announced";
}

/** True for TBD / TBA / To be announced (normal unannounced state). */
export function isUnannouncedMarker(text: unknown): boolean {
  return classifyAnnouncementStatus(text) === "not-announced";
}

/** True for Extended (invalid source marker, not a date). */
export function isInvalidSourceMarker(text: unknown): boolean {
  return classifyAnnouncementStatus(text) === "source-marker-invalid";
}

/** Parse an upstream deadline into an aware UTC Date, or null. */
export function parseInstant(text: unknown, tzRaw: string | null | undefined): Date | null {
  if (text === null || text === undefined || isNonDateMarker(text)) return null;
  const original = String(text).trim();
  const embeddedTzRaw = embeddedTimezone(original);
  let s = original.replace("T", " ").trim();
  if (embeddedTzRaw) s = s.replace(EMBEDDED_TIMEZONE_RE, "").trim();
  const naive = parseNaive(s);
  if (!naive) {
    warn(`unparsable deadline ${JSON.stringify(String(text))}`);
    return null;
  }
  const ms = naiveToMs(naive);
  if (ms === null) {
    warn(`unparsable deadline ${JSON.stringify(String(text))}`);
    return null;
  }
  if (embeddedTzRaw) {
    const embedded = resolveTzStatus(embeddedTzRaw);
    if (embedded.status !== "confirmed") return null;
    const instant = applyTz(ms, embedded.tz);
    if (!String(tzRaw ?? "").trim()) return instant;
    const supplied = resolveTzStatus(tzRaw);
    if (supplied.status !== "confirmed") return null;
    if (applyTz(ms, supplied.tz).getTime() !== instant.getTime()) {
      warn(`conflicting timezone in deadline ${JSON.stringify(original)}; observation rejected`);
      return null;
    }
    return instant;
  }
  const resolution = resolveTzStatus(tzRaw);
  if (resolution.status !== "confirmed") return null;
  return applyTz(ms, resolution.tz);
}

// --------------------------------------------------------------------------
// date ranges
// --------------------------------------------------------------------------

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

const KNOWN_MONTH_TYPOS: Record<string, number> = {
  // Upstream typos such as 'Septemper' (APWeb-WAIM 2024).
  septemper: 9,
  // German CFP / D-A-CH event dates (#820).
  mai: 5,
  mär: 3,
  märz: 3,
  maerz: 3,
  juni: 6,
  juli: 7,
  okt: 10,
  oktober: 10,
  dez: 12,
  dezember: 12,
};

export function monthOf(word: string): number | null {
  const w = word.toLowerCase();
  if (w.length < 3) return null;
  if (Object.hasOwn(KNOWN_MONTH_TYPOS, w)) return KNOWN_MONTH_TYPOS[w];
  for (let i = 0; i < MONTHS.length; i++) {
    if (MONTHS[i].startsWith(w)) return i + 1;
  }
  return null;
}

const TOKEN_RE = /([\p{L}]+)|(\d{1,4})/gu;

/** Pull the first month / day / year out of one side of a range. */
function scan(part: string): {
  month: number | null;
  day: number | null;
  year: number | null;
  invalidDay: boolean;
} {
  let month: number | null = null;
  let day: number | null = null;
  let year: number | null = null;
  let invalidDay = false;
  for (const m of part.matchAll(TOKEN_RE)) {
    const word = m[1];
    const num = m[2];
    if (word !== undefined) {
      if (month === null) month = monthOf(word);
    } else {
      const n = Number(num);
      if (num.length === 4 && n >= 1990 && n <= 2100) {
        if (year === null) year = n;
      } else if (n >= 1 && n <= 31 && day === null) {
        day = n;
      } else if (day === null) {
        // Explicit but impossible day (0, 32+, 3-digit): fail closed
        // instead of degrading to a fabricated month-only span.
        invalidDay = true;
      }
    }
  }
  return { month, day, year, invalidDay };
}

function mkdate(year: number, month: number, day: number): Date | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return d;
}

/** First and last calendar day of `month` in `year`. */
function monthSpan(year: number, month: number): [Date | null, Date | null] {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return [mkdate(year, month, 1), mkdate(year, month, last)];
}

/** Parse numeric date forms: 'YYYY-MM-DD - YYYY-MM-DD', 'YYYY-MM-DD to YYYY-MM-DD', 'YYYY/MM/DD', 'YYYY-MM-DD', etc. */
function parseNumericRange(s: string): { matched: boolean; range: [Date | null, Date | null] } {
  // YYYY-MM-DD - YYYY-MM-DD or YYYY/MM/DD - YYYY/MM/DD or YYYY.MM.DD - YYYY.MM.DD
  // Also supports YYYY-MM-DD - MM-DD
  let m =
    /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\s*(?:[-–—~]|to|through|until)\s*(?:(\d{4})[-/.])?(\d{1,2})[-/.](\d{1,2})$/i.exec(
      s,
    );
  if (m) {
    const y1 = Number(m[1]);
    const m1 = Number(m[2]);
    const d1 = Number(m[3]);
    const y2 = m[4] ? Number(m[4]) : m1 > Number(m[5]) ? y1 + 1 : y1;
    const m2 = Number(m[5]);
    const d2 = Number(m[6]);
    const start = mkdate(y1, m1, d1);
    const end = mkdate(y2, m2, d2);
    if (start && end && start <= end) {
      return { matched: true, range: [start, end] };
    }
    return { matched: true, range: [null, null] };
  }
  // YYYY-MM-DD - DD
  m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\s*(?:[-–—~]|to|through|until)\s*(\d{1,2})$/i.exec(s);
  if (m) {
    const y1 = Number(m[1]);
    const m1 = Number(m[2]);
    const d1 = Number(m[3]);
    const d2 = Number(m[4]);
    const start = mkdate(y1, m1, d1);
    const end = mkdate(y1, m1, d2);
    if (start && end && start <= end) {
      return { matched: true, range: [start, end] };
    }
    return { matched: true, range: [null, null] };
  }
  // Single YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
  m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m) {
    const d = mkdate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (d) {
      return { matched: true, range: [d, d] };
    }
    return { matched: true, range: [null, null] };
  }
  return { matched: false, range: [null, null] };
}

function parseJapaneseRange(
  s: string,
  fallbackYear: number,
): { matched: boolean; range: [Date | null, Date | null] } {
  // 全角数字・記号を正規化 (２０２６ -> 2026, ～ -> 〜)
  // extra.yaml: '特集号予定 2027年9月号' — drop a leading label before YYYY年
  // and a trailing 号 (journal-issue marker) so the existing month branch matches.
  let norm = s.normalize("NFKC").replace(/\s+/g, "");
  norm = norm.replace(/^.*?(?=(?:\d{4}年|\d{1,2}月))/u, "").replace(/号$/u, "");
  // 会期の曜日注記: '2026年9月2日（水）～9月4日（金）' — NFKC 後は ASCII 括弧。
  norm = norm.replace(/\((?:[月火水木金土日](?:曜日|曜)?)\)/g, "");

  // 1. 日付範囲: YYYY年M月D日[〜-]YYYY年M月D日 / YYYY年M月D日[〜-]M月D日 / YYYY年M月D日[〜-]D日
  // または年省略: M月D日[〜-]YYYY年M月D日 / M月D日[〜-]M月D日 / M月D日[〜-]D日
  let m =
    /^(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日?\s*(?:[〜~～\-–—]|から|to)\s*(?:(\d{4})年)?(?:(\d{1,2})月)?(\d{1,2})日?$/i.exec(
      norm,
    );
  if (m) {
    const y1 = m[1] ? Number(m[1]) : fallbackYear;
    const m1 = Number(m[2]);
    const d1 = Number(m[3]);
    const m2 = m[5] ? Number(m[5]) : m1;
    const y2 = m[4] ? Number(m[4]) : m1 > m2 ? y1 + 1 : y1;
    const d2 = Number(m[6]);
    const start = mkdate(y1, m1, d1);
    const end = mkdate(y2, m2, d2);
    if (start && end && start <= end) {
      return { matched: true, range: [start, end] };
    }
    return { matched: true, range: [null, null] };
  }

  // 2. 月度範囲: YYYY年M月[〜-]YYYY年M月 / YYYY年M月[〜-]M月 / M月[〜-]M月
  m = /^(?:(\d{4})年)?(\d{1,2})月\s*(?:[〜~～\-–—]|から|to)\s*(?:(\d{4})年)?(\d{1,2})月$/i.exec(
    norm,
  );
  if (m) {
    const y1 = m[1] ? Number(m[1]) : fallbackYear;
    const m1 = Number(m[2]);
    const m2 = Number(m[4]);
    const y2 = m[3] ? Number(m[3]) : m1 > m2 ? y1 + 1 : y1;
    const [start] = monthSpan(y1, m1);
    const [, end] = monthSpan(y2, m2);
    if (start && end && start <= end) {
      return { matched: true, range: [start, end] };
    }
    return { matched: true, range: [null, null] };
  }

  // 3. 単一日付: YYYY年M月D日 / M月D日
  m = /^(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日?$/.exec(norm);
  if (m) {
    const y = m[1] ? Number(m[1]) : fallbackYear;
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const one = mkdate(y, mo, d);
    if (one) {
      return { matched: true, range: [one, one] };
    }
    return { matched: true, range: [null, null] };
  }

  // 4. 単一月: YYYY年M月 / M月
  m = /^(?:(\d{4})年)?(\d{1,2})月$/.exec(norm);
  if (m) {
    const y = m[1] ? Number(m[1]) : fallbackYear;
    const mo = Number(m[2]);
    const [start, end] = monthSpan(y, mo);
    if (start && end) {
      return { matched: true, range: [start, end] };
    }
    return { matched: true, range: [null, null] };
  }

  return { matched: false, range: [null, null] };
}

/** Parse only explicit, ordered split dates; never turn their envelope into continuous days. */
export function parseEventSegments(text: string, fallbackYear: number): EventSegment[] {
  const s = String(text ?? "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .trim();
  const month =
    "(?:January|February|March|April|May|June|July|August|September|October|November|December)";
  const dated = `${month} \\d{1,2}(?:-\\d{1,2})?, \\d{4}`;
  // Semicolon-separated fully dated parts, optionally tagged with a participation mode.
  const split = s.split(/\s*;\s*/);
  let parts: Array<{ date: string; label: string }> = [];
  if (
    split.length > 1 &&
    split.every((part) => new RegExp(`^${dated}(?: \\((?:virtual|in person)\\))?$`, "i").test(part))
  ) {
    parts = split.map((part) => ({
      date: part.replace(/ \((?:virtual|in person)\)$/i, ""),
      label: /\(virtual\)$/i.test(part)
        ? "オンライン"
        : /\(in person\)$/i.test(part)
          ? "現地開催"
          : "",
    }));
  } else {
    const m = new RegExp(
      `^(${month} \\d{1,2}) and (${month} \\d{1,2}(?:-\\d{1,2})?), (\\d{4})$`,
      "i",
    ).exec(s);
    if (m)
      parts = [
        { date: `${m[1]}, ${m[3]}`, label: "" },
        { date: `${m[2]}, ${m[3]}`, label: "" },
      ];
  }
  if (!parts.length) return [];
  const out: EventSegment[] = [];
  for (const part of parts) {
    const [start, end] = parseDateRange(part.date, fallbackYear);
    if (
      !start ||
      !end ||
      end.getTime() - start.getTime() > 31 * DAY_MS ||
      (out.length && fmtDate(start) <= out[out.length - 1].end)
    )
      return [];
    out.push({ start: fmtDate(start), end: fmtDate(end), label: part.label });
  }
  return out;
}

/**
 * Parse free-form event dates such as 'September 29 - October 3, 2025'.
 * Also accepts month-only forms: 'November, 2026', 'March-April, 2025',
 * 'August 2027 (exact dates TBD)', and Japanese formats ('2026年8月17日〜21日').
 */
export function parseDateRange(
  text: string | null | undefined,
  fallbackYear: number,
): [Date | null, Date | null] {
  if (!text || isNonDateMarker(text)) return [null, null];
  // A recognized split schedule has no continuous range. Its segments are kept separately.
  if (parseEventSegments(String(text), fallbackYear).length) return [null, null];

  let s = String(text).replace(/[\u2010-\u2015\u2212]/g, "-");
  s = s.replace(/\s+/g, " ").trim();
  // Drop trailing parenthetical notes (回次・併催名・TBD・場所など).
  // extra.yaml house style: '2026年8月6日-7日 (SWoPP 2026 / 第205回)'.
  // ASCII and fullwidth parens; repeat so stacked notes fall off.
  for (;;) {
    const stripped = s.replace(/\s*[(（][^)）]*[)）]\s*$/u, "").trim();
    if (stripped === s) break;
    s = stripped;
  }

  const num = parseNumericRange(s);
  if (num.matched) {
    if (num.range[0] === null || num.range[1] === null) {
      warn(`unparsable event date ${JSON.stringify(String(text))}`);
      return [null, null];
    }
    return num.range;
  }

  const jp = parseJapaneseRange(s, fallbackYear);
  if (jp.matched) {
    if (jp.range[0] === null || jp.range[1] === null) {
      warn(`unparsable event date ${JSON.stringify(String(text))}`);
      return [null, null];
    }
    return jp.range;
  }

  // 'September 29 to October 2, 2026' spells the range in words.
  s = s.replace(/\s+(?:to|through|until)\s+/gi, "-");
  const [left, right] = s.split("-", 2);
  const parts = right === undefined ? [left] : [left, right];

  const m1 = scan(parts[0]);
  if (parts.length === 1) {
    if (m1.month === null || m1.invalidDay) {
      // A standalone four-digit year is an intentional year-only value
      // (e.g. data/extra.yaml IPSJ/IEICE editions whose exact dates are
      // not published): keep the null pair silently.  'TBD 2027' is the
      // same contract with an explicit unpublished marker.
      // An impossible day (0, 32+, 3-digit) is not: fail closed instead
      // of fabricating a month-only span.
      if (!m1.invalidDay && !/^\d{4}$/.test(s) && !/^TBD\s+\d{4}$/i.test(s)) {
        warn(`unparsable event date ${JSON.stringify(String(text))}`);
      }
      return [null, null];
    }
    const year = m1.year ?? fallbackYear;
    if (m1.day === null) {
      // Month-only: 'November, 2026' / 'Oct, 2022'.
      return monthSpan(year, m1.month);
    }
    const one = mkdate(year, m1.month, m1.day);
    if (one === null) {
      // Impossible calendar date (e.g. September 31, non-leap February 29):
      // fail closed like the range branch, and warn instead of silently
      // dropping the event from every output.
      warn(`unparsable event date ${JSON.stringify(String(text))}`);
      return [null, null];
    }
    return [one, one];
  }

  const m2 = scan(parts[1]);
  const m1m = m1.month ?? m2.month;
  const m2m = m2.month ?? m1m;
  if (m1m === null || m2m === null || m1.invalidDay || m2.invalidDay) {
    warn(`unparsable event date ${JSON.stringify(String(text))}`);
    return [null, null];
  }

  // Month-only range: 'March-April, 2025'.
  if (m1.day === null && m2.day === null) {
    let y1 = m1.year;
    let y2 = m2.year;
    if (y1 === null && y2 === null) {
      y1 = y2 = fallbackYear;
    } else if (y1 === null) {
      // The stated year belongs to the second month: a descending range
      // ('October - February, 2026') crosses into the previous year, same
      // convention as the day-form branch below ('December 28 - January 3,
      // 2026' -> 2025-12-28..2026-01-03).
      y1 = (m1m > m2m ? (y2 ?? fallbackYear) - 1 : y2) ?? fallbackYear;
    } else if (y2 === null) {
      y2 = m2m < m1m ? y1 + 1 : y1;
    }
    const [start] = monthSpan(y1, m1m);
    const [, end] = monthSpan(y2!, m2m);
    if (start === null || end === null || start > end) {
      warn(`unparsable event date ${JSON.stringify(String(text))}`);
      return [null, null];
    }
    return [start, end];
  }

  if (m1.day === null || m2.day === null) {
    warn(`unparsable event date ${JSON.stringify(String(text))}`);
    return [null, null];
  }

  let y1 = m1.year;
  let y2 = m2.year;
  if (y1 === null && y2 === null) {
    y1 = y2 = fallbackYear;
  } else if (y1 === null) {
    y1 = (m1m > m2m ? (y2 ?? fallbackYear) - 1 : y2) ?? fallbackYear;
  } else if (y2 === null) {
    y2 = m2m < m1m ? y1 + 1 : y1;
  }

  const start = mkdate(y1!, m1m, m1.day);
  const end = mkdate(y2!, m2m, m2.day);
  if (start === null || end === null || start > end) {
    warn(`unparsable event date ${JSON.stringify(String(text))}`);
    return [null, null];
  }
  return [start, end];
}

// --------------------------------------------------------------------------
// deadline kinds
// --------------------------------------------------------------------------

const PAPER = new Set([
  "deadline",
  "paper",
  "submission",
  "full_paper",
  "fullpaper",
  "paper_submission",
  "short_paper",
  "research_paper",
  "technical_paper",
  "regular_paper",
  "contributed_paper",
  "position_paper",
  "late_breaking_paper",
  "invited_paper",
  "workshop_paper",
  "industry_paper",
  "manuscript",
  "manuscript_deadline",
  "full_manuscript",
  "paper_deadline",
  "submission_deadline",
]);
const CAMERA = new Set([
  "camera_ready",
  "camera_ready_deadline",
  "camera",
  "revision_deadline",
  "final_paper",
  "final_submission",
  "final_deadline",
]);
const REBUTTAL_END = new Set([
  "rebuttal_end",
  "rebuttal",
  "rebuttal_deadline",
  "rebuttal_and_revision",
  "author_response",
  "author_rebuttal",
  "rebuttal_period_end",
]);
const REGISTRATION = new Set(["registration", "reviewer_registration", "commitment_deadline"]);

/**
 * Label vocabulary that identifies a non-paper track when the upstream type is
 * a generic term ("deadline" / "submission" etc.). Posters, art shows, student
 * volunteering, workshops, competitions, awards and demos are real deadlines
 * but not paper-submission deadlines; publishing them as kind:paper pollutes
 * the recommendation index and the UI's 投稿締切 filter.
 * "Art Papers"-style proceedings tracks are NOT listed: their label keeps the
 * word "papers" as a whole word, which the patterns below do not match.
 */
const NON_PAPER_LABEL_RE =
  /(?<![\w-])(posters?(?![\w-])|art gallery|student volunteer|workshops?(?![\w-])|student research competition|doctoral consortium|demonstration(?![\w-])|demo session|rising stars|appy hour|real-time live!|frontiers deadline|panels?(?![\w-])|educator)/i;

/** Workshop/DC labels alone do not establish a paper submission; explicit papers do. */
export function isNonPaperWorkshopLabel(label: string): boolean {
  if (
    !/\b(?:workshops?|doctoral consortium|phd symposium)\b|ワークショップ|博士コンソーシアム/i.test(
      label,
    )
  )
    return false;
  return /\bproposals?\b/i.test(label) || !/\b(?:papers?|manuscripts?)\b|論文|原稿/i.test(label);
}

/** Refine a kind derived from a generic upstream type using the row's own label. */
export function refineKindWithLabel(
  kind: DeadlineKind,
  label: string | null | undefined,
  rawType?: string | null | undefined,
): DeadlineKind {
  if (kind !== "paper" && kind !== "abstract") return kind;
  // 明示的な型語 (paper / full_paper / abstract 等) で宣言された行は人間または
  // ソースの意図を反映するため、label 語彙で格下げしない。
  // 汎用語 ("deadline" / "submission" / 空) のときだけ refine を適用する。
  if (rawType !== undefined) {
    const t = String(rawType ?? "")
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_");
    // 汎用語: トラック名を含まないキー/型。ccfddl の paper_deadline /
    // submission_deadline も「論文締切」の key 表記でしかなく汎用とみなす。
    const GENERIC = new Set([
      "",
      "deadline",
      "submission",
      "paper_deadline",
      "submission_deadline",
      "due",
      "due_date",
    ]);
    if (!GENERIC.has(t)) return kind;
  }
  const s = String(label ?? "").trim();
  if (!s) return kind;
  if (NON_PAPER_LABEL_RE.test(s)) return kind === "abstract" ? kind : "other";
  // An explicit "submission"/"deadline" wording for a named non-paper track.
  if (
    /(poster|volunteer|competition|award)/i.test(s) &&
    !/full[- ]?paper|short[- ]?paper/i.test(s)
  ) {
    return "other";
  }
  return kind;
}

/** Poster/demo CFP rows that are not also a paper/論文 deadline. */
export function isStandaloneNonPaperDeadline(text: string | null | undefined): boolean {
  const value = String(text ?? "").toLowerCase();
  if (!/\bposters?\b|\bdemos?\b|demonstration|ポスター|デモ/.test(value)) return false;
  return !/\bpapers?\b|full[- ]?paper|short[- ]?paper|論文|原稿投稿|論文投稿/.test(value);
}

/** Normalize an upstream deadline type name into one of the 10 kinds. */
export function kindOf(rawTypeOrKey: string | null | undefined): DeadlineKind {
  const s = String(rawTypeOrKey ?? "")
    .trim()
    .replace(/([a-z\d])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (s.startsWith("abstract") || s === "extended_abstract") return "abstract";
  if (s.includes("notification")) return "notification";
  if (PAPER.has(s)) return "paper";
  if (s === "supplementary") return "supplementary";
  if (CAMERA.has(s) || s.includes("camera_ready")) return "camera_ready";
  if (s === "rebuttal_start" || s === "rebuttal_period_start") return "rebuttal_start";
  if (REBUTTAL_END.has(s)) return "rebuttal_end";
  if (s === "review_release") return "review_release";
  if (REGISTRATION.has(s)) return "registration";
  return "other";
}

const ROMAN_NUMERALS: Record<string, number> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
  x: 10,
};

const KANJI_NUMERALS: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

const WORD_ROUND_NUMERALS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

const ROUND_WORD = "first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth";
const ROUND_CARDINAL = "one|two|three|four|five|six|seven|eight|nine|ten";

const ROUND_PATTERNS = [
  /\b(?:round|cycle|phase|stage)\s*#?\s*([0-9]+)\b/i,
  /\b([0-9]+)(?:st|nd|rd|th)\s+(?:round|cycle|phase|stage)\b/i,
  /\b([0-9]+)(?:st|nd|rd|th)\s+(?:paper\s+)?submission(?:\s+deadline)?\b/i,
  /\b(?:round|cycle|phase|stage)\s*#?\s*(i|ii|iii|iv|v|vi|vii|viii|ix|x)\b/i,
  new RegExp(`\\b(${ROUND_WORD})\\s+(?:round|cycle|phase|stage)\\b`, "i"),
  new RegExp(`\\b(?:round|cycle|phase|stage)\\s+(${ROUND_WORD}|${ROUND_CARDINAL})\\b`, "i"),
  new RegExp(`\\b(${ROUND_WORD})\\s+(?:paper\\s+)?submission(?:\\s+deadline)?\\b`, "i"),
  /\br([1-9][0-9]?)\b/i,
  /第\s*([0-9]+|[一二三四五六七八九十]+)\s*(?:回|次|期)/,
  /([0-9]+|[一二三四五六七八九十]+)\s*次(?:締切|募集|提出)/,
  /([0-9]+|[一二三四五六七八九十]+)\s*回目/,
];

/** Submission round stated in a free-form label, else `default`. */
export function roundOf(label: string | null | undefined, defaultRound = 1): number {
  const s = String(label ?? "").normalize("NFKC");
  for (const pattern of ROUND_PATTERNS) {
    const match = pattern.exec(s);
    if (match) {
      const raw = match[1].toLowerCase();
      if (raw in ROMAN_NUMERALS) return ROMAN_NUMERALS[raw];
      if (raw in KANJI_NUMERALS) return KANJI_NUMERALS[raw];
      if (raw in WORD_ROUND_NUMERALS) return WORD_ROUND_NUMERALS[raw];
      const value = Number(raw);
      if (value >= 1) return value;
    }
  }
  return defaultRound;
}

// --------------------------------------------------------------------------
// snapshot restore (SPEC.md section 6: keep building when upstream is down)
// --------------------------------------------------------------------------

/** 配列・文字列両対応の string[] 正規化（sources 層と同じ挙動: trim・空要素除去）。 */
import { cleanTitle, toStringArray } from "./util.ts";

function deadlineEstimateOf(value: unknown): DeadlineEstimate | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const sourceEditions = Array.isArray(raw.source_editions)
    ? raw.source_editions.map(Number).filter(Number.isInteger)
    : [];
  if (
    typeof raw.point_estimate !== "string" ||
    typeof raw.window_start !== "string" ||
    typeof raw.window_end !== "string" ||
    sourceEditions.length === 0 ||
    raw.method !== "median-interval" ||
    (raw.confidence !== "low" && raw.confidence !== "medium")
  ) {
    return undefined;
  }
  return {
    point_estimate: raw.point_estimate,
    window_start: raw.window_start,
    window_end: raw.window_end,
    source_editions: sourceEditions,
    method: "median-interval",
    confidence: raw.confidence,
  };
}

function identityStrings(value: unknown): string[] {
  return [
    ...new Set(
      (Array.isArray(value) ? value : [])
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ].sort(cmpStr);
}

function providerIdentityOf(value: unknown): ProviderIdentity | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const providers = new Set<IdentityProvider>([
    "easychair",
    "openreview",
    "hotcrp",
    "github-pages",
    "acm",
    "ieee",
    "dedicated-domain",
    "unknown",
  ]);
  const strengths = new Set<ProviderIdentity["strength"]>([
    "explicit",
    "provider-scoped",
    "dedicated-domain",
    "weak",
  ]);
  const provider = String(raw.provider ?? "") as IdentityProvider;
  const key = String(raw.providerKey ?? raw.provider_key ?? "").trim();
  const strength = String(raw.strength ?? "weak") as ProviderIdentity["strength"];
  return providers.has(provider) && key && strengths.has(strength)
    ? { provider, providerKey: key, strength }
    : undefined;
}

function providerIdentitiesOf(value: unknown): ProviderIdentity[] {
  return (Array.isArray(value) ? value : [])
    .map(providerIdentityOf)
    .filter((item): item is ProviderIdentity => item !== undefined)
    .sort((left, right) =>
      cmpStr(`${left.provider}\0${left.providerKey}`, `${right.provider}\0${right.providerKey}`),
    );
}

export function venueIdentityOf(value: unknown): VenueIdentity | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const venueId =
    typeof (raw.venueId ?? raw.venue_id) === "string"
      ? String(raw.venueId ?? raw.venue_id).trim()
      : "";
  const dblpKey =
    typeof (raw.dblpKey ?? raw.dblp_key) === "string"
      ? String(raw.dblpKey ?? raw.dblp_key).trim()
      : "";
  const officialDomains = identityStrings(raw.officialDomains ?? raw.official_domains);
  const aliases = identityStrings(raw.aliases);
  const sourceIds = Object.fromEntries(
    Object.entries(
      (raw.sourceIds ?? raw.source_ids) && typeof (raw.sourceIds ?? raw.source_ids) === "object"
        ? ((raw.sourceIds ?? raw.source_ids) as Record<string, unknown>)
        : {},
    )
      .filter(([, sourceId]) => typeof sourceId === "string" && sourceId.trim())
      .map(([source, sourceId]) => [source.trim(), String(sourceId).trim()])
      .filter(([source]) => source)
      .sort(([left], [right]) => cmpStr(left, right)),
  );
  const providerIdentities = providerIdentitiesOf(
    raw.providerIdentities ?? raw.provider_identities,
  );
  return venueId ||
    dblpKey ||
    officialDomains.length ||
    aliases.length ||
    Object.keys(sourceIds).length ||
    providerIdentities.length
    ? {
        ...(venueId ? { venueId } : {}),
        ...(dblpKey ? { dblpKey } : {}),
        ...(officialDomains.length ? { officialDomains } : {}),
        ...(aliases.length ? { aliases } : {}),
        ...(Object.keys(sourceIds).length ? { sourceIds } : {}),
        ...(providerIdentities.length ? { providerIdentities } : {}),
      }
    : undefined;
}

export function editionIdentityOf(value: unknown): EditionIdentity | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const editionId =
    typeof (raw.editionId ?? raw.edition_id) === "string"
      ? String(raw.editionId ?? raw.edition_id).trim()
      : "";
  const officialUrls = identityStrings(raw.officialUrls ?? raw.official_urls);
  const sourceIds = Object.fromEntries(
    Object.entries(
      (raw.sourceIds ?? raw.source_ids) && typeof (raw.sourceIds ?? raw.source_ids) === "object"
        ? ((raw.sourceIds ?? raw.source_ids) as Record<string, unknown>)
        : {},
    )
      .filter(([, sourceId]) => typeof sourceId === "string" && sourceId.trim())
      .map(([source, sourceId]) => [source.trim(), String(sourceId).trim()])
      .filter(([source]) => source)
      .sort(([left], [right]) => cmpStr(left, right)),
  );
  return editionId || officialUrls.length || Object.keys(sourceIds).length
    ? {
        ...(editionId ? { editionId } : {}),
        ...(officialUrls.length ? { officialUrls } : {}),
        ...(Object.keys(sourceIds).length ? { sourceIds } : {}),
      }
    : undefined;
}

export function callIdentityOf(value: unknown): CallIdentity | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const seriesId = String(raw.seriesId ?? raw.series_id ?? "").trim();
  const editionId = String(raw.editionId ?? raw.edition_id ?? "").trim();
  const callId = String(raw.callId ?? raw.call_id ?? "").trim();
  const parent = raw.parentEventId ?? raw.parent_event_id;
  const parentEventId = parent === null || parent === undefined ? null : String(parent).trim();
  return seriesId &&
    editionId &&
    callId &&
    (parent === null || parent === undefined || parentEventId)
    ? { seriesId, editionId, callId, parentEventId: parentEventId || null }
    : undefined;
}

export function promotionRefOf(value: unknown): PromotionRef | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const batch = String(raw.batch ?? "").trim();
  const resolution = String(raw.resolution ?? raw.resolution_id ?? "").trim();
  return batch && resolution ? { batch, resolution } : undefined;
}

function verificationStateOf(value: unknown): VerificationState | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const status = String(raw.status ?? "") as VerificationState["status"];
  const statuses = new Set<VerificationState["status"]>([
    "pending",
    "verified",
    "changed",
    "retryable",
    "source-unreachable",
    "parser-failed",
    "manual-required",
  ]);
  const officialUrl = String(raw.official_url ?? raw.officialUrl ?? "").trim();
  const nextCheck = String(raw.next_check_at ?? raw.nextCheckAt ?? "").trim();
  if (
    !officialUrl ||
    !nextCheck ||
    !statuses.has(status) ||
    !Number.isFinite(Date.parse(nextCheck))
  )
    return undefined;
  const providerIdentity = providerIdentityOf(raw.provider_identity ?? raw.providerIdentity);
  return {
    official_url: officialUrl,
    last_attempt_at:
      raw.last_attempt_at === null || raw.last_attempt_at === undefined
        ? null
        : String(raw.last_attempt_at),
    last_verified_at:
      raw.last_verified_at === null || raw.last_verified_at === undefined
        ? null
        : String(raw.last_verified_at),
    next_check_at: new Date(Date.parse(nextCheck)).toISOString(),
    content_hash:
      raw.content_hash === null || raw.content_hash === undefined ? null : String(raw.content_hash),
    status,
    ...(typeof raw.page_id === "string" ? { page_id: raw.page_id } : {}),
    ...(typeof raw.source_name === "string" ? { source_name: raw.source_name } : {}),
    ...(typeof raw.source_class === "string"
      ? { source_class: raw.source_class as VerificationState["source_class"] }
      : {}),
    ...(providerIdentity ? { provider_identity: providerIdentity } : {}),
    ...(typeof raw.label_signature === "string" ? { label_signature: raw.label_signature } : {}),
    ...(typeof raw.selector_or_field === "string"
      ? { selector_or_field: raw.selector_or_field }
      : {}),
    ...(typeof raw.adapter === "string" ? { adapter: raw.adapter } : {}),
  };
}

export function supersededDeadlinesOf(value: unknown): SupersededDeadline[] {
  const reasons = new Set<SupersededDeadline["reason"]>([
    "official-extension",
    "precision-upgrade",
    "duplicate-promotion",
    "manual-resolution",
  ]);
  return (Array.isArray(value) ? value : [])
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .flatMap((item) => {
      const reason = String(item.reason ?? "") as SupersededDeadline["reason"];
      const value = String(item.value ?? "").trim();
      const source = String(item.source ?? "").trim();
      const supersededBy = String(item.supersededBy ?? item.superseded_by ?? "").trim();
      const supersededAt = String(item.supersededAt ?? item.superseded_at ?? "").trim();
      return value &&
        source &&
        supersededBy &&
        Number.isFinite(Date.parse(supersededAt)) &&
        reasons.has(reason)
        ? [
            {
              value,
              precision: item.precision === "date-only" ? "date-only" : "exact",
              source,
              ...(typeof item.evidenceRef === "string" || typeof item.evidence_ref === "string"
                ? { evidenceRef: String(item.evidenceRef ?? item.evidence_ref) }
                : {}),
              status: "superseded" as const,
              supersededBy,
              reason,
              supersededAt: new Date(Date.parse(supersededAt)).toISOString(),
              // 旧 identity の明示束縛 (省略時は現行 row の値とみなす)。空文字も有効な
              // 旧 track なので null/undefined でのみ省略判定する。
              ...((item.superseded_track ?? item.supersededTrack ?? null) !== null
                ? { superseded_track: String(item.superseded_track ?? item.supersededTrack) }
                : {}),
              ...((item.superseded_round ?? item.supersededRound ?? null) !== null &&
              Number.isFinite(Number(item.superseded_round ?? item.supersededRound))
                ? { superseded_round: Number(item.superseded_round ?? item.supersededRound) }
                : {}),
            },
          ]
        : [];
    });
}

/** Rebuild conferences from a `data.json`-shaped payload. */
export function conferencesFromJson(
  payload: Record<string, unknown> | null | undefined,
): Conference[] {
  if (!payload || typeof payload !== "object") return [];
  const out: Conference[] = [];
  for (const raw of (payload.conferences as unknown[] | undefined) ?? []) {
    if (!raw || typeof raw !== "object") continue;
    const conf = raw as Record<string, unknown>;
    const editions: Edition[] = [];
    for (const edRaw of (conf.editions as unknown[] | undefined) ?? []) {
      if (!edRaw || typeof edRaw !== "object") continue;
      const ed = edRaw as Record<string, unknown>;
      const year = Number(ed.year);
      if (!Number.isInteger(year) || year <= 0) continue;
      const identity = editionIdentityOf(ed.identity);
      const deadlines: Deadline[] = [];
      for (const dlRaw of (ed.deadlines as unknown[] | undefined) ?? []) {
        if (!dlRaw || typeof dlRaw !== "object") continue;
        const dl = dlRaw as Record<string, unknown>;
        const evidence = deadlineEvidence(dl.evidence).filter((item) => item.original_value);
        const origins = (Array.isArray(dl.origins) ? dl.origins : [])
          .filter((item): item is Record<string, unknown> =>
            Boolean(item && typeof item === "object"),
          )
          .map((item) => {
            const sourceClass = evidenceClassOf(item);
            return {
              source: String(item.source ?? "").trim(),
              ...(EVIDENCE_CLASSES.has(sourceClass as EvidenceClass)
                ? { sourceClass: sourceClass as EvidenceClass }
                : {}),
              revision: typeof item.revision === "string" ? item.revision : null,
              fetchedAt: typeof item.fetchedAt === "string" ? item.fetchedAt : null,
              freshness: item.freshness,
            };
          })
          .filter(
            (item): item is DeadlineOrigin =>
              Boolean(item.source) &&
              ["fresh", "cache-fallback", "snapshot-fallback"].includes(String(item.freshness)),
          );
        const conflicts = (Array.isArray(dl.conflicts) ? dl.conflicts : [])
          .filter((item): item is Record<string, unknown> =>
            Boolean(item && typeof item === "object"),
          )
          .map((item) => {
            const rawEvidence =
              item.evidence && typeof item.evidence === "object"
                ? (item.evidence as Record<string, unknown>)
                : {};
            const conflictAt = parseInstant(
              item.at_utc ?? item.atUtc ?? item.original_value ?? rawEvidence.original_value,
              "UTC",
            );
            if (conflictAt === null) return null;
            const rawValue = String(
              item.original_value ?? rawEvidence.original_value ?? conflictAt.toISOString(),
            );
            const source = String(item.source ?? rawEvidence.source_name ?? "");
            const conflictEvidence = deadlineEvidence(rawEvidence, {
              sourceName: source,
              sourceClass: "aggregator",
              originalValue: rawValue,
            })[0];
            const conflict: DeadlineConflict = {
              at_utc: conflictAt,
              ...(asDate(item.local_date) ? { local_date: fmtDate(asDate(item.local_date)!) } : {}),
              label: String(item.label ?? ""),
              source,
              raw_value: rawValue,
              ...(conflictEvidence ? { evidence: conflictEvidence } : {}),
            };
            return conflict;
          })
          .filter((item): item is DeadlineConflict => item !== null);
        const supersededDeadlines = supersededDeadlinesOf(dl.superseded_deadlines);
        const promotionRef = promotionRefOf(dl.promotion_ref ?? dl.promotionRef);
        const verification = verificationStateOf(dl.verification);
        const base = {
          kind: refineKindWithLabel(kindOf(String(dl.kind ?? "other")), String(dl.label ?? "")),
          label: String(dl.label ?? ""),
          round: Number(dl.round ?? 1) || 1,
          ...(typeof dl.track === "string" && dl.track.trim()
            ? { track: slug(dl.track) || dl.track.trim() }
            : {}),
          comment: dl.comment === null || dl.comment === undefined ? null : String(dl.comment),
          ...(evidence.length > 0 ? { evidence } : {}),
          ...(origins.length > 0 ? { origins } : {}),
          ...(conflicts.length > 0 ? { conflicts } : {}),
          ...(supersededDeadlines.length > 0 ? { superseded_deadlines: supersededDeadlines } : {}),
          ...(promotionRef ? { promotion_ref: promotionRef } : {}),
          ...(typeof dl.selection_rule === "string" ? { selection_rule: dl.selection_rule } : {}),
          ...(verification ? { verification } : {}),
        };
        if (dl.precision === "date-only") {
          const localDate = asDate(dl.local_date);
          if (localDate === null) continue;
          deadlines.push({
            ...base,
            precision: "date-only",
            local_date: fmtDate(localDate),
          });
          continue;
        }
        if (!isConfirmedTimezone(String(dl.tz_raw ?? ""))) continue;
        const at = parseInstant(dl.utc ?? dl.at_utc ?? dl.atUtc, "UTC");
        if (at === null) continue;
        deadlines.push({
          ...base,
          precision: "exact",
          at_utc: at,
          tz_raw: String(dl.tz_raw ?? ""),
        });
      }
      const parsedEventSegments =
        ed.event_segments === undefined
          ? parseEventSegments(String(ed.date_text ?? ""), year)
          : undefined;
      const estimate = deadlineEstimateOf(ed.estimate);
      const callIdentity = callIdentityOf(ed.call_identity ?? ed.callIdentity);
      const legacyIds = identityStrings(ed.legacy_ids ?? ed.legacyIds);
      editions.push({
        year,
        edition_id: String(ed.id ?? ed.edition_id ?? ""),
        link: String(ed.link ?? ""),
        place: String(ed.place ?? ""),
        date_text: String(ed.date_text ?? ""),
        ...(typeof ed.event_date_precision === "string"
          ? { event_date_precision: ed.event_date_precision as EventDatePrecision }
          : {}),
        ...(ed.event_segments !== undefined
          ? { event_segments: ed.event_segments as EventSegment[] }
          : parsedEventSegments?.length
            ? { event_segments: parsedEventSegments }
            : {}),
        ...(ed.event_review !== undefined ? { event_review: ed.event_review as EventReview } : {}),
        event_start: asDate(ed.event_start),
        event_end: asDate(ed.event_end),
        deadlines,
        estimated: Boolean(ed.estimated),
        ...(estimate ? { estimate } : {}),
        source: String(ed.source ?? ""),
        ...(identity ? { identity } : {}),
        ...(callIdentity ? { call_identity: callIdentity } : {}),
        ...(legacyIds.length ? { legacy_ids: legacyIds } : {}),
      });
    }
    editions.sort((a, b) => a.year - b.year || cmpStr(a.edition_id, b.edition_id));
    let link = String(conf.link ?? "").trim();
    if (!link) {
      for (const ed of [...editions].reverse()) {
        if (ed.link) {
          link = ed.link;
          break;
        }
      }
    }
    const dblp =
      conf.dblp === null || conf.dblp === undefined || String(conf.dblp).trim() === ""
        ? null
        : String(conf.dblp).trim();
    const upstream_sub =
      conf.upstream_sub !== null && conf.upstream_sub !== undefined
        ? String(conf.upstream_sub).trim()
        : conf.sub !== null && conf.sub !== undefined
          ? String(conf.sub).trim()
          : null;
    const identity = venueIdentityOf(conf.identity);
    const categoryAssignments = (
      Array.isArray(conf.category_assignments) ? conf.category_assignments : []
    )
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .flatMap((item) => {
        const category = String(item.category ?? "").trim();
        const reason = String(item.reason ?? "");
        return category &&
          ["source-subfield", "explicit-venue-rule", "manual-review", "name-keyword"].includes(
            reason,
          )
          ? [
              {
                category,
                reason: reason as CategoryAssignment["reason"],
                ...(typeof item.evidence === "string" && item.evidence.trim()
                  ? { evidence: item.evidence.trim() }
                  : {}),
              },
            ]
          : [];
      });
    const legacyKeys = toStringArray(conf.legacy_keys);
    out.push({
      key: String(conf.key ?? ""),
      title: cleanTitle(conf.title),
      full_name: String(conf.full_name ?? ""),
      ...(conf.scope !== undefined ? { scope: toStringArray(conf.scope) } : {}),
      ...(conf.official_scope !== undefined
        ? { official_scope: toStringArray(conf.official_scope) }
        : {}),
      ...(conf.official_scope_sources !== undefined
        ? { official_scope_sources: toStringArray(conf.official_scope_sources) }
        : {}),
      link,
      rank: Object.fromEntries(
        Object.entries((conf.rank as Record<string, unknown> | undefined) ?? {})
          .filter(
            ([, v]) =>
              v !== null &&
              v !== undefined &&
              String(v).trim() !== "" &&
              String(v).trim() !== "null",
          )
          .map(([k, v]) => [String(k).toLowerCase().trim(), String(v).trim()]),
      ),
      dblp,
      upstream_sub,
      tags: toStringArray(conf.tags),
      categories: toStringArray(conf.categories),
      editions,
      sources: toStringArray(conf.sources),
      ...(identity ? { identity } : {}),
      ...(legacyKeys.length ? { legacy_keys: legacyKeys } : {}),
      ...(categoryAssignments.length ? { category_assignments: categoryAssignments } : {}),
    });
  }
  return out;
}
