/**
 * discover.ts / review-candidates.ts のテスト。
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { load as loadYaml } from "js-yaml";
import { describe, expect, it, vi } from "vitest";
import {
  canonicalizeCategories,
  cleanDbworldTitle,
  deadlineIsFuture,
  easyChairEntriesFromRows,
  extractDeadlinesFromText,
  formatCandidateArchive,
  formatCandidateRegistry,
  formatCandidateYaml,
  formatDiscoveredYaml,
  inDomain,
  loadCandidateArchive,
  makeCandidate,
  mergeCandidateRegistry,
  NicheDiscoverer,
  parseCandidateRegistry,
  parseComsocCfpHtml,
  parseDbworldHtml,
  parseDeadlineText,
  parseEasyChairCfpHtml,
  parseIeiceCfpHtml,
  parseIpsjCfpHtml,
  parseWikiCfpHtml,
  splitCandidateLifecycle,
  toYamlDict,
} from "../src/discover.ts";
import {
  isPredatory,
  loadTrackedTitles,
  normGroupKey,
  normTitle,
  reviewDeadlineText,
  runReviewCandidates,
  stripSponsorPrefix,
  tagSource,
} from "../src/review-candidates.ts";
import { REPO_ROOT, tempWork } from "./helpers.ts";

const utcDate = (y: number, m: number, d: number): Date => new Date(Date.UTC(y, m - 1, d));

describe("multiple-deadline candidate review (#940)", () => {
  const now = new Date("2026-09-08T15:00:00Z");
  const candidate = (deadlines: Array<Record<string, unknown>>, extra = {}) =>
    makeCandidate({
      key: "multi-round-demo",
      title: "Multi Round Demo 2027",
      full_name: "Multi Round Demo",
      link: "https://example.org/cfp",
      categories: ["systems"],
      date_text: "2027-12-31",
      deadlines,
      ...extra,
    });

  it.each(["TBD", "2025-06-01"])(
    "keeps the next deadline after %s regardless of array order",
    (first) => {
      const deadlines = [
        { date: first },
        { utc: "2026-11-01T23:59:00Z" },
        { utc: "2026-10-01T23:59:00Z" },
      ];
      for (const order of [deadlines, [...deadlines].reverse()]) {
        const row = candidate(order);
        expect(reviewDeadlineText(row, now)).toBe("2026-10-01T23:59:00Z");
        const split = splitCandidateLifecycle([row], now);
        expect(split.active).toHaveLength(1);
        expect(split.archive).toHaveLength(0);
      }
    },
  );

  it("distinguishes expired and unknown structured deadlines without using the event date", () => {
    const expired = candidate([{ date: "2025-01-01" }, { utc: "2026-09-08T14:59:59Z" }]);
    expect(reviewDeadlineText(expired, now)).toBe("2026-09-08T14:59:59Z");
    expect(splitCandidateLifecycle([expired], now).archive[0]?.decision).toBe("expired");
    const unknown = candidate([{ date: "TBD" }, { date: "invalid" }]);
    expect(reviewDeadlineText(unknown, now)).toBe("");
    expect(splitCandidateLifecycle([unknown], now).archive[0]?.decision).toBe(
      "no-reviewable-deadline",
    );
  });

  it("keeps date-only deadlines today and preserves explicit submission-date priority", () => {
    const row = candidate([{ local_date: "2026-09-08" }]);
    expect(splitCandidateLifecycle([row], now).active).toHaveLength(1);
    const explicit = candidate([{ date: "2027-01-01" }], {
      submission_deadline_text: "2026-01-01",
    });
    expect(reviewDeadlineText(explicit, now)).toBe("2026-01-01");
    expect(splitCandidateLifecycle([explicit], now).archive[0]?.decision).toBe("expired");
  });

  it("uses the same next deadline in CLI review and lifecycle classification", () => {
    const root = tempWork("kamiyobi-review-multiple-");
    const rows = [
      candidate([{ date: "TBD" }, { date: "2026-10-01" }]),
      candidate([{ local_date: "2026-09-08" }], { key: "today", title: "Today Workshop" }),
      candidate([{ utc: "2026-09-08T14:59:59Z" }], { key: "past", title: "Past Workshop" }),
    ];
    const path = join(root, "candidates.yaml");
    writeFileSync(path, JSON.stringify({ candidates: rows }));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(runReviewCandidates(path, 10, now, root)).toBe(true);
      const output = log.mock.calls.map((args) => args.join(" ")).join("\n");
      expect(output).toContain("未来 2 件");
      expect(output.indexOf("Today Workshop")).toBeLessThan(
        output.indexOf("Multi Round Demo 2027"),
      );
    } finally {
      log.mockRestore();
    }
  });
});

describe("NicheDiscoverer", () => {
  const discoverer = new NicheDiscoverer(REPO_ROOT);

  it("initialization tracks known keys", () => {
    expect(discoverer.knownKeys.size).toBeGreaterThan(0);
    expect(discoverer.knownKeys.has("sigcomm") || discoverer.knownKeys.has("isc-hpc")).toBe(true);
  });

  it("already tracked check", () => {
    expect(discoverer.isAlreadyTracked("sigcomm")).toBe(true);
    expect(discoverer.isAlreadyTracked("isc-hpc")).toBe(true);
    expect(discoverer.isAlreadyTracked("completely-unknown-fake-niche-venue-999")).toBe(false);
  });

  it("tracks local full names when the display title is abbreviated", () => {
    const root = tempWork("kamiyobi-discover-known-");
    const dataDir = join(root, "data");
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(
      join(dataDir, "extra.yaml"),
      "conferences:\n  - key: short\n    title: Short\n    full_name: The Full Existing Venue Name\n",
      "utf8",
    );
    const isolated = new NicheDiscoverer(root);
    expect(isolated.isAlreadyTracked("The Full Existing Venue Name")).toBe(true);
  });

  it("classify category across taxonomy domains", () => {
    const hpc = discoverer.classifyCategory(
      "International Workshop on High Performance Computing Interconnects",
    );
    expect(hpc).toContain("hpc");
    const sec = discoverer.classifyCategory(
      "IEEE Workshop on System Security and Confidential Computing",
    );
    expect(sec.includes("security") || sec.includes("systems")).toBe(true);

    const dbTheory = discoverer.classifyCategory("International Conference on Database Theory");
    expect(dbTheory).toContain("db");
    expect(dbTheory).toContain("theory");

    const ai = discoverer.classifyCategory("Machine Learning and Computer Vision");
    expect(ai).toContain("ai");

    const hci = discoverer.classifyCategory(
      "ACM Conference on Human Factors in Computing Systems and User Interface",
    );
    expect(hci).toContain("hci");

    const graphics = discoverer.classifyCategory("IEEE Visualization and Virtual Reality");
    expect(graphics).toContain("graphics");
  });

  it("blocks unmocked network in required tests", async () => {
    await expect(fetch("https://example.invalid")).rejects.toThrow(
      "network access is disabled in required tests",
    );
  });

  it("fails when every discovery source is unavailable", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("network down");
    }) as typeof fetch;
    try {
      await expect(new NicheDiscoverer(REPO_ROOT).runDiscovery(["hpc"], 2026)).rejects.toThrow(
        /all discovery sources failed/,
      );
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("discoverFromDblp decodes HTML entities and trims leading whitespace", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          result: {
            hits: {
              hit: [
                {
                  // DBLP venue API は先頭空白付きで &quot; / &apos; を含む名前を返す。
                  info: {
                    venue: " &quot;Fake&apos;s &amp; Foes&quot; Workshop Series (FAKEWS)",
                    acronym: "FAKEWS",
                    url: "https://dblp.org/db/conf/fakews/",
                  },
                },
                {
                  // acronym 無し (journal) は venue 名が title/key にそのまま入る。
                  info: {
                    venue: "Synthetic Journal of Computer &amp; Information Science",
                    url: "https://dblp.org/db/journals/synthj/",
                  },
                },
              ],
            },
          },
        }),
        { status: 200 },
      )) as typeof fetch;
    try {
      // ネットワーク層は fixture response に差し替え、共有状態を持たないインスタンスで検証する。
      const isolated = new NicheDiscoverer(REPO_ROOT);
      const cands = await isolated.discoverFromDblp("workshop", 10);

      for (const candidate of cands) {
        expect(candidate.key).toBeTruthy();
        expect(candidate.title).toBeTruthy();
        expect(candidate.link).toBeTruthy();
      }
      const fakews = cands.find((c) => c.key === "fakews");
      expect(fakews).toBeDefined();
      expect(fakews?.full_name).toBe('"Fake\'s & Foes" Workshop Series (FAKEWS)');
      expect(fakews?.full_name?.startsWith(" ")).toBe(false);
      expect(fakews?.title).toBe("FAKEWS");

      const journal = cands.find((c) => c.key.startsWith("synthetic-journal"));
      expect(journal).toBeDefined();
      expect(journal?.title).toBe("Synthetic Journal of Computer & Information Science");
      expect(journal?.key).toBe("synthetic-journal-of-computer-information-science");
      expect(journal?.key).not.toContain("amp");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("formatDiscoveredYaml", () => {
  it("serializes a candidate", () => {
    const cand = makeCandidate({
      key: "nvmw",
      title: "NVMW",
      full_name: "Non-Volatile Memories Workshop",
      link: "https://nvmw.ucsd.edu/",
      categories: ["systems"],
      tags: ["niche", "workshop"],
      place: "San Diego, CA, USA",
      date_text: "March 8-10, 2026",
    });
    const text = formatDiscoveredYaml([cand]);
    expect(text).toContain("key: nvmw");
    expect(text).toContain("title: NVMW");
    expect(text).toContain("Non-Volatile Memories Workshop");
  });
});

describe("YAML anchor-free serialization (candidate registry writers)", () => {
  it("expands a shared array reference instead of emitting YAML anchors", () => {
    // 実運用の再現: 複数候補が同じ tags 配列オブジェクトを参照すると、
    // js-yaml の既定動作は &ref_N / *ref_N のアンカーを出す。共有の有無は
    // discover 実行ごとの内部構築経路に依存し非決定的なため、実行のたびに
    // ファイル全体が無意味に書き換わる巨大差分を生む(2026-09-07 実地で検出)。
    const sharedTags = ["niche", "easychair"];
    const first = makeCandidate({
      key: "alpha",
      title: "Alpha",
      full_name: "Alpha Workshop",
      link: "https://alpha.example/",
      categories: ["systems"],
    });
    const second = makeCandidate({
      key: "beta",
      title: "Beta",
      full_name: "Beta Workshop",
      link: "https://beta.example/",
      categories: ["systems"],
    });
    first.tags = sharedTags;
    second.tags = sharedTags;

    const registryText = formatCandidateRegistry({ schema: 2, candidates: [first, second] });
    expect(registryText).not.toMatch(/[&*]ref_\d+/);
    const registryParsed = loadYaml(registryText) as { candidates: Array<{ tags?: string[] }> };
    expect(registryParsed.candidates[0].tags).toEqual(["niche", "easychair"]);
    expect(registryParsed.candidates[1].tags).toEqual(["niche", "easychair"]);

    // formatActiveCandidates は内部で formatCandidateRegistry の出力を loadYaml
    // してから再度 dump するため、参照共有はそこで既に消えており noRefs 単体では
    // 検知できない (独立反証レビューで確認)。直接候補配列から dump する
    // formatDiscoveredYaml (extra.yaml 形式) で、参照が生きたまま渡る別経路も守る。
    const discoveredText = formatDiscoveredYaml([first, second]);
    expect(discoveredText).not.toMatch(/[&*]ref_\d+/);
    const discoveredParsed = loadYaml(discoveredText) as {
      conferences: Array<{ tags?: string[] }>;
    };
    expect(discoveredParsed.conferences[0].tags).toEqual(["niche", "easychair"]);
    expect(discoveredParsed.conferences[1].tags).toEqual(["niche", "easychair"]);
  });
});

describe("formatCandidateYaml", () => {
  it("writes lifecycle metadata and does not deduplicate a shared listing URL", () => {
    const first = makeCandidate({
      key: "zeta",
      title: "Zeta Workshop",
      full_name: "Zeta Workshop",
      link: "https://zeta.example/",
      categories: ["systems"],
      evidence_url: "https://evidence.example/zeta",
      source: "wikicfp",
      source_item_id: "event-1",
      discovered_at: "2026-08-19T00:00:00.000Z",
      year: 2027,
      status: "reviewed",
      review_notes: "official CFP found",
    });
    const duplicateKey = makeCandidate({
      key: "zeta",
      title: "Zeta Workshop",
      full_name: "Zeta Workshop",
      link: "https://duplicate.example/",
      categories: ["systems"],
      evidence_url: "https://evidence.example/duplicate",
      source: "wikicfp",
      source_item_id: "event-1",
      year: 2027,
    });
    const alpha = makeCandidate({
      key: "alpha",
      title: "Alpha Workshop",
      full_name: "Alpha Workshop",
      link: "https://alpha.example/",
      categories: ["hpc"],
      evidence_url: "https://evidence.example/zeta",
      source: "wikicfp",
      source_item_id: "event-2",
    });
    const parsed = loadYaml(formatCandidateYaml([first, duplicateKey, alpha])) as any;
    expect(parsed.schema).toBe(2);
    expect(parsed.candidates).toHaveLength(2);
    expect(parsed.candidates.find((c: any) => c.key === "zeta")).toMatchObject({
      key: "zeta",
      status: "reviewed",
      discovered_at: "2026-08-19T00:00:00.000Z",
      first_seen_at: "2026-08-19T00:00:00.000Z",
      target_year: 2027,
      review_notes: "official CFP found",
    });
    expect(parsed.candidates.find((c: any) => c.key === "zeta").evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source_url: "https://evidence.example/zeta" }),
        expect.objectContaining({ source_url: "https://evidence.example/duplicate" }),
      ]),
    );
  });

  it("preserves lifecycle fields while merging a rediscovery and marks old records stale", () => {
    const existing = parseCandidateRegistry({
      schema: 1,
      candidates: [
        {
          key: "reviewed",
          title: "Reviewed Workshop",
          full_name: "Reviewed Workshop",
          link: "https://example.test/reviewed",
          categories: ["systems"],
          editions: [{ year: 2027, date_text: "May 1, 2027", deadlines: [] }],
          status: "reviewed",
          discovered_at: "2026-01-01T00:00:00.000Z",
          review_notes: "keep this note",
          evidence_url: "https://listing.test/cfp",
        },
        {
          key: "rejected",
          title: "Rejected Workshop",
          full_name: "Rejected Workshop",
          link: "https://example.test/rejected",
          categories: ["systems"],
          status: "rejected",
          discovered_at: "2026-01-01T00:00:00.000Z",
          evidence_url: "https://listing.test/cfp",
        },
        {
          key: "old",
          title: "Old Workshop",
          full_name: "Old Workshop",
          link: "https://example.test/old",
          categories: ["systems"],
          status: "discovered",
          discovered_at: "2026-01-01T00:00:00.000Z",
          evidence_url: "https://listing.test/cfp",
        },
      ],
    });
    const reviewed = existing.candidates.find((c) => c.key === "reviewed")!;
    const merged = mergeCandidateRegistry(
      existing,
      [
        makeCandidate({
          key: reviewed.key,
          title: reviewed.title,
          full_name: reviewed.full_name,
          link: reviewed.link,
          categories: reviewed.categories,
          source: reviewed.source,
          source_item_id: reviewed.source_item_id,
          year: reviewed.year,
          evidence_url: "https://official.test/cfp",
        }),
      ],
      "2026-08-20T00:00:00.000Z",
    );
    expect(merged.candidates.find((c) => c.key === "reviewed")).toMatchObject({
      status: "reviewed",
      review_notes: "keep this note",
      first_seen_at: "2026-01-01T00:00:00.000Z",
      last_seen_at: "2026-08-20T00:00:00.000Z",
    });
    expect(merged.candidates.find((c) => c.key === "reviewed")?.evidence).toHaveLength(2);
    expect(merged.candidates.find((c) => c.key === "rejected")?.status).toBe("rejected");
    expect(merged.candidates.find((c) => c.key === "old")?.status).toBe("stale");
    expect(mergeCandidateRegistry(existing, [], "2026-08-20T00:00:00.000Z").candidates).toEqual(
      existing.candidates,
    );
  });

  it("does not invent a target year when the source has no year", () => {
    const parsed = loadYaml(
      formatCandidateYaml([
        makeCandidate({
          key: "unknown-year",
          title: "Unknown Year Workshop",
          full_name: "Unknown Year Workshop",
          link: "https://example.test/unknown-year",
          categories: ["unknown"],
          date_text: "Date to be announced",
        }),
      ]),
    ) as any;
    expect(parsed.candidates[0].target_year).toBeNull();
    expect(parsed.candidates[0].editions).toEqual([]);
  });
});

describe("extractDeadlinesFromText", () => {
  it("extracts paper and notification", () => {
    const deadlines = extractDeadlinesFromText(
      "Paper submission is due by 2026-05-15 and notification date is 2026-07-20.",
    );
    expect(deadlines.length).toBe(2);
    expect(deadlines[0].kind).toBe("paper");
    expect(deadlines[0].date).toBe("2026-05-15 23:59:00");
    expect(deadlines[1].kind).toBe("notification");
    expect(deadlines[1].date).toBe("2026-07-20 23:59:00");
  });

  it("extracts year 2030+ and slash/dot formatted dates", () => {
    const deadlines = extractDeadlinesFromText(
      "Paper due 2030/01/15 and notification on 2030.03.20",
    );
    expect(deadlines.length).toBe(2);
    expect(deadlines[0].date).toBe("2030-01-15 23:59:00");
    expect(deadlines[1].date).toBe("2030-03-20 23:59:00");
  });

  it("normalizes single-digit month and day", () => {
    const deadlines = extractDeadlinesFromText("Submission: 2026/5/9, Notification: 2026-7-1");
    expect(deadlines.length).toBe(2);
    expect(deadlines[0].date).toBe("2026-05-09 23:59:00");
    expect(deadlines[1].date).toBe("2026-07-01 23:59:00");
  });

  it("discards invalid calendar dates", () => {
    expect(extractDeadlinesFromText("Due: 2026-02-30")).toEqual([]);
    expect(extractDeadlinesFromText("Due: 2026-04-31 and 2026-09-31")).toEqual([]);
  });
});

describe("parseDbworldHtml", () => {
  const HTML = `<TABLE><TBODY>
<TR VALIGN=TOP><TD>Sun, 9 Aug 2026 18:22:00 +0000</TD><TD>X</TD>
<TD><A HREF=https://listserv.acm.org/SCRIPTS/WA-ACMLPX.CGI?A2=MOD-DBWORLD;ff70>INDIS 2026: Paper Submission Deadline Extended to August 3</A></TD></TR>
<TR VALIGN=TOP><TD>Mon, 10 Aug 2026 09:00:00 +0000</TD><TD>Y</TD>
<TD><A HREF=https://listserv.acm.org/x>PDP 2027  Call for Papers &amp; Call for Special Sessions</A></TD></TR>
<TR VALIGN=TOP><TD>Mon, 10 Aug 2026 09:10:00 +0000</TD><TD>Z</TD>
<TD><A HREF=https://listserv.acm.org/y>Some random announcement</A></TD></TR>
<TR VALIGN=TOP><TD>Mon, 10 Aug 2026 09:20:00 +0000</TD><TD>W</TD>
<TD><A HREF=https://listserv.acm.org/z>[DEADLINE EXTENDED] AI4DEMONS 2026@CIKM2026</A></TD></TR>
</TBODY></TABLE>`;

  it("parses rows", () => {
    const items = parseDbworldHtml(HTML);
    expect(items.length).toBe(3); // CFP/DEADLINE 関連のみ
    expect(items[0].subject).toBe("INDIS 2026: Paper Submission Deadline Extended to August 3");
    expect(items[1].subject).toBe("PDP 2027  Call for Papers & Call for Special Sessions");
  });

  it("skips Job: ads even when they mention a deadline (#408)", () => {
    const html = HTML.replace(
      "</TBODY>",
      `<TR VALIGN=TOP><TD>Mon, 10 Aug 2026 09:30:00 +0000</TD><TD>J</TD>
<TD><A HREF=https://listserv.acm.org/job>Job: PhD/PostDoc - Knowledge Graphs (deadline Aug 31)</A></TD></TR>
</TBODY>`,
    );
    const items = parseDbworldHtml(html);
    expect(items.some((i) => /^Job:/i.test(i.subject))).toBe(false);
    expect(items.length).toBe(3);
  });

  it("keeps CFP:/CfP:/Last CFP: abbreviation subjects (#414)", () => {
    const html = HTML.replace(
      "</TBODY>",
      `<TR VALIGN=TOP><TD>Mon, 10 Aug 2026 09:30:00 +0000</TD><TD>A</TD>
<TD><A HREF=https://listserv.acm.org/a>CFP: SIMBig 2026</A></TD></TR>
<TR VALIGN=TOP><TD>Mon, 10 Aug 2026 09:31:00 +0000</TD><TD>B</TD>
<TD><A HREF=https://listserv.acm.org/b>CfP: Foo 2027</A></TD></TR>
<TR VALIGN=TOP><TD>Mon, 10 Aug 2026 09:32:00 +0000</TD><TD>C</TD>
<TD><A HREF=https://listserv.acm.org/c>Last CFP: SIMBig 2026</A></TD></TR>
</TBODY>`,
    );
    const items = parseDbworldHtml(html);
    expect(items.map((i) => i.subject)).toEqual(
      expect.arrayContaining(["CFP: SIMBig 2026", "CfP: Foo 2027", "Last CFP: SIMBig 2026"]),
    );
    expect(items.some((i) => i.subject === "Some random announcement")).toBe(false);
  });

  it("cleans titles", () => {
    expect(cleanDbworldTitle("INDIS 2026: Paper Submission Deadline Extended to August 3")[0]).toBe(
      "INDIS 2026",
    );
    expect(cleanDbworldTitle("PDP 2027  Call for Papers & Call for Special Sessions")[0]).toBe(
      "PDP 2027",
    );
    expect(cleanDbworldTitle("[DEADLINE EXTENDED] AI4DEMONS 2026@CIKM2026")[0]).toBe(
      "AI4DEMONS 2026@CIKM2026",
    );
    expect(
      cleanDbworldTitle("iiWAS 2026 || Submission Deadline: 1 August 2026 (Final) || Bangkok")[0],
    ).toBe("iiWAS 2026");
    expect(
      cleanDbworldTitle("Call for Papers: ACM SIGSPATIAL 2026 Workshops & Competitions")[0],
    ).toBe("ACM SIGSPATIAL 2026 Workshops & Competitions");
    expect(
      cleanDbworldTitle(
        "[Reminder] ACM TWEB Special Issue on the Agentic Web (Deadline: Sept. 30, 2026)",
      )[1],
    ).toBe("journal");
    // 残課題ケース (2026-08-10 実データから)
    expect(cleanDbworldTitle("Last CFP: SIMBig 2026 | NAACL Awards | Deadline (Aug 7)")[0]).toBe(
      "SIMBig 2026",
    );
    expect(
      cleanDbworldTitle("Deadline extended: ER 2026 Call for Doctoral Symposium Papers")[0],
    ).toBe("ER 2026");
    expect(
      cleanDbworldTitle(
        "Extended Submission Deadline  DTSSB 2026 Workshop @ BIR 2026 (August 16)",
      )[0].startsWith("DTSSB 2026"),
    ).toBe(true);
    expect(
      cleanDbworldTitle(
        "DEADLINE EXTENSION ICAIF 2026  ACM International Conference on AI in Finance",
      )[0],
    ).toBe("ICAIF 2026 ACM International Conference on AI in Finance");
    expect(
      cleanDbworldTitle(
        "CfP Special Issue on Lakehouse Systems in GI Datenbankspektrum",
      )[0].startsWith("Special Issue"),
    ).toBe(true);
    expect(cleanDbworldTitle("– CRiSIS 2026 (Rabat, Morocco) – Extended deadline")[0]).toBe(
      "CRiSIS 2026 (Rabat, Morocco)",
    );
    expect(
      cleanDbworldTitle(
        "[DEADLINE APPROACHING][CWN'26] Thirteenth International Workshop on Cooperative Wireless Networks",
      )[0],
    ).toBe("Thirteenth International Workshop on Cooperative Wireless Networks");
    expect(cleanDbworldTitle("\x96 ICECCS 2026 (Brisbane, Australia, DDL Extended))")[0]).toBe(
      "ICECCS 2026",
    );
    expect(cleanDbworldTitle("PDP 2027 \x96")[0]).toBe("PDP 2027");
    expect(cleanDbworldTitle("NLP4KGC\x9226 \x96 Deadline Extension")[0]).toBe("NLP4KGC'26");
    expect(cleanDbworldTitle("(Submission Deadline Extended: July 21st, 2026)")[0]).toBe("");
    expect(cleanDbworldTitle("Call for Papers for ICNCC 2026")[0]).toBe("ICNCC 2026");
    expect(
      cleanDbworldTitle(
        "Deadlines approaching: CFP: 24th Australasian Data Science and Machine Learning Conference",
      )[0],
    ).toBe("24th Australasian Data Science and Machine Learning Conference");
    expect(cleanDbworldTitle("Deadline Reminder - NL4AI @ AIxIA 2026")[0]).toBe(
      "NL4AI @ AIxIA 2026",
    );
    expect(cleanDbworldTitle("SIGIR-AP 2026 Deadline Extended by Two Weeks")[0]).toBe(
      "SIGIR-AP 2026",
    );
  });
});

describe("parseEasyChairCfpHtml", () => {
  it("parses rows", () => {
    const html = `<tbody>
<tr class="green"><td><a href="/cfp/medchiconnect2026" onclick="return EC.linkClick(event)">MedCHI_Connect 2026</a></td><td>Connecting Mediterranean Research and Communities</td><td>Fisciano (SA), Italy</td><td>Oct 12, 2026</td><td></td><td><span class="tag fg_bluelight bg_seagreenlight">network</span></td></tr>
<tr><td><a href="/cfp/irret2027">IRRET-2027</a></td><td>7th Int. Conf. on Renewable Energy Technologies</td><td>Malda, India</td><td>Dec 10, 2026</td><td>Feb 21, 2027</td><td></td></tr>
</tbody>`;
    const items = parseEasyChairCfpHtml(html);
    expect(items.length).toBe(2);
    expect(items[0].title).toBe("MedCHI_Connect 2026");
    expect(items[0].date_text).toBe("Oct 12, 2026");
    expect(items[0].place).toBe("Fisciano (SA), Italy");
    expect(items[0].topics).toEqual(["network"]);
    expect(items[0].url).toBe("https://easychair.org/cfp/medchiconnect2026");
    expect(items[1].start).toBe("Feb 21, 2027");
  });
});

describe("EasyChair event date vs submission deadline", () => {
  it("serializes the event date as edition date_text and keeps the deadline for review", () => {
    const html = `<tbody>
<tr><td><a href="/cfp/iceta2026">ICETA 2026</a></td><td>Int. Conf. on Secure Network Systems</td><td>Slovakia</td><td>Aug 16, 2026</td><td>Nov 9-11, 2026</td><td></td></tr>
</tbody>`;
    const rows = parseEasyChairCfpHtml(html);
    expect(rows.length).toBe(1);
    expect(rows[0].date_text).toBe("Aug 16, 2026"); // 4 列目: 提出締切
    expect(rows[0].start).toBe("Nov 9-11, 2026"); // 5 列目: 開催日
    const entries = easyChairEntriesFromRows(rows, 2026);
    expect(entries.length).toBe(1);
    expect(entries[0].date_text).toBe("Nov 9-11, 2026");
    expect(entries[0].submission_deadline_text).toBe("Aug 16, 2026");

    const cand = makeCandidate({
      key: String(entries[0].key),
      title: String(entries[0].title),
      full_name: String(entries[0].full_name),
      link: String(entries[0].link),
      categories: entries[0].categories as string[],
      tags: ["niche", "easychair"],
      source_type: String(entries[0].source_type),
      date_text: String(entries[0].date_text),
      submission_deadline_text: String(entries[0].submission_deadline_text),
      place: String(entries[0].place),
    });
    const dict = toYamlDict(cand);
    const editions = dict.editions as Array<Record<string, unknown>>;
    expect(editions[0].date_text).toBe("Nov 9-11, 2026");
    expect(dict.submission_deadline_text).toBe("Aug 16, 2026");
    // 日付のみの値を構造化 deadline にでっち上げない
    expect(editions[0].deadlines).toEqual([]);
    // レビュー締切順は保持した提出締切を使う (開催日ではない)
    expect(parseDeadlineText(reviewDeadlineText(cand as Record<string, any>))).toEqual(
      utcDate(2026, 8, 16),
    );
    const text = formatDiscoveredYaml([cand]);
    expect(text).toContain("Nov 9-11, 2026");
    expect(text).toContain("Aug 16, 2026");
  });

  it("keeps next-year conferences whose fall deadline falls in the previous year (#261)", () => {
    // DASFAA 2026 の実締切 Oct 27, 2025 — タイトル年 (2026) が締切年 (2025) より優先されるべき
    const html = `<tbody>
<tr><td><a href="/cfp/dasfaa2026">DASFAA 2026</a></td><td>Int. Conf. on Database Systems for Advanced Applications</td><td>China</td><td>Oct 27, 2025</td><td>May 2026</td><td></td></tr>
</tbody>`;
    const entries = easyChairEntriesFromRows(parseEasyChairCfpHtml(html), 2026);
    expect(entries.length).toBe(1);
    expect(entries[0].key).toBe("dasfaa-2026");
    expect(entries[0].year).toBe(2026);
    expect(entries[0].submission_deadline_text).toBe("Oct 27, 2025");
  });

  it("falls back to the deadline year when the title has no year (#261)", () => {
    const html = `<tbody>
<tr><td><a href="/cfp/x2026">Workshop on Data Systems</a></td><td>Int. Workshop on Data Systems</td><td>Japan</td><td>Mar 10, 2026</td><td>Aug 2026</td><td></td></tr>
</tbody>`;
    const entries = easyChairEntriesFromRows(parseEasyChairCfpHtml(html), 2026);
    expect(entries.length).toBe(1);
    expect(entries[0].year).toBe(2026);
  });

  it("still drops candidates whose title and deadline years are below minYear (#261)", () => {
    const html = `<tbody>
<tr><td><a href="/cfp/old2024">OldConf 2024</a></td><td>Int. Conf. on Old Systems</td><td>US</td><td>Dec 15, 2023</td><td>May 2024</td><td></td></tr>
</tbody>`;
    const entries = easyChairEntriesFromRows(parseEasyChairCfpHtml(html), 2026);
    expect(entries.length).toBe(0);
  });

  it("blank event-date cell stays a valid candidate ordered by the deadline", () => {
    const html = `<tbody>
<tr><td><a href="/cfp/nodate2026">NoDate 2026</a></td><td>Workshop on Secure Networks</td><td>Tokyo, Japan</td><td>Dec 10, 2026</td><td></td><td></td></tr>
</tbody>`;
    const entries = easyChairEntriesFromRows(parseEasyChairCfpHtml(html), 2026);
    expect(entries.length).toBe(1);
    expect(entries[0].date_text).toBe("Dec 10, 2026");
    expect(entries[0].submission_deadline_text).toBe("Dec 10, 2026");
    const cand = makeCandidate({
      key: String(entries[0].key),
      title: String(entries[0].title),
      full_name: String(entries[0].full_name),
      link: String(entries[0].link),
      categories: entries[0].categories as string[],
      tags: ["niche", "easychair"],
      source_type: String(entries[0].source_type),
      date_text: String(entries[0].date_text),
      submission_deadline_text: String(entries[0].submission_deadline_text),
      place: String(entries[0].place),
    });
    expect(parseDeadlineText(reviewDeadlineText(cand as Record<string, any>))).toEqual(
      utcDate(2026, 12, 10),
    );
  });

  it("non-EasyChair serialization is unchanged", () => {
    const cand = makeCandidate({
      key: "nvmw",
      title: "NVMW",
      full_name: "Non-Volatile Memories Workshop",
      link: "https://nvmw.ucsd.edu/",
      categories: ["systems"],
      date_text: "March 8-10, 2026",
    });
    const dict = toYamlDict(cand);
    expect("submission_deadline_text" in dict).toBe(false);
    expect((dict.editions as Array<Record<string, unknown>>)[0].date_text).toBe("March 8-10, 2026");
    const text = formatDiscoveredYaml([cand]);
    expect(text).toContain("date_text: March 8-10, 2026");
    expect(text).not.toContain("submission_deadline_text");
  });
});

describe("inDomain", () => {
  it("classifies domain relevance", () => {
    expect(inDomain("IEEE AIoT 2026")).toBe(true);
    expect(inDomain("PARMA-DITAM 2027 Workshop on Parallel Programming")).toBe(true);
    expect(inDomain("Cyber Science 2027 London")).toBe(true);
    expect(inDomain("ML4CPS 2027 Machine Learning for Cyber-Physical Systems")).toBe(true);
    expect(inDomain("ICBBS 2026 Bioinformatics")).toBe(false);
    expect(inDomain("SOCTHADICKconf'26 Ibadan")).toBe(false);
  });
});

describe("parseDeadlineText", () => {
  it("parses various formats", () => {
    expect(parseDeadlineText("Aug 21, 2026")).toEqual(utcDate(2026, 8, 21));
    expect(parseDeadlineText("Nov 16, 2026 (Oct 1, 2026)")).toEqual(utcDate(2026, 11, 16));
    expect(parseDeadlineText("31 December 2026")).toEqual(utcDate(2026, 12, 31)); // 特集号形式
    expect(parseDeadlineText("2026-11-12")).toEqual(utcDate(2026, 11, 12)); // IEICE journals.php
    expect(parseDeadlineText("2026年12月4日（金）")).toEqual(utcDate(2026, 12, 4)); // IPSJ 特集論文募集
    expect(parseDeadlineText("1 October 2026")).toEqual(utcDate(2026, 10, 1));
    expect(parseDeadlineText("15.08.2026")).toEqual(utcDate(2026, 8, 15)); // DD.MM.YYYY
    expect(parseDeadlineText("31/12/2026")).toEqual(utcDate(2026, 12, 31)); // DD/MM/YYYY
    expect(parseDeadlineText("15-05-2026")).toEqual(utcDate(2026, 5, 15)); // DD-MM-YYYY
    expect(parseDeadlineText("November, 2026")).toBeNull(); // 月のみはでっち上げない
    expect(parseDeadlineText("unknown")).toBeNull();
    expect(parseDeadlineText("2027-06-01T23:59:59.000Z")).toEqual(
      new Date("2027-06-01T23:59:59.000Z"),
    );
    expect(parseDeadlineText("2027-06-01T23:59:59+09:00")).toEqual(
      new Date("2027-06-01T23:59:59+09:00"),
    );
  });

  it("keeps valid leap-year and year-omitted dates", () => {
    expect(parseDeadlineText("Feb 29, 2028")).toEqual(utcDate(2028, 2, 29)); // うるう年
    expect(parseDeadlineText("29 February 2028")).toEqual(utcDate(2028, 2, 29));
    const year = new Date().getUTCFullYear();
    expect(parseDeadlineText("Dec 5")).toEqual(utcDate(year, 12, 5)); // 年省略は当年
  });

  it("rejects impossible calendar dates instead of rolling them over", () => {
    // ISO 形式
    expect(parseDeadlineText("2026-02-30")).toBeNull(); // 2月30日
    expect(parseDeadlineText("2026-02-30T00:00:00Z")).toBeNull();
    expect(parseDeadlineText("2026-08-24T23:59:00")).toBeNull();
    expect(parseDeadlineText("2026-08-24T24:00:00Z")).toBeNull();
    expect(parseDeadlineText("2026-08-24T23:60:00Z")).toBeNull();
    expect(parseDeadlineText("2025-02-29")).toBeNull(); // 平年の2月29日
    expect(parseDeadlineText("2026-04-31")).toBeNull(); // 4月31日
    // 日本語形式
    expect(parseDeadlineText("2026年2月30日")).toBeNull();
    expect(parseDeadlineText("2025年2月29日")).toBeNull();
    // 日-月形式
    expect(parseDeadlineText("30 February 2026")).toBeNull();
    expect(parseDeadlineText("31 April 2026")).toBeNull();
    // 月-日形式
    expect(parseDeadlineText("Feb 30, 2026")).toBeNull();
    expect(parseDeadlineText("Feb 29, 2025")).toBeNull();
    expect(parseDeadlineText("April 31, 2026")).toBeNull();
    // 範囲外の月・日
    expect(parseDeadlineText("2026-00-15")).toBeNull();
    expect(parseDeadlineText("2026-13-01")).toBeNull();
    expect(parseDeadlineText("2026-01-00")).toBeNull();
    expect(parseDeadlineText("2026-01-32")).toBeNull();
  });
});

describe("parseComsocCfpHtml", () => {
  it("extracts manuscript deadlines", () => {
    const html =
      "<table><tr><th>Paper Topic</th><th>Publication Date</th>" +
      "<th>Manuscript Submission Deadline</th></tr>" +
      "<tr><td>AI Networks</td><td>September 2027</td><td>31 December 2026</td></tr>" +
      "<tr><td>Paper Topic</td><td>Publication Date</td><td>Manuscript Submission Deadline</td></tr>" +
      "<tr><td>Old Topic</td><td>2024</td><td>Closed</td></tr>" +
      "</table>";
    const es = parseComsocCfpHtml(html, "IEEE Network", "https://example.com/cfp");
    expect(es.length).toBe(1);
    expect(es[0].title).toContain("AI Networks");
    expect(es[0].title).toContain("IEEE Network");
    expect(es[0].date_text).toBe("31 December 2026");
    expect(es[0].source_type).toBe("special_issue");
    expect(es[0].link).toBe("https://example.com/cfp");
  });

  it("decodes HTML entities in the topic (title / full_name / key)", () => {
    const html =
      "<table><tr><th>Paper Topic</th><th>Publication Date</th>" +
      "<th>Manuscript Submission Deadline</th></tr>" +
      "<tr><td>AI &amp; Networking for 6G</td><td>September 2027</td><td>31 December 2026</td></tr>" +
      "</table>";
    const es = parseComsocCfpHtml(html, "IEEE Network", "https://example.com/cfp");
    expect(es.length).toBe(1);
    expect(es[0].title).toBe("AI & Networking for 6G（IEEE Network 特集号）");
    expect(es[0].full_name).toBe("AI & Networking for 6G（IEEE Network 特集号）");
    expect(es[0].key).toBe("ai-networking-for-6g-ieee-network"); // slug に amp が混入しない
  });
});

describe("parseIeiceCfpHtml", () => {
  it("extracts special sections", () => {
    const html =
      "<table><tr><th>Journal name</th><th>Deadline</th><th>Special section/issue</th><th>Issue</th></tr>" +
      "<tr><td>IEICE Trans. Inf. &amp; Syst.</td><td>2026-11-12</td>" +
      "<td>Special Section on Log Data Usage Technology</td><td>2027-12</td></tr>" +
      "<tr><td>NOLTA</td><td>2027-01-10</td><td>Special Section on Recent Progress</td><td>2027-07</td></tr>" +
      "<tr><td>IEICE Trans. Electron.</td><td>2024-03-01</td><td>Closed Section</td><td>2025-01</td></tr>" +
      "</table>";
    const es = parseIeiceCfpHtml(
      html,
      "https://www.ieice.org/eng_r/information/schedule/journals.php",
    );
    expect(es.length).toBe(3);
    expect(es[0].title).toBe(
      "Special Section on Log Data Usage Technology（IEICE Trans. Inf. & Syst. 特集号）",
    );
    expect(es[0].date_text).toBe("2026-11-12");
    expect(es[0].year).toBe(2026);
    expect(es[2].date_text).toBe("2024-03-01"); // 過去締切も行としては拾う (フィルタは呼び出し側)
  });
});

describe("parseIpsjCfpHtml", () => {
  it("extracts special issues and skips closed ones", () => {
    const html =
      '<a href="cfp/27-P.html">' +
      "<article><h3>論文誌「ユビキタスコンピューティングシステム（XIV）」特集 論文募集</h3>" +
      "<p>投稿締切：2026年12月4日（金）</p></article></a>" +
      '<a href="cfp/27-K.html">' +
      "<article><h3>論文誌「未知の世界に挑むインターネットと運用管理技術」特集 論文募集</h3>" +
      "<p>論文募集は終了しました。</p></article></a>";
    const es = parseIpsjCfpHtml(html, "https://www.ipsj.or.jp/journal/index.html");
    expect(es.length).toBe(1); // 終了分はスキップ
    expect(es[0].key).toBe("ipsj-27-p"); // 日本語タイトルでも key は一意 (slug 衝突回避)
    expect(es[0].title).toBe("ユビキタスコンピューティングシステム（XIV）（IPSJ 論文誌 特集号）");
    expect(es[0].date_text).toBe("2026-12-04");
    expect(es[0].year).toBe(2026);
    expect(es[0].link).toBe("https://www.ipsj.or.jp/journal/cfp/27-P.html");
  });

  it("extracts 投稿〆切 as a deadline (#780)", () => {
    const html =
      '<a href="cfp/27-P.html">' +
      "<article><h3>論文誌「ユビキタスコンピューティングシステム（XIV）」特集 論文募集</h3>" +
      "<p>投稿〆切：2026年12月4日（金）</p></article></a>";
    const es = parseIpsjCfpHtml(html, "https://www.ipsj.or.jp/journal/index.html");
    expect(es).toHaveLength(1);
    expect(es[0]?.date_text).toBe("2026-12-04");
  });

  it("decodes HTML entities in the journal name", () => {
    const html =
      '<a href="cfp/27-Q.html">' +
      "<article><h3>論文誌「情報処理 &amp; システム」特集 論文募集</h3>" +
      "<p>投稿締切：2026年5月15日（金）</p></article></a>";
    const es = parseIpsjCfpHtml(html, "https://www.ipsj.or.jp/journal/index.html");
    expect(es.length).toBe(1);
    expect(es[0].title).toBe("情報処理 & システム（IPSJ 論文誌 特集号）");
  });
});

describe("review helpers", () => {
  it("is_predatory / norm_title", () => {
    expect(isPredatory("ICDIACS 2026, Ei Compendex and Scopus indexed")).toBe(true);
    expect(isPredatory("PARMA-DITAM 2027 Glasgow")).toBe(false);
    expect(normTitle("SIGSPATIAL 2026")).toBe(normTitle("SIGSPATIAL 2027"));
    expect(normTitle("GeoAI'26")).toBe(normTitle("GeoAI 2026"));
    expect(normTitle("SC ’26")).toBe("sc");
    expect(normTitle("情報処理学会 HPC 研究会 2026年")).toBe("情報処理学会 hpc 研究会");
    expect(normTitle("ソフトウェア工学の基礎ワークショップ (FOSE 2026)")).toBe(
      "ソフトウェア工学の基礎ワークショップ fose",
    );
    expect(normTitle("ソフトウェア工学の基礎ワークショップ")).toBe(
      "ソフトウェア工学の基礎ワークショップ",
    );
    expect(
      normTitle("15th International Conference on Complex Networks & Their Applications"),
    ).toBe(normTitle("International Conference on Complex Networks and Their Applications"));
    expect(normTitle("The 19th ACM International Systems and Storage Conference")).toBe(
      normTitle("ACM International Systems and Storage Conference"),
    );
    expect(normTitle("International Conference on Complex Networks")).not.toBe(
      normTitle("International Conference on Complex Networks and Their Applications"),
    );
    expect(normTitle("   ")).toBe("");
    expect(normTitle(null)).toBe("");
  });

  it("reviewDeadlineText falls back through submission_deadline_text, ed.date_text, c.date_text, and deadlines", () => {
    // 1. submission_deadline_text priority
    expect(
      reviewDeadlineText({
        submission_deadline_text: "2026-05-01",
        date_text: "2026-06-01",
        editions: [{ date_text: "2026-07-01" }],
      }),
    ).toBe("2026-05-01");

    // 2. ed.date_text priority over c.date_text
    expect(
      reviewDeadlineText({
        date_text: "2026-06-01",
        editions: [{ date_text: "2026-07-01" }],
      }),
    ).toBe("2026-07-01");

    // 3. c.date_text when no edition date_text
    expect(
      reviewDeadlineText({
        date_text: "2026-06-01",
        editions: [],
      }),
    ).toBe("2026-06-01");

    // 4. deadlines array fallback (.date, .utc, .deadline)
    expect(
      reviewDeadlineText({
        deadlines: [{ date: "2026-08-15 23:59:00" }],
      }),
    ).toBe("2026-08-15 23:59:00");
    expect(
      reviewDeadlineText({
        deadlines: [{ utc: "2026-08-15T23:59:00Z" }],
      }),
    ).toBe("2026-08-15T23:59:00Z");
    expect(
      reviewDeadlineText({
        editions: [{ deadlines: [{ deadline: "2026-09-01" }] }],
      }),
    ).toBe("2026-09-01");
  });

  it("loadTrackedTitles tracks titles, full names, keys, and overrides", () => {
    const tracked = loadTrackedTitles();
    expect(tracked.size).toBeGreaterThan(0);
    expect(tracked.has("sigcomm")).toBe(true);
    expect(tracked.has("isc hpc")).toBe(true);
    for (const title of [
      "15th International Conference on Complex Networks & Their Applications",
      "37th International Conference on Concurrency Theory",
      "28th International Conference on Distributed Computing and Networking",
      "28th International Conference on Information and Communications Security",
    ]) {
      expect(tracked.has(normTitle(title))).toBe(true);
    }
  });

  it("warns when tracked-input files exist but cannot be parsed", () => {
    const root = tempWork("kamiyobi-tracked-input-");
    const dataDir = join(root, "data");
    mkdirSync(dataDir, { recursive: true });
    for (const name of ["snapshot.json", "extra.yaml", "overrides.yaml"]) {
      writeFileSync(join(dataDir, name), "invalid: [", "utf8");
    }
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(loadTrackedTitles(root)).toEqual(new Set());
      expect(consoleWarn).toHaveBeenCalledTimes(3);
      expect(consoleWarn.mock.calls.map(([message]) => String(message))).toEqual(
        expect.arrayContaining([expect.stringContaining("snapshot.json")]),
      );
    } finally {
      consoleWarn.mockRestore();
    }
  });

  it("runReviewCandidates gracefully handles missing candidate files", () => {
    expect(runReviewCandidates("/tmp/nonexistent-candidates-999.yaml", 60, new Date())).toBe(false);
  });

  it("runReviewCandidates uses the localized caution label", () => {
    const originalLog = console.log;
    const lines: string[] = [];
    console.log = (...args: unknown[]) => lines.push(args.join(" "));
    try {
      runReviewCandidates("data/discovered_candidates.yaml", 1, utcDate(2026, 8, 24), REPO_ROOT);
    } finally {
      console.log = originalLog;
    }
    expect(lines.join("\n")).toContain("ハゲタカ会議の疑い");
    expect(lines.join("\n")).not.toContain("predatory");
  });

  it("stripSponsorPrefix and normGroupKey normalize sponsor prefixes defensively", () => {
    expect(stripSponsorPrefix(null)).toBe("");
    expect(stripSponsorPrefix(undefined)).toBe("");
    expect(stripSponsorPrefix("")).toBe("");
    expect(stripSponsorPrefix("acm iccfi")).toBe("iccfi");
    expect(stripSponsorPrefix("ieee icsps")).toBe("icsps");
    expect(stripSponsorPrefix("ieee acm cgo")).toBe("cgo");
    expect(stripSponsorPrefix("情報処理学会 hpc 研究会")).toBe("hpc 研究会");
    // Remaining sponsors enumerated in SPONSOR_PREFIX_PATTERN and its case flag
    expect(stripSponsorPrefix("ACM SIGCOMM 2026")).toBe("SIGCOMM 2026");
    expect(stripSponsorPrefix("IFIP WS 2026")).toBe("WS 2026");
    expect(stripSponsorPrefix("Springer ICIST 2026")).toBe("ICIST 2026");
    expect(stripSponsorPrefix("USENIX ATC 2026")).toBe("ATC 2026");
    expect(stripSponsorPrefix("IPSJ SIGEM 2026")).toBe("SIGEM 2026");
    expect(stripSponsorPrefix("IEICE CPS 2026")).toBe("CPS 2026");
    expect(stripSponsorPrefix("電子情報通信学会 CPS 2026")).toBe("CPS 2026");

    expect(normGroupKey(null)).toBe("");
    expect(normGroupKey(undefined)).toBe("");
    expect(normGroupKey("ACM ICCFI 2026")).toBe(normGroupKey("ICCFI 2026"));
    expect(normGroupKey("IEEE 15th International Conference on Networks")).toBe(
      normGroupKey("15th International Conference on Networks"),
    );
    expect(normGroupKey("IEEE/ACM CGO 2026")).toBe(normGroupKey("CGO 2026"));
    // Standalone sponsor name falls back to itself without emptying
    expect(normGroupKey("ACM")).toBe("acm");
    expect(normGroupKey("IEEE")).toBe("ieee");
  });

  it("runReviewCandidates groups sponsor-prefixed duplicates and deduplicates future review queue", () => {
    const root = tempWork("kamiyobi-review-dups-");
    const rows = [
      {
        title: "ACM ICCFI 2026",
        link: "https://example.com/acm-iccfi",
        tags: ["wikicfp"],
        submission_deadline_text: "2026-10-01",
      },
      {
        title: "ICCFI 2026",
        link: "https://example.com/iccfi",
        tags: ["easychair"],
        submission_deadline_text: "2026-10-01",
      },
    ];
    const path = join(root, "candidates.yaml");
    writeFileSync(path, JSON.stringify({ candidates: rows }));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(runReviewCandidates(path, 10, new Date("2026-08-09T00:00:00Z"), root)).toBe(true);
      const output = log.mock.calls.map((args) => args.join(" ")).join("\n");
      // Only 1 unique conference in future recommendations
      expect(output).toContain("未来 1 件中 上位 10 件");
      // Merged into duplicate groups under iccfi
      expect(output).toContain("重複グループ (1 組)");
      expect(output).toContain("- iccfi: ACM ICCFI 2026@wikicfp, ICCFI 2026@easychair");
    } finally {
      log.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("normTitle, isPredatory, and reviewDeadlineText handle null/undefined defensively", () => {
    expect(normTitle(null)).toBe("");
    expect(normTitle(undefined)).toBe("");
    expect(isPredatory(null)).toBe(false);
    expect(isPredatory(undefined)).toBe(false);
    expect(reviewDeadlineText(null)).toBe("");
    expect(reviewDeadlineText(undefined)).toBe("");
    expect(reviewDeadlineText({})).toBe("");
  });

  it("tagSource extracts source string from arrays and strings defensively (#296)", () => {
    expect(tagSource(["niche", "wikicfp"])).toBe("wikicfp");
    expect(tagSource("wikicfp")).toBe("wikicfp");
    expect(tagSource(["dbworld"])).toBe("dbworld");
    expect(tagSource(null)).toBe("?");
    expect(tagSource(undefined)).toBe("?");
    expect(tagSource([])).toBe("?");
    expect(tagSource([""])).toBe("?");
    // Whitespace-only strings and null/undefined/blank trailing array entries
    expect(tagSource("")).toBe("?");
    expect(tagSource("   ")).toBe("?");
    expect(tagSource(" wikicfp ")).toBe("wikicfp");
    expect(tagSource(["niche", null])).toBe("?");
    expect(tagSource(["niche", undefined])).toBe("?");
    expect(tagSource(["niche", "  "])).toBe("?");
  });

  it("parseDeadlineText parses NFKC full-width dates and 'of' prepositions (#280)", () => {
    expect(parseDeadlineText("15th of May, 2026")?.toISOString().slice(0, 10)).toBe("2026-05-15");
    expect(parseDeadlineText("15th of May 2026")?.toISOString().slice(0, 10)).toBe("2026-05-15");
    expect(parseDeadlineText("２０２６年５月１５日")?.toISOString().slice(0, 10)).toBe(
      "2026-05-15",
    );
    expect(parseDeadlineText("2026年05月15日")?.toISOString().slice(0, 10)).toBe("2026-05-15");
    expect(parseDeadlineText("2026年5月15日 (金)")?.toISOString().slice(0, 10)).toBe("2026-05-15");
    expect(parseDeadlineText("2026年5月10")?.toISOString().slice(0, 10)).toBe("2026-05-10");
    expect(parseDeadlineText("2026年5月100日")).toBeNull();
    expect(extractDeadlinesFromText("投稿締切: 2026年5月100日")).toEqual([]);
    expect(parseDeadlineText("2026年8月17〜21日")?.toISOString().slice(0, 10)).toBe("2026-08-17");
    expect(parseDeadlineText("Aug 15, 2026 (Aug 1, 2026)")?.toISOString().slice(0, 10)).toBe(
      "2026-08-15",
    );
  });

  it("extractDeadlinesFromText handles NFKC full-width numbers and dates (#298)", () => {
    const res1 = extractDeadlinesFromText("Paper submission: ２０２６年５月１５日");
    expect(res1.length).toBe(1);
    expect(res1[0].date).toBe("2026-05-15 23:59:00");

    const res2 = extractDeadlinesFromText("Submission: ２０２６/０８/２０");
    expect(res2.length).toBe(1);
    expect(res2[0].date).toBe("2026-08-20 23:59:00");

    const omittedDay = extractDeadlinesFromText("投稿締切: 2026年5月10");
    expect(omittedDay[0]?.date).toBe("2026-05-10 23:59:00");

    expect(extractDeadlinesFromText(null)).toEqual([]);
    expect(extractDeadlinesFromText(undefined)).toEqual([]);
    expect(extractDeadlinesFromText("")).toEqual([]);
  });
});

const WIKICFP_SAMPLE = `<html><body>
<table>
<tr><td><a href="/cfp/servlet/event.showcfp?eventid=1&amp;copyownerid=2">FAKECONF 2026</a></td><td>International Conference on Fake Systems</td></tr>
<tr><td>Mar 1, 2026 - Mar 3, 2026</td><td>Tokyo, Japan</td><td>Feb 1, 2026</td></tr>
<tr><td><a href="/cfp/servlet/event.showcfp?eventid=3">NOBODY 2027</a></td><td>Workshop on Nothing</td></tr>
<tr><td>N/A</td><td>N/A</td><td>N/A</td></tr>
<tr><td><a href="/cfp/servlet/event.showcfp?eventid=4">OLD 2024</a></td><td>Past Conference</td></tr>
<tr><td>N/A</td><td>N/A</td><td>Dec 1, 2024</td></tr>
</table></body></html>`;

describe("parseWikiCfpHtml", () => {
  it("keeps only future in-domain entries", () => {
    const entries = parseWikiCfpHtml(WIKICFP_SAMPLE, ["systems"], 2026);
    expect(entries.length).toBe(1); // NOBODY(N/A) と OLD(2024) は除外される
    const e = entries[0];
    expect(e.key).toBe("fakeconf-2026");
    expect(e.title).toBe("FAKECONF 2026");
    expect(e.full_name).toBe("International Conference on Fake Systems");
    expect(e.link).toBe(
      "https://www.wikicfp.com/cfp/servlet/event.showcfp?eventid=1&copyownerid=2",
    );
    expect(e.categories).toEqual(["systems"]);
    expect(e.date_text).toBe("Feb 1, 2026");
    expect(e.place).toBe("Tokyo, Japan");
    expect(e.year).toBe(2026);
  });

  it("repairs a truncated leading year in the full_name cell", () => {
    const html =
      "<table>" +
      '<tr><td><a href="/cfp/servlet/event.showcfp?eventid=200184">ICAIDM 2026</a></td>' +
      "<td>026 3rd International Conference on Artificial Intelligence and Digital Management</td></tr>" +
      "<tr><td>Aug 31, 2026 - Sep 2, 2026</td><td>Cambridge, UK</td><td>Apr 1, 2026</td></tr>" +
      "</table>";
    const entries = parseWikiCfpHtml(html, ["networking"], 2026);
    expect(entries).toHaveLength(1);
    expect(entries[0].full_name).toBe(
      "2026 3rd International Conference on Artificial Intelligence and Digital Management",
    );
  });

  it("decodes HTML entities in the full_name cell", () => {
    const html =
      "<table>" +
      '<tr><td><a href="/cfp/servlet/event.showcfp?eventid=99&amp;copyownerid=1">XYZ 2026</a></td>' +
      "<td>International Conference on Computing &amp; Systems</td></tr>" +
      "<tr><td>Mar 1, 2026 - Mar 3, 2026</td><td>Tokyo, Japan</td><td>Feb 1, 2026</td></tr>" +
      "</table></body></html>";
    const entries = parseWikiCfpHtml(html, ["systems"], 2026);
    expect(entries.length).toBe(1);
    expect(entries[0].full_name).toBe("International Conference on Computing & Systems");
  });

  it("parses rows with empty or whitespace-only where location without dropping them", () => {
    const html =
      "<table>" +
      '<tr><td><a href="/cfp/servlet/event.showcfp?eventid=101">VIRTUAL 2027</a></td>' +
      "<td>International Virtual Conference on High Performance Computing</td></tr>" +
      "<tr><td>Mar 1, 2027 - Mar 4, 2027</td><td> &nbsp; </td><td>Sep 30, 2026</td></tr>" +
      "</table>";
    const entries = parseWikiCfpHtml(html, ["hpc"], 2026);
    expect(entries).toHaveLength(1);
    expect(entries[0].title).toBe("VIRTUAL 2027");
    expect(entries[0].place).toBe("");
    expect(entries[0].date_text).toBe("Sep 30, 2026");
    expect(entries[0].year).toBe(2027);
  });

  it("extracts 2-digit year and falls back to when-cell year when title omits 4-digit year", () => {
    const html =
      "<table>" +
      '<tr><td><a href="/cfp/servlet/event.showcfp?eventid=202">SCA\'27</a></td>' +
      "<td>SupercomputingAsia 2027</td></tr>" +
      "<tr><td>Mar 1, 2027 - Mar 4, 2027</td><td>Singapore</td><td>Nov 15, 2026</td></tr>" +
      '<tr><td><a href="/cfp/servlet/event.showcfp?eventid=203">HPCAsia</a></td>' +
      "<td>International Conference on High Performance Computing in Asia-Pacific Region</td></tr>" +
      "<tr><td>Jan 25, 2027 - Jan 28, 2027</td><td>Tokyo, Japan</td><td>Oct 1, 2026</td></tr>" +
      "</table>";
    const entries = parseWikiCfpHtml(html, ["hpc"], 2026);
    expect(entries).toHaveLength(2);
    expect(entries[0].year).toBe(2027);
    expect(entries[1].year).toBe(2027);
  });

  it("toYamlDict は開催年 (entry.year) を優先し、締切日 (date_text) の年で上書きしない", () => {
    // DASFAA 2026: タイトルが開催年 2026、締切が前年 (Oct 27, 2025)
    const html =
      "<table>" +
      '<tr><td><a href="/cfp/servlet/event.showcfp?eventid=1&copyownerid=2">DASFAA 2026</a></td>' +
      "<td>The 31st International Conference on Database Systems for Advanced Application</td></tr>" +
      "<tr><td>Jeju, South Korea</td><td>Oct 27, 2025</td><td>Oct 27, 2025 (Oct 20, 2025)</td></tr>" +
      "</table></body></html>";
    const entries = parseWikiCfpHtml(html, ["databases"], 2026);
    expect(entries.length).toBe(1);
    expect(entries[0].year).toBe(2026);
    const cand = makeCandidate({
      key: entries[0].key,
      title: entries[0].title,
      full_name: entries[0].full_name,
      link: entries[0].link,
      categories: entries[0].categories,
      tags: ["niche", "wikicfp"],
      source_type: "conference",
      evidence_url: "https://www.wikicfp.com",
      date_text: entries[0].date_text,
      place: entries[0].place,
      year: entries[0].year,
    });
    const dict = toYamlDict(cand);
    const edition = (dict.editions as Array<Record<string, unknown>>)[0];
    // 開催年 2026 が締切年 2025 に上書きされず、キーの重複年も除去されて dasfaa26 になる
    expect(edition.year).toBe(2026);
    expect(edition.id).toBe("dasfaa26");
    // 締切日そのものは date_text として保持される
    expect(edition.date_text).toBe("Oct 27, 2025 (Oct 20, 2025)");
  });

  it("toYamlDict は year がない候補で date_text から年を導出する (従来動作)", () => {
    const cand = makeCandidate({
      key: "tconf",
      title: "Test Conf",
      full_name: "Test Conference",
      link: "https://example.org",
      categories: ["systems"],
      date_text: "May 10, 2027",
    });
    const dict = toYamlDict(cand);
    const edition = (dict.editions as Array<Record<string, unknown>>)[0];
    expect(edition.year).toBe(2027);
    expect(edition.id).toBe("tconf27");
  });
});

describe("makeCandidate", () => {
  it("repairs clipped years in title and full_name", () => {
    const candidate = makeCandidate({
      key: "slice-2026",
      title: "SLICE-2026",
      full_name:
        "The 8th International Workshop on Smart Living with IoT, Cloud, and Edge Computing 20",
      link: "https://easychair.org/cfp/slice2026",
      categories: [],
      year: 2026,
    });
    expect(candidate.full_name).toBe(
      "The 8th International Workshop on Smart Living with IoT, Cloud, and Edge Computing 2026",
    );
  });
});

describe("extractDeadlinesFromText (date formats)", () => {
  it("extracts ISO and slash dates in order", () => {
    const text = "Submission deadline: 2026-05-15. Notification: 2026/07/01.";
    const dls = extractDeadlinesFromText(text);
    expect(dls.length).toBe(2);
    expect(dls[0]).toEqual({
      kind: "paper",
      label: "Submission Deadline",
      date: "2026-05-15 23:59:00",
      tz: "AoE",
    });
    expect(dls[1]).toEqual({
      kind: "notification",
      label: "Notification Date",
      date: "2026-07-01 23:59:00",
      tz: "AoE",
    });
  });

  it("extracts English month dates and Day Month Year forms", () => {
    const text = "Paper deadline: May 15, 2026. Notification date: 1st of July 2026.";
    const dls = extractDeadlinesFromText(text);
    expect(dls.length).toBe(2);
    expect(dls[0].date).toBe("2026-05-15 23:59:00");
    expect(dls[1].date).toBe("2026-07-01 23:59:00");
  });

  it("extracts European numeric and Japanese format dates", () => {
    const text = "締切: 2026年5月15日 (再延長: 31.05.2026)";
    const dls = extractDeadlinesFromText(text);
    expect(dls.length).toBe(2);
    expect(dls[0].date).toBe("2026-05-15 23:59:00");
    expect(dls[1].date).toBe("2026-05-31 23:59:00");
  });

  it("returns empty array for text with no valid calendar dates", () => {
    expect(extractDeadlinesFromText("")).toEqual([]);
    expect(extractDeadlinesFromText("Deadline: TBA")).toEqual([]);
    expect(extractDeadlinesFromText("2026-02-30")).toEqual([]);
  });
});

describe("parseDeadlineText (table-driven)", () => {
  it.each([
    ["15-May-2026", 2026, 5, 15],
    ["15/May/2026", 2026, 5, 15],
    ["May-15-2026", 2026, 5, 15],
    ["August 15th, 2026", 2026, 8, 15],
    ["15th August, 2026", 2026, 8, 15],
    ["aug 15, 2026", 2026, 8, 15],
    ["AUG 15, 2026", 2026, 8, 15],
    ["Submission deadline: 2026/08/20 (AoE)", 2026, 8, 20],
    ["2026.05.15", 2026, 5, 15],
    ["2026-05-15", 2026, 5, 15],
    ["2026年5月15日", 2026, 5, 15],
    ["2027-06-01T23:59:59Z", 2027, 6, 1],
    ["2027-06-01T23:59:59Z (AoE)", 2027, 6, 1],
    ["2027-06-01T23:59:59+09:00 (JST)", 2027, 6, 1],
  ])("parses %j -> %d-%02d-%02d", (text, y, m, d) => {
    const res = parseDeadlineText(text);
    expect(res).not.toBeNull();
    expect(res?.toISOString().slice(0, 10)).toBe(
      `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
    );
  });

  it("extracts ISO timestamps with T from text in extractDeadlinesFromText", () => {
    const deadlines = extractDeadlinesFromText(
      "The submission deadline is 2027-06-01T23:59:59Z for all papers.",
    );
    expect(deadlines).toHaveLength(1);
    expect(deadlines[0].date).toBe("2027-06-01 23:59:00");
  });

  it("returns null for unparsable or empty strings", () => {
    expect(parseDeadlineText("")).toBeNull();
    expect(parseDeadlineText("TBD")).toBeNull();
    expect(parseDeadlineText("2026-02-30")).toBeNull();
  });
});

describe("deadlineIsFuture", () => {
  it("compares against today", () => {
    const today = utcDate(2026, 8, 10);
    expect(deadlineIsFuture("Aug 14, 2026", today)).toBe(true);
    expect(deadlineIsFuture("aug 14, 2026", today)).toBe(true);
    expect(deadlineIsFuture("15-Sep-2026", today)).toBe(true);
    expect(deadlineIsFuture("August 15th, 2026", today)).toBe(true);
    expect(deadlineIsFuture("Submission deadline: 2026/08/20 (AoE)", today)).toBe(true);
    expect(deadlineIsFuture("Aug 9, 2026", today)).toBe(false);
    expect(deadlineIsFuture("Dec 1, 2026 (Nov 15, 2026)", today)).toBe(true);
    expect(deadlineIsFuture("Feb 1, 2026", today)).toBe(false);
    expect(deadlineIsFuture("TBA", today)).toBe(false); // 形式不明は候補にしない
    expect(deadlineIsFuture("Mar 15, 2027", today)).toBe(true);
  });

  it("keeps the same UTC calendar day after noon (#832)", () => {
    const afternoon = new Date(Date.UTC(2026, 7, 10, 15, 0, 0));
    expect(deadlineIsFuture("Aug 10, 2026", afternoon)).toBe(true);
    expect(deadlineIsFuture("2026-08-10", afternoon)).toBe(true);
    expect(deadlineIsFuture("Aug 9, 2026", afternoon)).toBe(false);
    expect(deadlineIsFuture("2026-08-10T14:59:59Z", afternoon)).toBe(false);
    expect(deadlineIsFuture("2026-08-10T15:00:00Z", afternoon)).toBe(true);
    expect(deadlineIsFuture("2026-08-11T00:00:00+09:00", afternoon)).toBe(true);
  });

  it("treats impossible calendar dates as not future", () => {
    const today = utcDate(2026, 8, 10);
    expect(deadlineIsFuture("2026-02-30", today)).toBe(false);
    expect(deadlineIsFuture("2026年2月30日", today)).toBe(false);
    expect(deadlineIsFuture("30 February 2026", today)).toBe(false);
    expect(deadlineIsFuture("Feb 30, 2026", today)).toBe(false);
    expect(deadlineIsFuture("April 31, 2026", today)).toBe(false);
    expect(deadlineIsFuture("Feb 29, 2025", today)).toBe(false);
  });
});

describe("discover and review boundary handling", () => {
  it("toYamlDict and formatDiscoveredYaml handle null/undefined arguments safely", () => {
    expect(toYamlDict(null)).toEqual({});
    expect(toYamlDict(undefined)).toEqual({});
    expect(formatDiscoveredYaml(null)).toContain("conferences: []");
    expect(formatDiscoveredYaml(undefined)).toContain("conferences: []");
  });

  it("all discover HTML parsers handle null/undefined inputs defensively", () => {
    expect(parseWikiCfpHtml(null, null, 2026)).toEqual([]);
    expect(parseWikiCfpHtml(undefined, undefined, 2026)).toEqual([]);
    expect(parseDbworldHtml(null)).toEqual([]);
    expect(parseDbworldHtml(undefined)).toEqual([]);
    expect(cleanDbworldTitle(null)).toEqual(["", "conference"]);
    expect(cleanDbworldTitle(undefined)).toEqual(["", "conference"]);
    expect(parseEasyChairCfpHtml(null)).toEqual([]);
    expect(parseEasyChairCfpHtml(undefined)).toEqual([]);
    expect(inDomain(null)).toBe(false);
    expect(inDomain(undefined)).toBe(false);
    expect(easyChairEntriesFromRows(null, 2026)).toEqual([]);
    expect(easyChairEntriesFromRows(undefined, 2026)).toEqual([]);
    expect(parseComsocCfpHtml(null, "Test", "https://example.com")).toEqual([]);
    expect(parseIeiceCfpHtml(null, "https://example.com")).toEqual([]);
    expect(parseIpsjCfpHtml(null, "https://example.com")).toEqual([]);
  });

  it("loadTrackedTitles and runReviewCandidates accept custom root and resolve relative paths (#316)", () => {
    const trackedDefault = loadTrackedTitles(REPO_ROOT);
    expect(trackedDefault.size).toBeGreaterThan(0);
    expect(trackedDefault.has("sigcomm") || trackedDefault.has("isc hpc")).toBe(true);

    // Empty custom root returns empty set gracefully without throwing
    const trackedEmpty = loadTrackedTitles("/tmp/nonexistent-root-dir-999");
    expect(trackedEmpty.size).toBe(0);

    // runReviewCandidates with relative path against custom root
    expect(() => {
      runReviewCandidates(
        "data/discovered_candidates.yaml",
        10,
        new Date("2026-08-09T00:00:00Z"),
        REPO_ROOT,
      );
    }).not.toThrow();
  });

  it("parseIpsjCfpHtml resolves root-relative and document-relative links without duplicate path segments (#318)", () => {
    const html = `
      <div>
        <a href="/journal/cfp/ipsj-27-p.html">論文誌「量子情報処理」特集 投稿締切：2026年10月15日</a>
        <a href="cfp/ipsj-28-p.html">論文誌「システムソフトウェア」特集 投稿締切：2026年11月20日</a>
      </div>
    `;
    const res = parseIpsjCfpHtml(html, "https://www.ipsj.or.jp/journal/index.html");
    expect(res).toHaveLength(2);
    expect(res[0].link).toBe("https://www.ipsj.or.jp/journal/cfp/ipsj-27-p.html");
    expect(res[1].link).toBe("https://www.ipsj.or.jp/journal/cfp/ipsj-28-p.html");
  });

  it("isAlreadyTracked, classifyCategory, and deadlineIsFuture handle null/undefined safely (#344)", () => {
    const disc = new NicheDiscoverer(REPO_ROOT);
    expect(disc.isAlreadyTracked(null)).toBe(false);
    expect(disc.isAlreadyTracked(undefined)).toBe(false);
    expect(disc.isAlreadyTracked("")).toBe(false);

    expect(disc.classifyCategory(null)).toEqual(["unknown"]);
    expect(disc.classifyCategory(undefined)).toEqual(["unknown"]);
    expect(disc.classifyCategory("")).toEqual(["unknown"]);

    expect(deadlineIsFuture(null, null)).toBe(false);
    expect(deadlineIsFuture(undefined, null)).toBe(false);
    expect(deadlineIsFuture("2099-12-31", null)).toBe(true);
    expect(deadlineIsFuture("1990-01-01", null)).toBe(false);
  });

  it("runReviewCandidates handles null/undefined today (#350)", () => {
    // today = null / undefined falls back to new Date() safely
    expect(() => {
      runReviewCandidates("data/discovered_candidates.yaml", 10, null, REPO_ROOT);
    }).not.toThrow();

    expect(() => {
      runReviewCandidates("data/discovered_candidates.yaml", 10, undefined, REPO_ROOT);
    }).not.toThrow();
  });

  describe("fixes for discover and review-candidates defects (#742)", () => {
    it("toYamlDict strips year suffixes and pads two-digit edition IDs", () => {
      expect(
        toYamlDict({
          key: "dasfaa-2026",
          title: "DASFAA 2026",
          full_name: "Database Systems for Advanced Applications",
          link: "https://dasfaa2026.org",
          categories: ["db"],
          tags: ["niche"],
          source_type: "conference",
          evidence_url: "",
          status: "discovered",
          discovered_at: "",
          date_text: "2026-05-15",
          place: "Tokyo",
          year: 2026,
          deadlines: [],
        }),
      ).toMatchObject({
        editions: [
          expect.objectContaining({
            id: "dasfaa26",
            year: 2026,
          }),
        ],
      });

      expect(
        toYamlDict({
          key: "dasfaa2026",
          title: "DASFAA 2026",
          full_name: "Database Systems",
          link: "https://dasfaa.org",
          categories: ["db"],
          tags: [],
          source_type: "conference",
          evidence_url: "",
          status: "discovered",
          discovered_at: "",
          date_text: "2026-05-15",
          place: "",
          year: 2026,
          deadlines: [],
        }),
      ).toMatchObject({
        editions: [
          expect.objectContaining({
            id: "dasfaa26",
          }),
        ],
      });

      expect(
        toYamlDict({
          key: "whpc",
          title: "WHPC",
          full_name: "Women in HPC",
          link: "https://whpc.org",
          categories: ["hpc"],
          tags: [],
          source_type: "workshop",
          evidence_url: "",
          status: "discovered",
          discovered_at: "",
          date_text: "2008-11-15",
          place: "Austin",
          year: 2008,
          deadlines: [],
        }),
      ).toMatchObject({
        editions: [
          expect.objectContaining({
            id: "whpc08",
            year: 2008,
          }),
        ],
      });
    });

    it("parseDbworldHtml strips surrounding quotes from HREF attribute", () => {
      const html = `
        <TABLE>
          <TR VALIGN=TOP>
            <TD><A HREF="https://dbworld.sigmod.org/message/12345">CFP: World DB Conf 2026</A></TD>
          </TR>
          <TR VALIGN=TOP>
            <TD><A HREF='https://dbworld.sigmod.org/message/67890'>Call for Papers: Graph Data 2026</A></TD>
          </TR>
        </TABLE>
      `;
      const rows = parseDbworldHtml(html);
      expect(rows).toHaveLength(2);
      expect(rows[0].href).toBe("https://dbworld.sigmod.org/message/12345");
      expect(rows[1].href).toBe("https://dbworld.sigmod.org/message/67890");
      expect(() => new URL(rows[0].href)).not.toThrow();
      expect(() => new URL(rows[1].href)).not.toThrow();
    });

    it("parseDbworldHtml handles trailing/preceding attributes, nested tags, and lowercase rows", () => {
      const html = `
        <table>
          <tr class="odd">
            <td><A class="msg-link" HREF="https://dbworld.sigmod.org/message/111" TARGET="_blank"><b>CFP:</b> High Performance 2026</A></td>
          </tr>
          <TR VALIGN=TOP>
            <TD><a href='https://dbworld.sigmod.org/message/222' rel="noreferrer"><span>Call for Papers</span>: <i>Cloud 2026</i></a></TD>
          </TR>
          <tr valign="top">
            <td><A HREF=https://dbworld.sigmod.org/message/333>Special Issue: Big Data</A></td>
          </tr>
        </table>
      `;
      const rows = parseDbworldHtml(html);
      expect(rows).toHaveLength(3);
      expect(rows[0].href).toBe("https://dbworld.sigmod.org/message/111");
      expect(rows[0].subject).toBe("CFP: High Performance 2026");
      expect(rows[1].href).toBe("https://dbworld.sigmod.org/message/222");
      expect(rows[1].subject).toBe("Call for Papers: Cloud 2026");
      expect(rows[2].href).toBe("https://dbworld.sigmod.org/message/333");
      expect(rows[2].subject).toBe("Special Issue: Big Data");
    });

    it("parseWikiCfpHtml and parseEasyChairCfpHtml handle attributes and nested tags", () => {
      const wikiHtml = `
        <table>
          <tr>
            <td><input type="checkbox"/></td>
            <td><a class="event-title" href='/cfp/servlet/event.showcfp?eventid=9999'><b>ICDCS 2027</b></a></td>
            <td>International Conference on Distributed Computing Systems</td>
          </tr>
          <tr>
            <td>June 1-4, 2027</td>
            <td>Tokyo, Japan</td>
            <td>Jan 15, 2027</td>
          </tr>
        </table>
      `;
      const wikiEntries = parseWikiCfpHtml(wikiHtml, ["distributed"], 2026);
      expect(wikiEntries).toHaveLength(1);
      expect(wikiEntries[0].title).toBe("ICDCS 2027");
      expect(wikiEntries[0].link).toBe(
        "https://www.wikicfp.com/cfp/servlet/event.showcfp?eventid=9999",
      );
      expect(wikiEntries[0].date_text).toBe("Jan 15, 2027");

      const easyHtml = `
        <tbody>
          <tr>
            <td><a class="track" href='/cfp/conf2027'><b>CONF 2027</b></a></td>
            <td>Full Name 2027</td>
            <td>Osaka</td>
            <td>2027-08-01</td>
            <td>2027-08-05</td>
            <td><span class="tag">systems</span></td>
          </tr>
        </tbody>
      `;
      const easyRows = parseEasyChairCfpHtml(easyHtml);
      expect(easyRows).toHaveLength(1);
      expect(easyRows[0].title).toBe("CONF 2027");
      expect(easyRows[0].url).toBe("https://easychair.org/cfp/conf2027");
      expect(easyRows[0].topics).toEqual(["systems"]);
    });

    it("normTitle normalizes ordinals mid-string across editions", () => {
      expect(normTitle("The 15th International Conference on Networks")).toBe(
        "international conference on networks",
      );
      expect(normTitle("IEEE 15th International Conference on Networks")).toBe(
        "ieee international conference on networks",
      );
      expect(normTitle("IEEE 16th International Conference on Networks")).toBe(
        "ieee international conference on networks",
      );
      expect(normTitle("ACM 3rd Workshop on Systems")).toBe("acm workshop on systems");
    });

    it("reviewDeadlineText prioritizes submission deadlines over conference event dates", () => {
      const candidate = {
        key: "testconf",
        date_text: "October 10-14, 2026",
        editions: [
          {
            date_text: "October 10-14, 2026",
            deadlines: [{ date: "2026-05-15 23:59:00" }],
          },
        ],
      };
      expect(reviewDeadlineText(candidate)).toBe("2026-05-15 23:59:00");
    });

    it("parseDeadlineText and extractDeadlinesFromText parse unambiguous US numeric dates (MM/DD/YYYY)", () => {
      expect(parseDeadlineText("05/20/2026")?.toISOString().slice(0, 10)).toBe("2026-05-20");
      expect(parseDeadlineText("12/31/2026")?.toISOString().slice(0, 10)).toBe("2026-12-31");
      expect(parseDeadlineText("20/05/2026")?.toISOString().slice(0, 10)).toBe("2026-05-20");

      const dls = extractDeadlinesFromText("Paper submission deadline is 05/20/2026.");
      expect(dls).toHaveLength(1);
      expect(dls[0].date).toBe("2026-05-20 23:59:00");
    });

    it("mergeCandidateRegistry transitions candidates to stale on active discovery and preserves on empty", () => {
      const now = "2026-09-01T00:00:00.000Z";
      const oldDate = "2026-01-01T00:00:00.000Z"; // > 90 days ago
      const existing = parseCandidateRegistry({
        schema: 2,
        candidates: [
          {
            key: "old-cand",
            title: "Old Candidate",
            link: "https://example.com/old",
            status: "discovered",
            first_seen_at: oldDate,
            last_seen_at: oldDate,
          },
        ],
      });

      // Empty discovery preserves existing candidates unchanged
      expect(mergeCandidateRegistry(existing, [], now).candidates[0].status).toBe("discovered");

      // Active discovery marks unseen old candidates as stale
      const updated = mergeCandidateRegistry(
        existing,
        [
          makeCandidate({
            key: "new-cand",
            title: "New Candidate",
            full_name: "New Candidate",
            link: "https://example.com/new",
            categories: ["systems"],
            discovered_at: now,
          }),
        ],
        now,
      );
      expect(updated.candidates.find((c) => c.key === "old-cand")?.status).toBe("stale");
      expect(updated.candidates.find((c) => c.key === "new-cand")?.status).toBe("discovered");
    });

    it("refuses a structurally corrupt candidate registry instead of erasing review decisions", () => {
      // discover は読み込み結果へ今回分をマージして同じファイルへ書き戻す。
      // 読めない部分を空・欠落として扱うと accepted/rejected とメモが上書きで
      // 消える（2026-12-11 実証）ので、書き戻しの前に中断する。
      const reviewed = {
        key: "keep",
        title: "Keep Workshop",
        full_name: "Keep Workshop",
        link: "https://example.test/keep",
        categories: ["systems"],
        status: "accepted",
        review_notes: "official CFP verified",
        discovered_at: "2026-01-01T00:00:00.000Z",
      };
      expect(() => parseCandidateRegistry({ schema: 2, candidates: { keep: reviewed } })).toThrow(
        "candidates must be an array",
      );
      expect(() => parseCandidateRegistry({ schema: 2, candidate: [reviewed] })).toThrow(
        "candidates must be an array",
      );
      expect(() =>
        parseCandidateRegistry({
          schema: 2,
          candidates: [{ ...reviewed, title: undefined, full_name: undefined }],
        }),
      ).toThrow("candidates[0] must be a mapping with key and title");
      expect(() => parseCandidateRegistry({ schema: 2, candidates: [reviewed, "oops"] })).toThrow(
        "candidates[1] must be a mapping with key and title",
      );
      expect(() =>
        parseCandidateRegistry({
          schema: 2,
          candidates: [
            { ...reviewed, id: "candidate-x" },
            { ...reviewed, id: "candidate-x", key: "other", title: "Other Workshop" },
          ],
        }),
      ).toThrow("duplicate candidate id candidate-x");
      expect(() =>
        parseCandidateRegistry({ schema: 2, candidates: [{ ...reviewed, status: "acceppted" }] }),
      ).toThrow("unknown status acceppted");
      expect(() => parseCandidateRegistry({ schema: 3, candidates: [reviewed] })).toThrow(
        "schema 3 is not supported",
      );
      // 欠落ファイル（loadYamlFile の {}）と旧 conferences 形式は従来どおり。
      expect(parseCandidateRegistry({}).candidates).toEqual([]);
      expect(parseCandidateRegistry({ conferences: [reviewed] }).candidates[0]?.status).toBe(
        "accepted",
      );
      expect(
        parseCandidateRegistry({ schema: 2, candidates: [reviewed] }).candidates[0],
      ).toMatchObject({
        key: "keep",
        status: "accepted",
        review_notes: "official CFP verified",
      });
    });

    it("refuses type-broken list fields in a registry row instead of emptying them", () => {
      // 構造が正しくても行の中の配列フィールドが型外だと、空・欠落へ化けて
      // 書き戻しでその候補の締切・証拠・分類だけが消えていた（2026-12-11 実証:
      // deadlines が mapping の行は締切 0 件で書き戻され、日付文字列の要素も
      // 黙って落ちた）。中身の在る型外は行とフィールドを名指しして中断する。
      const reviewed = {
        key: "keep",
        title: "Keep Workshop",
        full_name: "Keep Workshop",
        link: "https://example.test/keep",
        categories: ["systems"],
        status: "accepted",
        discovered_at: "2026-01-01T00:00:00.000Z",
      };
      const deadline = { kind: "paper", date: "2027-05-15 23:59:00", tz: "AoE" };
      const evidence = {
        source: "manual-check",
        source_url: "https://example.test/cfp",
        observed_at: "2026-01-01T00:00:00.000Z",
      };
      const corrupt: Array<[Record<string, unknown>, string]> = [
        [{ deadlines: deadline }, "candidates[0].deadlines must be an array"],
        [{ deadlines: [deadline, "2027-06-01"] }, "candidates[0].deadlines[1] must be a mapping"],
        // 配列要素は typeof "object" なので、素の filter では mapping として素通りした。
        [{ deadlines: [[deadline]] }, "candidates[0].deadlines[0] must be a mapping"],
        [
          { editions: { year: 2027, date_text: "Sep 1, 2027", deadlines: [deadline] } },
          "candidates[0].editions must be an array",
        ],
        [{ editions: ["oops", { year: 2027 }] }, "candidates[0].editions[0] must be a mapping"],
        [
          { editions: [{ year: 2027, deadlines: deadline }] },
          "candidates[0].editions[0].deadlines must be an array",
        ],
        [{ evidence }, "candidates[0].evidence must be an array"],
        [{ evidence: [evidence, null] }, "candidates[0].evidence[1] must be a mapping"],
        [{ categories: "systems" }, "candidates[0].categories must be an array"],
        [{ categories: ["systems", 42] }, "candidates[0].categories[1] must be a string"],
        [{ tags: "niche" }, "candidates[0].tags must be an array"],
        [{ tags: ["niche", null] }, "candidates[0].tags[1] must be a string"],
      ];
      for (const [patch, message] of corrupt) {
        expect(() =>
          parseCandidateRegistry({ schema: 2, candidates: [{ ...reviewed, ...patch }] }),
        ).toThrow(message);
      }
      // 欠落と null（YAML の `tags:`）は中身が無いので従来どおり空で受ける。
      expect(
        parseCandidateRegistry({
          schema: 2,
          candidates: [{ ...reviewed, editions: null, evidence: null, tags: null }],
        }).candidates[0],
      ).toMatchObject({ deadlines: [], tags: [] });
      // 正しい形は行側・edition フォールバックともそのまま残る。
      expect(
        parseCandidateRegistry({ schema: 2, candidates: [{ ...reviewed, deadlines: [deadline] }] })
          .candidates[0]?.deadlines,
      ).toEqual([deadline]);
      expect(
        parseCandidateRegistry({
          schema: 2,
          candidates: [{ ...reviewed, editions: [{ year: 2027, deadlines: [deadline] }] }],
        }).candidates[0]?.deadlines,
      ).toEqual([deadline]);
    });

    it("refuses type-broken scalars in a registry row instead of dropping or mangling them", () => {
      // 配列フィールドの次に残っていた同型（2026-12-12 実証）: review_notes の
      // 数値は脱落、id の数値は fingerprint を再生成して archive との連続性が
      // 切れ、link / evidence.source_url の mapping は "[object Object]" で
      // 書き戻され、editions の 2 件目と読めない target_year は黙って消えた。
      const reviewed = {
        key: "keep",
        title: "Keep Workshop 2027",
        full_name: "Keep Workshop",
        link: "https://example.test/keep",
        categories: ["systems"],
        status: "accepted",
        id: "candidate-keep",
        review_notes: "official CFP verified",
        discovered_at: "2026-01-01T00:00:00.000Z",
      };
      const edition = { year: 2027, date_text: "Sep 1, 2027", place: "Kyoto", deadlines: [] };
      const corrupt: Array<[Record<string, unknown>, string]> = [
        [{ review_notes: 2027 }, "candidates[0].review_notes must be a string"],
        [{ id: 12345 }, "candidates[0].id must be a string"],
        [{ link: { url: "https://example.test/keep" } }, "candidates[0].link must be a string"],
        [{ key: 2027 }, "candidates[0].key must be a string"],
        [{ source_item_id: 12345 }, "candidates[0].source_item_id must be a string"],
        [{ discovered_at: 20260101 }, "candidates[0].discovered_at must be a string"],
        [{ target_year: "2027年" }, "candidates[0].target_year must be a year"],
        [
          { editions: [edition, { ...edition, year: 2028 }] },
          "candidates[0].editions must contain at most one edition",
        ],
        [
          { editions: [{ ...edition, place: ["Kyoto"] }] },
          "candidates[0].editions[0].place must be a string",
        ],
        [
          { evidence: [{ source: "manual-check", source_url: { u: "https://example.test" } }] },
          "candidates[0].evidence[0].source_url must be a string",
        ],
      ];
      for (const [patch, message] of corrupt) {
        expect(() =>
          parseCandidateRegistry({ schema: 2, candidates: [{ ...reviewed, ...patch }] }),
        ).toThrow(message);
      }
      // 欠落と null は「無い」のまま。target_year が null なら edition の年、
      // 文字列の年も従来どおり読める。
      expect(
        parseCandidateRegistry({
          schema: 2,
          candidates: [{ ...reviewed, review_notes: null, target_year: null, editions: [edition] }],
        }).candidates[0],
      ).toMatchObject({ id: "candidate-keep", year: 2027, place: "Kyoto" });
      expect(
        parseCandidateRegistry({ schema: 2, candidates: [{ ...reviewed, target_year: "2027" }] })
          .candidates[0]?.year,
      ).toBe(2027);
      // 行側が在る場合の影の edition 側は deadlines と同じく検査しない
      // （書き戻しでも行側だけが残る）。
      expect(
        parseCandidateRegistry({
          schema: 2,
          candidates: [
            {
              ...reviewed,
              date_text: "Sep 1, 2027",
              place: "Kyoto",
              deadlines: [],
              editions: [{ ...edition, link: { url: "https://example.test/shadow" } }],
            },
          ],
        }).candidates[0]?.link,
      ).toBe("https://example.test/keep");
    });

    it("refuses a corrupt candidate archive instead of restamping last_reviewed", () => {
      // 前回 archive が読めない物を「前回なし」に化かすと、判定の変わっていない
      // レコードまで今回時刻へ再スタンプされ、破損ファイルごと上書きされて
      // 元の時刻が残らない（2026-12-11 実証）。cmdDiscover はこれを書き戻しの
      // 全部より前に読むので、ここで投げればレジストリも含め何も書かれない。
      const dir = tempWork("kamiyobi-archive-");
      const path = join(dir, "archive.json");
      expect(loadCandidateArchive(path)).toBeUndefined();
      const rejected = parseCandidateRegistry({
        schema: 2,
        candidates: [
          {
            key: "keep",
            title: "Keep Workshop",
            full_name: "Keep Workshop",
            link: "https://example.test/keep",
            categories: ["systems"],
            status: "rejected",
            discovered_at: "2026-01-01T00:00:00.000Z",
          },
        ],
      }).candidates;
      const first = splitCandidateLifecycle(rejected, new Date("2026-01-01T00:00:00Z"));
      writeFileSync(path, formatCandidateArchive(first.archive));
      expect(
        splitCandidateLifecycle(
          rejected,
          new Date("2026-12-11T00:00:00Z"),
          new Set(),
          loadCandidateArchive(path),
        ).archive[0]?.last_reviewed,
      ).toBe("2026-01-01T00:00:00.000Z");
      writeFileSync(path, formatCandidateArchive(first.archive).slice(0, -20));
      expect(() => loadCandidateArchive(path)).toThrow(`cannot parse ${path}`);
      for (const broken of [
        { schema: 1, records: { keep: first.archive[0] } },
        { schema: 1 },
        first.archive,
      ]) {
        writeFileSync(path, JSON.stringify(broken));
        expect(() => loadCandidateArchive(path)).toThrow("records must be an array");
      }
    });

    it("parseIeiceCfpHtml generates valid key for pure Japanese titles and is parseable", () => {
      const html = `
        <table>
          <tr><th>Journal</th><th>Deadline</th><th>Section</th></tr>
          <tr>
            <td>情報・システムソサイエティ誌</td>
            <td>2026-09-01</td>
            <td>超高速情報処理・超並列計算</td>
          </tr>
        </table>
      `;
      const rows = parseIeiceCfpHtml(html, "https://www.ieice.org/journals.php");
      expect(rows).toHaveLength(1);
      expect(rows[0].key).toMatch(/^ieice-20260901-[a-f0-9]{6}$/);
      expect(rows[0].title).toBe(
        "超高速情報処理・超並列計算（情報・システムソサイエティ誌 特集号）",
      );

      // Verify that candidateFromRecord succeeds and does not drop the candidate
      const reg = parseCandidateRegistry({
        schema: 2,
        candidates: rows,
      });
      expect(reg.candidates).toHaveLength(1);
      expect(reg.candidates[0].key).toBe(rows[0].key);
    });
  });

  describe("fixes for discover and review-candidates defects (#754)", () => {
    it("toYamlDict derives year from deadlines when date_text and year are missing", () => {
      const candidate = makeCandidate({
        key: "comsoc-tccn-cfp",
        title: "Deep Learning for Cognitive Radio",
        full_name: "IEEE TCCN Special Issue on Deep Learning for Cognitive Radio",
        link: "https://www.comsoc.org/cfp",
        categories: ["networking"],
        deadlines: [
          {
            kind: "paper",
            label: "Submission Deadline",
            date: "2027-05-15 23:59:00",
            tz: "AoE",
          },
        ],
      });
      // date_text is empty, year is undefined
      expect(candidate.date_text).toBe("");
      expect(candidate.year).toBeUndefined();

      const yamlDict = toYamlDict(candidate);
      const editions = yamlDict.editions as Array<Record<string, unknown>>;
      expect(editions).toHaveLength(1);
      expect(editions[0].year).toBe(2027);
      expect(editions[0].id).toBe("comsoc-tccn-cfp27");
      expect(editions[0].deadlines).toHaveLength(1);
    });

    it("toYamlDict derives year from deadlines when deadlines only contain at_utc", () => {
      const candidate = makeCandidate({
        key: "at-utc-conf",
        title: "Conference with at_utc",
        full_name: "Conference with at_utc",
        link: "https://example.org/cfp",
        categories: ["systems"],
        deadlines: [
          {
            kind: "paper",
            label: "Submission",
            at_utc: "2028-04-15T23:59:00Z",
          },
        ],
      });
      const yamlDict = toYamlDict(candidate);
      const editions = yamlDict.editions as Array<Record<string, unknown>>;
      expect(editions).toHaveLength(1);
      expect(editions[0].year).toBe(2028);
      expect(editions[0].id).toBe("at-utc-conf28");
    });

    it("normTitle removes Japanese ordinals 第\\d+回", () => {
      expect(normTitle("第35回 回路とシステムワークショップ")).toBe("回路とシステムワークショップ");
      expect(normTitle("第36回回路とシステムワークショップ")).toBe("回路とシステムワークショップ");
      expect(normTitle("第 10 回 プログラミングおよびプログラミング言語ワークショップ")).toBe(
        "プログラミングおよびプログラミング言語ワークショップ",
      );
    });

    it("loadTrackedTitles indexes acronym and legacy_keys", () => {
      const dir = tempWork("tracked-test-");
      try {
        mkdirSync(join(dir, "data"), { recursive: true });
        writeFileSync(
          join(dir, "data", "snapshot.json"),
          JSON.stringify({
            conferences: [
              {
                key: "sigcomm-conf",
                title: "ACM SIGCOMM",
                full_name: "ACM Special Interest Group on Data Communication",
                acronym: "SIGCOMM",
                legacy_keys: ["sigcomm-old", "acm-sigcomm"],
              },
            ],
          }),
        );

        const tracked = loadTrackedTitles(dir);
        expect(tracked.has(normTitle("SIGCOMM"))).toBe(true);
        expect(tracked.has(normTitle("sigcomm-old"))).toBe(true);
        expect(tracked.has(normTitle("acm-sigcomm"))).toBe(true);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("cleanDbworldTitle handles fullwidth brackets and trailing deadline annotations", () => {
      expect(cleanDbworldTitle("【CFP】 IEEE BigData 2026")[0]).toBe("IEEE BigData 2026");
      expect(cleanDbworldTitle("【締切延長】 AI4DEMONS 2026@CIKM2026")[0]).toBe(
        "AI4DEMONS 2026@CIKM2026",
      );
      expect(
        cleanDbworldTitle(
          "[Reminder] ACM TWEB Special Issue on the Agentic Web (Deadline: Sept. 30, 2026)",
        )[0],
      ).toBe("ACM TWEB Special Issue on the Agentic Web");
      expect(cleanDbworldTitle("SIMBig 2026 - Submission Deadline: July 15")[0]).toBe(
        "SIMBig 2026",
      );
    });

    it("parseIpsjCfpHtml handles single-quoted href and URLs with query parameters", () => {
      const html = `
        <ul>
          <li>
            <a href='/journal/index.php?issue=27-p'>
              論文誌「コンピュータアーキテクチャ」特集
              投稿締切: 2026年10月15日
            </a>
          </li>
        </ul>
      `;
      const rows = parseIpsjCfpHtml(html, "https://www.ipsj.or.jp/journal/index.html");
      expect(rows).toHaveLength(1);
      expect(rows[0].key).toMatch(/^ipsj-[a-f0-9]{6}$/);
      expect(rows[0].title).toBe("コンピュータアーキテクチャ（IPSJ 論文誌 特集号）");
      expect(rows[0].date_text).toBe("2026-10-15");
      expect(rows[0].link).toBe("https://www.ipsj.or.jp/journal/index.php?issue=27-p");
    });
  });

  describe("fixes for discover evidence URL defects (#760)", () => {
    it("keeps camelCase sourceUrl when loading candidate evidence", () => {
      const registry = parseCandidateRegistry({
        schema: 2,
        candidates: [
          {
            key: "demo",
            title: "Demo Workshop",
            full_name: "Demo Workshop",
            link: "https://demo.example/",
            categories: ["systems"],
            evidence: [
              {
                source: "openreview",
                sourceUrl: "https://openreview.net/forum?id=abc",
                observed_at: "2026-09-01T00:00:00.000Z",
              },
            ],
          },
        ],
      });
      expect(registry.candidates[0]?.evidence).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            source: "openreview",
            source_url: "https://openreview.net/forum?id=abc",
          }),
        ]),
      );
    });
  });
});

describe("discover lifecycle and year parsing (#762)", () => {
  it("keeps a candidate whose only reviewable deadline is deadlines[].utc", () => {
    const candidate = makeCandidate({
      key: "utc-only",
      title: "UTC Only Workshop",
      full_name: "UTC Only Workshop",
      link: "https://official.example/cfp",
      categories: ["systems"],
      date_text: "Tokyo, Japan",
      deadlines: [{ kind: "paper", utc: "2027-06-01T23:59:59.000Z" }],
    });
    const split = splitCandidateLifecycle([candidate], new Date("2026-09-07T15:00:00Z"));
    expect(split.active).toHaveLength(1);
    expect(split.archive).toHaveLength(0);
  });

  it("does not treat same-name editions of different years as duplicates without year fields", () => {
    const first = makeCandidate({
      key: "icml-2026b",
      title: "ICML 2026",
      full_name: "ICML 2026",
      link: "https://icml.cc/2026",
      categories: ["ai"],
      submission_deadline_text: "Jan 15, 2027",
    });
    const second = makeCandidate({
      key: "icml-2027b",
      title: "ICML 2027",
      full_name: "ICML 2027",
      link: "https://icml.cc/2027",
      categories: ["ai"],
      submission_deadline_text: "Jan 15, 2028",
    });
    const split = splitCandidateLifecycle([first, second], new Date("2026-09-07T00:00:00Z"));
    expect(split.active).toHaveLength(2);
    expect(split.archive.filter((row) => row.decision === "duplicate")).toHaveLength(0);
  });

  it("coerces string year fields when loading a candidate registry", () => {
    const registry = parseCandidateRegistry({
      schema: 2,
      candidates: [
        {
          key: "icml-2026",
          title: "ICML 2026",
          year: "2026",
          link: "https://icml.cc/2026",
          categories: ["ai"],
        },
      ],
    });
    expect(registry.candidates[0]?.year).toBe(2026);
  });

  describe("category canonicalization & lifecycle scope", () => {
    it("canonicalizes sub-domain categories to valid taxonomy categories", () => {
      expect(canonicalizeCategories(["parallel", "supercomputing"])).toEqual(["hpc"]);
      expect(canonicalizeCategories(["robotics", "deep learning"])).toEqual(["ai"]);
      expect(canonicalizeCategories(["blockchain", "compilers"])).toEqual(["systems"]);
      expect(canonicalizeCategories(["cybersecurity", "cryptography"])).toEqual(["security"]);
      expect(canonicalizeCategories(["networks", "wireless"])).toEqual(["networking"]);
      expect(canonicalizeCategories(["databases", "big data"])).toEqual(["db"]);
      expect(canonicalizeCategories(["algorithms", "optimization"])).toEqual(["theory"]);
      expect(canonicalizeCategories(["custom-unknown"])).toEqual(["custom-unknown"]);
    });

    it("prevents valid niche candidates with subcategories from being archived as out-of-scope", () => {
      const now = new Date("2026-09-08T15:00:00Z");
      const candidate = makeCandidate({
        key: "niche-parallel-workshop",
        title: "International Workshop on Parallel Algorithms 2027",
        full_name: "International Workshop on Parallel Algorithms",
        link: "https://example.org/parallel",
        categories: canonicalizeCategories(["parallel"]),
        date_text: "2027-04-15",
      });
      const split = splitCandidateLifecycle([candidate], now);
      expect(split.active).toHaveLength(1);
      expect(split.archive).toHaveLength(0);
    });

    it("infers domain category from title if candidate categories are empty or unknown", () => {
      const registry = parseCandidateRegistry({
        schema: 2,
        candidates: [
          {
            key: "hpc-cluster-conf",
            title: "International Conference on Supercomputing and Heterogeneous Computing 2027",
            link: "https://example.org/conf",
            categories: ["unknown"],
            date_text: "2027-05-01",
          },
        ],
      });
      expect(registry.candidates[0]?.categories).toContain("hpc");
    });
  });
});
