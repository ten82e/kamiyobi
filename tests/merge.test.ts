/**
 * merge / classify / overrides / rollforward / select: SPEC.md sections 3 and 5.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { load as loadYaml } from "js-yaml";
import { beforeAll, describe, expect, it } from "vitest";
import { retainPublishedHistory } from "../src/history.ts";
import type { MergeStats } from "../src/merge.ts";
import {
  applyAliases,
  applyOverrides,
  classify,
  dedupDeadlinesAfterRollforward,
  mergeDeadlineSlots,
  mergeSources,
  normalizeConfiguredVenueIdentities,
  rankOk,
  rollforward,
  sanitizeEditions,
  select,
} from "../src/merge.ts";
import {
  type Conference,
  conferencesFromJson,
  type Deadline,
  type Edition,
  isExactDeadline,
} from "../src/model.ts";
import { DEFAULT_PATH, parseFile } from "../src/sources/local.ts";
import { exactAt, makeConference, makeDeadline, makeEdition, REPO_ROOT } from "./helpers.ts";

const TODAY = new Date(Date.UTC(2026, 7, 9));
let CONFIG: Record<string, unknown> = {};

beforeAll(() => {
  CONFIG =
    (loadYaml(readFileSync(join(REPO_ROOT, "config.yaml"), "utf8")) as Record<string, unknown>) ??
    {};
});

/** このファイルの utc は h=23, mi=59, s=59 が既定。 */
function utc(y: number, mo: number, d: number, h = 23, mi = 59, s = 59): Date {
  return new Date(Date.UTC(y, mo - 1, d, h, mi, s));
}

function deadlinesOf(conf: Conference): Deadline[] {
  return conf.editions.flatMap((ed) => ed.deadlines);
}

function editionByYear(conf: Conference, year: number): Edition {
  const matches = conf.editions.filter((ed) => ed.year === year);
  expect(matches.length).toBeGreaterThan(0);
  return matches[0];
}

function byKey(confs: Conference[]): Record<string, Conference> {
  return Object.fromEntries(confs.map((c) => [c.key, c]));
}

const PRIORITY: Record<string, unknown> = {
  source_priority: ["local", "aideadlines", "ccfddl"],
};

describe("merge_sources", () => {
  it.each([
    ["colm", "AI/colm"],
    ["ijcai", "AI/ijcai"],
    ["interspeech", "CG/interspeech"],
    ["iros", "AI/iros"],
    ["sgp", "CG/SGP"],
    ["sigir", "DB/sigir"],
  ])("resolves the reviewed cross-source venue identity for %s", (key, ccfId) => {
    const stats: MergeStats = { merged_deadlines: 0, merged_by_key: {} };
    const source = (name: string, id: string) =>
      makeConference({
        key,
        title: key.toUpperCase(),
        sources: [name],
        identity: { sourceIds: { [name]: id } },
        editions: [],
      });
    const merged = mergeSources(
      [[source("aideadlines", key)], [source("ccfddl", ccfId)]],
      CONFIG,
      stats,
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]?.key).toBe(key);
    expect(merged[0]?.identity?.venueId).toBe(key);
    expect(merged[0]?.identity?.sourceIds).toEqual({ aideadlines: key, ccfddl: ccfId });
    expect(stats.identity_conflicts).toEqual([]);
  });

  it("unifies the organiser-linked EvoMUSART 2027 CFP with its upstream edition", () => {
    const upstream = makeConference({
      key: "evomusart",
      title: "EvoMUSART",
      sources: ["ccfddl"],
      identity: { sourceIds: { ccfddl: "AI/evomusart" } },
      editions: [
        makeEdition({
          year: 2027,
          edition_id: "evomusart27",
          identity: { sourceIds: { ccfddl: "evomusart27" } },
          link: "https://www.evostar.org/2027/evomusart/",
          place: "Mainz, Germany (hybrid)",
          event_start: utc(2027, 3, 31),
          event_end: utc(2027, 4, 2),
        }),
      ],
    });
    const local = makeConference({
      key: "evomusart-2027",
      title: "EvoMUSART",
      sources: ["local"],
      identity: { sourceIds: { local: "evomusart-2027" } },
      editions: [
        makeEdition({
          year: 2027,
          edition_id: "evomusart-202727",
          source: "local",
          identity: { sourceIds: { local: "evomusart-202727" } },
          link: "https://easychair.org/cfp/evomusart2027",
          place: "Mainz, Germany",
          event_start: utc(2027, 3, 31),
          event_end: utc(2027, 4, 2),
          deadlines: [
            {
              kind: "abstract",
              label: "Abstract registration deadline",
              precision: "date-only",
              local_date: "2026-11-01",
              comment: null,
              round: 1,
            },
          ],
        }),
      ],
    });
    const stats: MergeStats = { merged_deadlines: 0, merged_by_key: {} };
    const merged = mergeSources([[upstream], [local]], CONFIG, stats);
    expect(merged).toHaveLength(1);
    expect(merged[0].key).toBe("evomusart-2027");
    expect(merged[0].legacy_keys).toContain("evomusart");
    expect(merged[0].editions).toHaveLength(1);
    expect(merged[0].editions[0].identity?.editionId).toBe("evomusart-2027");
    expect(merged[0].editions[0].deadlines.find((dl) => dl.kind === "abstract")).toMatchObject({
      precision: "date-only",
      local_date: "2026-11-01",
    });
    expect(stats.identity_conflicts).toEqual([]);
  });

  it("preserves legacy keys", () => {
    const [conference] = mergeSources(
      [[makeConference({ key: "current", title: "Current", legacy_keys: ["legacy"] })]],
      PRIORITY,
    );
    expect(conference.legacy_keys).toEqual(["legacy"]);
  });

  it("keeps different conferences with the same abbreviation apart", () => {
    const security = makeConference({
      key: "sc",
      title: "SC",
      dblp: "conf/sc",
      link: "https://sc-conference.example/",
      sources: ["ccfddl"],
    });
    const supercomputing = makeConference({
      key: "sc",
      title: "SC",
      dblp: "conf/supercomputing",
      link: "https://supercomputing.example/",
      sources: ["local"],
    });
    const stats: MergeStats = { merged_deadlines: 0, merged_by_key: {} };
    expect(mergeSources([[security], [supercomputing]], PRIORITY, stats)).toHaveLength(2);
    expect(stats.identity_conflicts?.[0]).toMatchObject({
      scope: "venue",
      reason: "key-collision",
    });
  });

  it("derives collision keys from content independently of input order", () => {
    const first = makeConference({
      key: "shared",
      title: "First Conference",
      full_name: "First Conference on Systems",
      link: "https://first.example/",
      sources: ["first"],
    });
    const second = makeConference({
      key: "shared",
      title: "Second Conference",
      full_name: "Second Conference on Systems",
      link: "https://second.example/",
      sources: ["second"],
    });
    const forward = mergeSources([[first], [second]], PRIORITY);
    const reversed = mergeSources([[second], [first]], PRIORITY);
    expect(forward).toEqual(reversed);
    expect(forward.map((conference) => conference.key)).not.toContain("shared");
    expect(forward.every((conference) => conference.legacy_keys?.includes("shared"))).toBe(true);
    expect(forward.map((conference) => conference.key)).not.toContain("shared-unidentified");
  });

  it("uses an explicit venue id as the canonical public key", () => {
    const [conference] = mergeSources(
      [
        [
          makeConference({
            key: "legacy",
            title: "Stable Venue",
            identity: { venueId: "stable-venue" },
          }),
        ],
      ],
      PRIORITY,
    );
    expect(conference.key).toBe("stable-venue");
    expect(conference.legacy_keys).toEqual(["legacy"]);
  });

  it("retains both SEC venues under configured stable identities", () => {
    const sec = (upstreamSub: string, sourceId: string, fullName: string) =>
      makeConference({
        key: "sec",
        title: "SEC",
        full_name: fullName,
        upstream_sub: upstreamSub,
        sources: ["ccfddl"],
        identity: { sourceIds: { ccfddl: sourceId } },
        editions: [
          makeEdition({
            year: 2026,
            edition_id: `${upstreamSub.toLowerCase()}-sec26`,
            event_start: new Date(Date.UTC(2026, 9, 13)),
            event_end: new Date(Date.UTC(2026, 9, 16)),
            source: "ccfddl",
          }),
        ],
      });
    const merged = mergeSources(
      [
        [
          sec("DS", "DS/sec", "ACM/IEEE Symposium on Edge Computing"),
          sec("SC", "SC/sec", "IFIP International Information Security Conference"),
        ],
      ],
      CONFIG,
    );
    const classified = classify(merged, CONFIG);

    expect(classified.map((conference) => conference.key)).toEqual(["sec", "sec-sc"]);
    expect(byKey(classified).sec.categories).toContain("systems");
    expect(byKey(classified)["sec-sc"].categories).toContain("security");
    expect(byKey(classified)["sec-sc"].legacy_keys ?? []).not.toContain("sec");
    expect(select(classified, CONFIG).map((conference) => conference.key)).toEqual([
      "sec",
      "sec-sc",
    ]);
  });

  it("does not report explicit source identity splits as collisions", () => {
    const stats: MergeStats = { merged_deadlines: 0, merged_by_key: {} };
    const sec = (sourceId: string) =>
      makeConference({
        key: "sec",
        title: "SEC",
        sources: ["ccfddl"],
        identity: { sourceIds: { ccfddl: sourceId } },
      });
    const ccs = makeConference({
      key: "ccs",
      title: "CCS",
      dblp: "ccs",
      sources: ["ccfddl"],
      identity: { dblpKey: "ccs", sourceIds: { ccfddl: "SC/ccs" } },
    });
    const asiaCcs = makeConference({
      key: "asiaccs",
      title: "AsiaCCS",
      dblp: "ccs",
      sources: ["ccfddl"],
      identity: { dblpKey: "ccs", sourceIds: { ccfddl: "SC/asiaccs" } },
    });

    expect(mergeSources([[sec("DS/sec"), sec("SC/sec")]], CONFIG, stats)).toHaveLength(2);
    expect(mergeSources([[ccs, asiaCcs]], CONFIG, stats)).toHaveLength(2);
    expect(stats.identity_conflicts ?? []).toHaveLength(0);
  });

  it("does not use an ordinary link as identity evidence", () => {
    const local = makeConference({
      key: "workshop",
      title: "Workshop",
      link: "https://local-workshop.example/",
      sources: ["local"],
    });
    const upstream = makeConference({
      key: "workshop",
      title: "Workshop",
      link: "https://local-workshop.example/",
      sources: ["ccfddl"],
    });
    expect(mergeSources([[local], [upstream]], PRIORITY)).toHaveLength(2);
  });

  it("does not let source IDs merge different keys", () => {
    const ccf = makeConference({
      key: "acl",
      title: "ACL",
      identity: { sourceIds: { ccfddl: "AI/acl" } },
      sources: ["ccfddl"],
    });
    const other = makeConference({
      key: "conll",
      title: "CoNLL",
      identity: { sourceIds: { aideadlines: "acl" } },
      sources: ["aideadlines"],
    });
    expect(mergeSources([[ccf], [other]], PRIORITY)).toHaveLength(2);
  });

  it("keeps equal source ID values from different sources scoped", () => {
    const ccf = makeConference({
      key: "acl",
      title: "ACL",
      identity: { sourceIds: { ccfddl: "acl" } },
      sources: ["ccfddl"],
    });
    const ai = makeConference({
      key: "acl",
      title: "ACL",
      identity: { sourceIds: { aideadlines: "acl" } },
      sources: ["aideadlines"],
    });
    expect(mergeSources([[ccf], [ai]], PRIORITY)).toHaveLength(2);
    expect(
      mergeSources([[ccf], [ai]], {
        ...PRIORITY,
        venue_identities: {
          acl: { source_ids: { ccfddl: "acl", aideadlines: "acl" } },
        },
      }),
    ).toHaveLength(1);
  });

  it("keeps one cikm venue when upstream rotates the official domain", () => {
    // 2026-12-25: ccfddl moved CIKM to https://cikm2027.org/ while ai-deadlines
    // still listed the 2026 Rome domain. Without the config.yaml venue_identities
    // link the shared key "cikm" split into two venues whose legacy_keys both
    // claimed "cikm", and retainPublishedHistory aborted the daily build with
    // "ambiguous published history identity: cikm" (I29 only checks local↔ccfddl).
    const ai = makeConference({
      key: "cikm",
      title: "CIKM",
      link: "https://cikm2026.diag.uniroma1.it/",
      sources: ["aideadlines"],
      identity: {
        sourceIds: { aideadlines: "cikm" },
        officialDomains: ["https://cikm2026.diag.uniroma1.it/"],
      },
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "cikm26",
          source: "aideadlines",
          link: "https://cikm2026.diag.uniroma1.it/",
          identity: {
            sourceIds: { aideadlines: "cikm26" },
            officialUrls: ["https://cikm2026.diag.uniroma1.it/"],
          },
        }),
      ],
    });
    const ccf = makeConference({
      key: "cikm",
      title: "CIKM",
      full_name: "ACM International Conference on Information and Knowledge Management",
      link: "https://cikm2027.org/",
      sources: ["ccfddl"],
      upstream_sub: "DB",
      identity: {
        dblpKey: "cikm",
        sourceIds: { ccfddl: "DB/cikm" },
        officialDomains: ["https://cikm2027.org/"],
      },
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "cikm26",
          link: "https://cikm2026.diag.uniroma1.it/",
          identity: {
            sourceIds: { ccfddl: "cikm26" },
            officialUrls: ["https://cikm2026.diag.uniroma1.it/"],
          },
        }),
        makeEdition({
          year: 2027,
          edition_id: "cikm27",
          link: "https://cikm2027.org/",
          identity: { sourceIds: { ccfddl: "cikm27" }, officialUrls: ["https://cikm2027.org/"] },
        }),
      ],
    });
    const saved = [
      makeConference({
        key: "cikm",
        title: "CIKM",
        link: "https://cikm2026.diag.uniroma1.it/",
        sources: ["ccfddl"],
        editions: [
          makeEdition({
            year: 2025,
            edition_id: "cikm25",
            link: "https://cikm2025.org/",
            identity: { sourceIds: { ccfddl: "cikm25" } },
          }),
        ],
      }),
    ];

    const split = mergeSources([[ai], [ccf]], { ...CONFIG, venue_identities: {} });
    expect(split).toHaveLength(2);
    expect(split.every((conf) => conf.legacy_keys?.includes("cikm"))).toBe(true);
    expect(() => retainPublishedHistory(split, structuredClone(saved), TODAY)).toThrow(
      "ambiguous published history identity: cikm",
    );

    const merged = mergeSources([[ai], [ccf]], CONFIG);
    expect(merged.map((conf) => conf.key)).toEqual(["cikm"]);
    expect(merged[0]?.identity?.venueId).toBe("cikm");
    const retained = retainPublishedHistory(merged, structuredClone(saved), TODAY);
    expect(retained.conferences.map((conf) => conf.key)).toEqual(["cikm"]);
  });

  it("keeps one emnlp venue when upstream rotates the official domain", () => {
    // 2026-12-26: ccfddl moved EMNLP to https://2027.emnlp.org/ (adding the 2027
    // edition) while ai-deadlines still listed https://2026.emnlp.org/. Without the
    // config.yaml venue_identities link the two records lost their only shared
    // official domain, so the published emnlp venue split into
    // emnlp-aideadlines-emnlp and emnlp-ai, both keeping legacy_keys ["emnlp"], and
    // retainPublishedHistory aborted the daily update with
    // "ambiguous published history identity: emnlp" (kamiyobi-data 2026-12-26T20:17Z).
    const ai = makeConference({
      key: "emnlp",
      title: "EMNLP",
      link: "https://2026.emnlp.org/",
      sources: ["aideadlines"],
      identity: {
        sourceIds: { aideadlines: "emnlp" },
        officialDomains: ["https://2026.emnlp.org/"],
      },
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "emnlp26",
          source: "aideadlines",
          link: "https://2026.emnlp.org/",
          identity: {
            sourceIds: { aideadlines: "emnlp26" },
            officialUrls: ["https://2026.emnlp.org/"],
          },
        }),
      ],
    });
    const ccf = makeConference({
      key: "emnlp",
      title: "EMNLP",
      full_name: "Empirical Methods in Natural Language Processing",
      link: "https://2027.emnlp.org/",
      sources: ["ccfddl"],
      upstream_sub: "AI",
      identity: {
        dblpKey: "emnlp",
        sourceIds: { ccfddl: "AI/emnlp" },
        officialDomains: ["https://2027.emnlp.org/"],
      },
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "emnlp26",
          link: "https://2026.emnlp.org/",
          identity: { sourceIds: { ccfddl: "emnlp26" }, officialUrls: ["https://2026.emnlp.org/"] },
        }),
        makeEdition({
          year: 2027,
          edition_id: "emnlp27",
          link: "https://2027.emnlp.org/",
          identity: { sourceIds: { ccfddl: "emnlp27" }, officialUrls: ["https://2027.emnlp.org/"] },
        }),
      ],
    });
    const saved = [
      makeConference({
        key: "emnlp",
        title: "EMNLP",
        link: "https://2026.emnlp.org/",
        sources: ["ccfddl"],
        editions: [
          makeEdition({
            year: 2025,
            edition_id: "emnlp25",
            link: "https://2025.emnlp.org/",
            identity: { sourceIds: { ccfddl: "emnlp25" } },
          }),
        ],
      }),
    ];

    const split = mergeSources([[ai], [ccf]], { ...CONFIG, venue_identities: {} });
    expect(split.map((conf) => conf.key).sort()).toEqual(["emnlp-ai", "emnlp-aideadlines-emnlp"]);
    expect(split.every((conf) => conf.legacy_keys?.includes("emnlp"))).toBe(true);
    expect(() => retainPublishedHistory(split, structuredClone(saved), TODAY)).toThrow(
      "ambiguous published history identity: emnlp",
    );

    const merged = mergeSources([[ai], [ccf]], CONFIG);
    expect(merged.map((conf) => conf.key)).toEqual(["emnlp"]);
    expect(merged[0]?.identity?.venueId).toBe("emnlp");
    const retained = retainPublishedHistory(merged, structuredClone(saved), TODAY);
    expect(retained.conferences.map((conf) => conf.key)).toEqual(["emnlp"]);
  });

  it("merges local without upstream_sub only with the same explicit official domain and alias", () => {
    const identity = { officialDomains: ["local-workshop.example"], aliases: ["workshop"] };
    const local = makeConference({
      key: "workshop",
      title: "Workshop",
      link: "https://local-workshop.example/",
      identity,
      sources: ["local"],
    });
    const upstream = makeConference({
      key: "workshop",
      title: "Workshop",
      link: "https://local-workshop.example/",
      identity,
      sources: ["ccfddl"],
    });
    expect(mergeSources([[local], [upstream]], PRIORITY)).toHaveLength(1);
    expect(
      mergeSources(
        [
          [local],
          [
            {
              ...upstream,
              link: "https://different-workshop.example/",
              identity: { officialDomains: ["different-workshop.example"], aliases: ["different"] },
            },
          ],
        ],
        PRIORITY,
      ),
    ).toHaveLength(2);
  });

  it("keeps same-year spring and fall editions separate", () => {
    const conference = (source: string, edition: Edition): Conference =>
      makeConference({
        key: "venue",
        title: "Venue",
        dblp: "conf/venue",
        sources: [source],
        editions: [edition],
      });
    const spring = makeEdition({
      year: 2026,
      edition_id: "venue-spring-26",
      link: "https://venue.example/spring",
      event_start: new Date(Date.UTC(2026, 2, 1)),
      event_end: new Date(Date.UTC(2026, 2, 3)),
      source: "ccfddl",
    });
    const fall = makeEdition({
      ...spring,
      edition_id: "venue-fall-26",
      link: "https://venue.example/fall",
      event_start: new Date(Date.UTC(2026, 9, 1)),
      event_end: new Date(Date.UTC(2026, 9, 3)),
      source: "local",
    });
    expect(
      mergeSources([[conference("ccfddl", spring)], [conference("local", fall)]], PRIORITY)[0]
        .editions,
    ).toHaveLength(2);
  });

  it("same-source monthly occurrences sharing a URL produce no edition conflict", () => {
    const base = {
      year: 2026,
      link: "https://ken.ieice.org/ken/program/?tgid=IEICE-IN",
      source: "local",
    };
    const august = makeEdition({
      ...base,
      edition_id: "ieice-in-2026-08",
      event_start: new Date(Date.UTC(2026, 7, 6)),
      event_end: new Date(Date.UTC(2026, 7, 7)),
      identity: {
        officialUrls: ["https://ken.ieice.org/ken/program/?tgid=IEICE-IN"],
        sourceIds: { local: "ieice-in-2026-08" },
      },
    });
    const september = makeEdition({
      ...base,
      edition_id: "ieice-in-2026-09",
      event_start: new Date(Date.UTC(2026, 8, 3)),
      event_end: new Date(Date.UTC(2026, 8, 4)),
      identity: {
        officialUrls: ["https://ken.ieice.org/ken/program/?tgid=IEICE-IN"],
        sourceIds: { local: "ieice-in-2026-09" },
      },
    });
    const stats: MergeStats = { merged_deadlines: 0, merged_by_key: {} };
    const single = makeConference({
      key: "ieice-in",
      title: "IEICE IN",
      sources: ["local"],
      editions: [august, september],
    });
    const merged = mergeSources([[single]], PRIORITY, stats);
    expect(merged[0].editions).toHaveLength(2);
    expect(stats.identity_conflicts ?? []).toHaveLength(0);
  });

  it("keeps a main conference and workshop separate", () => {
    const conference = (source: string, edition: Edition): Conference =>
      makeConference({
        key: "venue",
        title: "Venue",
        identity: { venueId: "venue" },
        sources: [source],
        editions: [edition],
      });
    const main = makeEdition({
      year: 2026,
      edition_id: "venue-main-26",
      link: "https://venue.example/main",
      place: "Tokyo",
      event_start: new Date(Date.UTC(2026, 6, 1)),
      event_end: new Date(Date.UTC(2026, 6, 3)),
      source: "ccfddl",
    });
    const workshop = makeEdition({
      ...main,
      edition_id: "venue-workshop-26",
      link: "https://venue.example/workshop",
      place: "Kyoto",
      source: "local",
    });
    expect(
      mergeSources([[conference("ccfddl", main)], [conference("local", workshop)]], PRIORITY)[0]
        .editions,
    ).toHaveLength(2);
  });

  it("is invariant when source B input order is reversed", () => {
    const spring = makeEdition({
      year: 2026,
      edition_id: "venue26",
      link: "https://venue.example/spring",
      event_start: new Date(Date.UTC(2026, 2, 1)),
      event_end: new Date(Date.UTC(2026, 2, 3)),
      source: "ccfddl",
    });
    const fall = makeEdition({
      year: 2026,
      edition_id: "venue26-fall",
      link: "https://venue.example/fall",
      event_start: new Date(Date.UTC(2026, 9, 1)),
      event_end: new Date(Date.UTC(2026, 9, 3)),
      source: "local",
    });
    const a = makeConference({
      key: "venue-a",
      title: "Venue A",
      identity: { venueId: "venue" },
      sources: ["ccfddl"],
      editions: [spring],
    });
    const b = makeConference({
      key: "venue-b",
      title: "Venue B",
      identity: { venueId: "venue" },
      sources: ["local"],
      editions: [{ ...spring, source: "local" }, fall],
    });
    const reversedB = { ...b, editions: [...b.editions].reverse() };
    const merged = mergeSources([[a], [b]], PRIORITY);
    expect(merged).toEqual(mergeSources([[a], [reversedB]], PRIORITY));
    expect(merged[0].editions).toHaveLength(2);
  });

  it("matches identity against every member of a bucket", () => {
    const conference = (source: string, domains: string[], aliases: string[]): Conference =>
      makeConference({
        key: "bridge",
        title: "Bridge",
        identity: { officialDomains: domains, aliases },
        sources: [source],
      });
    const first = conference("local", ["first.example"], ["first"]);
    const bridge = conference("aideadlines", ["first.example", "last.example"], ["first", "last"]);
    const last = conference("ccfddl", ["last.example"], ["last"]);
    expect(mergeSources([[first], [bridge], [last]], PRIORITY)).toHaveLength(1);
  });

  it("joins transitive domain evidence across distinct sources deterministically", () => {
    const conference = (source: string, link: string, editionLinks: string[]): Conference =>
      makeConference({
        key: "fg",
        title: "FG",
        full_name: "Face and Gesture Recognition",
        link,
        identity: {
          officialDomains: editionLinks.map((url) => new URL(url).hostname),
          aliases: ["fg"],
        },
        sources: [source],
        editions: editionLinks.map((editionLink, index) =>
          makeEdition({
            year: 2025 + index,
            edition_id: `fg${25 + index}`,
            link: editionLink,
            source,
          }),
        ),
      });
    const local = conference("local", "https://fg2027.example.org", ["https://fg2027.example.org"]);
    const aideadlines = conference("aideadlines", "https://fg2026.example.org", [
      "https://fg2026.example.org",
    ]);
    const ccfddl = conference("ccfddl", "https://fg2027.example.org", [
      "https://fg2026.example.org",
      "https://fg2027.example.org",
    ]);
    const forward = mergeSources([[local], [aideadlines], [ccfddl]], PRIORITY);
    const reversed = mergeSources([[ccfddl], [aideadlines], [local]], PRIORITY);
    expect(forward).toEqual(reversed);
    expect(forward).toHaveLength(1);
    expect(forward[0].key).toBe("fg");
  });

  it("does not merge editions with different event dates", () => {
    const conference = (source: string, edition: Edition): Conference =>
      makeConference({
        key: "venue",
        title: "Venue",
        identity: { venueId: "venue" },
        sources: [source],
        editions: [edition],
      });
    const early = makeEdition({
      year: 2026,
      edition_id: "",
      link: "",
      place: "Tokyo",
      event_start: new Date(Date.UTC(2026, 2, 1)),
      event_end: new Date(Date.UTC(2026, 2, 3)),
      source: "ccfddl",
    });
    const late = makeEdition({
      ...early,
      event_start: new Date(Date.UTC(2026, 9, 1)),
      event_end: new Date(Date.UTC(2026, 9, 3)),
      source: "local",
    });
    expect(
      mergeSources([[conference("ccfddl", early)], [conference("local", late)]], PRIORITY)[0]
        .editions,
    ).toHaveLength(2);
  });

  it("merges an edition when its official URL changes but its ID is stable", () => {
    const conference = (source: string, edition: Edition): Conference =>
      makeConference({
        key: "venue",
        title: "Venue",
        identity: { venueId: "venue" },
        sources: [source],
        editions: [edition],
      });
    const oldUrl = makeEdition({
      year: 2026,
      edition_id: "venue26",
      link: "https://venue.example/2026",
      source: "ccfddl",
      identity: { editionId: "venue-2026" },
    });
    const updated = makeEdition({
      ...oldUrl,
      link: "https://2026.venue.example/",
      source: "local",
      identity: { editionId: "venue-2026" },
    });
    const merged = mergeSources(
      [[conference("ccfddl", oldUrl)], [conference("local", updated)]],
      PRIORITY,
    )[0];
    expect(merged.editions).toHaveLength(1);
    expect(merged.editions[0].link).toBe("https://2026.venue.example/");
  });

  it("does not use legacy edition_id as a cross-source identity", () => {
    const conference = (source: string, edition: Edition): Conference =>
      makeConference({
        key: "venue",
        title: "Venue",
        identity: { venueId: "venue" },
        sources: [source],
        editions: [edition],
      });
    const ccf = makeEdition({
      year: 2026,
      edition_id: "venue26",
      link: "https://venue.example/2026",
      source: "ccfddl",
    });
    const local = makeEdition({ ...ccf, link: "https://2026.venue.example/", source: "local" });
    const editions = mergeSources(
      [[conference("ccfddl", ccf)], [conference("local", local)]],
      PRIORITY,
    )[0].editions;
    expect(editions).toHaveLength(2);
    expect(new Set(editions.map((edition) => edition.edition_id)).size).toBe(2);
  });

  it("combines source-scoped edition IDs only with overlapping event evidence", () => {
    const conference = (source: string, edition: Edition): Conference =>
      makeConference({
        key: "venue",
        title: "Venue",
        identity: { venueId: "venue" },
        sources: [source],
        editions: [edition],
      });
    const ccf = makeEdition({
      year: 2026,
      edition_id: "venue26",
      link: "https://venue.example/2026",
      source: "ccfddl",
      event_start: new Date(Date.UTC(2026, 6, 1)),
      event_end: new Date(Date.UTC(2026, 6, 3)),
      identity: { sourceIds: { ccfddl: "venue26" } },
    });
    const local = makeEdition({
      ...ccf,
      link: "https://2026.venue.example/",
      source: "local",
      identity: { sourceIds: { local: "venue26" } },
    });
    expect(
      mergeSources([[conference("ccfddl", ccf)], [conference("local", local)]], PRIORITY)[0]
        .editions,
    ).toHaveLength(1);
  });

  it("does not merge overlapping editions when only sourceIds values coincide across sources (#764)", () => {
    const conference = (source: string, edition: Edition): Conference =>
      makeConference({
        key: "venue",
        title: "Venue",
        identity: { venueId: "venue" },
        sources: [source],
        editions: [edition],
      });
    const ccf = makeEdition({
      year: 2026,
      edition_id: "w1-26",
      place: "Tokyo, Japan",
      source: "ccfddl",
      event_start: new Date(Date.UTC(2026, 6, 1)),
      event_end: new Date(Date.UTC(2026, 6, 3)),
      identity: { sourceIds: { ccfddl: "shared-id" } },
    });
    const ai = makeEdition({
      year: 2026,
      edition_id: "w2-26",
      place: "Kyoto, Japan",
      source: "aideadlines",
      event_start: new Date(Date.UTC(2026, 6, 3)),
      event_end: new Date(Date.UTC(2026, 6, 5)),
      identity: { sourceIds: { aideadlines: "shared-id" } },
    });
    expect(
      mergeSources([[conference("ccfddl", ccf)], [conference("aideadlines", ai)]], PRIORITY)[0]
        .editions,
    ).toHaveLength(2);
    const sameProviderId = {
      ...ai,
      identity: { sourceIds: { ccfddl: "shared-id", aideadlines: "ai-id" } },
    };
    expect(
      mergeSources(
        [[conference("ccfddl", ccf)], [conference("aideadlines", sameProviderId)]],
        PRIORITY,
      )[0].editions,
    ).toHaveLength(1);
  });

  it("merges only explicitly configured cross-source edition IDs after a schedule change", () => {
    const evidence = (sourceName: string) => [
      {
        source_name: sourceName,
        source_url: `https://example.org/${sourceName}`,
        observed_at: "2026-08-30T00:00:00Z",
        original_value: "2025-05-14 23:59:59",
        confidence: "aggregator" as const,
      },
    ];
    const conference = (source: string, edition: Edition): Conference =>
      makeConference({
        key: "venue",
        title: "Venue",
        identity: { venueId: "venue" },
        sources: [source],
        editions: [edition],
      });
    const oldSchedule = makeEdition({
      year: 2026,
      edition_id: "venue26",
      source: "ccfddl",
      event_start: new Date(Date.UTC(2026, 2, 23)),
      event_end: new Date(Date.UTC(2026, 2, 26)),
      deadlines: [
        {
          ...makeDeadline("abstract", "Abstract submission", utc(2025, 5, 14, 23, 59, 59)),
          evidence: evidence("ccfddl"),
        },
      ],
      identity: { sourceIds: { ccfddl: "venue26" } },
    });
    const currentSchedule = makeEdition({
      ...oldSchedule,
      source: "aideadlines",
      event_start: new Date(Date.UTC(2026, 6, 13)),
      event_end: new Date(Date.UTC(2026, 6, 16)),
      deadlines: [
        {
          ...makeDeadline("abstract", "Abstract submission deadline", utc(2025, 5, 14, 23, 59, 59)),
          evidence: evidence("aideadlines"),
        },
      ],
      identity: { sourceIds: { aideadlines: "venue26" } },
    });
    const config = {
      ...PRIORITY,
      edition_identities: {
        "venue-2026": { source_ids: { aideadlines: "venue26", ccfddl: "venue26" } },
      },
    };

    const merged = mergeSources(
      [[conference("ccfddl", oldSchedule)], [conference("aideadlines", currentSchedule)]],
      config,
    )[0];
    expect(merged.editions).toHaveLength(1);
    expect(merged.editions[0].event_start).toEqual(currentSchedule.event_start);
    expect(merged.editions[0].deadlines).toHaveLength(1);
    expect(
      (merged.editions[0].deadlines[0].evidence ?? []).map((item) => item.source_name).sort(),
    ).toEqual(["aideadlines", "ccfddl"]);

    const restored = normalizeConfiguredVenueIdentities(
      [
        makeConference({
          ...merged,
          editions: [oldSchedule, currentSchedule],
          sources: ["aideadlines", "ccfddl"],
        }),
      ],
      config,
    )[0];
    expect(restored.editions).toHaveLength(1);
    expect(restored.editions[0].event_start).toEqual(currentSchedule.event_start);
    expect(restored.editions[0].deadlines).toHaveLength(1);
    expect(
      (restored.editions[0].deadlines[0].evidence ?? []).map((item) => item.source_name).sort(),
    ).toEqual(["aideadlines", "ccfddl"]);
  });

  it("keeps primary slot updates isolated, supports remove, precision upgrade and conflicts", () => {
    const exact = makeDeadline("paper", "Paper", utc(2026, 8, 24, 12), "UTC");
    const abstract = makeDeadline("abstract", "Abstract", utc(2026, 8, 20), "UTC");
    const dateOnly: Deadline = {
      kind: "paper",
      label: "Paper",
      precision: "date-only",
      local_date: "2026-08-24",
      round: 1,
      comment: null,
    };
    expect(mergeDeadlineSlots([exact, abstract], [dateOnly])).toHaveLength(2); // no downgrade; unobserved abstract remains
    const upgraded = mergeDeadlineSlots([dateOnly], [exact]);
    expect(upgraded[0].precision).toBe("exact");
    const conflict = mergeDeadlineSlots(
      [exact],
      [makeDeadline("paper", "Paper", utc(2026, 8, 25), "UTC")],
    );
    expect(conflict[0].conflicts).toHaveLength(1);
    const removed = mergeDeadlineSlots([exact, abstract], [{ ...exact, remove: true }]);
    expect(removed.map((deadline) => deadline.kind)).toEqual(["abstract"]);
  });

  it("does not attach a rejected observation's supersession ledger to the accepted value (#733)", () => {
    // observed が conflict として棄却され held の値が維持された場合でも、
    // 末尾の superseded_deadlines 集約が [...existing, ...observed] 全件を
    // スロットキー単位で無条件に union していたため、棄却された観測が持つ
    // 台帳(この場合「2026-05-01 は dl-1 に取って代わられた」という無関係な
    // 来歴)が採用された値にそのまま貼り付いていた。
    const existing = makeDeadline("paper", "Paper", utc(2026, 5, 15, 23, 59, 59), "AoE");
    const observed: Deadline = {
      ...makeDeadline("paper", "Paper", utc(2026, 6, 1, 23, 59, 59), "AoE"),
      superseded_deadlines: [
        {
          value: "2026-05-01T23:59:59.000Z",
          precision: "exact",
          source: "https://example.org/cfp",
          status: "superseded",
          supersededBy: "dl-1",
          reason: "official-extension",
          supersededAt: "2026-04-01T00:00:00.000Z",
        },
      ],
    };
    const merged = mergeDeadlineSlots([existing], [observed]);
    expect(merged).toHaveLength(1);
    expect(exactAt(merged[0]).getTime()).toBe(exactAt(existing).getTime());
    expect(merged[0].conflicts).toHaveLength(1);
    expect(merged[0].superseded_deadlines ?? []).toEqual([]);
  });

  it("keeps the accepted slot's supersession ledger across a precision upgrade (#733)", () => {
    // 精度昇格(held=date-only の既存締切に台帳あり、observed=同日の exact)は
    // 別の値への置き換えではなく同一スロットの継続なので、held が持っていた
    // 台帳を消してはならない。独立レビューで、この逆向きの欠陥(finding 3 の
    // 修正が精度昇格ケースの台帳まで一緒に落とす)が実際に起き得ることが
    // 指摘された。
    const ledger = [
      {
        value: "2026-05-01T23:59:59.000Z",
        precision: "exact" as const,
        source: "https://example.org/cfp",
        status: "superseded" as const,
        supersededBy: "dl-held",
        reason: "official-extension" as const,
        supersededAt: "2026-04-01T00:00:00.000Z",
      },
    ];
    const held: Deadline = {
      kind: "paper",
      label: "Paper",
      precision: "date-only",
      local_date: "2026-05-15",
      round: 1,
      comment: null,
      superseded_deadlines: ledger,
    };
    const incoming = makeDeadline("paper", "Paper", utc(2026, 5, 15, 23, 59, 59), "AoE");
    const merged = mergeDeadlineSlots([held], [incoming]);
    expect(merged).toHaveLength(1);
    expect(isExactDeadline(merged[0])).toBe(true);
    expect(merged[0].superseded_deadlines).toEqual(ledger);
  });

  it("keeps an incoming observation's supersession ledger when it merely confirms the held exact value (#733)", () => {
    // held=exact・incoming=date-only で区間内(=棄却ではなく確認)の場合も
    // 同一スロットの継続なので、incoming が持つ台帳を対称に引き継ぐ
    // (精度昇格分岐と同じ論拠)。
    const held = makeDeadline("paper", "Paper", utc(2026, 5, 15, 23, 59, 59), "AoE");
    const ledger = [
      {
        value: "2026-05-01T23:59:59.000Z",
        precision: "exact" as const,
        source: "https://example.org/cfp",
        status: "superseded" as const,
        supersededBy: "dl-inc",
        reason: "official-extension" as const,
        supersededAt: "2026-04-01T00:00:00.000Z",
      },
    ];
    const incoming: Deadline = {
      kind: "paper",
      label: "Paper",
      precision: "date-only",
      local_date: "2026-05-15",
      round: 1,
      comment: null,
      superseded_deadlines: ledger,
    };
    const merged = mergeDeadlineSlots([held], [incoming]);
    expect(merged).toHaveLength(1);
    expect(isExactDeadline(merged[0])).toBe(true);
    expect(merged[0].superseded_deadlines).toEqual(ledger);
  });

  it("does not merge track or round mismatches and rejects exact outside a date-only interval", () => {
    const dateOnly: Deadline = {
      kind: "paper",
      label: "Paper",
      precision: "date-only",
      local_date: "2026-08-24",
      round: 1,
      track: "regular",
      comment: null,
    };
    const outside = makeDeadline("paper", "Paper", utc(2026, 8, 26), "UTC");
    outside.track = "regular";
    const blocked = mergeDeadlineSlots([dateOnly], [outside]);
    expect(blocked[0].precision).toBe("date-only");
    expect(blocked[0].conflicts).toHaveLength(1);
    const reversed = mergeDeadlineSlots([outside], [dateOnly]);
    expect(isExactDeadline(reversed[0])).toBe(true);
    expect(reversed[0].conflicts).toHaveLength(1);
    const industry = makeDeadline("paper", "Paper", utc(2026, 8, 24), "UTC");
    industry.track = "industry";
    const roundTwo = makeDeadline("paper", "Paper", utc(2026, 8, 24), "UTC", 2);
    roundTwo.track = "regular";
    expect(mergeDeadlineSlots([dateOnly], [industry, roundTwo])).toHaveLength(3);
  });
  it("two sources for the same conference are merged", () => {
    const ccf = makeConference({
      key: "acl",
      title: "ACL",
      dblp: "conf/acl",
      upstream_sub: "AI",
      sources: ["ccfddl"],
      rank: { ccf: "A", core: "A*" },
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "acl26",
          identity: { editionId: "acl-2026" },
          date_text: "July 2 - 7, 2026",
          source: "ccfddl",
          deadlines: [makeDeadline("paper", "Paper", utc(2026, 1, 5), "AoE")],
        }),
      ],
    });
    const hf = makeConference({
      key: "acl",
      title: "ACL",
      dblp: "conf/acl",
      sources: ["aideadlines"],
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "acl26",
          identity: { editionId: "acl-2026" },
          event_start: new Date(Date.UTC(2026, 6, 2)),
          event_end: new Date(Date.UTC(2026, 6, 7)),
          source: "aideadlines",
          deadlines: [makeDeadline("notification", "Notification", utc(2026, 3, 26), "AoE")],
        }),
      ],
    });

    const merged = mergeSources([[ccf], [hf]], {});
    expect(merged.length).toBe(1);
    const conf = merged[0];
    expect(conf.key).toBe("acl");
    expect(new Set(conf.sources)).toEqual(new Set(["ccfddl", "aideadlines"]));
    expect(conf.editions.length).toBe(1);
    expect(new Set(deadlinesOf(conf).map((d) => d.kind))).toEqual(
      new Set(["paper", "notification"]),
    );
  });

  it("real edition replaces estimated one", () => {
    const ccf = makeConference({
      key: "dasfaa",
      title: "DASFAA",
      dblp: "conf/dasfaa",
      sources: ["ccfddl"],
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "dasfaa26",
          source: "ccfddl",
          deadlines: [makeDeadline("paper", "Paper", utc(2025, 10, 28), "AoE")],
        }),
        makeEdition({
          year: 2027,
          edition_id: "dasfaa27-est",
          estimated: true,
          source: "ccfddl",
          deadlines: [
            makeDeadline("abstract", "Abstract", utc(2026, 9, 22), "AoE"),
            makeDeadline("paper", "Paper", utc(2026, 9, 29), "AoE"),
          ],
        }),
      ],
    });
    const local = makeConference({
      key: "dasfaa",
      title: "DASFAA",
      dblp: "conf/dasfaa",
      sources: ["local"],
      editions: [
        makeEdition({
          year: 2027,
          edition_id: "dasfaa27",
          source: "local",
          deadlines: [makeDeadline("paper", "Full Paper", utc(2027, 6, 7), "AoE")],
        }),
      ],
    });

    for (const groups of [
      [[local], [ccf]],
      [[ccf], [local]],
    ]) {
      const merged = mergeSources(groups, { source_priority: ["local", "ccfddl"] });
      expect(merged.length).toBe(1);
      const ed27 = editionByYear(merged[0], 2027);
      expect(ed27.estimated).toBe(false);
      expect(ed27.deadlines.map((d) => [d.kind, exactAt(d).getTime()])).toEqual([
        ["paper", utc(2027, 6, 7).getTime()],
      ]);
    }
  });

  it("distinct conferences are kept apart", () => {
    const a = makeConference({ key: "sigcomm", title: "SIGCOMM" });
    const b = makeConference({ key: "nsdi", title: "NSDI" });
    const merged = mergeSources([[a], [b]], {});
    expect(new Set(merged.map((c) => c.key))).toEqual(new Set(["sigcomm", "nsdi"]));
  });

  it("rounds are preserved", () => {
    const conf = makeConference({
      key: "nsdi",
      title: "NSDI",
      upstream_sub: "NW",
      editions: [
        makeEdition({
          year: 2027,
          edition_id: "nsdi27",
          deadlines: [
            makeDeadline("abstract", "Abstract r1", utc(2026, 4, 16), "UTC-4", 1),
            makeDeadline("paper", "Paper r1", utc(2026, 4, 23), "UTC-4", 1),
            makeDeadline("abstract", "Abstract r2", utc(2026, 9, 10), "UTC-4", 2),
            makeDeadline("paper", "Paper r2", utc(2026, 9, 17), "UTC-4", 2),
          ],
        }),
      ],
    });
    const merged = mergeSources([[conf]], {});
    const dls = deadlinesOf(merged[0]);
    expect(dls.length).toBe(4);
    expect(new Set(dls.map((d) => `${d.kind}:${d.round}`))).toEqual(
      new Set(["abstract:1", "paper:1", "abstract:2", "paper:2"]),
    );
  });

  it("conflicting deadlines resolved by source priority", () => {
    const low = makeConference({
      key: "sigcomm",
      title: "SIGCOMM",
      dblp: "conf/sigcomm",
      sources: ["ccfddl"],
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "sigcomm26",
          source: "ccfddl",
          deadlines: [makeDeadline("paper", "ccf", utc(2026, 2, 6), "AoE", 1)],
        }),
      ],
    });
    const high = makeConference({
      key: "sigcomm",
      title: "SIGCOMM",
      dblp: "conf/sigcomm",
      sources: ["aideadlines"],
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "sigcomm26",
          source: "aideadlines",
          deadlines: [makeDeadline("paper", "hf", utc(2026, 2, 20), "AoE", 1)],
        }),
      ],
    });

    const config = { source_priority: ["local", "aideadlines", "ccfddl"] };
    const merged = mergeSources([[low], [high]], config);
    const dls = deadlinesOf(merged[0]).filter((d) => d.kind === "paper" && d.round === 1);
    expect(new Set(dls.map((d) => exactAt(d).getTime()))).toEqual(
      new Set([utc(2026, 2, 6).getTime(), utc(2026, 2, 20).getTime()]),
    );

    const flipped = mergeSources([[low], [high]], {
      source_priority: ["ccfddl", "aideadlines", "local"],
    });
    const dls2 = deadlinesOf(flipped[0]).filter((d) => d.kind === "paper" && d.round === 1);
    expect(new Set(dls2.map((d) => exactAt(d).getTime()))).toEqual(
      new Set([utc(2026, 2, 6).getTime(), utc(2026, 2, 20).getTime()]),
    );
  });

  it("identical deadlines from two sources are not duplicated", () => {
    const one = (source: string, label: string): Conference =>
      makeConference({
        key: "sigcomm",
        title: "SIGCOMM",
        dblp: "conf/sigcomm",
        sources: [source],
        editions: [
          makeEdition({
            year: 2026,
            edition_id: "sigcomm26",
            identity: { editionId: "sigcomm-2026" },
            source,
            deadlines: [makeDeadline("paper", label, utc(2026, 2, 6), "AoE", 1)],
          }),
        ],
      });
    const merged = mergeSources(
      [[one("ccfddl", "Paper submission")], [one("aideadlines", "Paper submission")]],
      PRIORITY,
    );
    const dls = deadlinesOf(merged[0]);
    expect(dls.length).toBe(1);
    expect(dls[0].label).toBe("Paper submission");
  });

  it("folds an identical value from a second source into one deadline with unioned evidence", () => {
    const at = utc(2026, 2, 6, 11, 59);
    const evidence = (sourceName: string) => [
      {
        source_name: sourceName,
        source_url: `https://example.org/${sourceName}`,
        observed_at: "2026-08-01T00:00:00Z",
        original_value: "2026-02-06 11:59",
        confidence: "aggregator" as const,
      },
    ];
    const one = (source: string): Conference =>
      makeConference({
        key: "sigcomm",
        title: "SIGCOMM",
        dblp: "conf/sigcomm",
        sources: [source],
        editions: [
          makeEdition({
            year: 2026,
            edition_id: "sigcomm26",
            identity: { editionId: "sigcomm-2026" },
            source,
            deadlines: [
              {
                ...makeDeadline("paper", "Paper submission", at),
                evidence: evidence(source),
              },
            ],
          }),
        ],
      });
    const merged = mergeSources([[one("ccfddl")], [one("aideadlines")]], PRIORITY);
    const dls = deadlinesOf(merged[0]);
    expect(dls.length).toBe(1);
    expect(dls[0].conflicts ?? []).toEqual([]);
    const names = (dls[0].evidence ?? []).map((item) => item.source_name).sort();
    expect(names).toEqual(["aideadlines", "ccfddl"]);
  });

  it("three notifications in one edition survive a merge", () => {
    const days = [5, 20, 25];
    const hf = makeConference({
      key: "sigcomm",
      title: "SIGCOMM",
      dblp: "conf/sigcomm",
      sources: ["aideadlines"],
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "sigcomm26",
          source: "aideadlines",
          deadlines: days.map((d) =>
            makeDeadline("notification", `n${d}`, utc(2026, 3, d), "AoE", 1),
          ),
        }),
      ],
    });
    const ccf = makeConference({
      key: "sigcomm",
      title: "SIGCOMM",
      dblp: "conf/sigcomm",
      sources: ["ccfddl"],
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "sigcomm26",
          source: "ccfddl",
          deadlines: [makeDeadline("notification", "ccf", utc(2026, 3, 5), "AoE", 1)],
        }),
      ],
    });
    for (const groups of [
      [[hf], [ccf]],
      [[ccf], [hf]],
    ]) {
      const merged = mergeSources(groups, PRIORITY);
      const kept = new Set(deadlinesOf(merged[0]).map((d) => exactAt(d).getTime()));
      expect(kept).toEqual(new Set(days.map((d) => utc(2026, 3, d).getTime())));
    }
  });

  // --- deadline de-duplication (SPEC.md 3.6 tolerance window) ---

  function sigcomm(source: string, deadlines: Deadline[], year = 2026): Conference {
    return makeConference({
      key: "sigcomm",
      title: "SIGCOMM",
      identity: { venueId: "sigcomm" },
      sources: [source],
      editions: [
        makeEdition({
          year,
          edition_id: `sigcomm${year % 100}`,
          identity: { editionId: `sigcomm-${year}` },
          source,
          deadlines,
        }),
      ],
    });
  }

  it("near duplicate from two sources is one deadline", () => {
    const ccf = sigcomm("ccfddl", [
      makeDeadline("paper", "Paper submission", utc(2026, 2, 6, 11, 59, 0)),
    ]);
    const hf = sigcomm("aideadlines", [
      makeDeadline("paper", "Paper submission deadline", utc(2026, 2, 6, 11, 59, 59)),
    ]);
    const merged = mergeSources([[ccf], [hf]], PRIORITY);
    const dls = deadlinesOf(merged[0]);
    expect(dls.length).toBe(1);
    expect(exactAt(dls[0]).getTime()).toBe(utc(2026, 2, 6, 11, 59, 59).getTime());
    expect(dls[0].label).toBe("Paper submission deadline");
    expect(dls[0].comment ?? "").toContain("Paper submission");
  });

  it("uses date-only interval containment for cross-source slots and separates round and track", () => {
    const regular = makeDeadline("paper", "Paper", utc(2026, 2, 6, 12), "UTC");
    regular.track = "regular";
    const inside: Deadline = {
      kind: "paper",
      label: "Paper",
      precision: "date-only",
      local_date: "2026-02-06",
      round: 1,
      track: "regular",
      comment: null,
    };
    const industry: Deadline = { ...inside, track: "industry" };
    const roundTwo: Deadline = { ...inside, round: 2 };
    const merged = mergeSources(
      [[sigcomm("ccfddl", [regular])], [sigcomm("aideadlines", [inside, industry, roundTwo])]],
      PRIORITY,
    );
    const deadlines = deadlinesOf(merged[0]);
    expect(deadlines).toHaveLength(3);
    expect(deadlines.some((deadline) => isExactDeadline(deadline))).toBe(true);
    expect(new Set(deadlines.map((deadline) => `${deadline.track}:${deadline.round}`))).toEqual(
      new Set(["regular:1", "industry:1", "regular:2"]),
    );

    // date-only が exact の日を外れる(容器に収まらない)場合、値そのものは
    // 違うので畳まないが、同一スロットとして 1 件に集約し conflicts[] に
    // 記録する(#733: 以前は 2 件の重複として残っていた)。SPEC.md 3.6 どおり
    // source_priority が高い側(aideadlines)の値が primary のまま残る。
    const outside: Deadline = { ...inside, local_date: "2026-02-08" };
    const withOutside = deadlinesOf(
      mergeSources(
        [[sigcomm("ccfddl", [regular])], [sigcomm("aideadlines", [outside])]],
        PRIORITY,
      )[0],
    );
    expect(withOutside).toHaveLength(1);
    expect(withOutside[0].precision).toBe("date-only");
    expect(withOutside[0].conflicts).toMatchObject([{ source: "ccfddl" }]);
  });

  it("deduplicates equal date-only deadlines without mixing them with exact instants", () => {
    const dateOnlyDeadline: Deadline = {
      kind: "paper",
      label: "Submission deadline",
      precision: "date-only",
      local_date: "2026-08-24",
      round: 1,
      comment: null,
    };
    const dateOnly = sigcomm("local", [dateOnlyDeadline]);
    const duplicate = sigcomm("ccfddl", [{ ...dateOnlyDeadline }]);
    const exact = sigcomm("aideadlines", [
      makeDeadline("paper", "Submission deadline", utc(2026, 8, 24)),
    ]);
    const dls = deadlinesOf(mergeSources([[dateOnly], [duplicate], [exact]], PRIORITY)[0]);

    expect(dls).toHaveLength(1);
    expect(dls[0].precision).not.toBe("date-only");
  });

  it("folds conflicting date-only observations into one slot with a recorded conflict instead of duplicating (#733)", () => {
    // 以前は exact 同士にしか働かなかった最終統合段のため、date-only 同士で
    // 日付が食い違うと畳まれず、同一スロットの締切が2件残っていた
    // (validate-data の "conflicting deadline slot" を誘発しうる状態)。
    const early: Deadline = {
      kind: "paper",
      label: "Paper submission",
      precision: "date-only",
      local_date: "2026-05-01",
      round: 1,
      comment: null,
    };
    const late: Deadline = { ...early, local_date: "2026-05-03" };
    const dls = deadlinesOf(
      mergeSources([[sigcomm("ccfddl", [early])], [sigcomm("aideadlines", [late])]], PRIORITY)[0],
    );
    expect(dls).toHaveLength(1);
    expect(dls[0].precision).toBe("date-only");
    expect(dls[0].conflicts).toMatchObject([{ local_date: "2026-05-01" }]);
  });

  it("recognizes common CFP phrasing variants as the same generic slot across sources (#733)", () => {
    // deadlineTrackKey はラベルから track を導出するため、"Full Paper Due" や
    // "Submission deadline" のような常套句が非空の擬似trackになり、時刻が
    // 完全一致していても畳まれなかった(本番 data.json に実例あり)。
    const paper = makeDeadline("paper", "Paper submission", utc(2026, 9, 13, 11, 59, 59));
    const fullPaperDue = makeDeadline("paper", "Full Paper Due", utc(2026, 9, 13, 11, 59, 59));
    const dls = deadlinesOf(
      mergeSources(
        [[sigcomm("ccfddl", [paper])], [sigcomm("aideadlines", [fullPaperDue])]],
        PRIORITY,
      )[0],
    );
    expect(dls).toHaveLength(1);

    // SIGIR型: "Full research paper abstract deadline" vs "Abstract submission"
    const sigirAbs1 = makeDeadline("abstract", "Abstract submission", utc(2026, 1, 16, 11, 59, 59));
    const sigirAbs2 = makeDeadline(
      "abstract",
      "Full research paper abstract deadline",
      utc(2026, 1, 16, 11, 59, 59),
    );
    const dlsSigir = deadlinesOf(
      mergeSources(
        [[sigcomm("ccfddl", [sigirAbs1])], [sigcomm("aideadlines", [sigirAbs2])]],
        PRIORITY,
      )[0],
    );
    expect(dlsSigir).toHaveLength(1);

    // CHI型: "Abstract/Metadata Due" (スラッシュ・metadata) vs "Abstract submission"
    const chiAbs1 = makeDeadline("abstract", "Abstract submission", utc(2025, 9, 5, 11, 59, 59));
    const chiAbs2 = makeDeadline("abstract", "Abstract/Metadata Due", utc(2025, 9, 5, 11, 59, 59));
    const dlsChi = deadlinesOf(
      mergeSources(
        [[sigcomm("ccfddl", [chiAbs1])], [sigcomm("aideadlines", [chiAbs2])]],
        PRIORITY,
      )[0],
    );
    expect(dlsChi).toHaveLength(1);

    // ACM MM型: "Contribution registration" vs "Abstract submission"
    const mmReg1 = makeDeadline("abstract", "Abstract submission", utc(2026, 3, 26, 11, 59, 59));
    const mmReg2 = makeDeadline(
      "abstract",
      "Contribution registration",
      utc(2026, 3, 26, 11, 59, 59),
    );
    const dlsMm = deadlinesOf(
      mergeSources(
        [[sigcomm("ccfddl", [mmReg1])], [sigcomm("aideadlines", [mmReg2])]],
        PRIORITY,
      )[0],
    );
    expect(dlsMm).toHaveLength(1);

    // ERA・SEIP のような実在するトラック名は誤って畳まれない(較正の反例)。
    const era = makeDeadline(
      "notification",
      "Early Research Achievements (ERA) author notification",
      utc(2026, 9, 28, 23, 59, 0),
    );
    const seip = makeDeadline(
      "notification",
      "Software Engineering in Practices (SEIP) author notification",
      utc(2026, 9, 28, 23, 59, 0),
    );
    const tracked = deadlinesOf(
      mergeSources([[sigcomm("ccfddl", [era])], [sigcomm("aideadlines", [seip])]], PRIORITY)[0],
    );
    expect(tracked).toHaveLength(2);

    // Posters vs SRC のような実在トラック同士も誤って畳まれない
    const posters = makeDeadline("other", "Posters deadline", utc(2026, 4, 21, 22, 0, 0));
    const src = makeDeadline(
      "other",
      "Student Research Competition deadline",
      utc(2026, 4, 21, 22, 0, 0),
    );
    const siggraphOther = deadlinesOf(
      mergeSources([[sigcomm("ccfddl", [posters])], [sigcomm("aideadlines", [src])]], PRIORITY)[0],
    );
    expect(siggraphOther).toHaveLength(2);

    // Non-ASCII explicit track names (e.g. Japanese "ポスター発表" vs "口頭発表") are preserved and not folded
    const posterJp: Deadline = {
      ...makeDeadline("other", "発表締切", utc(2026, 4, 21, 22, 0, 0)),
      track: "ポスター発表",
    };
    const oralJp: Deadline = {
      ...makeDeadline("other", "発表締切", utc(2026, 4, 21, 22, 0, 0)),
      track: "口頭発表",
    };
    const dlsJp = deadlinesOf(
      mergeSources(
        [[sigcomm("ccfddl", [posterJp])], [sigcomm("aideadlines", [oralJp])]],
        PRIORITY,
      )[0],
    );
    expect(dlsJp).toHaveLength(2);
    expect(dlsJp.map((d) => d.track).sort()).toEqual(["ポスター発表", "口頭発表"]);
  });

  it("same instant in two rounds remains two slots", () => {
    const conf = sigcomm("ccfddl", [
      makeDeadline("paper", "Paper submission", utc(2026, 1, 27), "AoE", 1),
      makeDeadline("paper", "Paper submission", utc(2026, 1, 27), "AoE", 2),
    ]);
    const dls = deadlinesOf(mergeSources([[conf]], PRIORITY)[0]);
    expect(dls.map((deadline) => deadline.round)).toEqual([1, 2]);
  });

  it("round disagreement between sources is never merged", () => {
    const ccf = sigcomm("ccfddl", [
      makeDeadline("paper", "Paper submission", utc(2026, 8, 29), "AoE", 2),
    ]);
    const hf = sigcomm("aideadlines", [
      makeDeadline("paper", "Round 2 Paper Submissions", utc(2026, 8, 29), "AoE", 1),
    ]);
    const dls = deadlinesOf(mergeSources([[ccf], [hf]], PRIORITY)[0]);
    expect(dls).toHaveLength(2);
  });

  it("genuine rounds months apart are not merged", () => {
    const conf = sigcomm("ccfddl", [
      makeDeadline("paper", "Paper submission", utc(2026, 4, 24), "AoE", 1),
      makeDeadline("paper", "Paper submission", utc(2026, 9, 18), "AoE", 2),
    ]);
    const dls = deadlinesOf(mergeSources([[conf]], PRIORITY)[0]);
    expect(new Set(dls.map((d) => `${d.round}:${exactAt(d).getTime()}`))).toEqual(
      new Set([`1:${utc(2026, 4, 24).getTime()}`, `2:${utc(2026, 9, 18).getTime()}`]),
    );
  });

  it("deadlines just outside the window are not merged", () => {
    const conf = sigcomm("ccfddl", [
      makeDeadline("paper", "a", utc(2026, 2, 6, 0, 0, 0)),
      makeDeadline("paper", "b", utc(2026, 2, 6, 1, 0, 1)),
    ]);
    expect(deadlinesOf(mergeSources([[conf]], PRIORITY)[0]).length).toBe(2);
  });

  it("different kinds at the same instant are not merged", () => {
    const conf = sigcomm("ccfddl", [
      makeDeadline("paper", "Paper", utc(2026, 5, 7)),
      makeDeadline("supplementary", "Supplementary", utc(2026, 5, 7)),
    ]);
    const dls = deadlinesOf(mergeSources([[conf]], PRIORITY)[0]);
    expect(new Set(dls.map((d) => d.kind))).toEqual(new Set(["paper", "supplementary"]));
  });

  it("merge count is reported in the stats", () => {
    const conf = sigcomm("ccfddl", [
      makeDeadline("paper", "Paper submission", utc(2026, 1, 27), "AoE", 1),
      makeDeadline("paper", "Paper submission", utc(2026, 1, 27), "AoE", 2),
      makeDeadline("paper", "Paper submission", utc(2026, 1, 27), "AoE", 3),
    ]);
    const stats = { merged_deadlines: 0, merged_by_key: {} as Record<string, number> };
    mergeSources([[conf]], PRIORITY, stats);
    expect(stats.merged_deadlines).toBe(0);
    expect(stats.merged_by_key.sigcomm).toBeUndefined();
  });

  it("cross source tolerance is configurable", () => {
    const ccf = sigcomm("ccfddl", [
      makeDeadline("paper", "Paper submission", utc(2026, 2, 6, 0, 0, 0)),
      makeDeadline("paper", "Other track", utc(2026, 3, 1, 0, 0, 0)),
    ]);
    const hf = sigcomm("aideadlines", [
      makeDeadline("paper", "Paper deadline", utc(2026, 2, 6, 8, 0, 0)),
      makeDeadline("paper", "Other track", utc(2026, 3, 1, 0, 0, 0)),
    ]);
    const tight = {
      ...PRIORITY,
      deadline_merge_cross_source_seconds: 0,
      deadline_merge_one_to_one_max_seconds: 0,
    };
    const tightDeadlines = deadlinesOf(mergeSources([[ccf], [hf]], tight)[0]);
    expect(tightDeadlines).toHaveLength(2);
    expect(tightDeadlines.some((deadline) => deadline.conflicts?.length === 1)).toBe(true);
    expect(deadlinesOf(mergeSources([[ccf], [hf]], PRIORITY)[0]).length).toBe(2);
  });

  it.each([
    [1, "an hour of timezone plus a second of rounding"],
    [4, "the sources read the same wall clock in different zones"],
    [12, "half a day apart"],
    [24, "the sources disagree about the calendar day"],
  ] as Array<[number, string]>)(
    "sources disagreeing by %i hours still make one deadline",
    (hours) => {
      const base = utc(2026, 2, 2, 11, 59, 59);
      const ccf = sigcomm("ccfddl", [makeDeadline("paper", "Paper submission", base)]);
      const hf = sigcomm("aideadlines", [
        makeDeadline("paper", "Paper Submission", new Date(base.getTime() + hours * 3_600_000)),
      ]);
      const dls = deadlinesOf(mergeSources([[ccf], [hf]], PRIORITY)[0]);
      expect(dls.length).toBe(1);
    },
  );

  it("folds a verbose sole label and a terse sole label one rounding second apart", () => {
    const local = sigcomm("local", [
      makeDeadline("abstract", "Technical Papers Abstract", utc(2026, 9, 21, 11, 59, 0)),
      makeDeadline(
        "paper",
        "Paper submission deadline (main/special sessions)",
        utc(2026, 9, 24, 11, 59, 0),
      ),
    ]);
    const ccf = sigcomm("ccfddl", [
      makeDeadline("abstract", "Abstract submission", utc(2026, 9, 21, 11, 59, 59)),
      makeDeadline("paper", "Paper submission", utc(2026, 9, 24, 11, 59, 59)),
    ]);
    const dls = deadlinesOf(mergeSources([[local], [ccf]], PRIORITY)[0]);
    expect(dls.map((d) => [d.kind, d.label])).toEqual([
      ["abstract", "Technical Papers Abstract"],
      ["paper", "Paper submission deadline (main/special sessions)"],
    ]);
  });

  it("keeps differently labelled deadlines apart when a source files several of that kind", () => {
    const local = sigcomm("local", [
      makeDeadline("paper", "Technical Papers", utc(2026, 9, 24, 11, 59, 0)),
      makeDeadline("paper", "Industry Track", utc(2026, 9, 24, 11, 59, 0)),
    ]);
    const ccf = sigcomm("ccfddl", [
      makeDeadline("paper", "Workshop Papers", utc(2026, 9, 24, 11, 59, 59)),
    ]);
    expect(deadlinesOf(mergeSources([[local], [ccf]], PRIORITY)[0])).toHaveLength(3);
  });

  it("one source filing several tracks at one instant keeps them all", () => {
    const at = utc(2026, 4, 21, 22, 0, 0);
    const conf = sigcomm("aideadlines", [
      makeDeadline("paper", "Appy Hour deadline", at),
      makeDeadline("paper", "Posters deadline", at),
      makeDeadline("paper", "Student Research Competition deadline", at),
    ]);
    const dls = deadlinesOf(mergeSources([[conf]], PRIORITY)[0]);
    expect(new Set(dls.map((d) => d.label))).toEqual(
      new Set(["Appy Hour deadline", "Posters deadline", "Student Research Competition deadline"]),
    );
  });

  it("one source repeating a label at one instant is one deadline", () => {
    const at = utc(2026, 1, 26, 23, 59, 0);
    const conf = sigcomm("ccfddl", [
      makeDeadline("paper", "Paper submission", at, "AoE", 1, "Full papers"),
      makeDeadline("paper", " paper  SUBMISSION ", at, "AoE", 2, "Poster-only papers"),
    ]);
    const dls = deadlinesOf(mergeSources([[conf]], PRIORITY)[0]);
    expect(dls).toHaveLength(2);
  });

  it("a cross source match goes to the nearest candidate", () => {
    const at = utc(2026, 1, 22, 22, 0, 0);
    const hf = sigcomm("aideadlines", [
      makeDeadline(
        "paper",
        "Upload and conflicts deadline",
        new Date(at.getTime() + 24 * 3_600_000),
      ),
      makeDeadline("paper", "Technical Papers deadline", at),
    ]);
    const ccf = sigcomm("ccfddl", [makeDeadline("paper", "Paper submission", at)]);
    const dls = deadlinesOf(mergeSources([[ccf], [hf]], PRIORITY)[0]);
    expect(dls.length).toBe(3);
  });

  it("dedup runs again behind rollforward", () => {
    const at = utc(2027, 2, 1, 23, 59, 0);
    const conf = makeConference({
      key: "sgp",
      title: "SGP",
      sources: ["ccfddl"],
      editions: [
        makeEdition({
          year: 2027,
          edition_id: "sgp27-est",
          estimated: true,
          source: "ccfddl",
          deadlines: [
            makeDeadline("paper", "Paper submission", at),
            makeDeadline("paper", "Paper submission", at),
          ],
        }),
      ],
    });
    const stats = { merged_deadlines: 0, merged_by_key: {} as Record<string, number> };
    const out = dedupDeadlinesAfterRollforward([conf], PRIORITY, stats);
    expect(deadlinesOf(out[0]).length).toBe(1);
    expect(stats.merged_deadlines).toBe(1);
  });
});

describe("classify", () => {
  it("assigns categories from upstream_sub", () => {
    const nw = makeConference({ key: "sigcomm", title: "SIGCOMM", upstream_sub: "NW" });
    const out = byKey(classify([nw], CONFIG));
    expect(out.sigcomm.categories).toContain("networking");
  });

  it("places sc in hpc", () => {
    const sc = makeConference({ key: "sc", title: "SC", upstream_sub: "DS" });
    const out = byKey(classify([sc], CONFIG));
    expect(out.sc.categories).toContain("hpc");
  });

  it("only uses declared categories", () => {
    const allowed = new Set(["hpc", "networking", "systems", "ai", "security"]);
    const confs = [
      makeConference({ key: "sigcomm", title: "SIGCOMM", upstream_sub: "NW" }),
      makeConference({ key: "sc", title: "SC", upstream_sub: "DS" }),
      makeConference({ key: "neurips", title: "NeurIPS", upstream_sub: "AI" }),
    ];
    for (const conf of classify(confs, CONFIG)) {
      expect(conf.categories.every((c) => allowed.has(c))).toBe(true);
    }
  });
});

describe("apply_overrides", () => {
  it("empty overrides is a no-op", () => {
    const confs = [
      makeConference({
        key: "sigcomm",
        title: "SIGCOMM",
        editions: [
          makeEdition({
            year: 2026,
            edition_id: "sigcomm26",
            deadlines: [makeDeadline("paper", "Paper", utc(2026, 2, 6), "AoE")],
          }),
        ],
      }),
    ];
    const out = applyOverrides(confs, {});
    expect(out.map((c) => c.key)).toEqual(confs.map((c) => c.key));
    expect(deadlinesOf(out[0]).map((d) => exactAt(d).getTime())).toEqual(
      deadlinesOf(confs[0]).map((d) => exactAt(d).getTime()),
    );
  });

  it("repo overrides file applies without error", () => {
    const path = join(REPO_ROOT, "data", "overrides.yaml");
    const overrides = (loadYaml(readFileSync(path, "utf8")) as Record<string, unknown>) ?? {};
    const confs = [
      makeConference({ key: "sigcomm", title: "SIGCOMM" }),
      makeConference({
        key: "fse-sc",
        title: "FSE",
        full_name: "Fast Software Encryption",
      }),
      makeConference({
        key: "fse-se",
        title: "FSE",
        full_name: "Foundations of Software Engineering",
      }),
    ];
    const out = applyOverrides(confs, overrides);
    expect(Array.isArray(out)).toBe(true);
    const keyed = byKey(out);
    const fse2027 = editionByYear(keyed["fse-sc"], 2027);
    expect(fse2027).toMatchObject({
      link: "https://fse.iacr.org/2027/",
      place: "Maastricht, Netherlands",
      event_start: utc(2027, 5, 24, 0, 0, 0),
      event_end: utc(2027, 5, 28, 0, 0, 0),
      estimated: false,
    });
    expect(
      fse2027.deadlines.map((deadline) => ({
        label: deadline.label,
        at: exactAt(deadline).toISOString(),
      })),
    ).toEqual([
      { label: "ToSC 2026 Issue 4 submission", at: "2026-09-02T11:59:59.000Z" },
      { label: "ToSC 2027 Issue 1 submission", at: "2026-12-02T11:59:59.000Z" },
    ]);
    expect(keyed["fse-se"].editions).toEqual([]);
  });

  it("override replaces deadlines", () => {
    const confs = [
      makeConference({
        key: "mmm",
        title: "MMM",
        editions: [
          makeEdition({
            year: 2027,
            edition_id: "mmm27",
            link: "https://mmm.example/2027/",
            deadlines: [makeDeadline("paper", "Paper", utc(2026, 8, 17), "AoE")],
          }),
        ],
      }),
    ];
    const overrides = {
      conferences: {
        mmm: {
          editions: {
            2027: {
              deadlines: [
                {
                  kind: "paper",
                  label: "Regular paper submission (extended)",
                  date: "2026-08-30 23:59:00",
                  tz: "AoE",
                },
              ],
            },
          },
        },
      },
    };
    const out = applyOverrides(confs, overrides);
    const edition = out[0].editions[0];
    expect(edition.deadlines.length).toBe(1);
    expect(exactAt(edition.deadlines[0]).getTime()).toBe(utc(2026, 8, 31, 11, 59, 0).getTime());
    expect(edition.deadlines[0].label).toBe("Regular paper submission (extended)");
    expect(edition.deadlines[0].evidence?.[0]).toMatchObject({
      source_url: "https://mmm.example/2027/",
      sourceUrl: "https://mmm.example/2027/",
    });
  });

  it("override promotes an estimated edition to real and replaces deadlines", () => {
    // acisp27-est: rollforward 由来の推定版 (12/11・3/12) を公式 CFP (11/30・3/1 AoE) に訂正。
    const confs = [
      makeConference({
        key: "acisp",
        title: "ACISP",
        editions: [
          makeEdition({
            year: 2027,
            edition_id: "acisp27-est",
            estimated: true,
            deadlines: [
              makeDeadline("paper", "Paper submission", utc(2026, 12, 11, 11, 59, 59), "AoE", 1),
              makeDeadline("paper", "Paper submission", utc(2027, 3, 12, 11, 59, 59), "AoE", 2),
            ],
          }),
        ],
      }),
    ];
    const overrides = {
      conferences: {
        acisp: {
          editions: {
            2027: {
              estimated: false,
              link: "https://acisp.org/",
              place: "Melbourne, Australia",
              deadlines: [
                {
                  kind: "paper",
                  label: "Paper submission (Round 1)",
                  date: "2026-11-30 23:59:59",
                  tz: "AoE",
                },
                {
                  kind: "paper",
                  label: "Paper submission (Round 2)",
                  date: "2027-03-01 23:59:59",
                  tz: "AoE",
                },
              ],
            },
          },
        },
      },
    };
    const out = applyOverrides(confs, overrides);
    const edition = out[0].editions[0];
    expect(edition.estimated).toBe(false);
    expect(edition.link).toBe("https://acisp.org/");
    expect(edition.place).toBe("Melbourne, Australia");
    expect(edition.deadlines.length).toBe(2);
    // AoE = UTC-12: 11/30 23:59:59 AoE → 12/01 11:59:59Z、3/1 23:59:59 AoE → 3/2 11:59:59Z。
    expect(exactAt(edition.deadlines[0]).getTime()).toBe(utc(2026, 12, 1, 11, 59, 59).getTime());
    expect(exactAt(edition.deadlines[1]).getTime()).toBe(utc(2027, 3, 2, 11, 59, 59).getTime());
    expect(edition.deadlines[0].label).toBe("Paper submission (Round 1)");
    expect(edition.deadlines[1].label).toBe("Paper submission (Round 2)");
    expect(edition.deadlines[0].round).toBe(1);
    expect(edition.deadlines[1].round).toBe(2);
  });

  it("override adds missing edition", () => {
    const confs = [
      makeConference({
        key: "setta",
        title: "SETTA",
        editions: [
          makeEdition({
            year: 2025,
            edition_id: "setta25",
            deadlines: [makeDeadline("paper", "Paper", utc(2025, 8, 20), "AoE")],
          }),
        ],
      }),
    ];
    const overrides = {
      conferences: {
        setta: {
          editions: {
            2026: {
              link: "https://www.setta2026.sg",
              place: "Singapore",
              date_text: "December 2-4, 2026",
              deadlines: [
                { kind: "paper", label: "Paper submission", date: "2026-05-10", tz: "UTC" },
              ],
            },
          },
        },
      },
    };
    const out = applyOverrides(confs, overrides);
    const editions = Object.fromEntries(out[0].editions.map((e) => [e.year, e]));
    expect(editions[2026]).toBeDefined();
    const added = editions[2026];
    expect(added.estimated).toBe(false);
    expect(added.link).toBe("https://www.setta2026.sg");
    expect(added.place).toBe("Singapore");
    expect(exactAt(added.deadlines[0]).getTime()).toBe(utc(2026, 5, 10, 23, 59, 59).getTime());
    expect(exactAt(editions[2025].deadlines[0]).getTime()).toBe(utc(2025, 8, 20).getTime());
  });

  it("override date_text fills event_start when missing (#398)", () => {
    const confs = [
      makeConference({
        key: "setta",
        title: "SETTA",
        editions: [
          makeEdition({
            year: 2025,
            edition_id: "setta25",
            deadlines: [makeDeadline("paper", "Paper", utc(2025, 8, 20), "AoE")],
          }),
        ],
      }),
    ];
    const overrides = {
      conferences: {
        setta: {
          editions: {
            2026: {
              date_text: "December 2-4, 2026",
              deadlines: [{ kind: "paper", label: "Paper submission", date: "2026-05-10" }],
            },
          },
        },
      },
    };
    const out = applyOverrides(confs, overrides);
    const added = out[0].editions.find((e) => e.year === 2026);
    expect(added).toBeDefined();
    expect(added?.event_start?.toISOString()).toBe("2026-12-02T00:00:00.000Z");
    expect(added?.event_end?.toISOString()).toBe("2026-12-04T00:00:00.000Z");
  });

  it("override keeps explicit event_start over parsed date_text (#398)", () => {
    const confs = [makeConference({ key: "issta", title: "ISSTA", editions: [] })];
    const overrides = {
      conferences: {
        issta: {
          editions: {
            2027: {
              date_text: "July 2027",
              event_start: "2027-09-07",
              event_end: "2027-09-10",
            },
          },
        },
      },
    };
    const out = applyOverrides(confs, overrides);
    const ed = out[0].editions[0];
    expect(ed.event_start?.toISOString()).toBe("2027-09-07T00:00:00.000Z");
    expect(ed.event_end?.toISOString()).toBe("2027-09-10T00:00:00.000Z");
  });

  it("override leaves unparsable date_text as null event_start (#398)", () => {
    const confs = [makeConference({ key: "closer", title: "CLOSER", editions: [] })];
    const overrides = {
      conferences: {
        closer: {
          editions: {
            2027: {
              date_text: "TBD 2027",
            },
          },
        },
      },
    };
    const out = applyOverrides(confs, overrides);
    const ed = out[0].editions[0];
    expect(ed.date_text).toBe("TBD 2027");
    expect(ed.event_start).toBeNull();
    expect(ed.event_end).toBeNull();
  });

  it("override adds missing edition with custom id, estimated: true, and top-level deadline keys", () => {
    const confs = [
      makeConference({
        key: "testconf",
        title: "TESTCONF",
        editions: [],
      }),
    ];
    const overrides = {
      conferences: {
        testconf: {
          editions: {
            2027: {
              id: "testconf27-custom",
              estimated: true,
              link: "https://testconf.org/2027",
              place: "Tokyo, Japan",
              deadline: "2027-02-15 23:59:00",
              notification: "2027-04-15 23:59:00",
              tz: "UTC",
            },
          },
        },
      },
    };
    const out = applyOverrides(confs, overrides);
    expect(out[0].editions.length).toBe(1);
    const ed = out[0].editions[0];
    expect(ed.edition_id).toBe("testconf27-custom");
    expect(ed.estimated).toBe(true);
    expect(ed.link).toBe("https://testconf.org/2027");
    expect(ed.place).toBe("Tokyo, Japan");
    expect(ed.deadlines.length).toBe(2);
    expect(ed.deadlines[0].kind).toBe("paper");
    expect(ed.deadlines[1].kind).toBe("notification");
  });

  it("override updates existing edition id and top-level deadline keys", () => {
    const confs = [
      makeConference({
        key: "testconf",
        title: "TESTCONF",
        editions: [
          makeEdition({
            year: 2026,
            edition_id: "testconf26-old",
            deadlines: [makeDeadline("paper", "Old deadline", utc(2026, 1, 1), "UTC")],
          }),
        ],
      }),
    ];
    const overrides = {
      conferences: {
        testconf: {
          editions: {
            2026: {
              id: "testconf26-new",
              paper_deadline: "2026-03-01 23:59:00",
              tz: "UTC",
            },
          },
        },
      },
    };
    const out = applyOverrides(confs, overrides);
    const ed = out[0].editions[0];
    expect(ed.edition_id).toBe("testconf26-new");
    expect(ed.deadlines.length).toBe(1);
    expect(ed.deadlines[0].kind).toBe("paper");
    expect(exactAt(ed.deadlines[0]).toISOString()).toBe("2026-03-01T23:59:00.000Z");
  });

  it("override updates or deletes rank schemes cleanly (#288)", () => {
    const confs = [
      makeConference({
        key: "testrank",
        title: "TESTRANK",
        rank: { ccf: "B", core: "B", thcpl: "B" },
      }),
    ];
    const overrides = {
      conferences: {
        testrank: {
          rank: {
            ccf: null, // delete
            thcpl: "", // delete
            core: " A* ", // update & trim
            era: " A ", // add
          },
        },
      },
    };
    const out = applyOverrides(confs, overrides);
    expect(out[0].rank).toEqual({
      core: "A*",
      era: "A",
    });
    expect(out[0].rank.ccf).toBeUndefined();
    expect(out[0].rank.thcpl).toBeUndefined();
  });

  it("preserves explicit event_end when event_start is absent (#735)", () => {
    const conf = makeConference({
      key: "test-conf",
      title: "Test Conf",
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "test-26",
          date_text: "October 12-15, 2026",
          event_start: null,
          event_end: null,
        }),
      ],
    });
    const overrides = {
      conferences: {
        "test-conf": {
          editions: {
            2026: {
              date_text: "October 12-15, 2026",
              event_end: "2026-10-18", // Explicitly extended end date
            },
          },
        },
      },
    };
    const out = applyOverrides([conf], overrides);
    const ed = out[0].editions[0];
    expect(ed.event_start).toEqual(new Date(Date.UTC(2026, 9, 12)));
    // event_end must remain the explicit override value (Oct 18), NOT overwritten to Oct 15
    expect(ed.event_end).toEqual(new Date(Date.UTC(2026, 9, 18)));
  });

  it("derives event_end from date_text range when event_start is explicitly provided (#735)", () => {
    const conf = makeConference({
      key: "test-conf",
      title: "Test Conf",
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "test-26",
          date_text: "October 12-16, 2026",
          event_start: null,
          event_end: null,
        }),
      ],
    });
    const overrides = {
      conferences: {
        "test-conf": {
          editions: {
            2026: {
              date_text: "October 12-16, 2026",
              event_start: "2026-10-12",
            },
          },
        },
      },
    };
    const out = applyOverrides([conf], overrides);
    const ed = out[0].editions[0];
    expect(ed.event_start).toEqual(new Date(Date.UTC(2026, 9, 12)));
    // event_end must be derived from date_text (Oct 16), NOT left as null
    expect(ed.event_end).toEqual(new Date(Date.UTC(2026, 9, 16)));
  });

  it("disambiguates patches for conferences with multiple editions in the same year (#735)", () => {
    const edSpring = makeEdition({
      year: 2026,
      edition_id: "workshop-2026-03",
      place: "Tokyo",
      link: "https://example.com/spring",
    });
    const edAutumn = makeEdition({
      year: 2026,
      edition_id: "workshop-2026-09",
      place: "Nagoya",
      link: "https://example.com/autumn",
    });
    const conf = makeConference({
      key: "workshop",
      title: "Workshop",
      editions: [edSpring, edAutumn],
    });

    // 1. Patch keyed by edition_id patches only that edition
    const overrides1 = {
      conferences: {
        workshop: {
          editions: {
            "workshop-2026-09": {
              link: "https://example.com/autumn-new",
              place: "Okinawa",
            },
          },
        },
      },
    };
    const out1 = applyOverrides([conf], overrides1)[0];
    expect(out1.editions).toHaveLength(2);
    expect(out1.editions[0].link).toBe("https://example.com/spring");
    expect(out1.editions[0].place).toBe("Tokyo");
    expect(out1.editions[1].link).toBe("https://example.com/autumn-new");
    expect(out1.editions[1].place).toBe("Okinawa");

    // 2. Patch keyed by year with id matches only that edition and does not overwrite others with duplicate IDs
    const overrides2 = {
      conferences: {
        workshop: {
          editions: {
            2026: {
              id: "workshop-2026-09",
              place: "Kyoto",
            },
          },
        },
      },
    };
    const out2 = applyOverrides([conf], overrides2)[0];
    expect(out2.editions).toHaveLength(2);
    expect(out2.editions[0].edition_id).toBe("workshop-2026-03");
    expect(out2.editions[0].place).toBe("Tokyo");
    expect(out2.editions[1].edition_id).toBe("workshop-2026-09");
    expect(out2.editions[1].place).toBe("Kyoto");
  });
});

describe("rollforward", () => {
  function staleConference(): Conference {
    return makeConference({
      key: "sc",
      title: "SC",
      upstream_sub: "DS",
      editions: [
        makeEdition({
          year: 2025,
          edition_id: "sc25",
          date_text: "November 16-21, 2025",
          event_start: new Date(Date.UTC(2025, 10, 16)),
          event_end: new Date(Date.UTC(2025, 10, 21)),
          deadlines: [
            makeDeadline("abstract", "Abstract", utc(2025, 9, 5, 11, 59, 59), "AoE"),
            makeDeadline("paper", "Paper", utc(2025, 9, 12, 11, 59, 0), "AoE"),
          ],
        }),
      ],
    });
  }

  it("adds one estimated edition", () => {
    const conf = staleConference();
    const out = byKey(rollforward([conf], TODAY, CONFIG)).sc;
    const estimated = out.editions.filter((ed) => ed.estimated);
    expect(estimated.length).toBe(1);
    expect(out.editions.filter((ed) => !ed.estimated).length).toBe(1);

    const paper = estimated[0].deadlines.filter((d) => d.kind === "paper");
    expect(paper.length).toBeGreaterThan(0);
    const expected = new Date(utc(2025, 9, 12, 11, 59, 0).getTime() + 364 * 86_400_000);
    expect(exactAt(paper[0]).getTime()).toBe(expected.getTime());
    expect(estimated[0].estimate).toMatchObject({
      point_estimate: "2026-09-11",
      window_start: "2026-06-12",
      window_end: "2026-12-11",
      source_editions: [2025],
      method: "median-interval",
      confidence: "low",
    });
  });

  it("estimated edition year agrees with the dates it carries", () => {
    const conf = makeConference({
      key: "sac",
      title: "SAC",
      upstream_sub: "SE",
      editions: [
        makeEdition({
          year: 2025,
          edition_id: "sac25",
          deadlines: [makeDeadline("paper", "R1", utc(2025, 1, 28, 11, 59, 59), "AoE")],
        }),
        makeEdition({
          year: 2026,
          edition_id: "sac26",
          deadlines: [
            makeDeadline("paper", "R1", utc(2025, 5, 12, 11, 59, 59), "AoE"),
            makeDeadline("paper", "R2", utc(2026, 2, 3, 11, 59, 59), "AoE", 2),
          ],
        }),
      ],
    });
    const out = byKey(rollforward([conf], TODAY, CONFIG)).sac;
    const estimated = out.editions.filter((ed) => ed.estimated);
    expect(estimated.length).toBe(1);
    const edition = estimated[0];
    expect(edition.deadlines.length).toBeGreaterThan(0);
    for (const dl of edition.deadlines) {
      expect(Math.abs(exactAt(dl).getUTCFullYear() - edition.year)).toBeLessThanOrEqual(1);
    }
  });

  it("does not touch a conference with a future edition", () => {
    const conf = makeConference({
      key: "nsdi",
      title: "NSDI",
      upstream_sub: "NW",
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "nsdi26",
          deadlines: [makeDeadline("paper", "Paper", utc(2025, 9, 19, 3), "UTC-7")],
        }),
        makeEdition({
          year: 2027,
          edition_id: "nsdi27",
          deadlines: [makeDeadline("paper", "Paper", utc(2026, 9, 17, 3), "UTC-4", 2)],
        }),
      ],
    });
    const before = conf;
    const out = byKey(rollforward([conf], TODAY, CONFIG)).nsdi;
    expect(out.editions.some((ed) => ed.estimated)).toBe(false);
    expect(out.editions.length).toBe(before.editions.length);
    expect(new Set(out.editions.map((ed) => ed.year))).toEqual(new Set([2026, 2027]));
  });

  it("skips when only the event is still ahead", () => {
    const conf = makeConference({
      key: "imc",
      title: "IMC",
      upstream_sub: "NW",
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "imc26",
          event_start: new Date(Date.UTC(2026, 9, 12)),
          event_end: new Date(Date.UTC(2026, 9, 16)),
          deadlines: [makeDeadline("paper", "Cycle 2", utc(2026, 4, 29, 11, 59, 59), "AoE", 2)],
        }),
      ],
    });
    const out = byKey(rollforward([conf], TODAY, CONFIG)).imc;
    expect(out.editions.some((ed) => ed.estimated)).toBe(false);
    expect(out.editions.map((ed) => ed.year)).toEqual([2026]);
  });

  it("does not carry the source edition's evidence/verification onto an estimated deadline (#732)", () => {
    const sourced = makeDeadline("paper", "Paper", utc(2025, 7, 15, 11, 59, 59), "AoE");
    sourced.evidence = [
      {
        source_name: "aideadlines",
        source_url: "https://example.org/2025",
        observed_at: "",
        original_value: "2025-07-15",
        confidence: "official",
        sourceClass: "official-cfp",
        contentHash: "abc123",
        verifiedAt: "2025-06-01T00:00:00Z",
        verifiedFields: ["date"],
      },
    ];
    sourced.verification = {
      official_url: "https://example.org/2025",
      last_attempt_at: "2025-06-01T00:00:00Z",
      last_verified_at: "2025-06-01T00:00:00Z",
      next_check_at: "2025-07-01T00:00:00Z",
      content_hash: "abc123",
      status: "verified",
      source_class: "official-cfp",
    };
    const conf = makeConference({
      key: "ev",
      title: "EV",
      editions: [makeEdition({ year: 2025, edition_id: "ev25", deadlines: [sourced] })],
    });
    const out = byKey(rollforward([conf], TODAY, CONFIG)).ev;
    const estimated = out.editions.filter((ed) => ed.estimated);
    expect(estimated.length).toBe(1);
    const paper = estimated[0].deadlines.find((d) => d.kind === "paper")!;
    // 前年の実観測に紐づく来歴は推定日には引き継がない。引き継ぐと build.ts の
    // evidenceOf が estimated 用の sourceClass:"assumption" 分岐に到達できず、
    // 捏造した日付が「公式検証済み」として配信されてしまう。
    expect(paper.evidence).toBeUndefined();
    expect(paper.verification).toBeUndefined();
  });

  it("does not jump multiple years ahead when one interval spans a data gap (#732)", () => {
    const conf = makeConference({
      key: "fccm",
      title: "FCCM",
      editions: [
        makeEdition({
          year: 2022,
          edition_id: "fccm22",
          deadlines: [makeDeadline("paper", "Paper", utc(2022, 1, 4, 11, 59, 59), "AoE")],
        }),
        makeEdition({
          year: 2024,
          edition_id: "fccm24",
          deadlines: [makeDeadline("paper", "Paper", utc(2024, 1, 10, 11, 59, 59), "AoE")],
        }),
        makeEdition({
          year: 2025,
          edition_id: "fccm25",
          deadlines: [makeDeadline("paper", "Paper", utc(2025, 1, 18, 11, 59, 59), "AoE")],
        }),
      ],
    });
    const out = byKey(rollforward([conf], TODAY, CONFIG)).fccm;
    const estimated = out.editions.filter((ed) => ed.estimated);
    expect(estimated.length).toBe(1);
    // 2022→2024 は版欠落による約2年ギャップ、2024→2025 は正常な1年間隔。中央値を
    // そのまま使うと約1.5年周期に丸まり、2028 まで2〜3年分の版を飛ばしていた。
    expect(estimated[0].year).toBe(2027);
    const paper = estimated[0].deadlines.find((d) => d.kind === "paper")!;
    expect(exactAt(paper).getUTCFullYear()).toBe(2027);
  });

  it("edition-year advance stays correct for a slightly-over-annual cadence (ICAPS-shaped, #732)", () => {
    // 実データの ICAPS 型: 版が2つ(単一区間なので #732 の整合性チェックは対象外)、
    // 区間が365日よりやや長い(約399日)。#732 の調査中に「shift/365.25 の丸めは
    // 誤りだ」と誤って判断し、steps(進めた区間数)や暦年差から年数を逆算する
    // 代替実装を検討したが、いずれも独立反証レビューで実データに対する劣化が
    // 実測された(本ケースは steps=1 と Math.round(399/365.25)=1 がたまたま
    // 一致するため両案とも通るが、下のテストで隔年開催との非両立が判明する)。
    // 既存の Math.round(shift/365.25) をそのまま維持することが正しい。
    const conf = makeConference({
      key: "icapslike",
      title: "ICAPSLIKE",
      editions: [
        makeEdition({
          year: 2025,
          edition_id: "icapslike25",
          deadlines: [makeDeadline("paper", "Paper", utc(2024, 11, 2, 11, 59, 59), "AoE")],
        }),
        makeEdition({
          year: 2026,
          edition_id: "icapslike26",
          deadlines: [makeDeadline("paper", "Paper", utc(2025, 12, 9, 11, 59, 59), "AoE")],
        }),
      ],
    });
    const out = byKey(rollforward([conf], TODAY, CONFIG)).icapslike;
    const estimated = out.editions.filter((ed) => ed.estimated);
    expect(estimated.length).toBe(1);
    expect(estimated[0].year).toBe(2027);
  });

  it("edition-year advance counts full years, not interval hops, for a genuinely biennial cadence (ICCV-shaped, #732)", () => {
    // 実データの ICCV 型: 隔年開催 (2021, 2023, 2025)。区間は約728日で標本間の
    // 比率は約1.01(整合性チェックの対象外、正常な隔年周期)。steps は1回の区間
    // 前進で足りる(steps=1)が、その区間自体が2年分なので年号は+2しなければ
    // ならない。steps をそのまま年数として使う代替実装は、この隔年会議を
    // +1年(誤り)にしてしまうことが実測で判明した — Math.round(shift/365.25)
    // はこの2年区間を正しく2年と数えるため、変更せず維持する。
    const conf = makeConference({
      key: "iccvlike",
      title: "ICCVLIKE",
      editions: [
        makeEdition({
          year: 2021,
          edition_id: "iccvlike21",
          deadlines: [makeDeadline("paper", "Paper", utc(2021, 3, 18, 6, 59, 59), "AoE")],
        }),
        makeEdition({
          year: 2023,
          edition_id: "iccvlike23",
          deadlines: [makeDeadline("paper", "Paper", utc(2023, 3, 8, 23, 59, 59), "AoE")],
        }),
        makeEdition({
          year: 2025,
          edition_id: "iccvlike25",
          deadlines: [makeDeadline("paper", "Paper", utc(2025, 3, 8, 9, 59, 59), "AoE")],
        }),
      ],
    });
    const out = byKey(rollforward([conf], TODAY, CONFIG)).iccvlike;
    const estimated = out.editions.filter((ed) => ed.estimated);
    expect(estimated.length).toBe(1);
    expect(estimated[0].year).toBe(2027);
  });

  it("does not trust a negative interval when an edition's deadline is chronologically out of order (#732)", () => {
    // 版年号順に並べた締切が実際の時系列と食い違う(2024年版の締切が2023年版
    // より早い)と、区間の1つが負になる。負の区間だと比率判定 (max/min) が
    // 符号のせいで素通りすることが判明したため、非正の区間があれば安全な
    // 既定値(364日)にフォールバックする。素朴に中央値(258.5日)を使うと
    // 2026年版という誤った推定になる。
    const conf = makeConference({
      key: "negtest",
      title: "NEGTEST",
      editions: [
        makeEdition({
          year: 2023,
          edition_id: "negtest23",
          deadlines: [makeDeadline("paper", "Paper", utc(2024, 1, 1, 0, 0, 0), "AoE")],
        }),
        makeEdition({
          year: 2024,
          edition_id: "negtest24",
          deadlines: [makeDeadline("paper", "Paper", utc(2023, 3, 15, 0, 0, 0), "AoE")],
        }),
        makeEdition({
          year: 2025,
          edition_id: "negtest25",
          deadlines: [makeDeadline("paper", "Paper", utc(2025, 6, 1, 0, 0, 0), "AoE")],
        }),
      ],
    });
    const out = byKey(rollforward([conf], TODAY, CONFIG)).negtest;
    const estimated = out.editions.filter((ed) => ed.estimated);
    expect(estimated.length).toBe(1);
    expect(estimated[0].year).toBe(2027);
  });

  it("interval_lookback_editions: 0 uses no reference editions rather than every edition (#732)", () => {
    const conf = makeConference({
      key: "lb",
      title: "LB",
      editions: [
        makeEdition({
          year: 2020,
          edition_id: "lb20",
          deadlines: [makeDeadline("paper", "Paper", utc(2020, 6, 1, 12, 0, 0), "AoE")],
        }),
        makeEdition({
          year: 2025,
          edition_id: "lb25",
          deadlines: [makeDeadline("paper", "Paper", utc(2025, 6, 1, 12, 0, 0), "AoE")],
        }),
        makeEdition({
          year: 2026,
          edition_id: "lb26",
          deadlines: [makeDeadline("paper", "Paper", utc(2026, 6, 1, 12, 0, 0), "AoE")],
        }),
      ],
    });
    const cfg = {
      ...CONFIG,
      rollforward: {
        ...(CONFIG.rollforward as Record<string, unknown>),
        interval_lookback_editions: 0,
      },
    };
    const out = byKey(rollforward([conf], TODAY, cfg)).lb;
    const estimated = out.editions.filter((ed) => ed.estimated);
    expect(estimated.length).toBe(1);
    expect(estimated[0].estimate?.source_editions).toEqual([]);
    const paper = estimated[0].deadlines.find((d) => d.kind === "paper")!;
    expect(exactAt(paper).getTime()).toBe(utc(2027, 5, 31, 12, 0, 0).getTime());
  });

  it("leaves conferences without deadlines alone", () => {
    const conf = makeConference({
      key: "iots",
      title: "IOTS",
      editions: [
        makeEdition({
          year: 2025,
          edition_id: "iots25",
          event_start: new Date(Date.UTC(2025, 11, 3)),
          event_end: new Date(Date.UTC(2025, 11, 5)),
          source: "local",
        }),
      ],
    });
    const out = byKey(rollforward([conf], TODAY, CONFIG)).iots;
    expect(deadlinesOf(out).some((d) => d.kind === "paper")).toBe(false);
  });
});

describe("select", () => {
  it("keeps unranked conference when configured", () => {
    if (!((CONFIG.rank_filter as Record<string, unknown>)?.keep_if_no_rank ?? true)) {
      return;
    }
    const conf = makeConference({
      key: "isc-hpc",
      title: "ISC High Performance",
      rank: {},
      categories: ["hpc"],
      sources: ["local"],
      editions: [
        makeEdition({
          year: 2027,
          edition_id: "isc27",
          event_start: new Date(Date.UTC(2027, 5, 7)),
          event_end: new Date(Date.UTC(2027, 5, 11)),
          source: "local",
        }),
      ],
    });
    const out = select([conf], CONFIG);
    expect(out.map((c) => c.key)).toEqual(["isc-hpc"]);
  });

  it("drops a conference with neither deadline nor meeting date", () => {
    const bare = makeConference({
      key: "hpsr",
      title: "HPSR",
      categories: ["networking"],
      sources: ["local"],
    });
    const linkOnly = makeConference({
      key: "ieice-ns",
      title: "IEICE NS",
      categories: ["networking"],
      sources: ["local"],
      editions: [makeEdition({ year: 2026, edition_id: "ns26", source: "local" })],
    });
    const dated = makeConference({
      key: "p4-workshop",
      title: "P4 Workshop",
      categories: ["networking"],
      sources: ["local"],
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "p4ws26",
          event_start: new Date(Date.UTC(2026, 9, 12)),
          event_end: new Date(Date.UTC(2026, 9, 12)),
          source: "local",
        }),
      ],
    });
    const endOnly = makeConference({
      key: "end-only-conf",
      title: "End Only Conf",
      categories: ["networking"],
      sources: ["local"],
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "eoc26",
          event_start: null,
          event_end: new Date(Date.UTC(2026, 9, 15)),
          source: "local",
        }),
      ],
    });
    const kept = new Set(select([bare, linkOnly, dated, endOnly], CONFIG).map((c) => c.key));
    expect(kept).toEqual(new Set(["p4-workshop", "end-only-conf"]));
  });

  it("keeps taxonomy venues despite low rank", () => {
    const conf = makeConference({
      key: "systor",
      title: "SYSTOR",
      rank: { ccf: "C", core: "N" },
      categories: ["systems"],
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "systor26",
          event_start: new Date(Date.UTC(2026, 8, 8)),
          event_end: new Date(Date.UTC(2026, 8, 9)),
          source: "ccfddl",
        }),
      ],
    });
    const bareCfg = {
      categories: { systems: "Systems" },
      rank_filter: { ccf: ["A", "B"], keep_if_no_rank: true, always_keep: [] },
      taxonomy: {},
    };
    expect(select([conf], bareCfg)).toEqual([]);
    const out = select([conf], CONFIG);
    expect(out.map((c) => c.key)).toEqual(["systor"]);
  });

  it("keeps every taxonomy venue key", () => {
    const venues: string[] = [];
    for (const rule of Object.values((CONFIG.taxonomy as Record<string, unknown>) ?? {})) {
      if (typeof rule === "object" && rule !== null) {
        venues.push(...(((rule as Record<string, unknown>).venues as string[] | null) ?? []));
      }
    }
    expect(venues.length).toBeGreaterThan(0);
    const confs = venues.map((key) =>
      makeConference({
        key,
        title: key.toUpperCase(),
        rank: { ccf: "C", core: "N" },
        categories: ["systems"],
        editions: [
          makeEdition({
            year: 2026,
            edition_id: `${key}26`,
            event_start: new Date(Date.UTC(2026, 8, 1)),
            event_end: new Date(Date.UTC(2026, 8, 2)),
            source: "ccfddl",
          }),
        ],
      }),
    );
    const kept = new Set(select(confs, CONFIG).map((c) => c.key));
    expect(kept).toEqual(new Set(venues));
  });

  it("keeps every extra.yaml key (venues 名指しは hasDates なしでも残る)", () => {
    const confs = parseFile(DEFAULT_PATH);
    expect(confs.length).toBeGreaterThan(0);
    const kept = new Set(select(confs, CONFIG).map((c) => c.key));
    const missing = confs.map((c) => c.key).filter((k) => !kept.has(k));
    expect(missing).toEqual([]);
  });
});

describe("rankOk", () => {
  it("matches case-insensitively on scheme names and rank values", () => {
    const conf1 = makeConference({
      key: "sigcomm",
      title: "SIGCOMM",
      rank: { ccf: "a", core: "a*" },
    });
    expect(rankOk(conf1, { CCF: ["A", "B"] }, false)).toBe(true);
    expect(rankOk(conf1, { CORE: ["A*"] }, false)).toBe(true);
    expect(rankOk(conf1, { ccf: ["B"] }, false)).toBe(false);
  });

  it("handles whitespace and absent rank tokens correctly", () => {
    const confNone = makeConference({
      key: "fake",
      title: "Fake",
      rank: { ccf: " NONE ", core: " - " },
    });
    // With absent rank tokens, conference is treated as having no rank
    expect(rankOk(confNone, { ccf: ["A"] }, true)).toBe(true);
    expect(rankOk(confNone, { ccf: ["A"] }, false)).toBe(false);
  });

  it("returns true when schemes are empty", () => {
    const conf = makeConference({
      key: "any",
      title: "Any",
    });
    expect(rankOk(conf, {}, false)).toBe(true);
  });
});

describe("sanitize_editions", () => {
  it("drops paper after event end", () => {
    const conf = makeConference({
      key: "icassp",
      title: "ICASSP",
      editions: [
        makeEdition({
          year: 2025,
          edition_id: "icassp25",
          event_start: new Date(Date.UTC(2025, 3, 6)),
          event_end: new Date(Date.UTC(2025, 3, 11)),
          deadlines: [
            makeDeadline("paper", "Paper submission", utc(2024, 9, 12, 6, 59, 59)),
            makeDeadline("paper", "Paper Submission", utc(2025, 9, 18, 6, 59, 59)),
            makeDeadline("camera_ready", "Camera", utc(2025, 5, 1, 0, 0, 0)),
          ],
        }),
      ],
    });
    const out = sanitizeEditions([conf])[0];
    const kindsTimes = out.editions[0].deadlines.map(
      (d) => [d.kind, exactAt(d).getTime()] as const,
    );
    expect(kindsTimes).toContainEqual(["paper", utc(2024, 9, 12, 6, 59, 59).getTime()]);
    expect(kindsTimes).not.toContainEqual(["paper", utc(2025, 9, 18, 6, 59, 59).getTime()]);
    expect(kindsTimes.some(([k]) => k === "camera_ready")).toBe(true);
  });

  it("sanitize after overrides in pipeline shape", () => {
    const conf = makeConference({
      key: "uai",
      title: "UAI",
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "uai26",
          date_text: "August 17-21, 2025",
          event_start: new Date(Date.UTC(2025, 7, 17)),
          event_end: new Date(Date.UTC(2025, 7, 21)),
          deadlines: [makeDeadline("paper", "Paper submission", utc(2026, 2, 25, 11, 59, 59))],
        }),
      ],
    });
    const overrides = {
      conferences: {
        uai: {
          editions: {
            2026: {
              date_text: "August 17-21, 2026",
              event_start: "2026-08-17",
              event_end: "2026-08-21",
            },
          },
        },
      },
    };
    const out = sanitizeEditions(applyOverrides([conf], overrides))[0];
    const ed = out.editions[0];
    expect(ed.event_start?.toISOString().slice(0, 10)).toBe("2026-08-17");
    expect(ed.event_end?.toISOString().slice(0, 10)).toBe("2026-08-21");
    expect(ed.deadlines.length).toBe(1);
  });

  it("drops paper after event start when event_end is null", () => {
    const conf = makeConference({
      key: "one-day-symposium",
      title: "One Day Symposium",
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "ods26",
          event_start: utc(2026, 5, 10, 0, 0, 0),
          event_end: null,
          deadlines: [
            makeDeadline("paper", "Valid Paper Submission", utc(2026, 3, 1, 23, 59, 59)),
            makeDeadline("paper", "Invalid Late Submission", utc(2026, 6, 1, 23, 59, 59)),
            makeDeadline("notification", "Notification", utc(2026, 4, 1, 23, 59, 59)),
          ],
        }),
      ],
    });
    const out = sanitizeEditions([conf])[0];
    const deadlines = out.editions[0].deadlines;
    expect(deadlines.map((d) => d.label)).toEqual(["Valid Paper Submission", "Notification"]);
  });
});

describe("local real edition suppresses same year estimate", () => {
  it("official 2026 CFP replaces a roll-forward estimate", () => {
    const upstream = makeConference({
      key: "log",
      title: "LOG",
      identity: { venueId: "log" },
      rank: { ccf: "N" },
      categories: ["ai"],
      sources: ["ccfddl"],
      editions: [
        makeEdition({
          year: 2025,
          edition_id: "log25",
          event_start: new Date(Date.UTC(2025, 11, 10)),
          event_end: new Date(Date.UTC(2025, 11, 12)),
          deadlines: [makeDeadline("paper", "Paper submission", utc(2025, 8, 30, 11, 59, 59))],
          source: "ccfddl",
        }),
      ],
    });
    const local = makeConference({
      key: "log",
      title: "LOG",
      identity: { venueId: "log" },
      categories: ["ai"],
      sources: ["local"],
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "log26",
          event_start: new Date(Date.UTC(2026, 10, 20)),
          event_end: new Date(Date.UTC(2026, 10, 22)),
          deadlines: [makeDeadline("paper", "Full Paper", utc(2026, 8, 7, 11, 59, 59))],
          source: "local",
        }),
      ],
    });
    const conf = mergeSources([[local], [upstream]], CONFIG)[0];
    const rolled = rollforward([conf], TODAY, CONFIG)[0];
    const years = new Set(rolled.editions.map((e) => `${e.year}:${e.estimated}`));
    expect(years.has("2026:false")).toBe(true);
    expect(years.has("2026:true")).toBe(false);
  });
});

describe("apply_aliases", () => {
  it("rewrites keys before name matching", () => {
    const groups: Conference[][] = [
      [makeConference({ key: "kdd", title: "KDD", sources: ["ccfddl"] })],
      [makeConference({ key: "sigkdd", title: "SIGKDD", sources: ["aideadlines"] })],
    ];
    const aliased = applyAliases(groups, { sigkdd: "kdd" });
    expect(aliased[1][0].key).toBe("kdd");
  });

  it("handles null and undefined groups gracefully", () => {
    expect(applyAliases(null, {})).toEqual([]);
    expect(applyAliases(undefined, {})).toEqual([]);
    expect(applyAliases([[makeConference({ key: "kdd", title: "KDD" })]], null)).toHaveLength(1);
  });

  it("resolves multi-hop alias chains and merges all sources into canonical key (#734)", () => {
    const a = makeConference({ key: "alpha", title: "Alpha", sources: ["source-a"] });
    const b = makeConference({ key: "beta", title: "Beta", sources: ["source-b"] });
    const c = makeConference({ key: "gamma", title: "Gamma", sources: ["source-c"] });
    const aliases = { alpha: "beta", beta: "gamma" };

    const aliased = applyAliases([[a], [b], [c]], aliases);
    expect(aliased[0][0].key).toBe("gamma");
    expect(aliased[1][0].key).toBe("gamma");
    expect(aliased[2][0].key).toBe("gamma");
    expect(aliased[0][0].identity?.aliases).toEqual(["alpha", "beta"]);
    expect(aliased[1][0].identity?.aliases).toEqual(["alpha", "beta"]);
    // Unaliased canonical conference gamma is untouched
    expect(aliased[2][0].identity?.aliases).toBeUndefined();

    const merged = mergeSources(aliased, {});
    expect(merged).toHaveLength(1);
    expect(merged[0].key).toBe("gamma");
    expect(new Set(merged[0].sources)).toEqual(new Set(["source-a", "source-b", "source-c"]));
  });

  it("does not merge unrelated conferences sharing target key when alias exists (#734)", () => {
    const c1 = makeConference({
      key: "target",
      title: "Conference One",
      sources: ["source-1"],
      link: "https://one.example/",
    });
    const c2 = makeConference({
      key: "target",
      title: "Conference Two",
      sources: ["source-2"],
      link: "https://two.example/",
    });
    const aliases = { alias_conf: "target" };

    const aliased = applyAliases([[c1], [c2]], aliases);
    // Neither c1 nor c2 was aliased, so neither receives aliases
    expect(aliased[0][0].identity?.aliases).toBeUndefined();
    expect(aliased[1][0].identity?.aliases).toBeUndefined();

    const merged = mergeSources(aliased, {});
    expect(merged).toHaveLength(2);
    expect(new Set(merged.map((c) => c.key))).not.toContain("target");
  });

  it("prevents transitive bridging across conferences with explicit identity split (#734)", () => {
    // Left and Right have conflicting sourceIds for ccfddl -> explicitIdentitySplit
    const left = makeConference({
      key: "split",
      title: "Split Conference",
      sources: ["ccfddl"],
      identity: { sourceIds: { ccfddl: "DS/sec" }, officialDomains: ["sec.example"] },
    });
    const right = makeConference({
      key: "split",
      title: "Split Conference",
      sources: ["local"],
      identity: { sourceIds: { ccfddl: "SC/sec" }, officialDomains: ["sec.example"] },
    });
    // Bridge has matching official domain and name, but no ccfddl sourceId
    const bridge = makeConference({
      key: "split",
      title: "Split Conference",
      sources: ["aideadlines"],
      identity: { officialDomains: ["sec.example"] },
    });

    // Test order 1: [left, right, bridge]
    const merged1 = mergeSources([[left], [right], [bridge]], {});
    expect(merged1.length).toBeGreaterThanOrEqual(2);
    for (const conf of merged1) {
      // left and right must NEVER be merged together into the same conference
      expect(conf.sources.includes("ccfddl") && conf.sources.includes("local")).toBe(false);
    }

    // Test order 2: [bridge, left, right]
    const merged2 = mergeSources([[bridge], [left], [right]], {});
    expect(merged2.length).toBeGreaterThanOrEqual(2);
    for (const conf of merged2) {
      expect(conf.sources.includes("ccfddl") && conf.sources.includes("local")).toBe(false);
    }
  });

  it("prevents collision disambiguation from clashing with existing canonical single conference (#734)", () => {
    // Existing single conference with key "sec-sc"
    const existing = makeConference({
      key: "sec-sc",
      title: "SEC SC Canonical",
      sources: ["local"],
    });
    // Two conferences colliding on "sec", where one derives collision suffix "sc"
    const c1 = makeConference({
      key: "sec",
      title: "SEC",
      upstream_sub: "sc",
      sources: ["ccfddl"],
    });
    const c2 = makeConference({
      key: "sec",
      title: "SEC",
      upstream_sub: "ds",
      sources: ["ccfddl"],
    });

    const merged = mergeSources([[existing], [c1], [c2]], {});
    expect(merged).toHaveLength(3);
    const keys = merged.map((c) => c.key);
    expect(new Set(keys).size).toBe(3);
    // "sec-sc" belongs to existing, c1 gets disambiguated suffix e.g. "sec-sc-2"
    expect(keys).toContain("sec-sc");
    expect(keys).toContain("sec-ds");
    expect(keys).toContain("sec-sc-2");
  });
});

describe("conferencesFromJson & defensive merge operations", () => {
  it("conferencesFromJson restores date-only deadlines without an instant", () => {
    const confs = conferencesFromJson({
      conferences: [
        {
          key: "date-only",
          title: "Date Only",
          editions: [
            {
              year: 2026,
              deadlines: [
                {
                  kind: "paper",
                  precision: "date-only",
                  local_date: "2026-08-24",
                },
              ],
            },
          ],
        },
      ],
    });
    expect(confs[0].editions[0].deadlines[0]).toMatchObject({
      precision: "date-only",
      local_date: "2026-08-24",
    });
    expect(confs[0].editions[0].deadlines[0]).not.toHaveProperty("at_utc");
  });

  it("conferencesFromJson preserves optional venue and edition identity", () => {
    const [conf] = conferencesFromJson({
      conferences: [
        {
          key: "venue",
          title: "Venue",
          identity: {
            venueId: "venue-id",
            dblpKey: "conf/venue",
            officialDomains: ["venue.example"],
            aliases: ["venue-conf"],
            sourceIds: { ccfddl: "venue", aideadlines: "venue-conf" },
          },
          editions: [
            {
              year: 2026,
              id: "venue26",
              identity: { editionId: "venue-2026", officialUrls: ["https://venue.example/2026"] },
            },
          ],
        },
      ],
    });
    expect(conf.identity).toEqual({
      venueId: "venue-id",
      dblpKey: "conf/venue",
      officialDomains: ["venue.example"],
      aliases: ["venue-conf"],
      sourceIds: { aideadlines: "venue-conf", ccfddl: "venue" },
    });
    expect(conf.editions[0].identity).toEqual({
      editionId: "venue-2026",
      officialUrls: ["https://venue.example/2026"],
    });
  });

  it("conferencesFromJson restores snake_case venue and edition identity (#764)", () => {
    const [conf] = conferencesFromJson({
      conferences: [
        {
          key: "venue",
          title: "Venue",
          identity: {
            venue_id: "venue-id",
            dblp_key: "conf/venue",
            official_domains: ["venue.example"],
            source_ids: { local: "abc" },
          },
          editions: [
            {
              year: 2026,
              id: "venue26",
              identity: {
                edition_id: "venue-2026",
                official_urls: ["https://venue.example/2026"],
                source_ids: { local: "abc-2026" },
              },
            },
          ],
        },
      ],
    });
    expect(conf.identity).toEqual({
      venueId: "venue-id",
      dblpKey: "conf/venue",
      officialDomains: ["venue.example"],
      sourceIds: { local: "abc" },
    });
    expect(conf.editions[0].identity).toEqual({
      editionId: "venue-2026",
      officialUrls: ["https://venue.example/2026"],
      sourceIds: { local: "abc-2026" },
    });
  });

  it("conferencesFromJson handles null, undefined, and non-object inputs", () => {
    expect(conferencesFromJson(null)).toEqual([]);
    expect(conferencesFromJson(undefined)).toEqual([]);
    expect(conferencesFromJson({} as any)).toEqual([]);
    expect(conferencesFromJson({ conferences: null } as any)).toEqual([]);
    expect(conferencesFromJson({ conferences: [null, undefined, "invalid", 123] } as any)).toEqual(
      [],
    );
  });

  it("conferencesFromJson parses valid and recovers from corrupted child elements", () => {
    const payload = {
      conferences: [
        {
          key: "test-conf",
          title: "Test Conf",
          full_name: "Test Conference",
          link: "https://example.com",
          rank: { ccf: "A" },
          tags: ["hpc"],
          categories: ["hpc"],
          sources: ["local"],
          editions: [
            null,
            {
              year: 2026,
              id: "test26",
              link: "https://example.com/26",
              place: "Tokyo",
              date_text: "2026-10-01",
              event_start: "2026-10-01",
              event_end: "2026-10-03",
              estimated: false,
              source: "local",
              deadlines: [
                null,
                {
                  kind: "paper",
                  label: "Submission",
                  utc: "2026-08-01 23:59:59",
                  tz_raw: "UTC",
                  round: 1,
                  comment: "Regular",
                },
                {
                  kind: "camera_ready",
                  label: "Camera Ready",
                  utc: "invalid-utc",
                },
              ],
            },
          ],
        },
      ],
    };
    const confs = conferencesFromJson(payload as any);
    expect(confs).toHaveLength(1);
    expect(confs[0].key).toBe("test-conf");
    expect(confs[0].editions).toHaveLength(1);
    expect(confs[0].editions[0].deadlines).toHaveLength(1);
    expect(confs[0].editions[0].deadlines[0].kind).toBe("paper");
  });

  it("conferencesFromJson normalizes non-array tags/categories/sources (strings) without throwing (#366)", () => {
    const payload = {
      conferences: [
        {
          key: "test-conf",
          title: "Test Conf",
          tags: "systems",
          categories: "systems",
          sources: "local",
          editions: [
            {
              year: 2026,
              deadlines: [{ kind: "paper", label: "Submission", utc: "2026-08-09T00:00:00Z" }],
            },
          ],
        },
      ],
    };
    const confs = conferencesFromJson(payload as any);
    expect(confs).toHaveLength(1);
    expect(confs[0].tags).toEqual(["systems"]);
    expect(confs[0].categories).toEqual(["systems"]);
    expect(confs[0].sources).toEqual(["local"]);

    // mixed array with null/empty elements is trimmed and filtered
    const mixed = conferencesFromJson({
      conferences: [
        {
          key: "mixed",
          title: "Mixed",
          tags: ["hpc", null, " ", " systems "],
          categories: ["systems", undefined],
          sources: "local",
          editions: [],
        },
      ],
    } as any);
    expect(mixed[0].tags).toEqual(["hpc", "systems"]);
    expect(mixed[0].categories).toEqual(["systems"]);
  });

  it("merge functions handle null, undefined, and non-array arguments safely", () => {
    expect(mergeSources(null, {})).toEqual([]);
    expect(mergeSources(undefined, null as any)).toEqual([]);
    expect(select(null, {})).toEqual([]);
    expect(select(undefined, null as any)).toEqual([]);
    expect(rollforward(null, TODAY, {})).toEqual([]);
    expect(rollforward(undefined, TODAY, null as any)).toEqual([]);
  });

  it("rankOk handles null, undefined, and missing fields safely (#308)", () => {
    expect(rankOk(null, { ccf: ["A"] }, true)).toBe(false);
    expect(rankOk(undefined, { ccf: ["A"] }, false)).toBe(false);

    const conf = makeConference({ key: "test", title: "Test", rank: { ccf: "A" } });
    expect(rankOk(conf, null, true)).toBe(true);
    expect(rankOk(conf, undefined, true)).toBe(true);
    expect(rankOk(conf, {}, true)).toBe(true);
    expect(rankOk(conf, { ccf: ["A"] }, true)).toBe(true);
    expect(rankOk(conf, { ccf: ["B"] }, false)).toBe(false);
  });

  it("conferencesFromJson sanitizes rank removing null, empty, and 'null' values (#310)", () => {
    const payload = {
      conferences: [
        {
          key: "rank-test",
          title: "Rank Test",
          rank: { ccf: " A ", core: null, other: "", invalid: "null" },
        },
      ],
    };
    const confs = conferencesFromJson(payload as any);
    expect(confs).toHaveLength(1);
    expect(confs[0].rank).toEqual({ ccf: "A" });

    // applyOverrides removes rank when set to null / "" / "null"
    const patched = applyOverrides(confs, {
      conferences: {
        "rank-test": {
          rank: { ccf: "null", core: "A*" },
        },
      },
    });
    expect(patched[0].rank).toEqual({ core: "A*" });
  });

  it("classify, sanitizeEditions, and applyOverrides handle null and undefined safely (#332)", () => {
    expect(classify(null, null)).toEqual([]);
    expect(classify(undefined, undefined)).toEqual([]);
    expect(sanitizeEditions(null)).toEqual([]);
    expect(sanitizeEditions(undefined)).toEqual([]);
    expect(applyOverrides(null, null)).toEqual([]);
    expect(applyOverrides(undefined, undefined)).toEqual([]);
  });

  it("conferencesFromJson drops invalid year editions and restores link, dblp, upstream_sub (#334)", () => {
    const payload = {
      conferences: [
        {
          key: "sigcomm",
          title: "SIGCOMM",
          dblp: "conf/sigcomm",
          upstream_sub: "NW",
          editions: [
            {
              year: "invalid-year",
              id: "sigcomm-bad",
            },
            {
              year: 2026,
              id: "sigcomm26",
              link: "https://example.com/2026",
            },
            {
              year: -1,
              id: "sigcomm-neg",
            },
          ],
        },
      ],
    };
    const confs = conferencesFromJson(payload as any);
    expect(confs).toHaveLength(1);
    expect(confs[0].dblp).toBe("conf/sigcomm");
    expect(confs[0].upstream_sub).toBe("NW");
    expect(confs[0].link).toBe("https://example.com/2026");
    expect(confs[0].editions).toHaveLength(1);
    expect(confs[0].editions[0].year).toBe(2026);
  });

  it("conferencesFromJson sorts same-year editions deterministically by edition_id (#748)", () => {
    const payload = {
      conferences: [
        {
          name: "SEMI",
          editions: [
            { year: 2026, id: "semi-winter" },
            { year: 2026, id: "semi-autumn" },
            { year: 2026, id: "semi-spring" },
          ],
        },
      ],
    };
    const [conf] = conferencesFromJson(payload as any);
    expect(conf.editions.map((ed) => ed.edition_id)).toEqual([
      "semi-autumn",
      "semi-spring",
      "semi-winter",
    ]);
  });

  it("applyOverrides handles non-array tags, categories, and drop safely (#352)", () => {
    const conf = makeConference({
      key: "test-conf",
      title: "Test Conf",
      tags: ["old-tag"],
      categories: ["systems"],
    });
    const overrides = {
      drop: "dropped-conf", // string instead of array
      conferences: {
        "test-conf": {
          tags: "niche", // string instead of array
          categories: "security", // string instead of array
        },
      },
    };
    const out = applyOverrides([conf], overrides);
    expect(out).toHaveLength(1);
    expect(out[0].tags).toEqual(["niche"]);
    expect(out[0].categories).toEqual(["security"]);
  });

  it("fillEdition propagates event_date_precision and normalizes reversed event start/end dates", () => {
    const primary = makeConference({
      key: "conf-a",
      title: "Conf A",
      dblp: "conf/conf-a",
      sources: ["local"],
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "conf-a26",
          source: "local",
          event_start: new Date("2026-10-20T00:00:00Z"),
          event_end: null,
          event_date_precision: undefined,
          identity: { officialUrls: ["https://example.org/conf26"] },
          deadlines: [],
        }),
      ],
    });
    const secondary = makeConference({
      key: "conf-a",
      title: "Conf A",
      dblp: "conf/conf-a",
      sources: ["aideadlines"],
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "conf-a26",
          source: "aideadlines",
          event_start: null,
          event_end: new Date("2026-10-15T00:00:00Z"),
          event_date_precision: "single-day",
          identity: { officialUrls: ["https://example.org/conf26"] },
          deadlines: [],
        }),
      ],
    });
    const [merged] = mergeSources([[primary], [secondary]], PRIORITY);
    expect(merged.editions).toHaveLength(1);
    const ed = merged.editions[0];
    expect(ed.event_date_precision).toBe("single-day");
    expect(ed.event_start!.getTime()).toBeLessThanOrEqual(ed.event_end!.getTime());
    expect(ed.event_start!.toISOString().slice(0, 10)).toBe("2026-10-15");
    expect(ed.event_end!.toISOString().slice(0, 10)).toBe("2026-10-20");
  });
});

it("reviewed legacy venue keys survive normalisation without taking another canonical venue's key", () => {
  const source = makeConference({
    key: "old-source",
    title: "Reviewed Series",
    identity: { sourceIds: { local: "source-id" } },
    editions: [
      makeEdition({
        year: 2024,
        edition_id: "original-2024",
        event_start: utc(2024, 1, 1),
        event_end: utc(2024, 1, 2),
      }),
    ],
  });
  const config = {
    venue_identities: {
      "published-series": {
        source_ids: { local: "source-id" },
        legacy_keys: ["former-ui-series", "reserved-series"],
      },
      "reserved-series": { source_ids: { local: "other-id" } },
    },
  };
  const result = normalizeConfiguredVenueIdentities([source], config)[0];
  expect(result.key).toBe("published-series");
  expect(result.legacy_keys).toEqual(["former-ui-series", "old-source"]);
  expect(result.editions).toEqual(source.editions);
  expect(source.legacy_keys).toBeUndefined();
});
