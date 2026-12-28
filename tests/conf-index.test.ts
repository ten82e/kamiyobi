import { describe, expect, test } from "vitest";
import Recommender from "../site/recommender.ts";
import type { DataRecord } from "../src/build.ts";
import { buildConfIndex } from "../src/conf-index.ts";
import { toConfHtml } from "../src/conf-page.ts";
import type { Conference } from "../src/model.ts";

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

  test("`n` は正式名を載せる（`c-page` 全 763 頁が略称を二度掲げた不具合の再現）", () => {
    /* 実測 2026-12-20（固定時計ビルド）: `n` が `title` を載せていたので h1 の
     * `a`（acronym || title）と全く同じ文字列になり、`c-page/<key>.html` の
     * `<p class="sub">` は略称の繰り返しだった。正式名 (`full_name`) は
     * どの頁にも出ていなかった。 */
    const idx = buildConfIndex(
      [
        rec({
          conf: {
            key: "icse",
            title: "ICSE",
            full_name: "International Conference on Software Engineering",
            acronym: "ICSE",
          },
        }),
        rec({ conf: { key: "btw", title: "BTW 2027", full_name: "" } }),
      ],
      NOW,
    );
    /* 出力は key 順（`btw` が先）なので名指す。 */
    expect(idx.confs.find((c) => c.k === "icse")?.n).toBe(
      "International Conference on Software Engineering",
    );
    /* 正式名が無い会議は `title` に落ちて空きを作らない。 */
    expect(idx.confs.find((c) => c.k === "btw")?.n).toBe("BTW 2027");
  });

  test("等級の番兵 `N` は索引でも画面と同じ「評価なし」（`c-page` の札の種）", () => {
    /* 語は正本（`recommender.js`）から取る – ここに文字列を書くと画面と別々の語になる。 */
    const unrated = Recommender.rankUnratedLabelJa();
    const idx = buildConfIndex(
      [
        rec({
          conf: {
            key: "3dv",
            title: "3DV",
            acronym: "3DV",
            rank: { ccf: "C", core: "N", thcpl: "N" },
          },
        }),
      ],
      NOW,
    );
    /* 実測 2026-12-20（固定時計ビルド）: この `r` を札に載せる `c-page/<key>.html` に
     * `CCF N`・`CORE N`・`THCPL N` が 184 頁 301 個そのまま出ていた。`N` は等級でなく
     * 「一覧に載っているが評価が無い」番兵なので、読み手には読めない。 */
    expect(idx.confs[0].r).toBe(`CCF C・CORE ${unrated}・THCPL ${unrated}`);
    expect(idx.confs[0].r).not.toContain("THCPL N");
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

  test("日付のみの締切は公式の暦日を掲げる（索引だけ 1 日早いの再現）", () => {
    /* 実測 2026-12-22（固定時計ビルド）: `rec.start` は不確実性区間の最早
     * （公式日の前日 10:00Z = UTC+14 側の暦日めくり）で、それを JST に換算した
     * `d` が 1058 件のうち 189 件、`deadlines.ics` の `DTSTART` や
     * `upcoming.md` の日付列より 1 日早く並んでいた。CODS 2026 は公式
     * 2026-10-06 が索引だけで 2026-10-05、CogFinTech 2026 の概要締切は公式
     * 2026-08-15 が 2026-08-14 で、`c-page/<key>.html` の `og:description` が
     * それをそのまま「次の締切は …」と掲げた。 */
    const idx = buildConfIndex(
      [
        rec({
          conf: { key: "cods", title: "CODS" },
          kind_label: "論文締切",
          deadline: { precision: "date-only", local_date: "2026-10-06", kind: "paper" },
          start: new Date("2026-10-05T10:00:00Z"),
        }),
        /* 公式日が今日なら UTC では前日でも残り、日付も公式の日が並ぶ。 */
        rec({
          conf: { key: "cogfintech", title: "CogFinTech" },
          kind_label: "概要締切",
          deadline: { precision: "date-only", local_date: "2026-08-09", kind: "abstract" },
          start: new Date("2026-08-08T10:00:00Z"),
        }),
        /* 時刻が確定している締切は今まで通り JST の暦日。 */
        rec({
          conf: { key: "exact", title: "Exact" },
          kind_label: "論文締切",
          deadline: { precision: "exact", kind: "paper", at_utc: new Date("2026-09-01T20:00:00Z") },
          start: new Date("2026-09-01T19:30:00Z"),
        }),
      ],
      NOW,
    );
    expect(idx.confs.find((c) => c.k === "cods")?.d).toEqual([
      { k: "論文締切", u: "2026-10-06", z: 1 },
    ]);
    expect(idx.confs.find((c) => c.k === "cogfintech")?.d).toEqual([
      { k: "概要締切", u: "2026-08-09", z: 1 },
    ]);
    expect(idx.confs.find((c) => c.k === "exact")?.d).toEqual([{ k: "論文締切", u: "2026-09-02" }]);
  });

  test("`m` は上流が推定とした日にだけ立つ（`c-page` 38 頁 58 行の実測の再現）", () => {
    /* 実測 2026-12-22（固定時計ビルド）: 同じ 58 件を `deadlines.ics` は SUMMARY の
     * 「（推定）」、`upcoming.md` は「推定」列、`today.html`・`feed.json` は `e` で
     * 推定と書いていたのに、索引だけ札を載せていなかった。その為、索引をそのまま
     * 掲げる `c-page` の 38 頁が、公式で裏の取れていない日を確定した締切として
     * （`og:description` でも）共有していた。 */
    const idx = buildConfIndex(
      [
        rec({
          conf: { key: "a", title: "A" },
          kind_label: "論文締切",
          deadline: { kind: "paper" },
          estimated: true,
          start: new Date("2026-09-08T00:00:00Z"),
        }),
        rec({
          conf: { key: "a", title: "A" },
          kind_label: "概要締切",
          deadline: { kind: "abstract" },
          estimated: false,
          start: new Date("2026-10-01T00:00:00Z"),
        }),
      ],
      NOW,
    );
    expect(idx.confs[0].d).toEqual([
      { k: "論文締切", u: "2026-09-08", m: 1 },
      { k: "概要締切", u: "2026-10-01" },
    ]);
  });

  test("提出締切でない日にだけ `o` が立つ（語の正本と同じ判定）", () => {
    /* `c-page/<key>.html` は索引の `d` をそのまま「締切」として掲げる。採否通知・
     * 査読結果公開・反論期間開始のようにその日に出稿の要る日ではない日を
     * 締切として数えない為の札を、画面と同じ語の正本から立てる。 */
    const idx = buildConfIndex(
      [
        rec({
          conf: { key: "a", title: "A" },
          kind_label: "論文締切",
          deadline: { kind: "paper" },
          start: new Date("2026-09-01T00:00:00Z"),
        }),
        rec({
          conf: { key: "a", title: "A" },
          kind_label: "採否通知: Early Research Achievements (ERA) author notification",
          deadline: { kind: "notification" },
          start: new Date("2026-09-20T00:00:00Z"),
        }),
        rec({
          conf: { key: "a", title: "A" },
          kind_label: "査読結果公開",
          deadline: { kind: "review_release" },
          start: new Date("2026-09-25T00:00:00Z"),
        }),
        rec({
          conf: { key: "a", title: "A" },
          kind_label: "反論期間開始",
          deadline: { kind: "rebuttal_start" },
          start: new Date("2026-09-26T00:00:00Z"),
        }),
        rec({
          conf: { key: "a", title: "A" },
          kind_label: "反論期間終了",
          deadline: { kind: "rebuttal_end" },
          start: new Date("2026-09-27T00:00:00Z"),
        }),
      ],
      NOW,
    );
    expect(idx.confs[0].d).toEqual([
      { k: "論文締切", u: "2026-09-01" },
      {
        k: "採否通知: Early Research Achievements (ERA) author notification",
        u: "2026-09-20",
        o: 1,
      },
      { k: "査読結果公開", u: "2026-09-25", o: 1 },
      { k: "反論期間開始", u: "2026-09-26", o: 1 },
      { k: "反論期間終了", u: "2026-09-27" },
    ]);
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

  test("確かさの要る会期は札を索引に載せる（`c-page` 11 行の実測の再現）", () => {
    /* 実測 2026-12-26（固定時計ビルド --now 2026-08-09T00:00:00Z）: 索引に確かさが
     * 無いので、索引だけを読む静的頁が月のみ判明 10 版と日付未確認 1 版を、確定した
     * 期間として並べていた（`ieice-sita` は公式 `December 2026` が
     * 「2026年12月1日〜2026年12月31日」）。 */
    const idx = buildConfIndex(
      [
        rec({
          type: "event",
          conf: { key: "monthonly", title: "M" },
          edition: { year: 2026, event_date_precision: "month-only" },
          start: new Date("2026-12-01T00:00:00Z"),
          end: new Date("2026-12-31T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "unverified", title: "U" },
          edition: { year: 2027, event_date_precision: "unverified" },
          start: new Date("2027-05-27T00:00:00Z"),
          end: new Date("2027-05-30T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "exact", title: "E" },
          edition: { year: 2028, event_date_precision: "exact-range" },
          start: new Date("2028-05-27T00:00:00Z"),
          end: new Date("2028-05-30T00:00:00Z"),
        }),
      ],
      NOW,
    );
    const by = new Map(idx.confs.map((c) => [c.k, c.e?.[0]]));
    expect(by.get("monthonly")).toEqual({ y: 2026, s: "2026-12-01", x: "2026-12-31", q: "month" });
    expect(by.get("unverified")?.q).toBe("unverified");
    /* 確かさが決まっている版は札を立たない（索引の重さを増やさない）。 */
    expect(by.get("exact")?.q).toBeUndefined();
  });

  test("分割会期は各区間を索引に載せる（`c-page` 3 版の実測の再現）", () => {
    /* 実測 2026-12-26（固定時計ビルド --now 2026-08-09T00:00:00Z）: レコードは区間
     * ごとに並ぶのに同じ年へ畳むと最後の区間だけ残り、静的頁が公式
     * "May 31 and June 2-4, 2026"（sigmod）を「2026年6月2日〜2026年6月4日」、
     * ecir のオンライン日 2023-03-31 を落とし、probml の週次 6 回を
     * 「2021年2月17日」1 日として並べていた。 */
    const sigmod = {
      year: 2026,
      event_date_precision: "split-dates",
      event_segments: [
        { start: "2026-05-31", end: "2026-05-31", label: "" },
        { start: "2026-06-02", end: "2026-06-04", label: "" },
      ],
    };
    const ecir = {
      year: 2023,
      event_date_precision: "split-dates",
      event_segments: [
        { start: "2023-03-31", end: "2023-03-31", label: "オンライン" },
        { start: "2023-04-03", end: "2023-04-05", label: "現地開催" },
      ],
    };
    const idx = buildConfIndex(
      [
        rec({
          type: "event",
          conf: { key: "sigmod", title: "S" },
          edition: sigmod,
          start: new Date("2026-05-31T00:00:00Z"),
          end: new Date("2026-05-31T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "sigmod", title: "S" },
          edition: sigmod,
          start: new Date("2026-06-02T00:00:00Z"),
          end: new Date("2026-06-04T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "ecir", title: "E" },
          edition: ecir,
          start: new Date("2023-03-31T00:00:00Z"),
          end: new Date("2023-03-31T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "ecir", title: "E" },
          edition: ecir,
          start: new Date("2023-04-03T00:00:00Z"),
          end: new Date("2023-04-05T00:00:00Z"),
        }),
        rec({
          type: "event",
          conf: { key: "plain", title: "P" },
          edition: { year: 2027, event_date_precision: "exact-range" },
          start: new Date("2027-06-01T00:00:00Z"),
          end: new Date("2027-06-05T00:00:00Z"),
        }),
      ],
      NOW,
    );
    const by = new Map(idx.confs.map((c) => [c.k, c.e?.[0]]));
    /* `s`・`x` は区間外端（終る日は「過去/これから」を割る）、実は `g`。 */
    expect(by.get("sigmod")).toEqual({
      y: 2026,
      s: "2026-05-31",
      x: "2026-06-04",
      g: [
        { s: "2026-05-31", x: "2026-05-31" },
        { s: "2026-06-02", x: "2026-06-04" },
      ],
    });
    expect(by.get("ecir")?.g).toEqual([
      { s: "2023-03-31", x: "2023-03-31", l: "オンライン" },
      { s: "2023-04-03", x: "2023-04-05", l: "現地開催" },
    ]);
    /* 単一範囲の版には付けない（索引の重さを増やさない）。 */
    expect(by.get("plain")?.g).toBeUndefined();
  });

  test("key の昇順に並ぶ", () => {
    const idx = buildConfIndex(
      [rec({ conf: { key: "z", title: "Z" } }), rec({ conf: { key: "a", title: "A" } })],
      NOW,
    );
    expect(idx.confs.map((c) => c.k)).toEqual(["a", "z"]);
  });

  test("版は新しい 8 件だけ残す（古い版は落とす）", () => {
    const records: DataRecord[] = [];
    for (let y = 2019; y <= 2030; y++) {
      records.push(
        rec({
          type: "event",
          conf: { key: "a", title: "A" },
          edition: { year: y },
          start: new Date(`${y}-06-01T00:00:00Z`),
        }),
      );
    }
    const idx = buildConfIndex(records, NOW);
    expect(idx.confs[0].e?.map((e) => e.y)).toEqual([
      2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030,
    ]);
  });

  test("締切は近い 12 件に絞り、同じ札同じ日の重複は畳む", () => {
    const records: DataRecord[] = [];
    for (let day = 1; day <= 14; day++) {
      records.push(
        rec({
          conf: { key: "a", title: "A" },
          kind_label: "締切",
          start: new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`),
        }),
      );
    }
    /* 同じ札・同じ日の重複は 1 件になる。 */
    records.push(
      rec({
        conf: { key: "a", title: "A" },
        kind_label: "締切",
        start: new Date("2026-09-05T00:00:00Z"),
      }),
    );
    const idx = buildConfIndex(records, NOW);
    const d = idx.confs[0].d;
    expect(d).toHaveLength(12);
    expect(d?.[0]).toEqual({ k: "締切", u: "2026-09-01" });
    expect(d?.[11]).toEqual({ k: "締切", u: "2026-09-12" });
    expect(d?.filter((x) => x.u === "2026-09-05")).toHaveLength(1);
  });

  test("UTC では前日でも JST で今日になる締切は残る", () => {
    const idx = buildConfIndex(
      [
        /* UTC では 8/8 でも JST では 8/9（今日）なので残る。 */
        rec({ conf: { key: "a", title: "A" }, start: new Date("2026-08-08T15:00:00Z") }),
        /* JST でも 8/8（過ぎた日）なので落ちる。 */
        rec({ conf: { key: "b", title: "B" }, start: new Date("2026-08-08T14:59:59Z") }),
      ],
      NOW,
    );
    expect(idx.confs.find((c) => c.k === "a")?.d).toEqual([{ k: "締切", u: "2026-08-09" }]);
    expect(idx.confs.find((c) => c.k === "b")?.d).toBeUndefined();
  });

  test("免除一覧に載らない国は v=0、略称が無ければ正式名を載せる", () => {
    const idx = buildConfIndex(
      [
        rec({
          type: "event",
          conf: { key: "a", title: "Annual Conf" },
          edition: { year: 2026, place: "Beijing, China" },
          start: new Date("2026-10-01T00:00:00Z"),
          end: new Date("2026-10-05T00:00:00Z"),
        }),
      ],
      NOW,
    );
    expect(idx.confs[0].a).toBe("Annual Conf");
    expect(idx.confs[0].e).toEqual([
      { y: 2026, p: "Beijing, China", s: "2026-10-01", x: "2026-10-05", v: 0 },
    ]);
  });

  test("締切も会期も無い会議は収録一覧で載る（`conf.html?k=` の空振り直し）", () => {
    const idx = buildConfIndex([], NOW, [
      {
        key: "ieee-access",
        title: "IEEE Access",
        acronym: "IEEE Access",
        link: "https://ieeeaccess.ieee.org/",
        tags: ["niche", "journal"],
        rank: {},
      },
    ] as unknown as Conference[]);
    expect(idx.count).toBe(1);
    /* 札は sort 済みで載り、会期 `e` と締切 `d` は持たない。 */
    expect(idx.confs[0]).toEqual({
      k: "ieee-access",
      a: "IEEE Access",
      n: "IEEE Access",
      t: ["journal", "niche"],
      l: "https://ieeeaccess.ieee.org/",
    });
  });

  test("収録一覧に同じ key が有っても記録の会議は重複しない", () => {
    const idx = buildConfIndex(
      [rec({ conf: { key: "a", title: "A" }, start: new Date("2026-09-01T00:00:00Z") })],
      NOW,
      [
        { key: "a", title: "A", link: "" },
        { title: "key 無しは座席を作らない" },
        null,
      ] as unknown as Conference[],
    );
    expect(idx.count).toBe(1);
    expect(idx.confs[0].d).toEqual([{ k: "締切", u: "2026-09-01" }]);
  });
});

describe("toConfHtml（`?k=` の 1 枚）", () => {
  test("`?k=` が key の形なら索引を引かず HEAD 1 往復で静的頁へ飛ぶ", () => {
    const html = toConfHtml("https://example.org/");
    expect(html).toContain('<html lang="ja">');
    /* 飛び方は HEAD へ変わったので `?k=` の字面はHTMLから消えた。
       引数を読む口そのものを確かめる。 */
    expect(html).toContain('get("k")');
    expect(html).not.toContain('fetch("data.json")');
    /* 既定の道は静的頁への HEAD 1 往復だけ。索引は引き直し関数の内側だけで引く
       （2026-12-19 修正: それまで索引 67 KB を常に先に引いており、c-page の項の
       「索引 67 KB を引かない」の申し合わせと両立てで噓になっていた）。 */
    expect(html).toContain('fetch("c-page/"+key+".html",{method:"HEAD"})');
    expect(html).toContain("if(r.ok)location.replace");
    const lookupAt = html.indexOf("function lookup()");
    const indexFetchAt = html.indexOf('fetch("conf-index.json")');
    expect(lookupAt).toBeGreaterThan(-1);
    expect(indexFetchAt).toBeGreaterThan(lookupAt);
    expect(html.match(/fetch\(/g)?.length).toBe(2);
  });

  test("旧 key（legacy_key_redirects）は索引を引かずに現在の key の静的頁へ飛ぶ", () => {
    /* data.json に載っている旧 key が「この key はありません」に落ちる不具合の再現
       （2026-12-21 実測: acm-bdiot-2026 は索引にも c-page にも無く、立て替え表を
       埋めるまで conf.html が首を横に振っていた）。 */
    const html = toConfHtml("https://example.org/", {
      "acm-bdiot-2026": "bdiot-2026",
      "Bad Key": "nope",
      evil: "</script>",
    });
    expect(html).toContain("'acm-bdiot-2026':'bdiot-2026'");
    /* key の形で無い行は入れない（`</script>` のような値は打ち間違い・注入避けで落ちる）。 */
    expect(html).not.toContain("Bad Key");
    expect(html).not.toContain("evil");
    /* 立て替えは HEAD・索引より前。fetch の往復数は変わらない（2 の侭）。 */
    expect(html.indexOf("var LEGY=")).toBeLessThan(html.indexOf('fetch("c-page/"'));
    expect(html.match(/fetch\(/g)?.length).toBe(2);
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

  test("`conf.html` を key 無しで開いた人に、key が付いていないと告げる", async () => {
    /* 固定時計ビルド（2026-12-28）の実測: `conf.html` をそのまま開くと索引
       `conf-index.json` を 1 往復引いた挙げ句、見出し「?」＋「収録 767 会議にこの
       key はありません。」が出ていた。key を打っていない人に打ち間違いを告げて
       おり、`?k=%20%20` の時は見出しが空白そのもの。`conf.html` は sitemap.xml に
       載る入口なので、この開き方は実在する。 */
    const html = toConfHtml("https://example.org/");
    for (const search of ["", "?k=", "?k=%20%20"]) {
      const seen = await runConfShell(html, search);
      expect(seen.fetches, `「${search}」では何も引かない`).toEqual([]);
      expect(seen.jumps, `「${search}」では飛ばない`).toEqual([]);
      expect(seen.h1, `「${search}」の見出し`).not.toBe("?");
      expect(seen.h1, `「${search}」の見出しが空`).not.toBe("");
      expect(seen.h1).toContain("key が付いていません");
      expect(seen.hint, `「${search}」の但し書きが key の付け方を言っていない`).toContain(
        "conf.html?k=",
      );
      expect(seen.hint, `「${search}」に打ち間違いの告げ方`).not.toContain("この key はありません");
      expect(seen.title).toContain("key が付いていません");
    }
  });

  test("引けなかった key は打たれた表記そのままで告げる", async () => {
    const html = toConfHtml("https://example.org/");
    const seen = await runConfShell(html, "?k=%20ICASSP-2077%20");
    expect(seen.jumps, "外れたのに飛んでいる").toEqual([]);
    expect(seen.h1, "打たれた語そのままの見出し").toBe("ICASSP-2077");
    expect(seen.hint).toContain("収録 767 会議に");
    expect(seen.hint).toContain("「icassp-2077」");
    expect(seen.title).toContain("会議が見つからない");
  });
});

/** `conf.html` の `<script>` を、最小の DOM と fetch の代役で走らせて出る物を読む。
 *  `c-page/` への HEAD は受け取れない（無い頁）扱いにし、索引だけは返す。 */
async function runConfShell(
  html: string,
  search: string,
  index = { count: 767, confs: [{ k: "icassp", a: "ICASSP" }] },
): Promise<{
  title: string;
  h1: string;
  hint: string;
  fetches: string[];
  jumps: string[];
}> {
  const js = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";
  expect(js, "conf.html に <script> がない").toBeTruthy();
  const nodes: Record<string, { textContent: string }> = {
    a: { textContent: "" },
    sub: { textContent: "" },
    meta: { textContent: "" },
    hint: { textContent: "" },
  };
  const doc = { title: "", getElementById: (id: string) => nodes[id] };
  const fetches: string[] = [];
  const jumps: string[] = [];
  const fetchStub = (url: string) => {
    fetches.push(String(url));
    const ok = !String(url).startsWith("c-page/");
    return Promise.resolve({ ok, json: () => Promise.resolve(index) });
  };
  new Function("document", "location", "fetch", "URLSearchParams", js)(
    doc,
    { search, replace: (url: string) => jumps.push(url) },
    fetchStub,
    URLSearchParams,
  );
  /* fetch の応答と pick までの待ちを落とす。 */
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
  return {
    title: doc.title,
    h1: nodes.a.textContent,
    hint: nodes.hint.textContent,
    fetches,
    jumps,
  };
}
