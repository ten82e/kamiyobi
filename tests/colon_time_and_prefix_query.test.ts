import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import Recommender from "../site/recommender.ts";
import { builtSite } from "./built_site.ts";

const 基準 = Date.parse("2026-08-09T00:00:00Z");

function 列表入口() {
  const 品 = (
    Recommender.candidateRows(
      JSON.parse(readFileSync(join(builtSite(), "catalog.json"), "utf8")) as unknown as never,
    ) as unknown as Array<{ hay: string }>
  ).map((行) => String(行.hay));
  const 済 = new Map<string, Set<string>>();
  return (語: string): Set<string> => {
    if (!済.has(語)) {
      const 当 = Recommender.searchMatcher(語, 基準);
      済.set(語, new Set(品.filter((行) => 当(行) === true)));
    }
    return 済.get(語) as Set<string>;
  };
}

const 列 = 列表入口();

function 対称差(x: Set<string>, y: Set<string>): number {
  let n = 0;
  for (const a of x) if (!y.has(a)) n += 1;
  for (const b of y) if (!x.has(b)) n += 1;
  return n;
}

function 交差(x: Set<string>, y: Set<string>): Set<string> {
  return new Set([...x].filter((a) => y.has(a)));
}

describe("コロン打ちの時刻も時の打ち方と同じに解ける（第 445 回）", () => {
  for (const [語, 芯] of [
    ["17:00以降", "17時以降"],
    ["18:30以降", "18時30分以降"],
    ["9:30", "9時30分"],
    ["17:00-19:00", "17時から19時"],
  ] as Array<[string, string]>) {
    it(`『${語}』は『${芯}』と一字も違わない`, () => {
      /* ハーネスの品書では行が空対空になり得る – 当たり方を合成行でも見る。 */
      const 当 = Recommender.searchMatcher(語, 基準);
      const 芯当 = Recommender.searchMatcher(芯, 基準);
      for (const 入る of ["hpc 17:30 deadline", "hpc 09:30", "hpc 18:00", "hpc 20:15"]) {
        expect(当(入る), `${語} が『${入る}』で違う当たり方をした`).toBe(芯当(入る));
      }
      expect(対称差(列(語), 列(芯)), 語).toBe(0);
    });
  }
  it("日の語と繋げたコロン打ちも割れる", () => {
    const 期待 = 交差(列("明日"), 列("17時以降"));
    expect(対称差(列("明日17:00以降"), 期待)).toBe(0);
    expect(列("明日17:00以降").size).toBeGreaterThan(0);
  });
  it("幅の外の時刻（24:00）は寄せない – その方の語で探す侭", () => {
    expect(列("24:00以降").size).toBe(0);
  });
  it("『18:30まで』は絞らない – 時刻までの案内の決まりが其侭届く（第 333 回）", () => {
    /* 割らずに通すのは案内を届ける為で、絞り込みを始めない事。 */
    const 当 = Recommender.searchMatcher("18:30まで", 基準);
    expect(当("hpc 18:35 deadline")).toBe(false);
  });
});

describe("『半』の境目も前後で続けられる（第 445 回）", () => {
  for (const [語, 芯] of [
    ["9時半以降", "9時30分以降"],
    ["9時半前", "9時30分前"],
    ["午後5時半以降", "17時30分以降"],
  ] as Array<[string, string]>) {
    it(`『${語}』は『${芯}』と一字も違わない`, () => {
      const 当 = Recommender.searchMatcher(語, 基準);
      const 芯当 = Recommender.searchMatcher(芯, 基準);
      for (const 入る of ["hpc 17:30 deadline", "hpc 18:00", "hpc 09:00"]) {
        expect(当(入る), `${語} が『${入る}』で違う当たり方をした`).toBe(芯当(入る));
      }
      expect(対称差(列(語), 列(芯)), 語).toBe(0);
    });
  }
});

describe("午前・午後の前缀付きの時刻も日の語と繋がる（第 445 回）", () => {
  for (const [語, 日, 芯] of [
    ["明日午後10時", "明日", "午後10時"],
    ["明日午前9時", "明日", "午前9時"],
    ["明日午後10時以降", "明日", "午後10時以降"],
  ] as Array<[string, string, string]>) {
    it(`『${語}』は『${日}∩${芯}』と一字も違わない`, () => {
      const 当 = Recommender.searchMatcher(語, 基準);
      const 芯当 = Recommender.searchMatcher(`${日} ${芯}`, 基準);
      for (const 入る of ["hpc 22:15 deadline", "hpc 09:05 deadline", "hpc 23:00 deadline"]) {
        expect(当(入る), `${語} が『${入る}』で違う当たり方をした`).toBe(芯当(入る));
      }
      expect(対称差(列(語), 交差(列(日), 列(芯))), 語).toBe(0);
      expect(列(語).size, 語).toBe(列(`${日} ${芯}`).size);
    });
  }
});

describe("コロンで割つて交わりにする化け方を戻さない（第 445 回）", () => {
  it("『9:00-17:00』は二つの時点の交わりでなく幅", () => {
    const 幅 = Recommender.searchMatcher("9:00-17:00", 基準);
    const 品 = () =>
      (
        Recommender.candidateRows(
          JSON.parse(readFileSync(join(builtSite(), "catalog.json"), "utf8")) as unknown as never,
        ) as unknown as Array<{ hay: string }>
      ).map((行) => String(行.hay));
    /* 交わりに化けていたらその両方を書く行だけで 11 行 –
     * 幅ならその間の時刻を書く行も入る。合成行で確かめる。 */
    expect(幅("hpc 11:30 deadline")).toBe(true);
    expect(幅("hpc 08:59 deadline")).toBe(false);
    /* 帯は両端のhourを含む */
    expect(幅("hpc 17:30 deadline")).toBe(true);
    expect(対称差(new Set(品().filter(幅)), 列("9時から17時"))).toBe(0);
  });
});

describe("案内が時刻と名乗る語は割れずに其の時刻へ当たる（午前・午後冠のコロン打ち）", () => {
  /* 割りの側の「割らない時刻」は数字で始まるコロン打ちしか書いて居なかつたので、
   * 『午後17:30』は案内が「午後17:30 = 17:30」と書きながら `[午後17][30]` に割れて
   * 何にも当たらなかつた（2026-12-12 実測。『9:30から17:30』『17時〜19時』も同じ
   * 乖離）。解けるかは時刻のパーサ自身に聞くやうに直したので、案内が解く形は
   * 全部ここを通る。品書では空対空になり得る語が多いので、芯との一致に加へて
   * 合成行の入る・外を語ごとに見る。 */
  for (const [語, 芯, 入る, 外] of [
    ["午後17:30", "17時30分", "ai 17:30 deadline", "ai 05:30 deadline"],
    ["午後5:30", "17時30分", "ai 17:30 deadline", "ai 05:30 deadline"],
    ["ごご5:30", "17時30分", "ai 17:30 deadline", "ai 05:30 deadline"],
    /* 24 時間表記に冠が付いて居ても時の数字は其侭（『午前17時30分』と同じ決まり）。 */
    ["午前17:30", "17時30分", "ai 17:30 deadline", "ai 05:30 deadline"],
    ["午前5:30", "5時30分", "ai 05:30 deadline", "ai 17:30 deadline"],
    ["午後12:00", "12時00分", "ai 12:00 deadline", "ai 00:00 deadline"],
    ["午後0:30", "12時30分", "ai 12:30 deadline", "ai 00:30 deadline"],
    ["午後17:30以降", "17時30分以降", "ai 23:30 deadline", "ai 17:29 deadline"],
    ["午前9:30-午後5:30", "9時から17時", "ai 11:30 deadline", "ai 18:00 deadline"],
    ["9:30から17:30", "9時から17時", "ai 11:30 deadline", "ai 18:00 deadline"],
    ["17時〜19時", "17時から19時", "ai 18:30 deadline", "ai 20:00 deadline"],
  ] as Array<[string, string, string, string]>) {
    it(`『${語}』は『${芯}』と一字も違わず、合成行でも其の時刻だけに当たる`, () => {
      const 当 = Recommender.searchMatcher(語, 基準);
      expect(当(入る), `${語} が『${入る}』に当たらない`).toBe(true);
      expect(当(外), `${語} が『${外}』に当たる`).toBe(false);
      expect(対称差(列(語), 列(芯)), 語).toBe(0);
    });
  }
  it("冠付きでもゾーン語は剥がれる – 『午後23:59JST締切』は冠の無い形と同じ 177 行", () => {
    expect(列("23:59JST締切").size).toBe(177);
    expect(対称差(列("午後23:59JST締切"), 列("23:59JST締切"))).toBe(0);
  });
  it("時刻として解けない語は寄せない（曖昧な午前12時・幅の外・逆向きの幅）", () => {
    for (const 語 of ["午前12:00", "午後24:30", "午後5:30-6:30"]) {
      const 当 = Recommender.searchMatcher(語, 基準);
      for (const 行 of ["ai 12:00 deadline", "ai 00:00 deadline", "ai 17:30 deadline"]) {
        expect(当(行), `${語} が『${行}』に当たる`).toBe(false);
      }
      expect(列(語).size, 語).toBe(0);
    }
  });
  it("『午後17:30まで』は絞らない – 断りの案内が其侭届く", () => {
    expect(Recommender.searchMatcher("午後17:30まで", 基準)("ai 17:30 deadline")).toBe(false);
    expect(Recommender.relativeDayNotes("午後17:30まで", 基準).join(" ")).toContain(
      "時刻までで絞り込む事は検索欄では出来ません",
    );
  });
});

describe("時刻に締切の語を繋いだ形も空格形と同じ行に当たる", () => {
  /* 締切の語尾割りの「頭」門は言葉の語彙表しか見て居らず、時刻の頭を弾いて
   * `23:59締切` が 0 行だつた（2026-12-12 実測: 空格形は 177 行）。頭が時刻として
   * 解けて、後ろの残りが締切の語尾の語・別の規則が受ける語・語尾割りで割れる語の
   * どれかの時だけ割るやうにしたので、繋いだ形は空格形と一字も違はない。 */
  for (const [語, 空格, 件数] of [
    ["23:59締切", "23:59 締切", 177],
    ["午後23:59締切", "23:59 締切", 177],
    ["23時59分締切", "23:59 締切", 177],
    ["20:59締切", "20:59 締切", 158],
    ["23:59論文締切", "23:59 論文締切", 111],
    ["23:59提出締切", "23:59 提出 締切", 111],
    ["23:59登録", "23:59 登録", 1],
  ] as Array<[string, string, number]>) {
    it(`『${語}』は『${空格}』と一字も違わず ${件数} 行`, () => {
      expect(列(語).size, 語).toBe(件数);
      expect(対称差(列(語), 列(空格)), 語).toBe(0);
    });
  }
  it("品書に無い時刻でも合成行で当たる – 『17:30締切』は 17:30 の行だけ", () => {
    /* 凍結品書に 17:30 の行は無い（空格形も 0 行）ので、件数でなく合成行で見る。 */
    const 当 = Recommender.searchMatcher("17:30締切", 基準);
    expect(当("ai 17:30 論文締切")).toBe(true);
    expect(当("ai 23:59 論文締切")).toBe(false);
    expect(対称差(列("17:30締切"), 列("17:30 締切"))).toBe(0);
  });
  it("時刻の文法の続きと締め切りの書き方は今まで通り割れない", () => {
    expect(列("23:59締め切り").size).toBe(221);
    expect(列("23:59台").size).toBe(221);
    expect(対称差(列("23:59以降"), 列("23:59"))).toBe(0);
  });
  it("時刻として解けない頭は割らない（幅の外・曖昧な午前12時）", () => {
    expect(列("25:99締切").size).toBe(0);
    const 当 = Recommender.searchMatcher("午前12:00締切", 基準);
    expect(当("ai 12:00 論文締切")).toBe(false);
    expect(当("ai 00:00 論文締切")).toBe(false);
  });
});

describe("直した形がビルド成果物に残る（第 445 回）", () => {
  const 物 = readFileSync(join(builtSite(), "recommender.js"), "utf-8");
  it("コロン寄せ・半・前缀・middleParts の守りが入つている", () => {
    expect(物.split("CLOCK_JA.exec(コロン直した語)").length - 1).toBe(1);
    expect(
      物.split(
        /^(.+?)((?:(?:午前|午後|ごぜん|ごご)?(?:[0-9]{1,2}|[〇零一二三四五六七八九十]{1,3})時(?:[0-9]{1,2}分|半)?(?:以降|より|から|前|前に)?|正午|[0-9]{1,2}:[0-9]{2}(?:以降|より|から|前|前に)?)(?:に)?|[0-9]{1,2}時台|(?:(?:午前|午後|ごぜん|ごご)?[0-9]{1,2}(?::[0-9]{2})?(?:時(?:台)?)?(?:[-−ー~〜～－―‐](?:[0-9]{1,2}(?::[0-9]{2})?時?|午前|午後|正午)|台)?|(?:(?:午前|午後|ごぜん|ごご)?[0-9]{1,2}(?::[0-9]{2})?|正午)(?:まで|までに|前から)?)(?:に|で)?|午前中|午後中|午前|午後|正午|JST|UTC|GMT|jst|utc|gmt|日本時間|世界標準時|協定世界時)$/
          .source,
      ).length - 1,
    ).toBe(1);
    expect(物.split("コロン時刻を続ける形Ja.test(token)").length - 1).toBe(1);
  });
});
