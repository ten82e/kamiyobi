import { describe, expect, it } from "vitest";
import type { DataRecord } from "../src/build.ts";
import { buildFeed } from "../src/feed.ts";
import { toTodayHtml } from "../src/feed-page.ts";

/** 検査用の 1 行。`DataRecord` の要らぬ欄を埋めず、必要な所だけ cast する。 */
function row(over: Partial<DataRecord>): DataRecord {
  return {
    type: "deadline",
    categories: ["ai"],
    kind_label: "Paper Submission",
    kind_ja: "論文締切",
    date_field: "deadline",
    estimated: false,
    deadline: true,
    all_day: false,
    conf: {
      key: "kdd",
      title: "KDD",
      acronym: "KDD",
      rank: {},
      link: "https://kdd.org/",
      categories: ["ai"],
    },
    edition: {
      key: "kdd-2026",
      acronym: "KDD 2026",
      title: "KDD 2026",
      rank: {},
      link: "https://kdd2026.org/",
      place: "",
      editions: [],
    },
    start: new Date(Date.UTC(2026, 7, 9)),
    end: new Date(Date.UTC(2026, 7, 9)),
    ...over,
  } as DataRecord;
}

const NOW = new Date(Date.UTC(2026, 7, 9, 6, 0)); // JST では 2026-08-09 15:00

describe("buildFeed", () => {
  it("今日から先だけ、日の近い順に並べる", () => {
    const feed = buildFeed(
      [
        row({ start: new Date(Date.UTC(2026, 7, 12)), end: new Date(Date.UTC(2026, 7, 12)) }),
        row({ start: new Date(Date.UTC(2026, 7, 9)), end: new Date(Date.UTC(2026, 7, 9)) }),
        row({ start: new Date(Date.UTC(2026, 7, 8)), end: new Date(Date.UTC(2026, 7, 8)) }),
      ],
      NOW,
    );
    expect(feed.today).toBe("2026-08-09");
    // 前日（`n` が負）だけ落ち、今日と 3 日後は残る。
    expect(feed.items.map((i) => i.n)).toEqual([0, 3]);
  });

  it("30 日を超えた先は切れる（既定）", () => {
    const feed = buildFeed(
      [
        row({ start: new Date(Date.UTC(2026, 7, 9)), end: new Date(Date.UTC(2026, 7, 9)) }),
        row({ start: new Date(Date.UTC(2026, 8, 8)), end: new Date(Date.UTC(2026, 8, 8)) }),
        row({ start: new Date(Date.UTC(2026, 8, 9)), end: new Date(Date.UTC(2026, 8, 9)) }),
      ],
      NOW,
    );
    // ちょうど 30 日（09-08）までが残り、31 日（09-09）は落ちる。
    expect(feed.items.map((i) => i.n)).toEqual([0, 30]);
    const wide = buildFeed(
      [row({ start: new Date(Date.UTC(2026, 8, 9)), end: new Date(Date.UTC(2026, 8, 9)) })],
      NOW,
      40,
    );
    expect(wide.items.map((i) => i.n)).toEqual([31]);
  });

  it("会期（all_day）は v、推定は e、範囲は s に書く", () => {
    const feed = buildFeed(
      [
        row({
          all_day: true,
          estimated: true,
          start: new Date(Date.UTC(2026, 7, 10)),
          end: new Date(Date.UTC(2026, 7, 13)),
        }),
      ],
      NOW,
    );
    expect(feed.items[0]).toMatchObject({ n: 1, v: true, e: true, s: "2026-08-10〜2026-08-13" });
  });

  it("評価なし（N）をランクの要約に載せない", () => {
    const feed = buildFeed(
      [
        row({
          conf: {
            key: "x",
            title: "X",
            acronym: "X",
            rank: { ccf: "A", core: "N", thcpl: "B" },
            link: "",
            categories: [],
          } as unknown as DataRecord["conf"],
          start: new Date(Date.UTC(2026, 7, 9)),
          end: new Date(Date.UTC(2026, 7, 9)),
        }),
      ],
      NOW,
    );
    expect(feed.items[0].r).toBe("CCF A・THCPL B");
  });
});

describe("toTodayHtml", () => {
  const feed = buildFeed(
    [
      row({ start: new Date(Date.UTC(2026, 7, 9)), end: new Date(Date.UTC(2026, 7, 9)) }),
      row({ start: new Date(Date.UTC(2026, 7, 15)), end: new Date(Date.UTC(2026, 7, 15)) }),
    ],
    NOW,
  );
  const html = toTodayHtml(feed, "https://kamiyobi.example");

  it("その場で中身を持つ（fetch しない）", () => {
    expect(html).not.toContain("fetch(");
    expect(html).toContain("KDD");
    expect(html).toContain("2026-08-09 ・ 2 件");
  });

  it("canonical は site.base_url の绝对 URL", () => {
    expect(html).toContain('<link rel="canonical" href="https://kamiyobi.example/today.html">');
  });

  it("上部の札は「すべて」と載っている種類だけ", () => {
    expect(html).toContain('<button class="chip on" data-filter="" type="button">すべて</button>');
    expect(html).toContain(
      '<button class="chip" data-filter="Paper Submission" type="button">Paper Submission</button>',
    );
    expect(html.match(/data-filter="/g)?.length).toBe(2);
    expect(html).toContain('<li data-kind="Paper Submission">');
  });
});
