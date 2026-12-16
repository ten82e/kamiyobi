import { describe, expect, test } from "vitest";
import type { DataRecord } from "../src/build.ts";
import { buildGuide } from "../src/guide.ts";
import { toGuideHtml } from "../src/guide-page.ts";

const NOW = new Date("2026-08-09T00:00:00Z");

function rec(over: Record<string, unknown>): DataRecord {
  return {
    type: "deadline",
    categories: [],
    kind_label: "締切",
    kind_ja: "締切",
    kind_note: "",
    date_field: "abstract",
    estimated: false,
    deadline: {},
    all_day: true,
    start: new Date("2026-08-10T00:00:00Z"),
    end: new Date("2026-08-10T00:00:00Z"),
    edition: {},
    conf: { key: "x", title: "X" },
    ...over,
  } as unknown as DataRecord;
}

describe("buildGuide（収録済みの数だけ）", () => {
  test("同じ都市で日程が重なる会期は 1 塊に連結する", () => {
    const g = buildGuide(
      [
        rec({
          type: "event",
          conf: { key: "a", title: "A" },
          edition: { place: "Atlanta, USA", year: 2027 },
          start: new Date("2027-06-05T00:00:00Z"),
          end: new Date("2027-06-12T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "b", title: "B" },
          edition: { place: "Atlanta, USA", year: 2027 },
          start: new Date("2027-06-08T00:00:00Z"),
          end: new Date("2027-06-15T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "c", title: "C" },
          edition: { place: "Denver, USA", year: 2027 },
          start: new Date("2027-06-08T00:00:00Z"),
          end: new Date("2027-06-15T00:00:00Z"),
        }),
      ],
      NOW,
    );
    expect(g.clusters.length).toBe(1);
    expect(g.clusters[0].members.map((m) => m.n).sort()).toEqual(["A", "B"]);
    expect(g.trip_max).toBe(2);
  });

  test("同じ会議の重複行は塊の中で 1 本に数える", () => {
    const g = buildGuide(
      [
        rec({
          type: "event",
          conf: { key: "a", title: "A" },
          edition: { place: "Kyoto, Japan", year: 2026 },
          start: new Date("2026-10-01T00:00:00Z"),
          end: new Date("2026-10-05T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "a", title: "A" },
          edition: { place: "Kyoto, Japan", year: 2026 },
          start: new Date("2026-10-02T00:00:00Z"),
          end: new Date("2026-10-06T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "b", title: "B" },
          edition: { place: "Kyoto, Japan", year: 2026 },
          start: new Date("2026-10-03T00:00:00Z"),
          end: new Date("2026-10-04T00:00:00Z"),
        }),
      ],
      NOW,
    );
    expect(g.clusters[0].members.map((m) => m.n).sort()).toEqual(["A", "B"]);
  });

  test("1 日に重なる締切は件数の多い順に並ぶ", () => {
    const g = buildGuide(
      [
        rec({
          conf: { key: "a", title: "A" },
          start: new Date("2026-08-15T00:00:00Z"),
        }),
        rec({
          conf: { key: "b", title: "B" },
          start: new Date("2026-08-15T00:00:00Z"),
        }),
        rec({
          conf: { key: "c", title: "C" },
          start: new Date("2026-08-20T00:00:00Z"),
        }),
      ],
      NOW,
    );
    expect(g.peaks[0].count).toBe(2);
    expect(g.peaks[1].count).toBe(1);
  });

  test("5 年以上続く会議だけを定番に数える", () => {
    const g = buildGuide(
      [
        rec({ conf: { key: "a", title: "A" }, edition: { year: 2021 } }),
        rec({ conf: { key: "a", title: "A" }, edition: { year: 2022 } }),
        rec({ conf: { key: "a", title: "A" }, edition: { year: 2023 } }),
        rec({ conf: { key: "a", title: "A" }, edition: { year: 2024 } }),
        rec({ conf: { key: "a", title: "A" }, edition: { year: 2025 } }),
        rec({ conf: { key: "b", title: "B" }, edition: { year: 2026 } }),
      ],
      NOW,
    );
    expect(g.staple_count).toBe(1);
    expect(g.conference_count).toBe(2);
  });

  test("採択率・参加費は「持っていない」と書く", () => {
    const g = buildGuide([rec({ conf: { key: "a", title: "A" } })], NOW);
    expect(g.not_recorded).toContain("採択率");
    expect(g.not_recorded).toContain("参加費");
  });

  test("ビザは外務省の一覧で判定し、「持っていない」に数えない", () => {
    const g = buildGuide(
      [
        rec({
          type: "event",
          conf: { key: "a", title: "A" },
          edition: { place: "Boston, USA" },
        }),
        rec({
          type: "event",
          conf: { key: "b", title: "B" },
          edition: { place: "Xi'an, China" },
        }),
        rec({
          type: "event",
          conf: { key: "c", title: "C" },
          edition: { place: "Kyoto, Japan" },
        }),
        rec({
          type: "event",
          conf: { key: "d", title: "D" },
          edition: { place: "TBD" },
        }),
      ],
      NOW,
    );
    expect(g.not_recorded).not.toContain("ビザ");
    expect(g.visa_free_count).toBe(2); // USA と国内
    expect(g.visa_required_count).toBe(1); // China
    expect(g.visa_unknown_count).toBe(1); // TBD
  });

  test("niche・domestic-jp・journal タグは key で重複除去した件数", () => {
    const g = buildGuide(
      [
        rec({ conf: { key: "a", title: "A", tags: ["niche", "journal"] } }),
        rec({ conf: { key: "a", title: "A", tags: ["niche"] } }),
        rec({ conf: { key: "b", title: "B", tags: ["domestic-jp"] } }),
        rec({ conf: { key: "c", title: "C", tags: [] } }),
      ],
      NOW,
    );
    expect(g.niche_count).toBe(1);
    expect(g.journal_count).toBe(1);
    expect(g.domestic_count).toBe(1);
  });

  test("generated_at はミリ秒を落とした秒精度の UTC", () => {
    const g = buildGuide([], new Date("2026-08-09T00:00:00.123Z"));
    expect(g.generated_at).toBe("2026-08-09T00:00:00Z");
  });

  test("塊の主催格は並ぶ会期のうち最初の非空の要約（CCF・CORE・THCPL）", () => {
    const g = buildGuide(
      [
        rec({
          type: "event",
          conf: { key: "a", title: "A" }, // rank 無し（start 順で先頭）
          edition: { place: "Atlanta, USA", year: 2027 },
          start: new Date("2027-06-01T00:00:00Z"),
          end: new Date("2027-06-04T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "b", title: "B", rank: { core: "A*", thcpl: "Tier 1" } },
          edition: { place: "Atlanta, USA", year: 2027 },
          start: new Date("2027-06-02T00:00:00Z"),
          end: new Date("2027-06-06T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "c", title: "C", rank: { ccf: "A" } },
          edition: { place: "Denver, USA", year: 2027 },
          start: new Date("2027-06-02T00:00:00Z"),
          end: new Date("2027-06-06T00:00:00Z"),
        }),
      ],
      NOW,
    );
    expect(g.clusters[0].rank).toBe("CORE A*・THCPL Tier 1");
    expect(g.conference_count).toBe(3);
  });

  test("Virtual・Online・TBD・Web の会期は渡航先の塊に混ぜない（大文字小文字を区別しない）", () => {
    const g = buildGuide(
      [
        rec({
          type: "event",
          conf: { key: "a", title: "A" },
          edition: { place: "Virtual" },
          start: new Date("2027-06-01T00:00:00Z"),
          end: new Date("2027-06-04T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "b", title: "B" },
          edition: { place: "online" },
          start: new Date("2027-06-02T00:00:00Z"),
          end: new Date("2027-06-06T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "c", title: "C" },
          edition: { place: "TBD" },
          start: new Date("2027-06-02T00:00:00Z"),
          end: new Date("2027-06-06T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "d", title: "D" },
          edition: { place: "Web" },
          start: new Date("2027-06-02T00:00:00Z"),
          end: new Date("2027-06-06T00:00:00Z"),
        }),
      ],
      NOW,
    );
    expect(g.clusters).toEqual([]);
    expect(g.trip_max).toBe(0);
  });
});

describe("toGuideHtml（自己完結 HTML）", () => {
  test("数字がそのまま載り、外部依存が無い", () => {
    const g = buildGuide(
      [
        rec({
          type: "event",
          conf: { key: "a", title: "A" },
          edition: { place: "Kyoto, Japan", year: 2026 },
          start: new Date("2026-10-01T00:00:00Z"),
          end: new Date("2026-10-05T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "b", title: "B" },
          edition: { place: "Kyoto, Japan", year: 2026 },
          start: new Date("2026-10-03T00:00:00Z"),
          end: new Date("2026-10-08T00:00:00Z"),
        }),
      ],
      NOW,
    );
    const html = toGuideHtml(g, "https://example.org/");
    expect(html).toContain('<html lang="ja">');
    expect(html).toContain("1 回の渡航で");
    expect(html).toContain("Kyoto");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("fetch(");
  });
});
