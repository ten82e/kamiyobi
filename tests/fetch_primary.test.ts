/**
 * fetch-primary.ts の抽出ロジックの最小テスト。
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractDeadline,
  extractDeadlines,
  ROOT as FETCH_PRIMARY_ROOT,
  main as fetchPrimaryMain,
  pageTitleYear,
  pageYearMismatch,
  parsePrimaryArgs,
  parsePrimaryDate,
  primaryAdapter,
  runFetchPrimary,
  setRoot as setFetchPrimaryRoot,
  toLines,
} from "../src/fetch-primary.ts";
import { resolvePrimaryObservations } from "../src/sources/primary.ts";
import { loadYamlFile } from "../src/yaml-file.ts";
import { REPO_ROOT, tempWork } from "./helpers.ts";

let stderrSpy: ReturnType<typeof vi.spyOn> | null = null;

afterEach(() => {
  stderrSpy?.mockRestore();
  stderrSpy = null;
});

function spyStderr(): void {
  stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
}

describe("fetch-primary extraction", () => {
  it("keeps Japanese abstract and manuscript submission dates in separate slots (#796)", () => {
    for (const label of ["要旨締切", "要旨提出", "要旨の提出期限", "要旨〆切"]) {
      const got = extractDeadline(`${label}: 2026年5月1日`, 2026);
      expect(got, label).toMatchObject({ kind: "abstract", date: "2026-05-01" });
      expect(got?.time, label).toBeUndefined();
      expect(got?.tz, label).toBeUndefined();
    }
    expect(extractDeadline("要旨提出開始: 2026年5月1日", 2026)).toBeNull();
    expect(extractDeadline("要旨を含む原稿投稿締切: 2026年6月1日", 2026)).toMatchObject({
      kind: "paper",
      date: "2026-06-01",
    });
    expect(
      extractDeadlines(["要旨締切: 2026年5月1日", "原稿投稿締切: 2026年6月1日"], 2026),
    ).toMatchObject([
      { kind: "abstract", date: "2026-05-01" },
      { kind: "paper", date: "2026-06-01" },
    ]);
    expect(extractDeadlines(["要旨提出", "2026年5月1日"], 2026)).toMatchObject([
      { kind: "abstract", date: "2026-05-01" },
    ]);
  });

  it("selects a stable source-aware adapter before generic fallback", () => {
    expect(primaryAdapter("https://easychair.org/cfp/example")).toMatchObject({
      id: "easychair-v1",
      structured: true,
    });
    expect(primaryAdapter("https://example.test/cfp")).toMatchObject({
      id: "generic-v1",
      structured: false,
    });
  });
  it("keeps TLS certificate verification enabled (#422)", () => {
    const source = readFileSync(join(REPO_ROOT, "src", "fetch-primary.ts"), "utf8");
    expect(source).not.toContain("rejectUnauthorized: false");
    expect(source).not.toContain("CERT_NONE");
  });
  it("fails closed on a malformed structured EasyChair block", () => {
    expect(
      primaryAdapter("https://easychair.org/cfp/example").extract("<tr><td>Paper deadline", 2027),
    ).toEqual([]);
  });

  it("easychair style", () => {
    // SETTA 2026 の実例: "Submission deadline May 10, 2026"
    expect(extractDeadline("Submission deadline May 10, 2026", 2026)).toEqual({
      kind: "paper",
      label: "Paper submission",
      date: "2026-05-10",
      round: 1,
    });
  });

  it("captures wall-clock time when the source publishes it (#504)", () => {
    // EasyChair 形式の時刻付き
    expect(extractDeadline("Submission deadline: October 30, 2026 11:59 p.m. AoE", 2026)).toEqual({
      kind: "paper",
      label: "Paper submission",
      date: "2026-10-30",
      time: "23:59:00",
      round: 1,
      tz: "AoE",
    });
    expect(extractDeadline("Submission deadline: May 15, 2026 23:59 WET", 2026)?.tz).toBe("WET");
    expect(extractDeadline("Submission deadline: May 15, 2026 23:59 WEST", 2026)?.tz).toBe("WEST");
    expect(extractDeadline("Deadline: May 15, 2026; the west wall", 2026)?.tz).toBeUndefined();
    expect(extractDeadline("Deadline: May 15, 2026; shoes got wet", 2026)?.tz).toBeUndefined();
    // 12h 表記の正規化 (5pm -> 17:00)
    expect(
      extractDeadline("Paper submission deadline: August 16th, 2026 5:00 PM (AoE)", 2026)?.time,
    ).toBe("17:00:00");
    // 日付のみのページは time を載せない (build 側の観測ゲートで前回値維持になる)
    expect(extractDeadline("Submission deadline May 10, 2026", 2026)?.time).toBeUndefined();
    // 日付のない締切行が窓から日付を借りる場合でも、窓の中の割合表記 (100%)
    // を時刻として拾わない (polds26 実発生: 隣接する ACM OPEN 告知の
    // "100% Open Access" が 01:00 になり、実在しない exact を作った)
    expect(
      extractDeadline(
        "The author list is considered final after the submission deadline. " +
          "Starting January 1, 2026, ACM will fully transition to Open Access. " +
          "All ACM publications will be 100% Open Access.",
        2026,
        "The author list is considered final after the submission deadline.",
      )?.time,
    ).toBeUndefined();
    expect(
      extractDeadline("Submission deadline: May 15, 2026 UTC+09:00", 2026)?.time,
    ).toBeUndefined();
    expect(extractDeadline("Submission deadline: May 15, 2026 UTC+09:00", 2026)?.tz).toBe(
      "UTC+09:00",
    );
    expect(
      extractDeadline("Submission deadline: May 15, 2026 23:59 UTC+09:00", 2026),
    ).toMatchObject({
      time: "23:59:00",
      tz: "UTC+09:00",
    });
    expect(extractDeadline("Submission deadline: May 15, 2026 midday AoE", 2026)?.time).toBe(
      "12:00:00",
    );
    // 隣接行に時刻がある場合も窓経由で拾う
    expect(
      extractDeadline("Submission deadline\nOctober 15, 2026 23:59:59 AoE".replace("\n", " "), 2026)
        ?.time,
    ).toBe("23:59:59");
    expect(extractDeadline("Deadline: 15 May 2026 23:59 AEDT", 2026)).toMatchObject({
      date: "2026-05-15",
      time: "23:59:00",
      tz: "AEDT",
    });
    expect(extractDeadline("論文締切: 2026年5月15日 真夜中 JST", 2026)).toMatchObject({
      date: "2026-05-15",
      time: "23:59:00",
      tz: "JST",
    });
    expect(extractDeadline("論文締切: 2026年5月15日 午前0時 JST", 2026)?.time).toBe("00:00:00");
    expect(extractDeadline("Paper deadline: May 15, 2026 23h59 CET", 2026)).toMatchObject({
      date: "2026-05-15",
      time: "23:59:00",
      tz: "CET",
    });
    expect(extractDeadline("論文締切: 2026年5月15日 正午 JST", 2026)).toMatchObject({
      kind: "paper",
      date: "2026-05-15",
      time: "12:00:00",
      tz: "JST",
    });
    expect(
      extractDeadline("Submission deadline: May 15, 2026 23:59 British Summer Time", 2026),
    ).toMatchObject({
      date: "2026-05-15",
      time: "23:59:00",
      tz: "Europe/London",
    });
    expect(
      extractDeadline("論文締切: 2026年5月15日 23:59 Japan Standard Time", 2026),
    ).toMatchObject({ date: "2026-05-15", time: "23:59:00", tz: "JST" });
  });

  it("treats standalone workshop and doctoral consortium deadlines as other (#824)", () => {
    expect(extractDeadline("Workshop deadline: May 15, 2026", 2026)).toMatchObject({
      kind: "other",
      date: "2026-05-15",
    });
    expect(extractDeadline("Doctoral consortium deadline: June 1, 2026", 2026)?.kind).toBe("other");
    expect(extractDeadline("Workshop paper deadline: May 15, 2026", 2026)?.kind).toBe("paper");
    expect(extractDeadline("Submission deadline: 15 May 2026 23.59 AoE", 2026)).toMatchObject({
      date: "2026-05-15",
      time: "23:59:00",
      tz: "AoE",
    });
  });

  it("abstract with round and tz", () => {
    const got = extractDeadline("Abstract submission (Round 2) deadline: Aug 16, 2026 (AoE)", 2026);
    expect(got).not.toBeNull();
    expect(got?.kind).toBe("abstract");
    expect(got?.round).toBe(2);
    expect(got?.tz).toBe("AoE");
    expect(got?.date).toBe("2026-08-16");
    expect(got?.label).toBe("Round 2 Abstract submission");
  });

  it("extracts spelled-out US zone names (#798)", () => {
    expect(extractDeadline("Paper deadline: May 15, 2026 23:59 Pacific Time", 2026)).toMatchObject({
      date: "2026-05-15",
      time: "23:59:00",
      tz: "PT",
    });
    expect(
      extractDeadline("Paper deadline: May 15, 2026 23:59 Eastern Daylight Time", 2026)?.tz,
    ).toBe("EDT");
  });

  it("defers edition-window validation to the primary resolver", () => {
    expect(extractDeadline("Paper submission deadline: August 21, 2024", 2026)?.date).toBe(
      "2024-08-21",
    );
  });

  it("accepts a valid previous-calendar-year deadline", () => {
    expect(extractDeadline("Paper submission deadline: December 31, 2025", 2026)).toEqual({
      kind: "paper",
      label: "Paper submission",
      date: "2025-12-31",
      round: 1,
    });
    expect(extractDeadline("Paper submission deadline: July 1, 2025", 2027)?.date).toBe(
      "2025-07-01",
    );
  });

  it("no keyword is none", () => {
    expect(extractDeadline("Registration opens January 5, 2026", 2026)).toBeNull();
    expect(extractDeadline("Deadline: May 15, 2026 23:59 BOT", 2026)?.tz).toBe("BOT");
    expect(extractDeadline("Deadline: May 15, 2026; the bot sat", 2026)?.tz).toBeUndefined();
    expect(extractDeadline("Deadline: May 15, 2026 23:59 COT", 2026)?.tz).toBe("COT");
    expect(extractDeadline("Deadline: May 15, 2026; a cot bed", 2026)?.tz).toBeUndefined();
    expect(extractDeadline("Deadline: May 15, 2026 23:59 FJT", 2026)?.tz).toBe("FJT");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 GET", 2026)?.tz).toBe("GET");
    expect(extractDeadline("Deadline: May 15, 2026; get ready", 2026)?.tz).toBeUndefined();
    expect(extractDeadline("Deadline: May 15, 2026 23:59 PKT", 2026)?.tz).toBe("PKT");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 TRT", 2026)?.tz).toBe("TRT");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 BRT", 2026)?.tz).toBe("BRT");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 CAT", 2026)?.tz).toBe("CAT");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 WAT", 2026)?.tz).toBe("WAT");
    expect(extractDeadline("Deadline: May 15, 2026; the cat sat", 2026)?.tz).toBeUndefined();
    expect(extractDeadline("Deadline: May 15, 2026 23:59 NZST", 2026)?.tz).toBe("NZST");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 NZDT", 2026)?.tz).toBe("NZDT");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 WIB", 2026)?.tz).toBe("WIB");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 WITA", 2026)?.tz).toBe("WITA");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 WIT", 2026)?.tz).toBe("WIT");
    expect(extractDeadline("Deadline: May 15, 2026; authors of wit", 2026)?.tz).toBeUndefined();
    expect(extractDeadline("Deadline: May 15, 2026 23:59 IDT", 2026)?.tz).toBe("IDT");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 MSK", 2026)?.tz).toBe("MSK");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 ChST", 2026)?.tz).toBe("CHST");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 CHST", 2026)?.tz).toBe("CHST");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 HAST", 2026)?.tz).toBe("HAST");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 HADT", 2026)?.tz).toBe("HADT");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 EAT", 2026)?.tz).toBe("EAT");
    expect(extractDeadline("Deadline: May 15, 2026; authors eat later", 2026)?.tz).toBeUndefined();
    expect(extractDeadline("Deadline: May 15, 2026 23:59 SAST", 2026)?.tz).toBe("SAST");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 ACST", 2026)?.tz).toBe("ACST");
    expect(extractDeadline("Deadline: May 15, 2026 23:59 ACDT", 2026)?.tz).toBe("ACDT");
    expect(extractDeadline("Papers will not be entertained after May 15, 2026", 2026)?.date).toBe(
      "2026-05-15",
    );
    expect(extractDeadline("Papers will not be considered after May 15, 2026", 2026)?.date).toBe(
      "2026-05-15",
    );
    expect(
      extractDeadline("Submissions will not be considered after May 15, 2026", 2026)?.date,
    ).toBe("2026-05-15");
    expect(extractDeadline("Papers will not be accepted after May 15, 2026", 2026)?.date).toBe(
      "2026-05-15",
    );
    expect(extractDeadline("Papers are not accepted after May 15, 2026", 2026)?.date).toBe(
      "2026-05-15",
    );
    expect(extractDeadline("Papers must arrive by May 15, 2026", 2026)?.date).toBe("2026-05-15");
    expect(extractDeadline("Manuscripts must arrive by May 15, 2026", 2026)?.date).toBe(
      "2026-05-15",
    );
    expect(extractDeadline("Please submit by May 15, 2026", 2026)?.date).toBe("2026-05-15");
    expect(extractDeadline("Accepting submissions until May 15, 2026", 2026)?.date).toBe(
      "2026-05-15",
    );
    expect(extractDeadline("Submission: May 15, 2026", 2026)?.date).toBe("2026-05-15");
    expect(extractDeadline("Drop-dead date: May 15, 2026", 2026)?.date).toBe("2026-05-15");
    expect(extractDeadline("Drop dead date: June 1, 2026", 2026)?.date).toBe("2026-06-01");
    expect(extractDeadline("Papers to reach us by May 15, 2026", 2026)?.date).toBe("2026-05-15");
    expect(extractDeadline("Accepting papers until May 15, 2026", 2026)?.date).toBe("2026-05-15");
    expect(extractDeadline("We will accept papers until June 1, 2026", 2026)?.date).toBe(
      "2026-06-01",
    );
    expect(extractDeadline("Papers must be received by May 15, 2026", 2026)?.date).toBe(
      "2026-05-15",
    );
    expect(extractDeadline("Receipt of manuscripts: June 1, 2026", 2026)?.date).toBe("2026-06-01");
    expect(extractDeadline("Last date: May 15, 2026", 2026)?.date).toBe("2026-05-15");
    expect(extractDeadline("Cut-off date: May 15, 2026", 2026)?.date).toBe("2026-05-15");
    expect(extractDeadline("Cutoff: June 1, 2026", 2026)?.date).toBe("2026-06-01");
    expect(extractDeadline("必着: 2026年5月15日", 2026)?.date).toBe("2026-05-15");
    expect(extractDeadline("At the latest May 15, 2026", 2026)?.date).toBe("2026-05-15");
    expect(extractDeadline("Not later than June 1, 2026", 2026)?.date).toBe("2026-06-01");
    expect(extractDeadline("No later than May 15, 2026", 2026)?.date).toBe("2026-05-15");
    expect(extractDeadline("On or before June 1, 2026", 2026)?.date).toBe("2026-06-01");
    expect(extractDeadline("Closes: May 15, 2026", 2026)?.date).toBe("2026-05-15");
    expect(extractDeadline("Closing date: June 1, 2026", 2026)?.date).toBe("2026-06-01");
  });

  it("camera ready", () => {
    const got = extractDeadline("Camera-ready deadline: October 3, 2026 23:59 UTC", 2026);
    expect(got).not.toBeNull();
    expect(got?.kind).toBe("camera_ready");
    expect(got?.tz).toBe("UTC");
  });

  it("treats standalone poster and demo deadlines as other (#812)", () => {
    expect(extractDeadline("ポスター締切: 2026年6月1日", 2026)).toMatchObject({
      kind: "other",
      date: "2026-06-01",
    });
    expect(extractDeadline("Poster deadline: May 15, 2026", 2026)?.kind).toBe("other");
    expect(extractDeadline("Demo deadline: June 1, 2026", 2026)?.kind).toBe("other");
    expect(
      extractDeadline("Submission deadline (papers and/or posters): 15 May 2026", 2026)?.kind,
    ).toBe("paper");
  });

  it("supplementary material and rebuttal deadlines", () => {
    const supp = extractDeadline("Supplementary material deadline: June 1, 2026", 2026);
    expect(supp).not.toBeNull();
    expect(supp?.kind).toBe("supplementary");
    expect(supp?.label).toBe("Supplementary material");
    expect(supp?.date).toBe("2026-06-01");

    const rebuttal = extractDeadline("Author response deadline: July 15, 2026", 2026);
    expect(rebuttal).not.toBeNull();
    expect(rebuttal?.kind).toBe("rebuttal_end");
    expect(rebuttal?.label).toBe("Rebuttal deadline");
    expect(rebuttal?.date).toBe("2026-07-15");
  });

  it.each([
    ["Cycle 2 Paper deadline: 15-May-2026", 2026, 2, "2026-05-15", "Round 2 Paper submission"],
    ["2nd Round Paper deadline: 15/May/2026", 2026, 2, "2026-05-15", "Round 2 Paper submission"],
    ["R2 Paper deadline: May-15-2026", 2026, 2, "2026-05-15", "Round 2 Paper submission"],
    ["Cycle 1 Abstract deadline: 01-Apr-2026", 2026, 1, "2026-04-01", "Abstract submission"],
  ])("extracts rounds and hyphen dates %j", (text, year, expRound, expDate, expLabel) => {
    const got = extractDeadline(text, year);
    expect(got).not.toBeNull();
    expect(got?.round).toBe(expRound);
    expect(got?.date).toBe(expDate);
    expect(got?.label).toBe(expLabel);
  });

  it.each([
    ["Paper submission deadline: 15 May 2026", 2026, "2026-05-15"],
    ["Submission due date: 16th August 2026 (AoE)", 2026, "2026-08-16"],
    ["Paper submission deadline: 15th of May, 2026", 2026, "2026-05-15"],
    ["Paper submission deadline: 15 of May 2026", 2026, "2026-05-15"],
    ["Abstract deadline: 1st October 2026", 2026, "2026-10-01"],
    ["Paper deadline: 2026-05-10 23:59 UTC", 2026, "2026-05-10"],
    ["Paper submission deadline: 2026/08/16", 2026, "2026-08-16"],
    ["Paper submission deadline: 15-May-2026", 2026, "2026-05-15"],
    ["Paper submission deadline: 15/May/2026", 2026, "2026-05-15"],
    ["Paper submission deadline: May-15-2026", 2026, "2026-05-15"],
    ["Paper submission deadline: 15.05.2026", 2026, "2026-05-15"],
    ["Paper submission deadline: 15/05/2026", 2026, "2026-05-15"],
    ["Paper submission deadline: 15-05-2026", 2026, "2026-05-15"],
  ])("extracts alternative date formats %j -> %s", (text, year, expectedDate) => {
    const got = extractDeadline(text, year);
    expect(got).not.toBeNull();
    expect(got?.date).toBe(expectedDate);
  });

  it.each([
    "Paper submission deadline: 31 April 2026",
    "Paper submission deadline: 2026-02-30",
    "Submission due date: February 29, 2026",
  ])("invalid calendar dates fail closed %j", (text) => {
    expect(extractDeadline(text, 2026)).toBeNull();
  });

  it("loadYamlFile warns and returns {} on unparsable YAML", () => {
    spyStderr();
    const path = join(tempWork("cfp-fp-"), "bad.yaml");
    writeFileSync(path, "conferences:\n  whpc: [unclosed\n", "utf8");
    expect(loadYamlFile(path)).toEqual({});
    const calls: string[] = (stderrSpy?.mock.calls ?? []).map((c: unknown[]) => String(c[0]));
    expect(calls.some((s) => s.includes(`cannot parse ${path}`))).toBe(true);
  });

  it("loadYamlFile parses valid YAML without warning", () => {
    spyStderr();
    const path = join(tempWork("cfp-fp2-"), "ok.yaml");
    writeFileSync(
      path,
      "conferences:\n  whpc:\n    editions:\n      2026:\n        deadlines:\n          - date: 2026-08-21\n",
      "utf8",
    );
    const got = loadYamlFile(path);
    expect((got.conferences as Record<string, unknown>).whpc).toBeDefined();
    const calls: string[] = (stderrSpy?.mock.calls ?? []).map((c: unknown[]) => String(c[0]));
    expect(calls.some((s) => s.includes("cannot parse"))).toBe(false);
  });

  it("to_lines splits cells", () => {
    const lines = toLines(
      "<table><tr><td>Submission deadline</td><td>Aug 16, 2026</td></tr></table>",
    );
    expect(lines).toContain("Submission deadline");
    expect(lines).toContain("Aug 16, 2026");
  });

  it("ignores superseded dates in HTML deletion markup", () => {
    const adapter = primaryAdapter("https://example.test/cfp");
    expect(
      adapter.extract(
        "<p>All submissions are due by <del>August 15, 2026</del> August 24, 2026.</p>",
        2026,
      )[0]?.date,
    ).toBe("2026-08-24");
    expect(
      adapter.extract(
        '<p>Submission deadline <s class="previous-deadline">August 28</s> September 4, 2026, 11:59 PM AoE</p>',
        2026,
      )[0],
    ).toMatchObject({ date: "2026-09-04", time: "23:59:00", tz: "AoE" });
    expect(
      adapter.extract(
        "<li>Application deadline: <strike>August 14, 2026</strike> Extended! <strong>August 21, 2026</strong></li>",
        2026,
      )[0]?.date,
    ).toBe("2026-08-21");
  });

  it("to_lines decodes decimal and hex numeric character references and entities", () => {
    const lines = toLines(
      "<p>Paper submission deadline:&#160;May&#8211;June &#x2013; August 16th, 2026 &ndash; &mdash; &apos;quoted&apos;</p>",
    );
    expect(lines[0]).toContain(
      "Paper submission deadline: May–June – August 16th, 2026 - - 'quoted'",
    );
  });

  it("extractDeadline handles entities in deadline window", () => {
    const lines = toLines("<p>Paper submission deadline:&#160;August&#160;16,&#160;2026 (AoE)</p>");
    const got = extractDeadline(lines[0], 2026);
    expect(got).not.toBeNull();
    expect(got?.date).toBe("2026-08-16");
    expect(got?.tz).toBe("AoE");
  });

  it("extract_deadlines window", () => {
    const lines = [
      "All deadlines refer to AoE.",
      "Paper submission deadline: August 21, 2026",
      "Notification: October 15, 2026",
    ];
    const got = extractDeadlines(lines, 2026);
    const kinds = new Set(got.map((g) => g.kind));
    // deadline を含まない行 (Notification) は抽出しない。kind は行自体の
    // キーワードで決まる (隣接行の notification に化けない)。
    expect(kinds).toEqual(new Set(["paper"]));
    const paper = got.find((g) => g.kind === "paper")!;
    expect(paper.tz).toBe("AoE"); // 前の行の AoE をウィンドウで拾う
  });

  it("treats 要旨締切 as an abstract deadline (#796)", () => {
    expect(extractDeadline("要旨締切: 2026年5月10日 (JST)", 2026)).toMatchObject({
      kind: "abstract",
      date: "2026-05-10",
      tz: "JST",
    });
    expect(extractDeadline("原稿投稿締切: 2026年6月1日", 2026)?.kind).toBe("paper");
  });

  it("extracts confirmed Asia/Pacific abbreviations that resolveTz already accepts (#788)", () => {
    expect(extractDeadline("Paper deadline: May 15, 2026 23:59 KST", 2026)).toMatchObject({
      date: "2026-05-15",
      time: "23:59:00",
      tz: "KST",
    });
    expect(extractDeadline("Paper deadline: May 15, 2026 23:59 SGT", 2026)).toMatchObject({
      tz: "SGT",
    });
    expect(extractDeadline("Paper deadline: May 15, 2026 23:59 HKT", 2026)).toMatchObject({
      tz: "HKT",
    });
  });

  it("kind hint wins over adjacent notification", () => {
    // deadline 行の次行に Notification があっても paper のまま (hmem 実例)。
    const lines = ["Submission deadline: August 17, 2026", "Notification: September 4, 2026"];
    const got = extractDeadlines(lines, 2026);
    expect(got.length).toBe(1);
    expect(got[0].kind).toBe("paper");
    expect(got[0].date).toBe("2026-08-17");
  });

  it("extracts Japanese primary deadlines correctly", () => {
    const lines = [
      "重要日程",
      "論文投稿締切: 2026年5月10日 (JST)",
      "採否通知: 2026年6月20日",
      "最終原稿締切: 2026年7月15日",
    ];
    const got = extractDeadlines(lines, 2026);
    expect(got).toEqual([
      {
        kind: "paper",
        label: "Paper submission",
        date: "2026-05-10",
        round: 1,
        tz: "JST",
      },
      {
        kind: "notification",
        label: "Notification",
        date: "2026-06-20",
        round: 1,
        // No zone on this row; the paper row's JST does not apply here.
      },
      {
        kind: "camera_ready",
        label: "Camera-ready submission",
        date: "2026-07-15",
        round: 1,
      },
    ]);
  });

  it("treats 〆切 as a Japanese deadline marker (#780)", () => {
    expect(
      extractDeadlines(["論文〆切: 2026年5月15日", "発表申込〆切：2026年8月3日"], 2026),
    ).toEqual([
      {
        kind: "paper",
        label: "Paper submission",
        date: "2026-05-15",
        round: 1,
      },
      {
        kind: "abstract",
        label: "Abstract submission",
        date: "2026-08-03",
        round: 1,
      },
    ]);
  });
});

describe("page-year diagnostics", () => {
  it.each([
    ["matching", "<title>SETTA 2026</title>", 2026, null],
    ["archived", "<title>SETTA 2025 (archived)</title>", 2026, 2025],
    ["future", "<title>SETTA 2030</title>", 2026, 2030],
    ["missing", "<title>Call for Papers</title>", 2026, null],
  ])(
    "detects %s title years without changing the safe fallback",
    (_name, html, registryYear, mismatch) => {
      expect(pageYearMismatch(html, registryYear)).toBe(mismatch);
    },
  );

  it("exposes only an unambiguous title year", () => {
    expect(pageTitleYear("<title>SETTA 2026</title>")).toBe(2026);
    expect(pageTitleYear("<title>ICDCS 2026 - 46th IEEE ICDCS 2026</title>")).toBe(2026);
    expect(pageTitleYear("<title>ACM SIGCOMM 2026 (SIGCOMM 2026) Conference 2026</title>")).toBe(
      2026,
    );
    expect(pageTitleYear("<title>EuroSys '26 - 21st European Conference</title>")).toBe(2026);
    expect(pageTitleYear("<title>EuroSys '36 CFP</title>")).toBe(2036);
    expect(pageTitleYear("<title>OSDI ’26 CFP</title>")).toBe(2026);
    expect(pageTitleYear("<title>SETTA 2025 / 2026</title>")).toBeNull();
    expect(pageTitleYear("<title>Annual Symposium on Systems</title>")).toBeNull();
    expect(pageYearMismatch("<title>ICDCS 2026 - 46th IEEE ICDCS 2026</title>", 2025)).toBe(2026);
    expect(pageYearMismatch("<title>ICDCS 2026 - 46th IEEE ICDCS 2026</title>", 2026)).toBeNull();
    expect(pageYearMismatch("<title>EuroSys '26 CFP</title>", 2025)).toBe(2026);
  });
});

describe("runFetchPrimary", () => {
  it("resolves default input paths after the root is changed", async () => {
    const root = tempWork("cfp-primary-root-");
    mkdirSync(join(root, "data"), { recursive: true });
    writeFileSync(
      join(root, "data", "primary.yaml"),
      "conferences:\n  default-root:\n    url: https://example.test/cfp\n    year: 2027\n",
      "utf8",
    );
    const previousRoot = FETCH_PRIMARY_ROOT;
    const oldFetch = globalThis.fetch;
    setFetchPrimaryRoot(root);
    globalThis.fetch = (async () =>
      new Response(
        "<title>Default root 2027</title><p>Paper deadline: January 2, 2027</p>",
      )) as typeof fetch;
    try {
      expect(await runFetchPrimary(false)).toBe(0);
    } finally {
      globalThis.fetch = oldFetch;
      setFetchPrimaryRoot(previousRoot);
    }
  });

  it("returns 2 when registry has no conferences", async () => {
    spyStderr();
    const emptyRegistry = join(tempWork("cfp-reg-"), "empty.yaml");
    writeFileSync(emptyRegistry, "conferences: {}\n", "utf8");
    const code = await runFetchPrimary(false, emptyRegistry);
    expect(code).toBe(2);
  });

  // 破損した前回値を「前回値なし」と等価に扱うと、--apply の部分成功が
  // 取得失敗会議の締切枠ごと上書きで消して exit 0 で終わった（2026-12-11 実証:
  // パース不能・配列・スカラー・conferences 配列の4形すべて）。取得前に中断し、
  // ファイルには触らない。欠落（初回）だけが正常な初期状態。
  it.each([
    ["unparsable", "conferences:\n  gone: [unclosed\n"],
    ["array", "- gone\n"],
    ["scalar", "just a string\n"],
    ["conferences array", "conferences:\n  - gone\n"],
  ])("refuses to apply over a corrupt previous file (%s)", async (_name, corrupt) => {
    const dir = tempWork("cfp-primary-corrupt-");
    const registryPath = join(dir, "primary.yaml");
    const outPath = join(dir, "primary_overrides.yaml");
    writeFileSync(
      registryPath,
      "conferences:\n  ok:\n    url: https://example.test/ok\n    year: 2027\n",
      "utf8",
    );
    writeFileSync(outPath, corrupt, "utf8");
    const oldFetch = globalThis.fetch;
    let fetched = 0;
    globalThis.fetch = (async () => {
      fetched += 1;
      return new Response("<title>Ok 2027</title><p>Paper deadline: January 2, 2027</p>");
    }) as typeof fetch;
    try {
      await expect(runFetchPrimary(true, registryPath, outPath)).rejects.toThrow(
        `cannot parse ${outPath}`,
      );
      expect(readFileSync(outPath, "utf8")).toBe(corrupt);
      expect(fetched).toBe(0);
    } finally {
      globalThis.fetch = oldFetch;
    }
  });

  it("refuses a corrupt registry instead of reporting no conferences", async () => {
    const registryPath = join(tempWork("cfp-primary-badreg-"), "primary.yaml");
    writeFileSync(registryPath, "- not a mapping\n", "utf8");
    await expect(runFetchPrimary(false, registryPath)).rejects.toThrow(
      `cannot parse ${registryPath}`,
    );
  });

  it("keeps the previous observation when the page title is an older edition", async () => {
    spyStderr();
    const dir = tempWork("cfp-primary-year-");
    const registryPath = join(dir, "primary.yaml");
    const outPath = join(dir, "primary_overrides.yaml");
    writeFileSync(
      registryPath,
      "conferences:\n  stale:\n    url: https://example.test/stale\n    year: 2027\n",
      "utf8",
    );
    writeFileSync(
      outPath,
      "conferences:\n  stale:\n    editions:\n      '2027':\n        deadlines:\n          - kind: paper\n            label: Previous\n            date: 2026-10-01\n",
      "utf8",
    );
    const previous = loadYamlFile(outPath);
    const oldFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        "<title>Stale 2026</title><p>Paper deadline: October 2, 2026 23:59 AoE</p>",
      )) as typeof fetch;
    try {
      expect(await runFetchPrimary(true, registryPath, outPath)).toBe(0);
      expect(loadYamlFile(outPath)).toEqual(previous);
    } finally {
      globalThis.fetch = oldFetch;
    }
  });

  it("keeps unobserved slots and emits revision evidence for observed slots", async () => {
    spyStderr();
    const dir = tempWork("cfp-primary-partial-");
    const registryPath = join(dir, "primary.yaml");
    const outPath = join(dir, "primary_overrides.yaml");
    writeFileSync(
      registryPath,
      "conferences:\n  partial:\n    url: https://example.test/partial\n    year: 2027\n    tz: AoE\n",
    );
    writeFileSync(
      outPath,
      "conferences:\n  partial:\n    editions:\n      '2027':\n        deadlines:\n          - {kind: abstract, label: Abstract submission, date: '2026-09-01 23:59:00', tz: AoE}\n          - {kind: paper, label: Paper submission, date: '2026-09-08 23:59:00', tz: AoE}\n",
    );
    const oldFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        "<title>Partial 2027</title><p>Abstract deadline: September 2, 2026 23:59 AoE</p>",
      )) as typeof fetch;
    try {
      expect(await runFetchPrimary(true, registryPath, outPath)).toBe(0);
      const output = loadYamlFile(outPath);
      const rows = (output.conferences as any).partial.editions[2027].deadlines as Array<
        Record<string, unknown>
      >;
      expect(rows.map((row) => row.kind).sort()).toEqual(["abstract", "paper"]);
      const abstract = rows.find((row) => row.kind === "abstract")!;
      expect(abstract).toMatchObject({
        date: "2026-09-02",
        sourceUrl: "https://example.test/partial",
      });
      expect(abstract.contentHash).toMatch(/^[0-9a-f]{64}$/);
      expect(abstract.sourceRevision).toBe(abstract.contentHash);
      expect(Number.isFinite(Date.parse(String(abstract.retrievedAt)))).toBe(true);
      expect(abstract.verifiedAt).toBe(abstract.retrievedAt);
      const resolved = resolvePrimaryObservations(output);
      const evidence = (resolved.conferences as any).partial.editions[2027].deadlines[0]
        .evidence[0];
      expect(evidence).toMatchObject({
        sourceClass: "aggregator",
        contentHash: abstract.contentHash,
        sourceRevision: abstract.contentHash,
        verifiedFields: ["date", "time", "timezone"],
      });
    } finally {
      globalThis.fetch = oldFetch;
    }
  });

  it("does not let a generic fallback replace an exact deadline", async () => {
    const dir = tempWork("cfp-primary-generic-");
    const registryPath = join(dir, "primary.yaml");
    const outPath = join(dir, "primary_overrides.yaml");
    writeFileSync(
      registryPath,
      "conferences:\n  generic:\n    url: https://example.test/generic\n    year: 2027\n",
    );
    writeFileSync(
      outPath,
      "conferences:\n  generic:\n    editions:\n      '2027':\n        deadlines:\n          - {kind: paper, label: Paper submission, date: '2026-09-01 23:59:00', tz: AoE, structured: true}\n",
    );
    const oldFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response("<p>Paper deadline: September 2, 2026 23:59 UTC</p>")) as typeof fetch;
    try {
      expect(await runFetchPrimary(true, registryPath, outPath)).toBe(0);
      const row = (loadYamlFile(outPath).conferences as any).generic.editions[2027].deadlines[0];
      expect(row.date).toBe("2026-09-01 23:59:00");
      expect(row.tz).toBe("AoE");
    } finally {
      globalThis.fetch = oldFetch;
    }
  });
});

describe("parsePrimaryArgs and null safety", () => {
  it("handles short flags -a, -r, -o, -h and -- flags", () => {
    const res = parsePrimaryArgs([
      "-a",
      "-r",
      "/tmp/custom-reg.yaml",
      "-o",
      "/tmp/custom-out.yaml",
    ]);
    expect(res.apply).toBe(true);
    expect(res.registryPath).toBe("/tmp/custom-reg.yaml");
    expect(res.outPath).toBe("/tmp/custom-out.yaml");
    expect(res.help).toBe(false);

    const resEq = parsePrimaryArgs(["-a", "-r=/tmp/custom-reg2.yaml", "-o=/tmp/custom-out2.yaml"]);
    expect(resEq.apply).toBe(true);
    expect(resEq.registryPath).toBe("/tmp/custom-reg2.yaml");
    expect(resEq.outPath).toBe("/tmp/custom-out2.yaml");

    const helpRes = parsePrimaryArgs(["-h"]);
    expect(helpRes.help).toBe(true);
  });

  it("toLines, extractDeadline, and pageTitleYear handle null/undefined defensively", () => {
    expect(toLines(null)).toEqual([]);
    expect(toLines(undefined)).toEqual([]);
    expect(toLines("")).toEqual([]);

    expect(extractDeadline(null, 2026)).toBeNull();
    expect(extractDeadline(undefined, 2026)).toBeNull();
    expect(extractDeadline("", 2026)).toBeNull();

    expect(pageTitleYear(null)).toBeNull();
    expect(pageTitleYear(undefined)).toBeNull();
    expect(pageTitleYear("")).toBeNull();
  });

  it("parsePrimaryDate, extractDeadlines, and main handle null/undefined and auto-detect argv offset (#346)", async () => {
    expect(parsePrimaryDate(null)).toBeNull();
    expect(parsePrimaryDate(undefined)).toBeNull();
    expect(parsePrimaryDate("")).toBeNull();
    expect(parsePrimaryDate("2026年5月10")).toEqual({ year: 2026, month: 5, day: 10 });
    expect(parsePrimaryDate("2026年5月100日")).toBeNull();
    expect(parsePrimaryDate("2026年8月17〜21日")).toEqual({ year: 2026, month: 8, day: 17 });

    expect(extractDeadlines(null, 2026)).toEqual([]);
    expect(extractDeadlines(undefined, 2026)).toEqual([]);

    const directHelp = await fetchPrimaryMain(["--help"]);
    expect(directHelp).toBe(0);

    const nodeHelp = await fetchPrimaryMain(["node", "src/fetch-primary.ts", "-h"]);
    expect(nodeHelp).toBe(0);
  });
});

describe("explicit timezone and workshop extraction regressions", () => {
  it("keeps explicit Japanese-time CFP clocks and never invents missing precision", () => {
    // Official INTERACTION 2026 schedule: https://www.interaction-ipsj.org/2026/submissions/
    // Historical date is kept exactly as published, without borrowing the edition year.
    expect(extractDeadlines(["投稿〆切：2025/10/14(火) 日本時間22:00"], 2026)).toMatchObject([
      { kind: "paper", date: "2025-10-14", time: "22:00:00", tz: "JST" },
    ]);
    for (const name of [
      "Japan Standard Time",
      "Anywhere on Earth",
      "anywhere on the earth",
      "Anywhere on inhabited Earth",
    ]) {
      expect(extractDeadlines([`Paper deadline: May 15, 2026 23:59 ${name}`], 2026)).toMatchObject([
        {
          kind: "paper",
          date: "2026-05-15",
          time: "23:59:00",
          tz: name.startsWith("Japan") ? "JST" : "AoE",
        },
      ]);
    }
    const dateOnly = extractDeadlines(["投稿締切：2026年5月15日 日本時間"], 2026)[0];
    expect(dateOnly).toMatchObject({ date: "2026-05-15", tz: "JST" });
    expect(dateOnly.time).toBeUndefined();
    expect(
      extractDeadlines(["Paper deadline: May 15, 2026 23:59; conference in Japan"], 2026)[0].tz,
    ).toBeUndefined();
  });

  it("distinguishes workshop proposals, explicit papers, registration and doctoral consortium (#824)", () => {
    // Labels are controlled variants informed by CHI's separate organizer/participant submissions,
    // not copied deadlines: https://chi2025.acm.org/for-authors/workshops/
    for (const [label, kind] of [
      ["Workshop deadline", "other"],
      ["Workshops submission deadline", "other"],
      ["Workshop proposal deadline", "other"],
      ["Doctoral consortium submission deadline", "other"],
      ["Workshop paper submission deadline", "paper"],
      ["Workshop position papers due", "paper"],
      ["Workshop manuscript deadline", "paper"],
      ["Workshop registration deadline", "registration"],
      ["Workshop abstract deadline", "abstract"],
      ["Workshop notification deadline", "notification"],
      ["Workshop camera-ready deadline", "camera_ready"],
    ]) {
      const rows = extractDeadlines([`${label}: May 15, 2026`], 2026);
      expect(rows, label).toMatchObject([{ kind, date: "2026-05-15" }]);
      expect(rows[0].time).toBeUndefined();
      expect(rows[0].tz).toBeUndefined();
    }
  });
});

describe("event-day dates are not submission deadlines", () => {
  it("does not bind the Workshop day value to a submission-mention line (geoindustry-2026)", () => {
    // 公式ページの Important Dates テーブルが行分割された形。締切の正値は
    // 9/4 AoE のみ。"Submission site" 行が "Workshop day" の値行 (11/3) を
    // 窓から借りて paper 締切化してはならない。
    const lines = [
      "Important Dates",
      "Submission deadline",
      "September 4, 2026, 11:59 PM AoE",
      "Acceptance notification",
      "September 20, 2026",
      "Camera-ready deadline",
      "October 2, 2026",
      "Workshop day",
      "November 3, 2026",
      "Submission site",
      "https://easychair.org/conferences/?conf=geoindustry2026",
    ];
    const papers = extractDeadlines(lines, 2026).filter((d) => d.kind === "paper");
    expect(papers).toEqual([
      {
        kind: "paper",
        label: "Paper submission",
        date: "2026-09-04",
        round: 1,
        time: "23:59:00",
        tz: "AoE",
      },
    ]);
  });

  it("does not bind the event date range next to a submit call-to-action", () => {
    // ページ冒頭の会期バナー (日付レンジ) と "Submit Now" ボタンの並び。
    // レンジの末日 (11/6) が paper 締切になってはならない。
    const lines = ["Tuesday, November 3 - Friday, November 6, 2026", "Submit Now", "About"];
    expect(extractDeadlines(lines, 2026)).toEqual([]);
  });

  it("rejects a date introduced by an event-day label in a single line", () => {
    expect(
      extractDeadline("Workshop day: November 3, 2026 (submission site opens)", 2026),
    ).toBeNull();
    expect(
      extractDeadline("Conference dates: May 15, 2026 — submit via the portal", 2026),
    ).toBeNull();
  });

  it("still lets a weak line borrow an ordinary neighbouring date", () => {
    // 会期日でもレンジでもない通常の日付の窓借用は従来通り (ガードの範囲外)。
    const rows = extractDeadlines(["Submissions open", "January 5, 2027"], 2027);
    expect(rows).toMatchObject([{ kind: "paper", date: "2027-01-05" }]);
  });
});

it("uses each primary CFP row's label for workshop, paper and registration deadlines", () => {
  const rows = extractDeadlines(
    [
      "Workshop proposal deadline: October 12, 2026",
      "Workshop paper deadline: October 13, 2026",
      "Workshop registration deadline: October 14, 2026",
    ],
    2026,
  );
  expect(rows).toMatchObject([
    { kind: "other", date: "2026-10-12", label: "Workshop proposal deadline: October 12, 2026" },
    { kind: "paper", date: "2026-10-13" },
    { kind: "registration", date: "2026-10-14" },
  ]);
});

it("keeps explicit clocks and zones on their own dated CFP rows", () => {
  expect(
    extractDeadlines(
      [
        "Paper deadline: October 25, 2026 日本時間22:00",
        "Workshop proposal deadline: October 26, 2026",
        "Workshop paper deadline: October 27, 2026 23:59 Anywhere on Earth",
        "Workshop registration deadline: October 28, 2026 23:59 Japan Standard Time",
        "Paper deadline: October 29, 2026 23:59",
      ],
      2026,
    ),
  ).toMatchObject([
    { kind: "paper", date: "2026-10-25", time: "22:00:00", tz: "JST" },
    { kind: "other", date: "2026-10-26" },
    { kind: "paper", date: "2026-10-27", time: "23:59:00", tz: "AoE" },
    { kind: "registration", date: "2026-10-28", time: "23:59:00", tz: "JST" },
    { kind: "paper", date: "2026-10-29", time: "23:59:00" },
  ]);
  const rows = extractDeadlines(
    [
      "Paper deadline: October 25, 2026 日本時間22:00",
      "Workshop proposal deadline: October 26, 2026",
      "Paper deadline: October 27, 2026 23:59",
    ],
    2026,
  );
  expect(rows[1].time).toBeUndefined();
  expect(rows[1].tz).toBeUndefined();
  expect(rows[2].tz).toBeUndefined();
  expect(
    extractDeadline(
      "All deadlines use AoE Paper deadline: October 27, 2026 23:59",
      2026,
      "Paper deadline: October 27, 2026 23:59",
    ),
  ).toMatchObject({ tz: "AoE" });
  expect(
    extractDeadline(
      "All deadlines use AoE Paper deadline: October 27, 2026 23:59 日本時間",
      2026,
      "Paper deadline: October 27, 2026 23:59 日本時間",
    ),
  ).toMatchObject({ tz: "JST" });
});

it("keeps Japanese カメラ・レディ separate from the manuscript deadline (#800)", () => {
  for (const label of ["カメラ・レディ締切", "カメラレディ締切"]) {
    const rows = extractDeadlines(["原稿投稿締切: 2026年5月1日", `${label}: 2026年6月1日`], 2026);
    expect(rows).toMatchObject([
      { kind: "paper", date: "2026-05-01" },
      { kind: "camera_ready", date: "2026-06-01" },
    ]);
    expect(rows.every((row) => row.time === undefined && row.tz === undefined)).toBe(true);
  }
});
