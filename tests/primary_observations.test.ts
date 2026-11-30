/**
 * Verified-observation gate between primary extraction and merge (#504).
 *
 * 受入条件 (#504):
 *   1. 日付のみの一次証拠は正確な秒単位締切として公開されない
 *   2. 前年締切は許可し、開催時期と矛盾する観測は隔離する
 *   3. 手動 override の後に低品質観測が来ても override の締切を保持する
 */

import { describe, expect, it, vi } from "vitest";
import { applyOverrides } from "../src/merge.ts";
import {
  extractObservationTime,
  resolveObservation,
  resolvePrimaryObservations,
} from "../src/sources/primary.ts";
import { exactAt, makeConference, makeDeadline, makeEdition, utc } from "./helpers.ts";

function spyWarn(): ReturnType<typeof vi.spyOn> {
  return vi.spyOn(process.stderr, "write").mockImplementation(() => true);
}

/** resolvePrimaryObservations 出力の edition パッチを型付きで取り出す。 */
function resolvedEditions(
  resolved: Record<string, unknown>,
  key: string,
): Record<string, Record<string, unknown>> {
  const conferences = resolved.conferences as Record<
    string,
    { editions?: Record<string, Record<string, unknown>> }
  >;
  return conferences[key].editions ?? {};
}

describe("extractObservationTime", () => {
  it("normalizes wall-clock times including 12h notation", () => {
    expect(extractObservationTime("Submission deadline May 10, 2026 11:59 p.m. AoE")).toBe(
      "23:59:00",
    );
    expect(extractObservationTime("due 2026-05-10 5:00 PM")).toBe("17:00:00");
    expect(extractObservationTime("due 2026-05-10 5 PM PDT")).toBe("17:00:00");
    expect(extractObservationTime("deadline 11 p.m. AoE")).toBe("23:00:00");
    expect(extractObservationTime("due 12 AM")).toBe("00:00:00");
    expect(extractObservationTime("due 12 PM")).toBe("12:00:00");
    expect(extractObservationTime("due 2026-05-10 1700 UTC")).toBe("17:00:00");
    expect(extractObservationTime("deadline 2359 AoE")).toBe("23:59:00");
    expect(extractObservationTime("due at 900 JST")).toBe("09:00:00");
    expect(extractObservationTime("due 2026-05-10 1700 UTC")).toBe("17:00:00");
    expect(extractObservationTime("deadline 2359 AoE")).toBe("23:59:00");
    expect(extractObservationTime("due at 900 JST")).toBe("09:00:00");
    expect(extractObservationTime("deadline: 2026-08-14 12:00 noon AoE")).toBe("12:00:00"); // 'noon' は修飾語・数値時刻は正
    expect(extractObservationTime("Deadline: May 15, 2026 UTC+09:00")).toBeNull();
    expect(extractObservationTime("Deadline: May 15, 2026 23:59 UTC+09:00")).toBe("23:59:00");
    expect(extractObservationTime("Deadline: May 15, 2026 GMT+9:00")).toBeNull();
    expect(extractObservationTime("Paper deadline: May 15, 2026 noon AoE")).toBe("12:00:00");
    expect(extractObservationTime("Deadline: May 15, 2026 midday AoE")).toBe("12:00:00");
    expect(extractObservationTime("Deadline: May 15, 2026 mid-day")).toBe("12:00:00");
    expect(extractObservationTime("論文締切: 2026年5月15日 正午 JST")).toBe("12:00:00");
    expect(extractObservationTime("due 2026-05-10 5 PM PDT")).toBe("17:00:00");
    expect(extractObservationTime("deadline 11 p.m. AoE")).toBe("23:00:00");
    expect(extractObservationTime("due 12 AM")).toBe("00:00:00");
    expect(extractObservationTime("due 12 PM")).toBe("12:00:00");
    expect(extractObservationTime("August 16th, 2026 23:59:59")).toBe("23:59:59");
    expect(extractObservationTime("論文締切: 2026年5月15日 真夜中 JST")).toBe("23:59:00");
    expect(extractObservationTime("論文締切: 2026年5月15日 午前0時 JST")).toBe("00:00:00");
    expect(extractObservationTime("Paper deadline: May 15, 2026 23h59 CET")).toBe("23:59:00");
    expect(extractObservationTime("due 9h30 CET")).toBe("09:30:00");
    expect(extractObservationTime("25h00")).toBeNull();
    expect(extractObservationTime("Submission deadline: 15 May 2026 23.59 AoE")).toBe("23:59:00");
    expect(extractObservationTime("due 11.59 p.m. CET")).toBe("23:59:00");
    expect(extractObservationTime("Deadline: 15.05.2026")).toBeNull();
    expect(extractObservationTime("Deadline: 2026.05.15")).toBeNull();
    expect(extractObservationTime("May 10, 2026")).toBeNull(); // 日付のみ
    expect(extractObservationTime("25:00")).toBeNull();
    expect(extractObservationTime(null)).toBeNull();
    // 裸の 3 桁数字は割合・個数であり時刻ではない (polds26 の ACM OPEN 告知
    // "100% Open Access" を 01:00 と誤読し update-data が毎夜失敗した)。
    expect(
      extractObservationTime(
        "Starting January 1, 2026, ACM will fully transition to Open Access. " +
          "All ACM publications will be 100% Open Access.",
      ),
    ).toBeNull();
    expect(extractObservationTime("due 100 JST")).toBeNull();
  });
});

describe("resolvePrimaryObservations (#504 acceptance)", () => {
  it("AC1: date-only evidence is retained as a first-class observation", () => {
    const warnSpy = spyWarn();
    try {
      const primary = {
        conferences: {
          setta: {
            editions: {
              // 自動抽出の旧形: 日付のみ (時刻なし・tz なし)
              2026: {
                link: "https://example.org/setta26",
                deadlines: [{ kind: "paper", label: "Paper submission", date: "2026-10-10" }],
              },
            },
          },
        },
      };
      const resolved = resolvePrimaryObservations(primary);
      const edition = resolvedEditions(resolved, "setta")[2026];
      expect(edition.mode).toBe("merge-slots");
      expect(edition.deadlines).toEqual([
        {
          kind: "paper",
          label: "Paper submission",
          date: "2026-10-10",
          precision: "date-only",
          round: 1,
        },
      ]);
      expect(edition.link).toBe("https://example.org/setta26");
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("AC1 end-to-end: unresolved primary leaves the confirmed deadline standing", () => {
    const confs = [
      makeConference({
        key: "setta",
        title: "SETTA",
        editions: [
          makeEdition({
            year: 2026,
            edition_id: "setta26",
            deadlines: [makeDeadline("paper", "Paper", utc(2026, 10, 10, 11, 59, 0), "AoE")],
          }),
        ],
      }),
    ];
    const primary = resolvePrimaryObservations({
      conferences: {
        setta: {
          editions: {
            2026: {
              deadlines: [
                // 時刻ありだが tz 無し (unconfirmed) → 落ちる
                { kind: "paper", label: "Paper submission", date: "2026-10-10 23:59" },
              ],
            },
          },
        },
      },
    });
    const out = applyOverrides(confs, primary);
    expect(out[0].editions[0].deadlines).toHaveLength(1);
    expect(exactAt(out[0].editions[0].deadlines[0]).getTime()).toBe(
      utc(2026, 10, 10, 11, 59, 0).getTime(),
    );
  });

  it("AC2: a previous-calendar-year deadline is valid for the next edition", () => {
    const warnSpy = spyWarn();
    try {
      const primary = {
        conferences: {
          nextconf: {
            editions: {
              2027: {
                deadlines: [
                  {
                    kind: "paper",
                    label: "Paper submission",
                    date: "2026-03-01 23:59",
                    tz: "AoE",
                  },
                ],
              },
            },
          },
        },
      };
      const resolved = resolvePrimaryObservations(primary);
      const edition = resolvedEditions(resolved, "nextconf")[2027];
      expect(edition.deadlines).toEqual([
        {
          kind: "paper",
          label: "Paper submission",
          date: "2026-03-01 23:59:00",
          tz: "AoE",
          round: 1,
        },
      ]);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("quarantines deadlines outside the edition window", () => {
    const primary = {
      conferences: {
        bounded: {
          editions: {
            2027: {
              event_start: "2027-03-10",
              event_end: "2027-03-12",
              deadlines: [
                { kind: "paper", label: "Too early", date: "2025-10-01 23:59", tz: "AoE" },
                { kind: "paper", label: "After event", date: "2027-03-13 23:59", tz: "AoE" },
              ],
            },
          },
        },
      },
    };
    const resolved = resolvePrimaryObservations(primary, { primary: { max_lead_days: 500 } });
    expect("deadlines" in resolvedEditions(resolved, "bounded")[2027]).toBe(false);
  });

  it("quarantines date-only paper deadlines on or after the event start day", () => {
    // geoindustry-2026: 一次抽出が会期日 (Workshop day November 3) を paper 締切と
    // 誤認し、手入力の exact 値 (9/4 AoE) と衝突して health gate を block した。
    // 日付のみ観測の会期初日以降は会期日の誤認として quarantined。
    // Sept 4 の exact 正値は残る。
    const warnSpy = spyWarn();
    try {
      const primary = {
        conferences: {
          geoish: {
            editions: {
              2026: {
                event_start: "2026-11-03",
                event_end: "2026-11-03",
                deadlines: [
                  { kind: "paper", label: "Paper submission", date: "2026-11-03" },
                  { kind: "paper", label: "Paper submission", date: "2026-09-04 23:59", tz: "AoE" },
                ],
              },
            },
          },
        },
      };
      const resolved = resolvePrimaryObservations(primary, { primary: { max_lead_days: 500 } });
      const deadlines = resolvedEditions(resolved, "geoish")[2026].deadlines as
        | Array<{ date?: unknown }>
        | undefined;
      expect(deadlines).toHaveLength(1);
      expect(String(deadlines?.[0]?.date)).toContain("2026-09-04");
      // timezone は無関係 (tz: AoE は confirmed) なので outside-window 側の件数に
      // 計上されなければならない。unverifiable (timezone) 側に誤って計上されると
      // health gate baseline が誤った warning code (PRIMARY_TIMEZONE_UNCONFIRMED)
      // を記録してしまう (実際に geoindustry-2026 で発生した)。
      const messages = warnSpy.mock.calls.map((call: unknown[]) => String(call[0]));
      expect(
        messages.some((m: string) =>
          m.includes(
            "primary[geoish/2026]: kept 1/2 observation(s), quarantined 1 outside-window / 0 unverifiable",
          ),
        ),
      ).toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("uses event dates already known by the merged edition", () => {
    const known = [
      makeConference({
        key: "ai4s-2026",
        title: "AI4S 2026",
        editions: [
          makeEdition({
            year: 2026,
            event_start: utc(2026, 11, 15),
            event_end: utc(2026, 11, 15),
          }),
        ],
      }),
    ];
    const primary = {
      conferences: {
        "ai4s-2026": {
          editions: {
            2026: {
              deadlines: [{ kind: "paper", label: "Stale", date: "2025-01-01 23:59", tz: "AoE" }],
            },
          },
        },
      },
    };
    const resolved = resolvePrimaryObservations(primary, null, known);
    expect("deadlines" in resolvedEditions(resolved, "ai4s-2026")[2026]).toBe(false);
  });

  it("accepts a two-calendar-year span when it remains inside the event window", () => {
    const known = [
      makeConference({
        key: "newyear-2027",
        title: "New Year 2027",
        editions: [
          makeEdition({
            year: 2027,
            event_start: utc(2027, 1, 1),
            event_end: utc(2027, 1, 1),
          }),
        ],
      }),
    ];
    const primary = {
      conferences: {
        "newyear-2027": {
          editions: {
            2027: {
              deadlines: [{ kind: "paper", label: "Paper", date: "2025-07-01 23:59", tz: "AoE" }],
            },
          },
        },
      },
    };
    const resolved = resolvePrimaryObservations(primary, null, known);
    expect(resolvedEditions(resolved, "newyear-2027")[2027].deadlines).toHaveLength(1);
  });

  it("AC3: a low-quality observation after a manual override keeps the override deadline", () => {
    const confs = [
      makeConference({
        key: "mmm",
        title: "MMM",
        editions: [
          makeEdition({
            year: 2027,
            edition_id: "mmm27",
            deadlines: [],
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
                  label: "Regular paper submission",
                  date: "2026-08-30 23:59",
                  tz: "AoE",
                },
              ],
            },
          },
        },
      },
    };
    // 手動 override 適用後に一次ソースの低品質観測 (日付のみ) が来る
    const primary = resolvePrimaryObservations({
      conferences: {
        mmm: {
          editions: {
            2027: {
              deadlines: [{ kind: "paper", label: "Paper submission", date: "2026-09-30" }],
            },
          },
        },
      },
    });
    let out = applyOverrides(confs, overrides);
    out = applyOverrides(out, primary);
    expect(out[0].editions[0].deadlines).toHaveLength(1);
    expect(out[0].editions[0].deadlines[0].label).toBe("Regular paper submission");
    expect(exactAt(out[0].editions[0].deadlines[0]).getTime()).toBe(
      utc(2026, 8, 31, 11, 59, 0).getTime(),
    );
  });

  it("verified observations survive with normalized instants", () => {
    const primary = {
      conferences: {
        good: {
          editions: {
            2026: {
              deadlines: [
                { kind: "paper", label: "Paper submission", date: "2026-09-30 23:59", tz: "AoE" },
                { kind: "abstract", label: "Abstract", date: "2026-09-20 17:00", tz: "UTC" },
              ],
            },
          },
        },
      },
    };
    const resolved = resolvePrimaryObservations(primary);
    const rows = resolvedEditions(resolved, "good")[2026]?.deadlines ?? [];
    expect(rows).toEqual([
      {
        kind: "paper",
        label: "Paper submission",
        date: "2026-09-30 23:59:00",
        tz: "AoE",
        round: 1,
      },
      { kind: "abstract", label: "Abstract", date: "2026-09-20 17:00:00", tz: "UTC", round: 1 },
    ]);
  });

  it("preserves explicit track and passes an explicit removal list to merge-slots", () => {
    const resolved = resolvePrimaryObservations({
      conferences: {
        tracked: {
          editions: {
            2027: {
              deadlines: [{ kind: "paper", label: "Paper", track: "industry", date: "2026-10-01" }],
              remove: [{ kind: "paper", label: "Paper", track: "regular" }],
            },
          },
        },
      },
    });
    const edition = resolvedEditions(resolved, "tracked")[2027];
    expect(edition.mode).toBe("merge-slots");
    expect(edition.remove).toEqual([{ kind: "paper", label: "Paper", track: "regular" }]);
    expect(edition.deadlines).toEqual([
      {
        kind: "paper",
        label: "Paper",
        track: "industry",
        date: "2026-10-01",
        precision: "date-only",
        round: 1,
      },
    ]);
  });

  it("drops unparsable deadline rows instead of keeping the raw patch (#766)", () => {
    const resolved = resolvePrimaryObservations({
      conferences: {
        prose: {
          editions: {
            2026: {
              link: "https://example.org/prose",
              deadlines: [{ kind: "paper", label: "P", date: "March 15, 2026", tz: "AoE" }],
            },
          },
        },
      },
    });
    const edition = resolvedEditions(resolved, "prose")[2026];
    expect(edition).not.toHaveProperty("deadlines");
    expect(edition.link).toBe("https://example.org/prose");
  });

  it.each([
    { deadlines: [] },
    { deadlines: [{ kind: "paper", date: "March 15, 2026", tz: "AoE" }] },
    { deadlines: [{ kind: "paper", date: "2026-02-30", tz: "AoE" }] },
  ])(
    "preserves confirmed slots and honors only explicit removals when no observation passes: %j",
    ({ deadlines }) => {
      const original = makeConference({
        key: "demo",
        title: "Demo",
        editions: [
          makeEdition({
            year: 2026,
            edition_id: "demo26",
            deadlines: [
              makeDeadline("paper", "Paper", utc(2026, 9, 15)),
              makeDeadline("abstract", "Abstract", utc(2026, 9, 1)),
            ],
          }),
        ],
      });
      for (const remove of [false, true]) {
        const resolved = resolvePrimaryObservations({
          conferences: {
            demo: {
              editions: {
                2026: {
                  deadlines,
                  ...(remove ? { remove: [{ kind: "paper", label: "Paper", round: 1 }] } : {}),
                },
              },
            },
          },
        });
        expect(resolvedEditions(resolved, "demo")[2026]).not.toHaveProperty("deadlines");
        const updated = applyOverrides([original], resolved)[0].editions[0].deadlines;
        expect(updated).toEqual(
          remove ? [original.editions[0].deadlines[1]] : original.editions[0].deadlines,
        );
      }
    },
  );

  it("mixed quality: verified rows replace, unverifiable rows are dropped", () => {
    const primary = {
      conferences: {
        mix: {
          editions: {
            2026: {
              deadlines: [
                { kind: "abstract", label: "Abstract", date: "2026-04-01 23:59", tz: "AoE" },
                { kind: "paper", label: "Paper (date only)", date: "2026-05-01" },
                {
                  kind: "paper",
                  label: "Paper (ambiguous tz)",
                  date: "2026-05-01 23:59",
                  tz: "CST",
                },
              ],
            },
          },
        },
      },
    };
    const warnSpy = spyWarn();
    try {
      const resolved = resolvePrimaryObservations(primary);
      const edition = resolvedEditions(resolved, "mix")[2026];
      const dl = edition.deadlines as unknown[] | undefined;
      expect(dl).toHaveLength(2);
      const first = dl?.[0] as Record<string, string> | undefined;
      expect(first?.kind).toBe("abstract");
      expect((dl?.[1] as Record<string, string> | undefined)?.precision).toBe("date-only");
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("degenerate inputs pass through harmlessly", () => {
    expect(resolvePrimaryObservations(null)).toEqual({});
    expect(resolvePrimaryObservations({})).toEqual({});
    expect(resolvePrimaryObservations({ conferences: {} })).toEqual({ conferences: {} });
    // deadlines 以外のパッチ (link 等) は温存される
    const metaOnly = resolvePrimaryObservations({
      conferences: { k: { editions: { 2026: { link: "https://x/" } } } },
    });
    expect(metaOnly).toEqual({
      conferences: { k: { editions: { 2026: { link: "https://x/" } } } },
    });
  });

  it("resolveObservation rejects unknown kinds into 'other' and keeps comments", () => {
    const ok = resolveObservation(
      {
        kind: "paper",
        label: "P",
        date: "2026-05-01",
        time: "23:59:00",
        tzRaw: "AoE",
        round: 1,
        rest: { comment: "official CFP" },
      },
      2026,
    );
    expect(ok).toEqual({
      kind: "paper",
      label: "P",
      date: "2026-05-01 23:59:00",
      tz: "AoE",
      round: 1,
      comment: "official CFP",
    });
    const odd = resolveObservation(
      {
        kind: "weird-kind",
        label: "W",
        date: "2026-05-01",
        time: "10:00",
        tzRaw: "JST",
        round: 1,
        rest: {},
      },
      2026,
    );
    expect(odd?.kind).toBe("other");
    // 開催年の前年は正常、2 年前は隔離する。
    const previousYear = resolveObservation(
      {
        kind: "paper",
        label: "P",
        date: "2025-05-01",
        time: "23:59:00",
        tzRaw: "AoE",
        round: 1,
        rest: {},
      },
      2026,
    );
    expect(previousYear).not.toBeNull();
    const staleYear = resolveObservation(
      {
        kind: "paper",
        label: "P",
        date: "2024-05-01",
        time: "23:59:00",
        tzRaw: "AoE",
        round: 1,
        rest: {},
      },
      2026,
    );
    expect(staleYear).toBeNull();

    // Inverted event dates (eventStart > eventEnd) must be normalized so deadline within window is accepted
    const invertedWindow = resolveObservation(
      {
        kind: "paper",
        label: "P",
        date: "2026-10-12",
        time: "23:59:00",
        tzRaw: "AoE",
        round: 1,
        rest: {},
      },
      2026,
      new Date("2026-10-15T00:00:00Z"), // eventStart later than eventEnd
      new Date("2026-10-10T00:00:00Z"), // eventEnd earlier than eventStart
    );
    expect(invertedWindow).not.toBeNull();
    expect(invertedWindow?.date).toBe("2026-10-12 23:59:00");
  });
});

describe("applyOverrides merge-layer deadline guard (#504 P0-1)", () => {
  const existing = [
    makeConference({
      key: "netflow",
      title: "Network Flows",
      editions: [
        makeEdition({
          year: 2026,
          edition_id: "netflow26",
          deadlines: [makeDeadline("paper", "Paper", utc(2026, 9, 15, 11, 59, 0), "AoE")],
        }),
      ],
    }),
  ];

  it("keeps existing deadlines when a timezone-missing primary patch parses to nothing", () => {
    const out = applyOverrides(existing, {
      conferences: {
        netflow: {
          editions: {
            2026: {
              deadlines: [{ kind: "paper", label: "Paper submission", date: "2026-09-15 23:59" }],
            },
          },
        },
      },
    });
    expect(out[0].editions[0].deadlines).toHaveLength(1);
    expect(exactAt(out[0].editions[0].deadlines[0]).getTime()).toBe(
      utc(2026, 9, 15, 11, 59, 0).getTime(),
    );
  });

  it("keeps existing deadlines when a timezone-ambiguous primary patch parses to nothing", () => {
    const out = applyOverrides(existing, {
      conferences: {
        netflow: {
          editions: {
            2026: {
              deadlines: [
                { kind: "paper", label: "Paper submission", date: "2026-09-15 23:59", tz: "CST" },
              ],
            },
          },
        },
      },
    });
    expect(out[0].editions[0].deadlines).toHaveLength(1);
    expect(out[0].editions[0].deadlines[0].tz_raw).toBe("AoE");
  });

  it("replaces existing deadlines when the primary patch is confirmed", () => {
    const out = applyOverrides(existing, {
      conferences: {
        netflow: {
          editions: {
            2026: {
              deadlines: [
                {
                  kind: "paper",
                  label: "Paper submission (extended)",
                  date: "2026-09-22 23:59",
                  tz: "AoE",
                },
              ],
            },
          },
        },
      },
    });
    expect(out[0].editions[0].deadlines).toHaveLength(1);
    expect(out[0].editions[0].deadlines[0].label).toBe("Paper submission (extended)");
    expect(exactAt(out[0].editions[0].deadlines[0]).getTime()).toBe(
      utc(2026, 9, 23, 11, 59, 0).getTime(),
    );
  });

  it("empties deadlines only when clear_deadlines is true", () => {
    const out = applyOverrides(existing, {
      conferences: {
        netflow: {
          editions: {
            2026: { clear_deadlines: true },
          },
        },
      },
    });
    expect(out[0].editions[0].deadlines).toEqual([]);
  });

  it("does not add a new edition that has neither accepted deadlines nor event metadata", () => {
    const out = applyOverrides(existing, {
      conferences: {
        netflow: {
          editions: {
            2027: {
              deadlines: [{ kind: "paper", label: "Paper submission", date: "2027-01-15" }],
            },
          },
        },
      },
    });
    expect(out[0].editions.map((edition) => edition.year)).toEqual([2026]);
  });
});
