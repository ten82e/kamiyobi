import { describe, expect, test } from "vitest";
import Recommender from "../site/recommender.ts";
import type { DataRecord } from "../src/build.ts";
import { buildGuide } from "../src/guide.ts";
import { toGuideHtml } from "../src/guide-page.ts";
import { type Conference, dateOnlyWindow } from "../src/model.ts";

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
    expect(g.japan_hosted_count).toBe(1); // Kyoto（ビザなし 2 件の内数）
  });

  test("会場名が空の会期も「判定できず」に数える（実測 2026-12-20: 固定時計ビルドの収録会期 2616 件に対し三区分の合計が 2610 で、会場名が空の 6 件が三区分のどれにも入らなかった）", () => {
    const events = [
      rec({
        type: "event",
        conf: { key: "a", title: "A" },
        edition: { place: "Boston, USA" },
      }),
      rec({
        type: "event",
        conf: { key: "b", title: "B" },
        edition: { place: "" },
      }),
      rec({
        type: "event",
        conf: { key: "c", title: "C" },
        edition: {},
      }),
      rec({ conf: { key: "d", title: "D" }, edition: { place: "" } }),
    ];
    const g = buildGuide(events, NOW);
    // 締切行は数えない。会場名が空でも `edition.place` が無くても会期は消えない。
    expect(g.visa_free_count + g.visa_required_count + g.visa_unknown_count).toBe(3);
    expect(g.visa_unknown_count).toBe(2);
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

  test("1 行も残らない会議は収録一覧で数える（guide.html の「収録 732 会議」直し）", () => {
    // 実測 2026-12-18: data.json は 763 会議なのに guide.html だけ 732 と数えた。
    // 締切も会期も無い常時受付ジャーナル等が `records` に 1 行も残らないため。
    const g = buildGuide([rec({ conf: { key: "a", title: "A" } })], NOW, [
      { key: "a", title: "A", link: "" },
      {
        key: "ieee-access",
        title: "IEEE Access",
        link: "",
        tags: ["niche", "journal"],
        editions: [],
      },
      { key: "ipsj-sig", title: "IPSJ SIG", link: "", tags: ["domestic-jp"], editions: [] },
      { title: "key 無しは座席を作らない" },
      null,
    ] as unknown as Conference[]);
    expect(g.conference_count).toBe(3);
    expect(g.niche_count).toBe(1);
    expect(g.journal_count).toBe(1);
    expect(g.domestic_count).toBe(1);
  });

  test("1 行も残らない会議も収録一覧の版年数なら定番に数える", () => {
    const g = buildGuide([], NOW, [
      {
        key: "toit",
        title: "ACM TOIT",
        link: "",
        editions: [2021, 2022, 2023, 2024, 2025].map((year) => ({ year })),
      },
    ] as unknown as Conference[]);
    expect(g.staple_count).toBe(1);
    expect(g.conference_count).toBe(1);
  });

  test("generated_at はミリ秒を落とした秒精度の UTC", () => {
    const g = buildGuide([], new Date("2026-08-09T00:00:00.123Z"));
    expect(g.generated_at).toBe("2026-08-09T00:00:00Z");
  });

  test("塊の主催格はメンバーの各等級の最上位（並んだ順で無い）", () => {
    const rows = (aStart: string, aEnd: string, cStart: string, cEnd: string): DataRecord[] => [
      rec({
        type: "event",
        conf: { key: "a", title: "A" }, // rank 無し
        edition: { place: "Atlanta, USA", year: 2027 },
        start: new Date(`${aStart}T00:00:00Z`),
        end: new Date(`${aEnd}T00:00:00Z`),
      }),
      rec({
        type: "event",
        conf: { key: "b", title: "B", rank: { core: "A*", thcpl: "Tier 1" } },
        edition: { place: "Atlanta, USA", year: 2027 },
        start: new Date("2027-06-03T00:00:00Z"),
        end: new Date("2027-06-06T00:00:00Z"),
      }),
      rec({
        type: "event",
        conf: { key: "c", title: "C", rank: { ccf: "A" } },
        edition: { place: "Atlanta, USA", year: 2027 },
        start: new Date(`${cStart}T00:00:00Z`),
        end: new Date(`${cEnd}T00:00:00Z`),
      }),
      rec({
        type: "event",
        conf: { key: "d", title: "D", rank: { ccf: "C" } },
        edition: { place: "Denver, USA", year: 2027 },
        start: new Date("2027-06-02T00:00:00Z"),
        end: new Date("2027-06-06T00:00:00Z"),
      }),
    ];
    /* 実測 2026-12-18（固定時計ビルド）: Haifa 2022・Atlanta 2027・Lisbon 2026 の
     * 3 塊が、メンバーに CCF A / CORE A* を抱えるのに先頭行の等級だけを掲げていた。
     * 要約は会期の並びに依存しない。 */
    for (const [aStart, aEnd, cStart, cEnd] of [
      ["2027-06-01", "2027-06-04", "2027-06-05", "2027-06-08"],
      ["2027-06-05", "2027-06-08", "2027-06-01", "2027-06-04"],
    ]) {
      const g = buildGuide(rows(aStart, aEnd, cStart, cEnd), NOW);
      expect(g.clusters.length).toBe(1);
      expect(g.clusters[0].members.map((m) => m.k).sort()).toEqual(["a", "b", "c"]);
      expect(g.clusters[0].rank).toBe("CCF A・CORE A*・THCPL Tier 1");
      expect(g.conference_count).toBe(4);
    }
  });

  test("塊の等級の番兵 `N` は画面と同じ「評価なし」で掲げる", () => {
    /* 語は正本（`recommender.js`）から取る – ここに文字列を書くと画面と別々の語になる。 */
    const unrated = Recommender.rankUnratedLabelJa();
    const g = buildGuide(
      [
        rec({
          type: "event",
          conf: { key: "3dv", title: "3DV", rank: { ccf: "C", core: "N", thcpl: "N" } },
          edition: { place: "Paris, France", year: 2027 },
          start: new Date("2027-06-01T00:00:00Z"),
          end: new Date("2027-06-04T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "atmv", title: "ATMV" }, // rank 無しは塊の等級を立てない
          edition: { place: "Paris, France", year: 2027 },
          start: new Date("2027-06-03T00:00:00Z"),
          end: new Date("2027-06-06T00:00:00Z"),
        }),
      ],
      NOW,
    );
    /* 実測 2026-12-20（固定時計ビルド）: guide.html に `CCF N`・`THCPL N` が 3 個、
     * `c-page/<key>.html` の札に 184 頁 301 個そのまま出ていた。`N` は等級でなく
     * 「一覧に載っているが評価が無い」番兵なので、読み手には読めない。 */
    expect(g.clusters[0].rank).toBe(`CCF C・CORE ${unrated}・THCPL ${unrated}`);
    expect(g.clusters[0].rank).not.toContain("CORE N");
    expect(toGuideHtml(g, "https://example.org/")).not.toContain("THCPL N");
  });

  test("会期末尾の参加形式は街・国の表示に残さない（実測 2026-12-20 固定時計ビルド: guide.html の塊が国に `Germany (hybrid)` を掲げていた）", () => {
    // 上流は `Mainz, Germany (hybrid)` のように会場の末尾へ参加形式を足す。
    // これは地名でないので、塊の街・国から落とす（ビザ列の `countryFromPlace` は
    // 同じ後始末を既に持っていて、同じ頁の中だけ `Online` が国として出ていた）。
    const ev = (key: string, place: string, day: number): DataRecord =>
      rec({
        type: "event",
        conf: { key, title: key.toUpperCase() },
        edition: { place, year: 2027 },
        start: new Date(`2027-06-0${day}T00:00:00Z`),
        end: new Date(`2027-06-0${day + 1}T00:00:00Z`),
      });
    const g = buildGuide(
      [
        ev("a", "Mainz, Germany (hybrid)", 1),
        ev("b", "Mainz, Germany", 2),
        ev("c", "Madrid / Online", 1),
        ev("d", "Madrid", 2),
        ev("e", "Tokyo, Japan", 1),
        ev("f", "Tokyo / Online", 2),
      ],
      NOW,
    );
    const byCity = new Map(g.clusters.map((c) => [c.city, c]));
    // 参加形式の有無で塊が割れず、同じ街 1 塊になる。
    expect([...byCity.keys()].sort()).toEqual(["Madrid", "Mainz", "Tokyo"]);
    expect(
      byCity
        .get("Mainz")
        ?.members.map((m) => m.k)
        .sort(),
    ).toEqual(["a", "b"]);
    expect(byCity.get("Mainz")?.country).toBe("Germany");
    expect(
      byCity
        .get("Madrid")
        ?.members.map((m) => m.k)
        .sort(),
    ).toEqual(["c", "d"]);
    // `Madrid / Online` の国は `Online` にならない（国が其它に無い時は空のまま）。
    expect(byCity.get("Madrid")?.country).toBe("");
    expect(byCity.get("Tokyo")?.country).toBe("Japan");
  });

  test("塊の街の綴りは実物表記のまま（実測 2026-12-23 固定時計ビルド: guide.html が Salt Lake City の 4 本塊を「Salt lake city」と掲げていた）", () => {
    // 照合の小文字化から語頭だけ大文字に戻すと、語の並ぶ街の名が途中で小文字のまま
    // 残る。`Rio de Janeiro` は語頭以外を直さない綴りなので、再大文字化そのものが
    // 許されない – 表示は `place` に書いてある通りの表記をそのまま使う。
    const ev = (key: string, place: string, day: number): DataRecord =>
      rec({
        type: "event",
        conf: { key, title: key.toUpperCase() },
        edition: { place, year: 2027 },
        start: new Date(`2027-06-0${day}T00:00:00Z`),
        end: new Date(`2027-06-0${day + 2}T00:00:00Z`),
      });
    const g = buildGuide(
      [
        ev("a", "Salt Lake City, USA", 1),
        ev("b", "salt lake city, USA", 2), // 綴りが違っても同じ街 1 塊に寄せる
        ev("c", "Salt Lake City, USA", 3),
        ev("d", "Rio de Janeiro, Brazil", 1),
        ev("e", "Rio de Janeiro, Brazil", 2),
      ],
      NOW,
    );
    const cities = g.clusters.map((c) => c.city);
    expect(cities).toContain("Salt Lake City");
    expect(cities).toContain("Rio de Janeiro");
    expect(cities).not.toContain("Salt lake city");
    expect(cities).not.toContain("Rio de janeiro");
    expect(
      g.clusters
        .find((c) => c.city === "Salt Lake City")
        ?.members.map((m) => m.k)
        .sort(),
    ).toEqual(["a", "b", "c"]);
  });

  test("国の綴りはビザ列と同じ正典へ寄せる（同じ頁で United States と USA が揺れていた）", () => {
    const g = buildGuide(
      [
        rec({
          type: "event",
          conf: { key: "a", title: "A" },
          edition: { place: "Oakland, United States", year: 2026 },
          start: new Date("2026-10-01T00:00:00Z"),
          end: new Date("2026-10-04T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "b", title: "B" },
          edition: { place: "Oakland, United States", year: 2026 },
          start: new Date("2026-10-03T00:00:00Z"),
          end: new Date("2026-10-06T00:00:00Z"),
        }),
      ],
      NOW,
    );
    expect(g.clusters[0].country).toBe("USA");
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

  test("既に終わった会期は「1 回の渡航」に数えない（実測 2026-12-19: guide.html の 12 塊のうち 8 塊がビルドの日より前だった）", () => {
    const g = buildGuide(
      [
        /* 2023 年の Orlando – 3 本なので、落とさないと「1 回の渡航」の先頭になる */
        rec({
          type: "event",
          conf: { key: "a", title: "A" },
          edition: { place: "Orlando, USA", year: 2023 },
          start: new Date("2023-06-17T00:00:00Z"),
          end: new Date("2023-06-21T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "b", title: "B" },
          edition: { place: "Orlando, USA", year: 2023 },
          start: new Date("2023-06-18T00:00:00Z"),
          end: new Date("2023-06-22T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "c", title: "C" },
          edition: { place: "Orlando, USA", year: 2023 },
          start: new Date("2023-06-19T00:00:00Z"),
          end: new Date("2023-06-23T00:00:00Z"),
        }),
        /* これからの Orlando – 2 本 */
        rec({
          type: "event",
          conf: { key: "d", title: "D" },
          edition: { place: "Orlando, USA", year: 2026 },
          start: new Date("2026-09-01T00:00:00Z"),
          end: new Date("2026-09-05T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "e", title: "E" },
          edition: { place: "Orlando, USA", year: 2026 },
          start: new Date("2026-09-03T00:00:00Z"),
          end: new Date("2026-09-07T00:00:00Z"),
        }),
      ],
      NOW,
    );
    expect(g.clusters.map((c) => c.members.map((m) => m.n).sort())).toEqual([["D", "E"]]);
    expect(g.trip_max).toBe(2);
    /* 並んだ塊は全部、ビルドの日（JST）以降で開かれる */
    for (const c of g.clusters) expect(c.end >= "2026-08-09").toBe(true);
  });

  test("塊の中で既に終わった会期だけを落とす（まだ開かれる物は残す）", () => {
    const g = buildGuide(
      [
        rec({
          type: "event",
          conf: { key: "a", title: "A" },
          edition: { place: "Kyoto, Japan", year: 2026 },
          start: new Date("2026-08-01T00:00:00Z"),
          end: new Date("2026-08-08T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "b", title: "B" },
          edition: { place: "Kyoto, Japan", year: 2026 },
          start: new Date("2026-08-05T00:00:00Z"),
          end: new Date("2026-08-20T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "c", title: "C" },
          edition: { place: "Kyoto, Japan", year: 2026 },
          start: new Date("2026-08-18T00:00:00Z"),
          end: new Date("2026-08-25T00:00:00Z"),
        }),
      ],
      NOW,
    );
    /* A は昨日終わっているので塊から消え、B と C の 2 本だけが残る。
     * 塊そのものを落とすなら 0 塊になるので、落としている行は確かめられる。 */
    expect(g.clusters.length).toBe(1);
    expect(g.clusters[0].members.map((m) => m.n).sort()).toEqual(["B", "C"]);
  });

  test("過ぎた日は締切の山に並ばない（同じ頁なので同じ規則）", () => {
    const g = buildGuide(
      [
        rec({ conf: { key: "p1", title: "P1" }, start: new Date("2024-09-29T00:00:00Z") }),
        rec({ conf: { key: "p2", title: "P2" }, start: new Date("2024-09-29T00:00:00Z") }),
        rec({ conf: { key: "p3", title: "P3" }, start: new Date("2024-09-29T00:00:00Z") }),
        rec({ conf: { key: "f1", title: "F1" }, start: new Date("2026-08-15T00:00:00Z") }),
      ],
      NOW,
    );
    expect(g.peaks.map((p) => p.day)).toEqual(["2026-08-15"]);
    expect(g.peaks[0].count).toBe(1);
  });

  test("採否通知・公開日・rebuttal 開始日だけの日は山に数えない（見出しは「同じ日に締切る」）", () => {
    // 実測 2026-12-21（固定時計ビルド）: 先頭 2026-09-29 の 19 件のうち 2 件
    // （APSEC・HPCA）は採否通知だけで、締切るものに数えていなかった。
    const g = buildGuide(
      [
        rec({
          conf: { key: "d1", title: "D1" },
          deadline: { kind: "paper" },
          start: new Date("2026-08-15T00:00:00Z"),
        }),
        rec({
          conf: { key: "n1", title: "N1" },
          deadline: { kind: "notification" },
          start: new Date("2026-08-15T00:00:00Z"),
        }),
        rec({
          conf: { key: "n2", title: "N2" },
          deadline: { kind: "review_release" },
          start: new Date("2026-08-20T00:00:00Z"),
        }),
        rec({
          conf: { key: "n3", title: "N3" },
          deadline: { kind: "rebuttal_start" },
          start: new Date("2026-08-20T00:00:00Z"),
        }),
      ],
      NOW,
    );
    expect(g.peaks.map((p) => p.day)).toEqual(["2026-08-15"]);
    expect(g.peaks[0].count).toBe(1);
    expect(g.peaks[0].names).toEqual(["D1"]);
  });

  test("日付のみの締切は公式の暦日で山に数える（ics・upcoming.md・feed.json と同じ日）", () => {
    /* `flattenRecords` は日付のみの締切の `start` に不確実窓の最早（UTC+14 側で日めくりした
     * 前日 10:00Z）を入れる。実測 2026-12-26（固定時計ビルド）: これをそのまま JST の暦日に
     * していたので、「同じ日に締切る」行 5,066 件のうち 204 件が 1 日早い日に数えられ、
     * 先頭の 2026-08-15 は 17 件と出ていた（公式の暦日で数えると 22 件）。 */
    const dateOnly = (key: string, title: string, local: string) => {
      const win = dateOnlyWindow(local);
      if (!win) throw new Error(`dateOnlyWindow(${local}) が読めない`);
      return rec({
        conf: { key, title },
        deadline: { kind: "paper", precision: "date-only", local_date: local },
        all_day: true,
        start: win.earliestPossibleUtc,
        end: win.latestPossibleUtc,
      });
    };
    const g = buildGuide(
      [
        // 公式 2026-08-15 の日付のみの締切 2 件と、同じ日の時刻の分かる締切 1 件。
        dateOnly("d1", "D1", "2026-08-15"),
        dateOnly("d2", "D2", "2026-08-15"),
        rec({
          conf: { key: "e1", title: "E1" },
          deadline: { kind: "paper" },
          start: new Date("2026-08-15T05:00:00Z"),
        }),
        // 公式に「今日」締切の日付のみ行。窓最早は昨日なので、従来はここで消えていた。
        dateOnly("t1", "T1", "2026-08-09"),
      ],
      NOW,
    );
    expect(g.peaks.map((p) => `${p.day}:${p.count}`)).toEqual(["2026-08-15:3", "2026-08-09:1"]);
    expect(g.peaks[0].names).toEqual(["D1", "D2", "E1"]);
    // 1 日早い日に化けた日は立てない。
    expect(g.peaks.some((p) => p.day === "2026-08-14")).toBe(false);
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

  test("塊見出しの国は画面と同じ日本語に換わる（実測 2026-12-27 固定時計ビルド: guide.html だけ「Chicago、USA」だった）", () => {
    // `guide.ts` の `country` はビザ照合用の正典綴り（`USA`）のままでも、
    // 人が読む頁は today.html・upcoming.html・deadlines.ics と同じ入口
    // （`Recommender.placeJa`）で日本語に換わらなければならない。
    const ev = (key: string, place: string, day: number): DataRecord =>
      rec({
        type: "event",
        conf: { key, title: key.toUpperCase() },
        edition: { place, year: 2027 },
        start: new Date(`2027-06-0${day}T00:00:00Z`),
        end: new Date(`2027-06-0${day + 1}T00:00:00Z`),
      });
    const g = buildGuide([ev("a", "Chicago, USA", 1), ev("b", "Chicago, USA", 2)], NOW);
    // データ（guide.json）側は照合用の正典綴りのまま据える。
    expect(g.clusters[0].country).toBe("USA");
    const html = toGuideHtml(g, "https://example.org/");
    expect(html).toContain("Chicago、アメリカ");
    expect(html).not.toContain("Chicago、USA");
  });

  test("名前の打ち切りは「…ほか N 件」（実測 2026-12-17: guide.html が「… 彼」を出していた）", () => {
    // 1 日に 9 件の締切が重なり、名前は 8 件で打ち切る（MAX_PEAK_NAMES）。
    const g = buildGuide(
      Array.from({ length: 9 }, (_, i) => rec({ conf: { key: `k${i}`, title: `T${i}` } })),
      NOW,
    );
    expect(g.peaks[0].count).toBe(9);
    expect(g.peaks[0].names.length).toBe(8);
    const html = toGuideHtml(g, "https://example.org/");
    expect(html).toContain("…ほか 1 件");
    expect(html).not.toContain("彼");
  });

  test("名前が打ち切られなければ「…ほか」を付けない", () => {
    const g = buildGuide(
      [rec({ conf: { key: "a", title: "A" } }), rec({ conf: { key: "b", title: "B" } })],
      NOW,
    );
    const html = toGuideHtml(g, "https://example.org/");
    expect(html).not.toContain("…ほか");
  });

  test("頁に出す生成時刻は JST（実測 2026-12-18: guide.html だけ UTC の日付と ISO 時計だった）", () => {
    // 2026-08-09T23:30:00Z は JST では 8 月 10 日の朝。`guide.ts` が塊と山の日に
    // 使うのも JST の暦日で、この頁の日だけ一日古くなるのは見出しと脚注だけだった。
    const evening = new Date("2026-08-09T23:30:00Z");
    const g = buildGuide([rec({ conf: { key: "a", title: "A" } })], evening);
    expect(g.generated_at).toBe("2026-08-09T23:30:00Z");
    const html = toGuideHtml(g, "https://example.org/");
    expect(html).toContain('<p class="sub">2026年8月10日 ・ 収録 1 会議</p>');
    expect(html).toContain("生成時刻: 2026-08-09T23:30:00Z（JST では 2026-08-10(月) 08:30）");
  });

  test("生成時刻が読めない表記の頁は換算しない", () => {
    const g = buildGuide([rec({ conf: { key: "a", title: "A" } })], NOW);
    const html = toGuideHtml({ ...g, generated_at: "unknown" }, "https://example.org/");
    expect(html).toContain("生成時刻: unknown");
    expect(html).not.toContain("JST では");
  });

  test("ビザの頁の「国内開催」は会期を数える（実測 2026-12-23: 固定時計ビルドの guide.html は「ビザなし 1909 件 … 56 件の国内開催も含みます」と書き、国内開催の会期 133 のうち国際会議の日本開催 77 を落としていた。56 は domestic-jp の会議数で、この文の周りが数えているのとは単位が違う）", () => {
    const g = buildGuide(
      [
        rec({
          type: "event",
          conf: { key: "ipsj-sig", title: "IPSJ SIG", tags: ["domestic-jp"] },
          edition: { place: "Osaka, Japan" },
        }),
        rec({
          type: "event",
          conf: { key: "icde", title: "ICDE" },
          edition: { place: "Kyoto, Japan" },
        }),
        rec({
          type: "event",
          conf: { key: "sigmod", title: "SIGMOD" },
          edition: { place: "Boston, USA" },
        }),
      ],
      NOW,
    );
    expect(g.domestic_count).toBe(1); // タグ付きの会議は 1
    expect(g.japan_hosted_count).toBe(2); // 国内開催の会期は 2
    expect(g.visa_free_count).toBe(3);
    expect(g.japan_hosted_count).toBeLessThanOrEqual(g.visa_free_count);
    const html = toGuideHtml(g, "https://example.org/");
    expect(html).toContain("そのうち 2 件は国内開催");
    expect(html).not.toContain("56 件の国内開催");
    expect(html).not.toContain("1 件の国内開催");
  });
});
