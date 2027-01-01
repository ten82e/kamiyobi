import { describe, expect, it } from "vitest";
import type { DataRecord } from "../src/build.ts";
import { buildFeed } from "../src/feed.ts";
import { toTodayHtml } from "../src/feed-page.ts";
import { dateOnlyWindow } from "../src/model.ts";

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

/** 日付のみ（時刻未確認）の締切行。`recordsOf` と同じく start / end は不確実性区間の両端。 */
function dateOnlyRow(localDate: string, over: Partial<DataRecord> = {}): DataRecord {
  const win = dateOnlyWindow(localDate);
  if (!win) throw new Error(`dateOnlyWindow(${localDate}) が引けない`);
  return row({
    all_day: true,
    deadline: {
      kind: "abstract",
      label: "",
      round: 0,
      comment: null,
      precision: "date-only",
      local_date: localDate,
    } as unknown as DataRecord["deadline"],
    start: win.earliestPossibleUtc,
    end: win.latestPossibleUtc,
    ...over,
  });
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

  it("会期（type: event）は v、推定は e、範囲は s に書く", () => {
    const feed = buildFeed(
      [
        row({
          type: "event",
          deadline: null,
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

  it("日付のみの締切は公式の暦日を並べ、会期の印・範囲を添えない", () => {
    /* `rec.start` は不確実性区間の最早（UTC+14 側で日めくりした前日 10:00Z）で、公式の
     * 暦日ではない。それを JST の暦日に換算すると、同じ締切の `deadlines.ics`・
     * `upcoming.md` より 1 日早く並び、区間の最早が昨日の行（公式には今日締切）は `n` が
     * 負になって **その日の欄から丸ごと消える**（2026-12-22 実測 – 固定時計ビルドの 30 日窓
     * 220 行のうち 60 行が `deadlines.ics` と別日で、JST 2026-08-15 のビルドでは CogFinTech
     * 2026 の概要締切など 5 件が「今日」から消えた）。`all_day` も同じ 60 行に立つので、
     * `v`（会期そのもの）と `s`（区間を期間と誤解させる範囲）の誤標も出ていた。 */
    const now = new Date(Date.UTC(2026, 7, 15, 6, 0)); // JST では 2026-08-15 15:00
    const feed = buildFeed([dateOnlyRow("2026-08-15"), dateOnlyRow("2026-08-20")], now);
    expect(feed.items.map((i) => [i.d, i.n])).toEqual([
      ["2026-08-15", 0],
      ["2026-08-20", 5],
    ]);
    // 締切の行なので「会議そのもの」の印は付かず、不確実性区間を範囲として写さない。
    for (const item of feed.items) {
      expect(item.v).toBeUndefined();
      expect(item.s).toBeUndefined();
    }
  });

  it("日付のみ（時刻未確認）の締切は z を立ち、today.html も同じ語で札を出す", () => {
    /* `upcoming.md` は日付列に「（時刻未確認）」、画面は公式表記列の「時刻未確認」札、
     * MCP は date-only の行に倒計時を出さない、で同じ確かさを保っていたが、
     * `feed.json` と `today.html` だけ札が無く、確定の締切として並んでいた
     * （2026-12-27 実測 – 固定時計ビルドの 30 日窓 262 件のうち 66 件）。 */
    const feed = buildFeed(
      [
        dateOnlyRow("2026-08-15"),
        row({ start: new Date(Date.UTC(2026, 7, 15)), end: new Date(Date.UTC(2026, 7, 15)) }),
      ],
      NOW,
    );
    expect(feed.items.map((i) => [i.d, i.z])).toEqual([
      ["2026-08-15", true],
      ["2026-08-15", undefined],
    ]);
    const html = toTodayHtml(feed);
    // 札は時刻未確認の 1 行にだけ、画面と同じ語で立つ（但し書きは頁に 1 度）。
    expect(html.match(/class="mk">時刻未確認</g)?.length).toBe(1);
    expect(html.match(/「時刻未確認」の札付き/g)?.length).toBe(1);
    expect(feed.note).toContain("z");
  });

  it("kind_label が無ければ kind_ja、両方無ければ空の種別", () => {
    const feed = buildFeed(
      [
        row({ kind_label: undefined, kind_ja: "論文締切", start: new Date(Date.UTC(2026, 7, 9)) }),
        row({ kind_label: undefined, kind_ja: undefined, start: new Date(Date.UTC(2026, 7, 9)) }),
      ],
      NOW,
    );
    expect(feed.items.map((i) => i.k)).toEqual(["論文締切", ""]);
  });

  it("title が無ければ key、link は edition → conf の順に拾う", () => {
    const feed = buildFeed(
      [
        row({
          conf: {
            key: "sigmod",
            title: undefined,
            acronym: "SIGMOD",
            rank: {},
            link: "https://sigmod.org/",
            categories: [],
          } as unknown as DataRecord["conf"],
          edition: {
            key: "sigmod-2026",
            acronym: "SIGMOD 2026",
            title: "SIGMOD 2026",
            rank: {},
            link: "",
            place: " 京都 ",
            editions: [],
          } as unknown as DataRecord["edition"],
          start: new Date(Date.UTC(2026, 7, 9)),
        }),
      ],
      NOW,
    );
    expect(feed.items[0].t).toBe("sigmod");
    // edition の link が空なら conf の link に落ち、place は空白を詰めて載る。
    expect(feed.items[0].u).toBe("https://sigmod.org/");
    expect(feed.items[0].p).toBe("京都");
  });

  it("開催地は画面・upcoming.md・ICS と同じ正本に寄せる", () => {
    /* 実測 2026-12-26（固定時計ビルド --now 2026-08-09T00:00:00Z）: ここだけ
     * `ed.place` を素で載せていたため、開催地の載る 219 件のうち 213 件が
     * 「Lille, France」のまま残り、同じ締切を並べる `upcoming.md` の
     * 「Lille, フランス」と `today.html` が食い違った。`feed.json` は `today.html` と
     * 同じ中身を運ぶ口なので、頁側で寄せ直しても機械が読む側のズレは残らない所で直す。
     * 原表記は `data.json` が持つ。 */
    const feed = buildFeed(
      [
        row({
          edition: {
            key: "edbt-2027",
            acronym: "EDBT 2027",
            rank: {},
            link: "",
            place: "Lille, France",
            editions: [],
          } as unknown as DataRecord["edition"],
          start: new Date(Date.UTC(2026, 7, 9)),
        }),
        row({
          edition: {
            key: "vcip-2026",
            acronym: "VCIP 2026",
            rank: {},
            link: "",
            place: "Virtual",
            editions: [],
          } as unknown as DataRecord["edition"],
          start: new Date(Date.UTC(2026, 7, 10)),
        }),
      ],
      NOW,
    );
    expect(feed.items.map((i) => i.p)).toEqual(["Lille, フランス", "オンライン"]);
  });

  it("名前は upcoming.md・画面と同じ年付きの組み立て式", () => {
    // ここだけ素の `conf.title` だと、固定時計ビルドの today.html で 157/262 件が
    // `WACV` のように年無しになり、同じ締切の upcoming.md `WACV 2027` と食い違った
    // （2026-12-18 実測）。既に年を持つ名前は二重に付けない。
    const feed = buildFeed(
      [
        row({
          conf: { key: "wacv", title: "WACV" } as unknown as DataRecord["conf"],
          edition: {
            key: "wacv-2027",
            year: 2027,
            rank: {},
            editions: [],
          } as unknown as DataRecord["edition"],
          start: new Date(Date.UTC(2026, 7, 9)),
        }),
        row({
          conf: { key: "hust", title: "HUST-26" } as unknown as DataRecord["conf"],
          edition: {
            key: "hust-2026",
            year: 2026,
            rank: {},
            editions: [],
          } as unknown as DataRecord["edition"],
          start: new Date(Date.UTC(2026, 7, 9)),
        }),
        // 年が名前の**途中**に在る形（上流名そのものが年を持つ）。末尾検査だけでは
        // 素通りして `MEDES 2026) 2026` の二重年になった（2026-12-19 実測 – 収録 8 会議、
        // deadlines.ics の要約・upcoming.md・feed.json に出た）。
        row({
          conf: {
            key: "the-18th-international-conference-on-management-of-digital-ecosystems-medes-2026",
            title:
              "The 18th International Conference on Management of Digital EcoSystems (MEDES 2026)",
          } as unknown as DataRecord["conf"],
          edition: {
            key: "medes-2026",
            year: 2026,
            rank: {},
            editions: [],
          } as unknown as DataRecord["edition"],
          start: new Date(Date.UTC(2026, 7, 9)),
        }),
      ],
      NOW,
    );
    expect(feed.items.map((i) => i.t)).toEqual([
      "HUST-26",
      "The 18th International Conference on Management of Digital EcoSystems (MEDES 2026)",
      "WACV 2027",
    ]);
  });

  it("会期行（deadline:null・all_day:false）は end の日を読む", () => {
    // start が昨日でも end が今日なら `n` は 0 — 締切日でなく会期の終わりで測る。
    const feed = buildFeed(
      [
        row({
          // 会期行は締切なし（null）— `at` は end に落ちる。
          deadline: null,
          start: new Date(Date.UTC(2026, 7, 8)),
          end: new Date(Date.UTC(2026, 7, 9)),
        }),
      ],
      NOW,
    );
    expect(feed.items.map((i) => i.n)).toEqual([0]);
    expect(feed.items[0].d).toBe("2026-08-09");
  });

  it("days は正の整数だけ（0・負・小数・NaN・Infinity は 30）", () => {
    const rows = [row({ start: new Date(Date.UTC(2026, 7, 20)) })];
    for (const bad of [0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(buildFeed(rows, NOW, bad).days).toBe(30);
    }
    expect(buildFeed(rows, NOW, 5).days).toBe(5);
  });

  it("records が null や undefined でも空の口になる", () => {
    for (const empty of [null, undefined]) {
      const feed = buildFeed(empty, NOW);
      expect(feed.items).toEqual([]);
      expect(feed.today).toBe("2026-08-09");
    }
  });

  it("同じ日の行は名前の順に並ぶ", () => {
    const feed = buildFeed(
      [
        row({
          conf: { key: "b", title: "Beta" } as unknown as DataRecord["conf"],
          start: new Date(Date.UTC(2026, 7, 9)),
        }),
        row({
          conf: { key: "a", title: "Alpha" } as unknown as DataRecord["conf"],
          start: new Date(Date.UTC(2026, 7, 9)),
        }),
      ],
      NOW,
    );
    expect(feed.items.map((i) => i.t)).toEqual(["Alpha", "Beta"]);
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
    expect(html).toContain(
      '<button class="chip on" data-filter="" type="button" aria-pressed="true">すべて</button>',
    );
    expect(html).toContain(
      '<button class="chip" data-filter="Paper Submission" type="button" aria-pressed="false">Paper Submission</button>',
    );
    expect(html.match(/data-filter="/g)?.length).toBe(2);
    expect(html).toContain('<li data-kind="Paper Submission">');
  });

  it("効いている札が塗り以外にも出る（クラスだけだった – 目に見えない人には無かった）", () => {
    /* `.chip.on` の背景色だけが合図で、スクリーンリーダーではどの札が効いているか
     * 分からなかった（`index.html` の「締切まで 7 日以内」などは `aria-pressed` を
     * 出している）。実測 2027-01-01 – 固定時計ビルドの `today.html` に属性が無かった。
     * 札の塊が何をする物かも名前が無かったので、群の名前を同じ場所に出す。 */
    expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
    expect(html.match(/aria-pressed="false"/g)?.length).toBe(1);
    expect(html).toContain('<div class="chips" role="group" aria-label="予定の種類で絞り込む">');
    // クリックで移る側も同じ属性を保つ – 塗だけ直して属性を古いままにしない。
    const 押した時 = html.slice(
      html.indexOf('chip.addEventListener("click"'),
      html.indexOf("empty.hidden"),
    );
    expect(押した時, "外れる札の aria-pressed を戻していない").toContain(
      'setAttribute("aria-pressed", "false")',
    );
    expect(押した時, "押した札の aria-pressed を立てていない").toContain(
      'setAttribute("aria-pressed", "true")',
    );
  });

  it("上流の呼び名が続く行も同じ種の札で絞れる（カードの表示は長い形のまま）", () => {
    // `kind_label` は同じ年・同じ種別が重なる行だけ「論文締切: Paper submission」の様に
    // 上流の呼び名を続ける。札が完全一致だと「論文締切」の札がこの行を取りこぼした
    // （2026-12-19 固定時計ビルドで 4 件）。
    const labeled = toTodayHtml(
      buildFeed(
        [
          row({ kind_label: "論文締切", start: new Date(Date.UTC(2026, 7, 9)) }),
          row({
            kind_label: "論文締切: Paper submission",
            start: new Date(Date.UTC(2026, 7, 10)),
          }),
        ],
        NOW,
      ),
    );
    // 札は語の種別だけ – 呼び名付きの札は立たない。
    expect(labeled.match(/data-filter="/g)?.length).toBe(2);
    expect(labeled).toContain(
      '<button class="chip" data-filter="論文締切" type="button" aria-pressed="false">論文締切</button>',
    );
    expect(labeled).not.toContain('data-filter="論文締切: Paper submission"');
    // 両方のカードが同じ `data-kind` を指す – 1 つの札で 2 枚とも出る。
    expect(labeled.match(/<li data-kind="論文締切">/g)?.length).toBe(2);
    // 行の区別はカードの種別欄に残る。
    expect(labeled).toContain("論文締切: Paper submission");
  });

  it("今日と明日と2日後を同じ言い方で出す", () => {
    const page = toTodayHtml(
      buildFeed(
        [
          row({ start: new Date(Date.UTC(2026, 7, 9)) }),
          row({ start: new Date(Date.UTC(2026, 7, 10)) }),
          row({ start: new Date(Date.UTC(2026, 7, 11)) }),
        ],
        NOW,
      ),
    );
    expect(page).toContain('<span class="num"><b>今日</b></span>');
    expect(page).toContain('<span class="num"><b>明日</b></span>');
    expect(page).not.toContain('<span class="num"><b>1</b><i>日後</i></span>');
    expect(page).toContain('<span class="num"><b>2</b><i>日後</i></span>');
  });

  it("生成時刻を渡すと頁の末尾が何時の写しかを言い、残りの日数の根拠も同じ時刻だと書く", () => {
    // 「今日」「明日」「N 日後」はビルドの時刻で決まる値なのに、`today.html` だけ
    // JST の暦日（`feed.today`）を書いていて生成時刻を書かなかった
    // （2026-12-28 実測 – 固定時計ビルド。`upcoming.html`・`guide.html`・`c-page` は書く）。
    const stamped = toTodayHtml(
      feed,
      "https://kamiyobi.example",
      "2026-08-09T00:00:00Z（JST では 2026-08-09(日) 09:00）",
    );
    expect(stamped).toContain(
      "この頁の生成時刻は 2026-08-09T00:00:00Z（JST では 2026-08-09(日) 09:00）。",
    );
    expect(stamped).toContain("「今日」「明日」「N 日後」もこの時刻から数えています。");
    // 生成時刻の行は既存の但し書きと導線の間に立つ（末尾の口を押し下げない）。
    const 頁 = stamped.slice(stamped.indexOf("<footer>"), stamped.indexOf("</footer>"));
    expect(頁.indexOf("この頁の生成時刻は")).toBeGreaterThan(頁.indexOf("日付は日本時間の暦日で"));
    expect(頁.indexOf("この頁の生成時刻は")).toBeLessThan(頁.indexOf("全部を絞り込むなら"));
  });

  it("時計を渡さない呼び出しは生成時刻を断定しない", () => {
    // 上の「その場で中身を持つ」で組む頁は時計無し。無い時は時刻を書かない
    // （`c-page` の `generatedAt` 畳みと同じ）。
    expect(html).not.toContain("この頁の生成時刻は");
  });
});
