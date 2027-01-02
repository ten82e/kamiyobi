import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deadlineSpan, toLlmsTxt } from "../src/build.ts";
import { data, site } from "./built_golden_shared.ts";
import { publicClockGuard, REPO_ROOT } from "./helpers.ts";

/* public/ は検証用の固定時計で建てる（別の時計の物を読むと窓がずれて分からない失敗に成る）。 */
publicClockGuard();

function llms(): string {
  return readFileSync(join(site, "llms.txt"), "utf8");
}

function indexLine(name: string): string {
  const line = llms()
    .split("\n")
    .find((l) => l.startsWith(`- ${name}：`));
  expect(line, `索引に ${name} の行が無い（検査が空振り）`).toBeDefined();
  return String(line);
}

function json(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(site, name), "utf8")) as Record<string, unknown>;
}

function icsEventCount(): number {
  const text = readFileSync(join(site, "deadlines.ics"), "utf8");
  const n = (text.match(/^BEGIN:VEVENT/gm) || []).length;
  expect(n, "VEVENT が無さすぎる").toBeGreaterThan(50);
  return n;
}

function icsDays(): { first: string; last: string } {
  const days = [...llmsIcsDays()].sort();
  return { first: days[0], last: days[days.length - 1] };
}

function llmsIcsDays(): string[] {
  const text = readFileSync(join(site, "deadlines.ics"), "utf8").replace(/\r/g, "");
  return [...text.matchAll(/^DTSTART;VALUE=DATE:(\d{8})$/gm)].map(
    (m) => `${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6, 8)}`,
  );
}

describe("索引が収録範囲を実測で言う（第 291 回）", () => {
  it("`data.json` の行が、正典を実測した件数と両端の日を言う（第 927 回）", () => {
    const line = indexLine("data.json");
    const 正典 = json("data.json") as {
      conferences?: Array<{ editions?: Array<{ deadlines?: unknown[] }> }>;
    };
    const 締切: Array<Record<string, unknown>> = [];
    for (const c of 正典.conferences ?? []) {
      for (const e of c.editions ?? []) {
        for (const dl of e.deadlines ?? []) 締切.push(dl as Record<string, unknown>);
      }
    }
    expect(締切.length, "正典から締切が数えられない").toBeGreaterThan(0);
    const 数 = String(締切.length).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    expect(line, `正典の ${数} 件を索引が言っていない`).toContain(`${数} 件`);
    /* 両端の日（JST の暦日 – `local_date` が無い行は UTC の日）。 */
    const 日々 = 締切
      .map((dl) => String(dl.local_date ?? String(dl.utc ?? "").slice(0, 10)))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    const 最早 = 日々[0];
    expect(最早, "正典から日を探せない").toBeDefined();
    expect(line, "最早の日に索引が触れて居ない").toContain(String(日々[0]));
    expect(line, "最晩の日に索引が触れて居ない").toContain(String(日々[日々.length - 1]));
  });
  it("`catalog.json` の行が、品書を実測した件数・両端の日・窓の日数を言う", () => {
    const line = indexLine("catalog.json");
    const span = deadlineSpan(json("catalog.json"));
    expect(span, "品書から締切の範囲が数えられない").not.toBeNull();
    const measured = String(span!.deadline_count).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    expect(line).toContain(`${measured} 件`);
    expect(line).toContain(span!.first_day);
    expect(line, "品書の末尾の日を索引が言っていない").toContain(span!.last_day);
    const windowDays = (json("catalog.json").window as { upcoming_days?: number })?.upcoming_days;
    expect(typeof windowDays, "品書に窓の日数がない").toBe("number");
    expect(line, "何日先までを載せるかを索引が言っていない").toContain(
      `${String(windowDays)} 日先`,
    );
    // 数え直した値と索引が食い違っていないこと（違う数を 2 か所に書く設計にしない）。
    // 第 300 回に同じ行へカレンダーの内訳（総数と締切の件数）を足したので、件数の個数を数える
    // 代わりに「同じ数を二度書いていないか」を見る – 内訳は別の事実で、重複ではない。
    const counts = (line.match(/([\d,]+) 件/g) ?? []).map((m) => m.replace(/ 件$/, ""));
    expect(
      counts.length,
      "件数の申告が無さすぎる（索引が数を言わなくなった）",
    ).toBeGreaterThanOrEqual(2);
    expect(new Set(counts).size, `同じ件数を二度書いている: ${counts.join(" / ")}`).toBe(
      counts.length,
    );
  });

  it("`data.json` の行が、収録全体を実測した件数と範囲を言う", () => {
    const line = indexLine("data.json");
    const span = deadlineSpan(json("data.json"));
    expect(span, "収録全体から締切の範囲が数えられない").not.toBeNull();
    const measured = String(span!.deadline_count).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    expect(line).toContain(`${measured} 件`);
    expect(line).toContain(span!.first_day);
    expect(line).toContain(span!.last_day);
  });

  it("`deadlines.ics` の行が、カレンダーの件数と範囲を、配信物から数えた値で言う", () => {
    const line = indexLine("deadlines.ics");
    const count = icsEventCount();
    const days = icsDays();
    const measured = String(count).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    expect(line).toContain(`${measured} 件`);
    expect(line).toContain(days.first);
    expect(line, "カレンダーの末尾の日を索引が言っていない").toContain(days.last);
    expect(line, "画面に並べる期間より長いことを索引が言っていない").toContain(
      "画面に並べる期間より長い",
    );
  });

  it("索引が、品書より先を読む道を `data.json` に示している", () => {
    const catalogLine = indexLine("catalog.json");
    expect(catalogLine).toContain("`data.json`");
    expect(catalogLine, "画面の入口の語を索引が書いていない").toContain("収録の全体を読み込む");
    // 注記が必要な理由が実在する: 品書の末尾はカレンダーより手前で切れている。
    const catalogSpan = deadlineSpan(json("catalog.json"));
    expect(
      String(catalogSpan?.last_day) < icsDays().last,
      `品書の末尾 ${String(catalogSpan?.last_day)} がカレンダーの末尾より後ろ`,
    ).toBe(true);
  });

  it("索引の行は句点のあとに空白を空けない（機械が 2 項目と取り違える）", () => {
    const bad = llms()
      .split("\n")
      .filter((l) => l.startsWith("- ") && l.includes("。 "));
    expect(bad, `空白で文を繋いでいる行: ${bad.length} 本`).toEqual([]);
  });

  it("範囲を渡さないビルドでも索引は黙って従来どおり出る", () => {
    const text = toLlmsTxt({ site: { upcoming_days: 180 } });
    expect(text).toContain("- catalog.json：締切画面向けの現在・近日期間カタログ。");
    expect(text).not.toContain("載る締切は");
    expect(text).toContain("- deadlines.ics：");
  });

  it("締切の範囲は JST の暦日で数え、形のおかしい品書では黙る", () => {
    // 15:30 UTC は JST では翌日 – 画面とカレンダーが見る暦日に揃う。
    const shifted = deadlineSpan({
      conferences: [
        { editions: [{ deadlines: [{ utc: "2027-02-04T15:30:00Z" }] }] },
        { editions: [{ deadlines: [{ utc: "2026-11-01T06:00:00Z" }] }] },
      ],
    });
    expect(shifted).toEqual({
      deadline_count: 2,
      first_day: "2026-11-01",
      last_day: "2027-02-05",
    });
    // 時刻の無い日付（時刻未確認）もその暦日で数える。
    expect(
      deadlineSpan({
        conferences: [{ editions: [{ deadlines: [{ local_date: "2027-01-09" }] }] }],
      }),
    ).toEqual({ deadline_count: 1, first_day: "2027-01-09", last_day: "2027-01-09" });
    // 「0 件」と「知らない」を混ぜない – 形がおかしい物では値を作らない。
    expect(deadlineSpan(null)).toBeNull();
    expect(deadlineSpan({})).toBeNull();
    expect(deadlineSpan({ conferences: [] })).toBeNull();
    expect(
      deadlineSpan({ conferences: [{ editions: [{ deadlines: [{ note: "日付なし" }] }] }] }),
    ).toBeNull();
  });

  it("`feed.json` の items に出る鍵は索引の feed.json 行が全部説明している", () => {
    /* 2026-12-30 実測: 索引は `items[]` の鍵を `t`・`u`・`d`・`n`・`k` と `v`・`s`・`z`
     * だけと書いていたが、固定時計ビルドの品書は `p`（開催地）219 件・`r`（ランク要約）97 件・
     * `e`（推定）1 件を出していた。索引だけで読む機械は出る鍵の意味を決められず、
     * 「どこで開かれるか」に答えられない。 */
    const line = indexLine("feed.json");
    const documented = new Set([...line.matchAll(/`([a-z])`/g)].map((m) => m[1]));
    const feed = json("feed.json") as { items: Array<Record<string, unknown>> };
    expect(
      feed.items.length,
      "この検査の前提（feed.json に item が載っていない）が崩れた",
    ).toBeGreaterThan(50);
    const observed = new Set<string>();
    for (const item of feed.items) for (const key of Object.keys(item)) observed.add(key);
    for (const core of ["t", "u", "d", "n", "k"])
      expect(observed.has(core), `items から中核の鍵 ${core} が消えた`).toBe(true);
    const 未記載 = [...observed].filter((k) => !documented.has(k)).sort();
    expect(
      未記載,
      `items に出る鍵が索引に説明なし: ${未記載.join("・")}（鍵を足すときは索引の行も直す）`,
    ).toEqual([]);
  });

  it("`feed.json` の窓（`days`）を索引と自分の note の両方が言う（第 932 回）", () => {
    /* 実測 2027-01-02 固定時計ビルド: `feed.json` は 2026-08-09 〜 2026-09-08 の 262 件
     * （`days` = 30）だけを載せていたが、自分自身の note は「今日から先の締切と会期だけを
     * 並べた軽い口」と言って窓の切れ目を言わず、索引の feed.json 行も `generated_at`・
     * `today`・`items` の 3 鍵を並べて、実在する `days` を挙げていなかった。同じ索引の
     * `deadlines.ics` 行は収録範囲（1,138 件・2026-08-09 〜 2028-02-14）を実測で書くので、
     * 軽い口を選んだ機械は「この 262 件が収録の将来の全部」と読んでしまう。 */
    const feed = json("feed.json") as {
      days: number;
      today: string;
      note: string;
      items: Array<{ d: string }>;
    };
    expect(feed.items.length, "この検査の前提（feed.json に item が載っていない）").toBeGreaterThan(
      50,
    );
    expect(feed.days, "feed.json の days が窓として使えない値になった").toBeGreaterThan(0);
    const 末日 = feed.items.reduce((a, b) => (a.d > b.d ? a : b)).d;
    const 窓の日数 = Math.round(
      (Date.parse(`${末日}T00:00:00Z`) - Date.parse(`${feed.today}T00:00:00Z`)) / 86_400_000,
    );
    expect(窓の日数, `items の末日 ${末日} が窓（${feed.days} 日）と食い違う`).toBeLessThanOrEqual(
      feed.days,
    );
    /* 窓が実際に何かを切っている時だけ意味のある申告 – 収録の将来の日（`deadlines.ics`）が
     * 窓の先まで無いなら、この行は確かめる物がない。 */
    if (icsDays().last.localeCompare(末日) <= 0) return;
    const line = indexLine("feed.json");
    expect(line, "索引の feed.json 行が `days` の鍵を挙げていない").toContain("`days`");
    expect(
      line,
      `items は ${feed.today} から ${末日}（${窓の日数} 日）まで、収録の将来の日は ${
        icsDays().last
      } まで – 索引の feed.json 行に窓の長さが宣言されていない`,
    ).toContain(`${feed.days} 日`);
    expect(
      feed.note,
      `feed.json 自身の note に窓の長さ（実測 ${feed.days} 日）が書いていない`,
    ).toContain(`${feed.days} 日`);
  });

  it("`s` の付き方が索引に書いてある – 1 日の会期には `s` が付かない（第 930 回）", () => {
    /* 実測 2027-01-02 公開サイト: 会期行（`v` 付き）28 件のうち 6 件（JVAC2027・PEPM 2027・
     * PARMA-DITAM 2027・AccML 2027・IEEEBC27・GreenAI2027）に `s` が無かった。みな上流で
     * `single-day` の 1 日の会期で、生成側（`src/feed.ts`）は開始日と終了日が同じ行に `s` を
     * 付けない。索引はその例外を書かず「`s` はその行の日付の範囲（締切行には付けない）」と
     * だけ述べ、索引だけで読む機械には 1 日の会期に `s` が付かないとは決まっていなかった。 */
    const line = indexLine("feed.json");
    const feed = json("feed.json") as {
      items: Array<{ v?: boolean; s?: string; d: string; t?: string }>;
    };
    for (const item of feed.items)
      if (item.s !== undefined)
        expect(item.v, `s 付きの ${item.t} が会期行でない（生成側の規則が変わった）`).toBe(true);
    const 一日の会期 = feed.items.filter((it) => it.v && it.s === undefined).length;
    if (一日の会期 === 0) return; // 窓に 1 日の会期が無い月は確かめる物がない
    const s句 = line.match(/`s` は[^。]*/)?.[0] ?? "";
    expect(s句, "索引の feed.json 行に `s` の説明が無い").not.toBe("");
    expect(
      s句,
      `1 日の会期 ${一日の会期} 件が s 無しで出るが、索引の s 句にその付き方の宣言が無い`,
    ).toContain("1 日");
  });

  it("カレンダーのランク行は等級の無い所を `評価なし` と出す – 購読先の案内がそれを書く（第 931 回）", () => {
    /* 実測 2027-01-02 固定時計ビルド（data/snapshot 由来 1,138 予定）: 購読先の案内行は
     * 「ランクは等級が無い会議には立てません」と書いていたが、`deadlines.ics` には等級の無い
     * 所を `評価なし` と書いたランク行が出ていた（全欄 `評価なし` が 9 件 – ICAIF 2026・DSC 2026・
     * CPAL 2027 の論文締切など、どれか 1 欄でも `評価なし` を含む行は 221 件）。生成側はランク欄の
     * 空の等級だけを落とし、上流の番兵（'N'）は `評価なし` と書く。行を立てないのは会議にランク欄
     * そのものが無い時だけで、索引が購読側に逆のことを言っていた。索引を実装に合わせて直し、
     * ここでは案内の文を実装の約束どおりに固定する。品書（検査用の小さいビルド）でも方向が
     * 変わらない行無しの件数だけ実物から見る – 件数の増減で案内が嘘にならない側の見張り。 */
    const 案内 = llms()
      .split("\n")
      .find((l) => l.includes("本文には会議・種別・分野・ランク"));
    expect(案内, "購読先の案内行が無い（検査が空振り）").toBeDefined();
    const 文 = String(案内);
    expect(
      文,
      "等級の無いランクは `評価なし` と行に出る（実測で全欄 `評価なし` の行が 9 件）のに、購読先の案内がその書き方を言っていない",
    ).toContain("`評価なし`");
    expect(
      文,
      "ランク欄の無い会議に行を立てない旨が購読先の案内に無い – ランク欄の有無で分ける実装とずれる",
    ).toContain("行を立てません");
    const 本文 = readFileSync(join(site, "deadlines.ics"), "utf8").replace(/\r/g, "");
    const 予定 = 本文.split("BEGIN:VEVENT").slice(1);
    expect(予定.length, "予定が無さすぎる（検査が空振り）").toBeGreaterThan(50);
    const 行無し = 予定.filter((e) => !e.includes("ランク: "));
    expect(
      行無し.length,
      "ランク行の無い予定が 100 件未満 – 「行を立てません」が成り立たなくなる方へ実装が変わった",
    ).toBeGreaterThan(100);
  });
});

it("索引が、カレンダーの購読先の URL を言う（第 877 回）", () => {
  /* 索引を読む機械が「カレンダーを購読したい」に答えられる様に、**絶対 URL** を書く。
   * 実測 2026-10-12: 索引に `github.io` が 1 箇所も無く、購読先を答へるには README を読む
   * 必要が在った。ファイル名だけでは 1 度ダウンロードするやり方になり、每日朝に入れ替はる
   * 物が古い儘になる（画面は「購読先に指定すると毎日置き換わる」と言つている）。 */
  const base = String(data.site?.base_url ?? "").replace(/\/+$/, "");
  expect(base, "この検查の前提（配信 URL）が崩れた").not.toBe("");
  const 本文 = llms();
  expect(本文, "配信の絶対 URL を言つていない").toContain(
    `配信している絶対 URL（\`site.base_url\` が正本）: ${base}`,
  );
  expect(本文, "購読先の URL を言つていない").toContain(`${base}/deadlines.ics`);
  /* 画面の URL も（「どこで見られるか」に答へる）。 */
  expect(本文, "画面の URL を言つていない").toContain(`- 画面: ${base}/`);
  /* 購読と 1 度のダウンロードの違いを隱さない（編集のない購読は每日更新される）。 */
  expect(本文, "購読と download の違いを言つていない").toContain("ダウンロードするだけでは");
  expect(本文, "每日入れ替はる事を言つていない").toContain("毎日朝の更新のあと");
});

describe("data.csv の値の書き方", () => {
  it("状態の列は、値の意味が索引（llms.txt）に書いてある（第 926 回）", () => {
    const csv = join(REPO_ROOT, "public", "data.csv");
    const llmsPath = join(REPO_ROOT, "public", "llms.txt");
    expect(
      existsSync(csv) && existsSync(llmsPath),
      "検証に必要な生成物がありません。オフラインビルドを実行してください",
    ).toBe(true);
    /* 値の**意味**が要る列だけを見る（会議名・URL・日付は列に依らないので対象外）。 */
    const 対象 = [
      "verification_status",
      "verification_source_class",
      "deadline_precision",
      "estimated",
      "extended",
      "date_field",
    ];
    const notes = new Map<string, string>();
    for (const line of readFileSync(llmsPath, "utf8").split("\n")) {
      const m = line.match(/^- ([a-z_]+)：(.*)$/);
      if (m) notes.set(m[1], m[2]);
    }

    const 割る = (line: string): string[] => {
      const out: string[] = [];
      let cur = "";
      let quoted = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === '"') {
          if (quoted && line[i + 1] === '"') {
            cur += '"';
            i += 1;
          } else {
            quoted = !quoted;
          }
          continue;
        }
        if (ch === "," && !quoted) {
          out.push(cur);
          cur = "";
          continue;
        }
        cur += ch;
      }
      out.push(cur);
      return out;
    };
    const 行 = readFileSync(csv, "utf8").split("\n");
    const 頭 = 割る(行.shift() ?? "");
    const 索引 = new Map<string, Set<string>>();
    for (const line of 行) {
      if (!line) continue;
      const 値 = 割る(line);
      for (const col of 対象) {
        const i = 頭.indexOf(col);
        if (i < 0) continue;
        const v = (値[i] ?? "").trim().replace(/^"|"$/g, "");
        if (!v) continue;
        if (!索引.has(col)) 索引.set(col, new Set());
        (索引.get(col) as Set<string>).add(v);
      }
    }
    const 未記載: string[] = [];
    for (const [col, vals] of 索引) {
      const note = notes.get(col) ?? "";
      for (const v of vals) {
        if (!note.includes(v)) 未記載.push(`${col} の値「${v}」が索引に書かれて居ない`);
      }
    }
    expect(
      未記載,
      `索引（llms.txt）に書かれて居ない値がある:\n${未記載.join("\n")}\n` +
        "状态・種別・真偽の列は値の意味が要る（讀む人が同じ値に別の解釈を持つと困る）。",
    ).toEqual([]);
    expect(索引.size, "この検査の前提（列が読めて居ない）が崩れた").toBe(対象.length);
  });
});
