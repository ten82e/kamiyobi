import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import Recommender from "../site/recommender.ts";
import { builtSite } from "./built_site.ts";
import { REPO_ROOT } from "./helpers.ts";

type Row = { hay: string };

const AT = Date.parse("2026-08-09T00:00:00Z");

/* 正本の `pluralStems` と同じ畳み方（実装を呼べない検査側なので、規則をここに書く –
 * 規則その物は下の 3 本の検査で正本から壊れる）。 */
function pluralStems(term: string): string[] {
  if (!/^[a-z]{4,}s$/.test(term) || /(ss|us|is)$/.test(term)) return [];
  const out = [term.slice(0, -1)];
  if (/(xes|ses|zes|ches|shes)$/.test(term)) out.push(term.slice(0, -2));
  return out;
}

type 校語 = {
  label: string;
  rows: Row[];
  /* kanaFold で寄せた行の検索用文字列（rows と同じ順）。旧来どおり hostHay は
     照合に渡さない – 表面の hay だけを張る検査。 */
  folded: string[];
  語: Set<string>;
  到達: Map<string, Set<Row>>;
  表記: Map<string, Set<Row>>;
};

let 校語集: 校語[] | null = null;

/* 品書 + 収録の行（重複は行の検索用文字列で畳む）。行は kanaFold で一度だけ寄せて
 * 持つ – 照合式は渡されたtargetを毎回寄せるが、kanaFold は畳み直しの幂等（幂等は
 * 下の 1 本目の検査で張る）ので、寄せ済み行を渡しても同じ物が決まる。語ごとに全行を
 * 畳み直していたのが費用の首（2026-12-23 実測 – 収録 5,663 行の 1 掃き ≈ 313 ms、
 * 約半分が畳み直し）で、データの増分に押されてこの頁は 180 秒の検査上限を越えた
 * （Gate の実行前検査が切れた）。同じ語の掃きは 到達/表記 に覚えて検査間で使い回す。 */
function corpora(): 校語[] {
  if (校語集) return 校語集;
  const built = JSON.parse(readFileSync(join(builtSite(), "catalog.json"), "utf8"));
  const snapshot = JSON.parse(readFileSync(join(REPO_ROOT, "data", "snapshot.json"), "utf8"));
  校語集 = [
    { label: "品書", source: built },
    { label: "収録", source: snapshot },
  ].map(({ label, source }) => {
    const rows = Recommender.candidateRows(source) as Row[];
    return {
      label,
      rows,
      folded: rows.map((row) => Recommender.kanaFold(String(row.hay))),
      語: new Set<string>(),
      到達: new Map(),
      表記: new Map(),
    };
  });
  /* kanaFold は 12,000 件で畳み覚えを総とりする（本番の決まり事）。畳んでいない
   * 行の分（6,700 件台）を覚えさせたままだと、掃きが寄せ済み行を畳み足す途中で
   * 限度を越して、掃きごとに同じ畳みを繰り返す（実測 – 満たんの掃き 14 ms が
   * 総とりの繰り返しの掃き 120〜300 ms になる）。ここで一度空にして、掃きで
   * 積み上がる寄せ済み行の分（6,600 件台）だけで済ませ、掃きの最中に総とりが
   * 起きないようにする。 */
  (
    Recommender.kanaFold as unknown as { kanaFoldCache?: Map<string, string> }
  ).kanaFoldCache?.clear();
  /* 品書の語集合 – queryTokens は行まるごと（平均 900 字超）を短い尋ね語の口へ
   * 流すので 1 行 ≈ 20 ms、収録 5,663 行で 130 秒を超えて検査上限をデータの増分に
   * 押した（2026-12-23 Gate の実行前検査で実測）。検査が実際に使う小文字の英字語
   * だけ寄せてから拾う – queryTokens の出す複数形候補は品書・収録とも完全に含まれ、
   * 増えるのは生産の語割りが出さない語（都市名など）だけと全数で確かめた。 */
  for (const 照 of 校語集) {
    for (const folded of 照.folded) {
      const words = folded.match(/[a-z]+/g);
      if (!words) continue;
      for (const word of words) 照.語.add(word);
    }
  }
  return 校語集;
}

/** 語が届く行（同じ語の掃きは覚え物 – 毎回の全行掃きと同じ決まり方）。 */
function reaching(照: 校語, query: string): Set<Row> {
  const 覚え = 照.到達.get(query);
  if (覚え) return 覚え;
  const match = Recommender.searchMatcher(query, AT);
  const out = new Set<Row>();
  照.folded.forEach((folded, i) => {
    if (match(folded) === true) out.add(照.rows[i]);
  });
  照.到達.set(query, out);
  return out;
}

/** 語が語頭（英数字の直前に来ない位置）で現れる行。畳んだ行は前の語が英字に
 * 寄ることがある（全角 → 半角）ので、表面の文字どおりを張る畳んでいない行で数える。 */
function writing(照: 校語, word: string): Set<Row> {
  const 覚え = 照.表記.get(word);
  if (覚え) return 覚え;
  const out = new Set<Row>();
  照.rows.forEach((row) => {
    const text = String(row.hay).toLowerCase();
    let at = -1;
    for (;;) {
      at = text.indexOf(word, at + 1);
      if (at < 0) break;
      const before = at > 0 ? text.charAt(at - 1) : "";
      if (!/[a-z0-9]/.test(before)) {
        out.add(row);
        break;
      }
    }
  });
  照.表記.set(word, out);
  return out;
}

describe("英字語の複数形で打った人", () => {
  it("reaching が渡す事前寄せの前提 – 畳み直しても行は動かぬ（幂等）", () => {
    /* この前提が崩れた日だけ、寄せ済み行を渡す速い道が噓をつく。全行で張る。 */
    for (const 照 of corpora()) {
      for (const folded of 照.folded) {
        expect(Recommender.kanaFold(folded), `${照.label}の hay`).toBe(folded);
      }
    }
  });

  it("単数形で当たる行は、複数形を打っても落ちない", () => {
    let 調べた語 = 0;
    let 救われた行 = 0;
    for (const 照 of corpora()) {
      const plurals = [...照.語].filter((word) => pluralStems(word).length > 0);
      調べた語 += plurals.length;
      for (const plural of plurals) {
        const 複数形 = reaching(照, plural);
        /* 単数形も行に現れる語だけを照らす – 現れない語の当たり集合は空で、
         * 検査は何も言わない（その語で全行を走らせる無駄も減らす）。 */
        for (const stem of pluralStems(plural).filter((s) => 照.語.has(s))) {
          for (const row of reaching(照, stem)) {
            expect(
              複数形.has(row),
              `${照.label}で「${plural}」を打つと「${stem}」で当たる行が落ちている`,
            ).toBe(true);
          }
        }
        /* 畳み方が効いていること – その綴りで行に当たる行だけでは足りない
           （畳まなかった rows を数えて、寄せが実際に働いている語を確認する）。 */
        const 原綴り = writing(照, plural);
        if (複数形.size > 原綴り.size) 救われた行 += 複数形.size - 原綴り.size;
      }
    }
    expect(調べた語, "複数形の語が集まっておらず空振り").toBeGreaterThan(50);
    expect(救われた行, "寄せが 1 行も救っておらず空振り").toBeGreaterThan(100);
  });

  it("寄せは単数形と原綴りの外には広がらない", () => {
    for (const 照 of corpora()) {
      const plurals = [...照.語].filter((word) => pluralStems(word).length > 0);
      for (const plural of plurals) {
        const 許す = new Set(writing(照, plural));
        pluralStems(plural).forEach((stem) => {
          reaching(照, stem).forEach((row) => {
            許す.add(row);
          });
        });
        for (const row of reaching(照, plural)) {
          expect(
            許す.has(row),
            `${照.label}で「${plural}」が単数形にも其の綴りにも出ない行を拾っている`,
          ).toBe(true);
        }
      }
    }
  });

  it("語尾が ss・us・is の語は単数形その物なので畳まない", () => {
    /* 畳んだ形（`busines` `campu` `analysi`）だけを行うに持つ行に当たってはならない。 */
    const 検査: [string, string][] = [
      ["business", "the busines model 2026"],
      ["campus", "campu 2026 kyoto"],
      ["status", "statu of the art 2026"],
      ["access", "acces control 2026"],
    ];
    検査.forEach(([query, text]) => {
      const match = Recommender.searchMatcher(query, AT);
      expect(match(text), `「${query}」が畳み過ぎた形（"${text}"）に当たっている`).toBe(false);
    });
    /* 同じ行で、複数形を打った人が単数形で当たる行に会えること（画面の照合式その物 –
       収録の語に依存しない検査なので、品書が入れ替わっても空振りしない）。 */
    const 単数 = Recommender.searchMatcher("abstract", AT);
    const 複数 = Recommender.searchMatcher("abstracts", AT);
    ["call for abstracts 2026", "abstract deadline 2026"].forEach((text) => {
      expect(単数(text), `「abstract」が "${text}" に当たらない`).toBe(true);
      expect(複数(text), `「abstracts」が "${text}" に当たらない`).toBe(true);
    });
    /* 語尾が `s` でない語は畳まない – `cryptography` を `cryptograph` に畳むと、
       `cryptographic` を書く行まで拾ってしまう（2026-09-25 実測 – 10 行 → 22 行に化けた）。 */
    const 語尾不一致 = Recommender.searchMatcher("cryptography", AT);
    expect(語尾不一致("ieee cryptographic theory 2026")).toBe(false);
  });
});
