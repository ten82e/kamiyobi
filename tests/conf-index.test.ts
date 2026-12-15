import { describe, expect, test } from "vitest";
import type { DataRecord } from "../src/build.ts";
import { buildConfIndex } from "../src/conf-index.ts";
import { toConfHtml } from "../src/conf-page.ts";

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

describe("buildConfIndex（1 会議を軽く開く）", () => {
  test("key で引くと略称・正式名・等級が載る", () => {
    const idx = buildConfIndex(
      [
        rec({
          conf: {
            key: "icse",
            title: "ICSE",
            acronym: "ICSE",
            rank: { ccf: "A" },
          },
        }),
      ],
      NOW,
    );
    expect(idx.count).toBe(1);
    expect(idx.confs[0].k).toBe("icse");
    expect(idx.confs[0].a).toBe("ICSE");
    expect(idx.confs[0].r).toBe("CCF A");
  });

  test("今日より前の締切は載せない", () => {
    const idx = buildConfIndex(
      [
        rec({
          conf: { key: "a", title: "A" },
          start: new Date("2026-08-01T00:00:00Z"),
        }),
        rec({
          conf: { key: "b", title: "B" },
          start: new Date("2026-09-01T00:00:00Z"),
        }),
      ],
      NOW,
    );
    expect(idx.confs.find((c) => c.k === "a")?.d).toBeUndefined();
    expect(idx.confs.find((c) => c.k === "b")?.d).toEqual([{ k: "締切", u: "2026-09-01" }]);
  });

  test("会期は年ごとに 1 件へ集約する", () => {
    const idx = buildConfIndex(
      [
        rec({
          type: "event",
          conf: { key: "a", title: "A" },
          edition: { year: 2026, place: "Kyoto, Japan" },
          start: new Date("2026-10-01T00:00:00Z"),
          end: new Date("2026-10-05T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "a", title: "A" },
          edition: { year: 2026, place: "Kyoto, Japan" },
          start: new Date("2026-10-02T00:00:00Z"),
          end: new Date("2026-10-08T00:00:00Z"),
        }),
      ],
      NOW,
    );
    expect(idx.confs[0].e).toEqual([
      { y: 2026, p: "Kyoto, Japan", s: "2026-10-02", x: "2026-10-08", v: 1 },
    ]);
  });

  test("key の昇順に並ぶ", () => {
    const idx = buildConfIndex(
      [rec({ conf: { key: "z", title: "Z" } }), rec({ conf: { key: "a", title: "A" } })],
      NOW,
    );
    expect(idx.confs.map((c) => c.k)).toEqual(["a", "z"]);
  });
});

describe("toConfHtml（`?k=` の 1 枚）", () => {
  test("外部依存は `conf-index.json` の 1 往復だけ", () => {
    const html = toConfHtml("https://example.org/");
    expect(html).toContain('<html lang="ja">');
    expect(html).toContain("conf-index.json");
    expect(html).toContain("?k=");
    expect(html).not.toContain('fetch("data.json")');
    expect(html.match(/fetch\(/g)?.length).toBe(1);
  });

  test("canonical は末尾スラッシュを畳んで `conf.html` を指す", () => {
    for (const base of [
      "https://example.org",
      "https://example.org/",
      "https://example.org///",
      "https://example.org/sub/dir/",
    ]) {
      const html = toConfHtml(base);
      const expected = `${base.replace(/\/+$/, "")}/conf.html`;
      expect(html).toContain(`<link rel="canonical" href="${expected}">`);
    }
  });
});
