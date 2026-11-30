/**
 * Verified-observation stage between primary extraction and merge.
 *
 * data/primary_overrides.yaml は一次ソースからの自動抽出「観測」を載せる。
 * 観測は確認できた精度のまま公開する。日付だけは date-only、時刻と確定 timezone
 * が揃うときだけ exact とする。
 * 満たすときだけにする (SPEC §5):
 *
 *   1. 妥当な日付がある。時刻が無ければ date-only のまま扱い、時刻を捏造しない。
 *   2. 時刻がある場合だけ、tz が resolveTzStatus で confirmed であることを要求する。
 *      CST/BST 等の曖昧略称は不確認として公開しない。
 *   3. 締切日が適用先 edition の開催時期と矛盾しない。会期が不明なら開催年または
 *      前年を許可する。過去版ページは fetch-primary がページタイトルの開催年で隔離する。
 *
 * 検証を通らない行は edition パッチから除外され、パッチ内の deadlines が空に
 * なった edition は deadlines キーごと消える。これにより applyOverrides はその
 * edition をメタデータのみパッチし、既存の確定値 (手書き overrides / 上流) が
 * 保持される。「検証失敗 → 前回値維持」が単一の合成点で完結する。
 *
 * 手訂正の救済経路は本モジュールの外にある: 値の訂正は手編集の
 * data/overrides.yaml (primary より先に適用され、検証を通った primary 行が無い
 * 場合に効く)、tz 未表記ページの補完は data/primary.yaml の tz ヒント
 * (公式が明記した場合のみ) が担う。primary_overrides.yaml 自体は自動生成なので
 * 手編集ブロックの機構は持たない (次回 --apply で消えるため)。
 */

import {
  asDate,
  type Conference,
  DAY_MS,
  type DeadlineEvidence,
  deadlineEvidence,
  KINDS,
  parseDateRange,
  resolveTzStatus,
  warn,
} from "../model.ts";

const TIME_RE = /(?<!(?:utc|gmt)\s*[+-]\s*)\b(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp]\.?[Mm]\.?)?/i;
const HOUR_H_TIME_RE = /\b(\d{1,2})h([0-5]\d)\b/i;
const DOTTED_TIME_RE = /(?<![.\d])(\d{1,2})\.([0-5]\d)(?!\.\d)\s*([AaPp]\.?[Mm]\.?)?/;

/** 解決済み行: そのまま applyOverrides/deadlinesOf に渡せる YAML 行。 */
type ResolvedRow = Record<string, unknown>;

function editionYearOf(date: string): number {
  return Number(date.slice(0, 4));
}

/**
 * テキストから壁時計の時刻を抜き出して 'HH:MM:SS' に正規化する。
 * 12h 表記 (5:00 pm / 11:59 PM) は 24h に変換する。見つからない・範囲外なら
 * null (日付のみの証拠として扱う)。
 */
export function extractObservationTime(text: string | null | undefined): string | null {
  if (!text) return null;
  const value = String(text).normalize("NFKC").trim();
  const m = TIME_RE.exec(value);
  const dotted = m ? null : DOTTED_TIME_RE.exec(value);
  const hit = m ?? dotted;
  if (!hit) {
    if (/\bnoon\b/i.test(String(text))) return "12:00:00";
    if (/\bmid-?day\b/i.test(String(text))) return "12:00:00";
    const folded = String(text).normalize("NFKC");
    if (folded.includes("真夜中")) return "23:59:00";
    if (folded.includes("午前0時")) return "00:00:00";
    if (String(text).includes("正午")) return "12:00:00";
    const hm = /\b(\d{1,2})\s*([AaPp]\.?[Mm]\.?)\b/.exec(String(text));
    if (hm) {
      let hh = Number(hm[1]);
      const ap = hm[2].replace(/\./g, "").toLowerCase();
      if (hh >= 1 && hh <= 12) {
        if (ap === "pm" && hh < 12) hh += 12;
        if (ap === "am" && hh === 12) hh = 0;
        return `${String(hh).padStart(2, "0")}:00:00`;
      }
    }
    const at = /\bat\s+(\d{3,4})\b/i.exec(String(text));
    const digits = at?.[1] ?? compactHmmDigits(String(text));
    if (digits) {
      const padded = digits.length === 3 ? digits.padStart(4, "0") : digits;
      if (padded.length === 4) {
        const hh = Number(padded.slice(0, 2));
        const mm = Number(padded.slice(2));
        if (hh <= 23 && mm <= 59) {
          return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00`;
        }
      }
    }
    const hourH = HOUR_H_TIME_RE.exec(String(text));
    if (!hourH) return null;
    const hour = Number(hourH[1]);
    const minute = Number(hourH[2]);
    if (hour > 23) return null;
    const pad = (n: number): string => String(n).padStart(2, "0");
    return `${pad(hour)}:${pad(minute)}:00`;
  }
  let h = Number(hit[1]);
  const min = Number(hit[2]);
  const sec = m && hit[3] ? Number(hit[3]) : 0;
  const ap = ((m ? hit[4] : hit[3]) ?? "").replace(/\./g, "").toLowerCase();
  if (min > 59 || sec > 59 || h > 23) return null;
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  if (h > 23) return null;
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(min)}:${pad(sec)}`;
}

function compactHmmDigits(text: string): string | undefined {
  const stripped = text.replace(/\b20[2-9]\d\b/g, " ");
  // 文脈なしの裸の数字は 4 桁 HHMM のみ時刻として受ける。3 桁は '100%'
  // のような割合・個数と区別できない (polds26 の "100% Open Access" を
  // 01:00 と誤読し、実在しない exact を捏造した – 2026-11-28 から
  // update-data が毎夜失敗)。3 桁は 'at 900' の形でのみ受ける (上の at 側)。
  return /\b((?:[01]\d|2[0-3])[0-5]\d)\b/.exec(stripped)?.[1];
}

interface ObservationRow {
  kind: string;
  label: string;
  date: string;
  time: string | null;
  tzRaw: string;
  round: number;
  track?: string;
  rest: Record<string, unknown>;
}

function primaryEvidence(
  row: ObservationRow,
  conference: Record<string, unknown>,
): DeadlineEvidence[] {
  const explicitUrl = String(row.rest.sourceUrl ?? conference.sourceUrl ?? "").trim();
  const commentUrl = /https?:\/\/[^\s)]+/.exec(String(conference._comment ?? ""))?.[0] ?? "";
  const sourceUrl = explicitUrl || commentUrl;
  const originalValue = `${row.date}${row.time ? ` ${row.time} ${row.tzRaw}` : ""}`;
  const supplied = row.rest.evidence;
  if (Array.isArray(supplied)) return deadlineEvidence(supplied);
  if (!sourceUrl) return [];
  return deadlineEvidence([
    {
      source_name: "primary",
      source_url: sourceUrl,
      original_value: originalValue,
      confidence: row.rest.structured === false ? "aggregator" : "official",
      sourceClass: row.rest.structured === false ? "aggregator" : "official-cfp",
      sourceUrl,
      rawExcerpt: String(row.rest.rawExcerpt ?? originalValue),
      verifiedFields: ["date", ...(row.time ? ["time", "timezone"] : [])],
      ...(typeof row.rest.adapter === "string" ? { adapter: row.rest.adapter } : {}),
      ...(typeof row.rest.structured === "boolean" ? { structured: row.rest.structured } : {}),
      ...(typeof row.rest.selectorOrField === "string"
        ? { selectorOrField: row.rest.selectorOrField }
        : {}),
      ...(typeof row.rest.sourceRevision === "string"
        ? { sourceRevision: row.rest.sourceRevision }
        : {}),
      ...(typeof row.rest.retrievedAt === "string" ? { retrievedAt: row.rest.retrievedAt } : {}),
      ...(typeof row.rest.verifiedAt === "string" ? { verifiedAt: row.rest.verifiedAt } : {}),
      ...(typeof row.rest.contentHash === "string" ? { contentHash: row.rest.contentHash } : {}),
    },
  ]);
}

function toObservationRows(rows: unknown): ObservationRow[] {
  if (!Array.isArray(rows)) return [];
  const out: ObservationRow[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const rec = row as Record<string, unknown>;
    // date は 'YYYY-MM-DD' 単独か、時刻埋め込み ('YYYY-MM-DD HH:MM[:SS]' /
    // 'YYYY-MM-DD hh:mm am/pm') のどちらも受ける。旧生成物・手マージ由来の
    // 埋め込み形式でも時刻の有無を正しく判定するため。
    const dm =
      /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp]\.?[Mm]\.)?)?)?$/.exec(
        String(rec.date ?? "").trim(),
      );
    if (!dm) continue;
    const date = dm[1];
    const kind = String(rec.kind ?? "paper");
    // 明示 time フィールドがあればそれを優先し、無ければ埋め込み時刻を使う。
    let time = typeof rec.time === "string" ? extractObservationTime(rec.time) : null;
    if (time === null && dm[2]) time = extractObservationTime(dm[2]);
    out.push({
      kind,
      label: String(rec.label ?? kind),
      date,
      time,
      tzRaw: String(rec.tz ?? ""),
      round: Number(rec.round ?? 1) || 1,
      track: String(rec.track ?? "").trim(),
      rest: rec,
    });
  }
  return out;
}

/** 観測 1 行を確定締切行に解決する。検証を通らないなら null。 */
export function resolveObservation(
  row: ObservationRow,
  editionYear: number,
  eventStart: Date | null = null,
  eventEnd: Date | null = null,
  maxLeadDays = 550,
  evidence: DeadlineEvidence[] = [],
): ResolvedRow | null {
  // 日付のみは一級の観測であり、時刻を捏造しない。
  if (row.time && resolveTzStatus(row.tzRaw).status !== "confirmed") return null;
  const day = asDate(row.date);
  const rawStart = eventStart ?? eventEnd;
  const rawEnd = eventEnd ?? eventStart;
  const start =
    rawStart !== null && rawEnd !== null && rawStart.getTime() > rawEnd.getTime()
      ? rawEnd
      : rawStart;
  const end =
    rawStart !== null && rawEnd !== null && rawStart.getTime() > rawEnd.getTime()
      ? rawStart
      : rawEnd;
  if (
    !day ||
    (start !== null &&
      end !== null &&
      (day.getTime() > end.getTime() || day.getTime() < start.getTime() - maxLeadDays * DAY_MS)) ||
    // 投稿締切 (paper/abstract) の日付のみ観測が会期初日以降なのは、会期日の誤認で
    // ある可能性が極めて高い (テキスト窓抽出が "Workshop day November 3" のような
    // 会期日を締切と誤認する。geoindustry-2026 の health gate block)。
    // 時刻付き (exact) の観測は証拠が強いので従来通り受け入れる。
    // 会期不明時は何もしない。
    ((row.kind === "paper" || row.kind === "abstract") &&
      !row.time &&
      start !== null &&
      day.getTime() >= start.getTime()) ||
    (start === null &&
      Number.isFinite(editionYear) &&
      ![editionYear - 1, editionYear].includes(editionYearOf(row.date)))
  ) {
    return null;
  }
  const out: ResolvedRow = {
    kind: (KINDS as readonly string[]).includes(row.kind) ? row.kind : "other",
    label: row.label,
    ...(row.time
      ? { date: `${row.date} ${row.time}`, tz: row.tzRaw }
      : { date: row.date, precision: "date-only" }),
    round: row.round,
    ...(row.track ? { track: row.track } : {}),
    ...(evidence.length > 0 ? { evidence } : {}),
  };
  if (typeof row.rest.comment === "string" && row.rest.comment !== "") {
    out.comment = row.rest.comment;
  }
  return out;
}

/**
 * primary_overrides 全体を検証済み観測のみのパッチへ変換する。
 * 手編集ブロック (manual: true) は素通し。破損入力 ({} 等) は {} を返す。
 */
export function resolvePrimaryObservations(
  primary: Record<string, unknown> | null | undefined,
  config: Record<string, unknown> | null | undefined = null,
  knownConferences: Conference[] = [],
): Record<string, unknown> {
  if (!primary || typeof primary !== "object") return {};
  const conferences = primary.conferences as Record<string, unknown> | undefined;
  if (!conferences || typeof conferences !== "object") return {};
  const primaryConfig = config?.primary as Record<string, unknown> | undefined;
  const configuredMaxLeadDays = Number(primaryConfig?.max_lead_days);
  const maxLeadDays =
    Number.isFinite(configuredMaxLeadDays) && configuredMaxLeadDays >= 0
      ? configuredMaxLeadDays
      : 550;
  const outConferences: Record<string, unknown> = {};
  for (const [key, confPatch] of Object.entries(conferences)) {
    if (typeof confPatch !== "object" || confPatch === null) continue;
    const rec = confPatch as Record<string, unknown>;
    const editions = rec.editions as Record<string, unknown> | undefined;
    if (!editions || typeof editions !== "object") {
      outConferences[key] = confPatch;
      continue;
    }
    const knownConference = knownConferences.find((conference) => conference.key === key);
    const outEditions: Record<string, unknown> = {};
    for (const [yearKey, editionPatch] of Object.entries(editions)) {
      if (typeof editionPatch !== "object" || editionPatch === null) continue;
      const ep = editionPatch as Record<string, unknown>;
      const editionYear = Number(yearKey);
      const knownEdition = knownConference?.editions.find(
        (edition) => edition.year === editionYear,
      );
      const [parsedStart, parsedEnd] = parseDateRange(String(ep.date_text ?? ""), editionYear);
      const eventStart = asDate(ep.event_start) ?? parsedStart ?? knownEdition?.event_start ?? null;
      const eventEnd = asDate(ep.event_end) ?? parsedEnd ?? knownEdition?.event_end ?? null;
      const rows = toObservationRows(ep.deadlines);
      if (rows.length === 0) {
        // 未パース行も含め、検証できる観測が無いなら deadlines を残さない。
        const { deadlines: _omit, ...rest } = ep;
        outEditions[yearKey] = Array.isArray(ep.remove) ? { ...rest, mode: "merge-slots" } : rest;
        continue;
      }
      let ambiguous = 0;
      let outsideWindow = 0;
      const resolved: ResolvedRow[] = [];
      for (const row of rows) {
        const done = resolveObservation(
          row,
          editionYear,
          eventStart,
          eventEnd,
          maxLeadDays,
          primaryEvidence(row, rec),
        );
        if (done !== null) {
          resolved.push(done);
        } else if (row.time && resolveTzStatus(row.tzRaw).status === "confirmed") {
          outsideWindow += 1;
        } else if (
          // 会期初日以降の日付のみ投稿締切棄却(resolveObservation 参照)は
          // timezone とは無関係なので、そちらの警告バケツに落ちないよう
          // outsideWindow 側に分類する。
          (row.kind === "paper" || row.kind === "abstract") &&
          !row.time &&
          (eventStart ?? eventEnd) !== null &&
          (asDate(row.date)?.getTime() ?? -Infinity) >= (eventStart ?? eventEnd)!.getTime()
        ) {
          outsideWindow += 1;
        } else {
          ambiguous += 1;
        }
      }
      if (resolved.length === 0) {
        // 検証を通る行が無い → deadlines キーを外して既存の確定値を保持する。
        if (outsideWindow > 0) {
          warn(
            `primary[${key}/${yearKey}]: quarantined ${outsideWindow} observation(s) ` +
              "(deadline falls outside edition window)",
          );
        }
        if (ambiguous > 0) {
          warn(
            `primary[${key}/${yearKey}]: dropped ${ambiguous} observation(s) ` +
              "(unconfirmed timezone)",
          );
        }
        const { deadlines: _omit, ...rest } = ep;
        outEditions[yearKey] = Array.isArray(ep.remove) ? { ...rest, mode: "merge-slots" } : rest;
        continue;
      }
      if (outsideWindow > 0 || ambiguous > 0) {
        warn(
          `primary[${key}/${yearKey}]: kept ${resolved.length}/${rows.length} observation(s), ` +
            `quarantined ${outsideWindow} outside-window / ${ambiguous} unverifiable`,
        );
      }
      // Primary is an observation stream: update only the slots it observed.
      // `remove` is intentionally the only deletion mechanism.
      outEditions[yearKey] = {
        ...ep,
        mode: "merge-slots",
        deadlines: resolved,
        ...(Array.isArray(ep.remove) ? { remove: ep.remove } : {}),
      };
    }
    outConferences[key] = { ...rec, editions: outEditions };
  }
  return { conferences: outConferences };
}
