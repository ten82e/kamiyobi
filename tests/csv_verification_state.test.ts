import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { builtSite } from "./built_site.ts";

/** RFC 4180 の形（引用符・転義・改行入り）を讀む。 */
function 解析(text: string): string[][] {
  const 行: string[][] = [];
  let 今: string[] = [];
  let 欄 = "";
  let 引用 = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (引用) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          欄 += '"';
          i += 1;
        } else 引用 = false;
      } else 欄 += c;
      continue;
    }
    if (c === '"') {
      引用 = true;
      continue;
    }
    if (c === ",") {
      今.push(欄);
      欄 = "";
      continue;
    }
    if (c === "\r") continue;
    if (c === "\n") {
      今.push(欄);
      行.push(今);
      今 = [];
      欄 = "";
      continue;
    }
    欄 += c;
  }
  if (欄 || 今.length) {
    今.push(欄);
    行.push(今);
  }
  return 行;
}

/** 一行一締切の印（會議・開催回・種別・回次・原表記・狀態・確認元）。 */
function 印(部分: string[]): string {
  return 部分.join("\u0000");
}

describe("data.csv の確認の状態", () => {
  it("`data.json` と同じ値を書く（列の説明がそう言っている）", () => {
    const out = builtSite();
    const data = JSON.parse(readFileSync(join(out, "data.json"), "utf8")) as {
      conferences?: Array<Record<string, unknown>>;
    };
    const 行々 = 解析(readFileSync(join(out, "data.csv"), "utf8"));
    const 頭 = 行々[0];
    const 列 = (名: string): number => {
      const i = 頭.indexOf(名);
      expect(i, `data.csv に ${名} の列が無い`).toBeGreaterThanOrEqual(0);
      return i;
    };
    const [kKey, kEd, kKind, kRound, kLabel, kStatus, kClass] = [
      "key",
      "edition_id",
      "kind",
      "round",
      "label",
      "verification_status",
      "verification_source_class",
    ].map(列);

    const CSV = 行々
      .slice(1)
      .filter((r) => r.length > 1 || r[0] !== "")
      .map((r) =>
        印([
          r[kKey] ?? "",
          r[kEd] ?? "",
          r[kKind] ?? "",
          r[kRound] ?? "",
          r[kLabel] ?? "",
          (r[kStatus] ?? "").trim(),
          (r[kClass] ?? "").trim(),
        ]),
      )
      .sort();
    const JSON側: string[] = [];
    for (const c of data.conferences ?? [])
      for (const e of (c.editions ?? []) as Array<Record<string, unknown>>)
        for (const dl of (e.deadlines ?? []) as Array<Record<string, unknown>>) {
          const v = dl.verification as Record<string, unknown> | undefined;
          JSON側.push(
            印([
              String(c.key ?? ""),
              String(e.id ?? ""),
              String(dl.kind ?? ""),
              String(dl.round ?? 1),
              String(dl.label ?? ""),
              String(v?.status ?? "").trim(),
              String(v?.source_class ?? "").trim(),
            ]),
          );
        }
    JSON側.sort();
    expect(CSV.length, "CSV の行数が data.json の締切数と違う").toBe(JSON側.length);
    /* 一致しない行だけを出す（全部並べると讀めない）。 */
    const 違い = CSV.map((v, i) => (v === JSON側[i] ? "" : `${v} ≠ ${JSON側[i]}`)).filter(Boolean);
    expect(違い, `CSV と data.json で確認の状態が違う行: \n${違い.slice(0, 5).join("\n")}`).toEqual(
      [],
    );
  });

  it("狀態の語が空の行は、`data.json` にも狀態が無い行だけ", () => {
    const out = builtSite();
    const 行々 = 解析(readFileSync(join(out, "data.csv"), "utf8"));
    const 頭 = 行々[0];
    const i = 頭.indexOf("verification_status");
    const 空 = 行々.slice(1).filter((r) => (r.length > 1 || r[0] !== "") && !(r[i] ?? "").trim());
    const data = JSON.parse(readFileSync(join(out, "data.json"), "utf8")) as {
      conferences?: Array<Record<string, unknown>>;
    };
    let 記録なし = 0;
    for (const c of data.conferences ?? [])
      for (const e of (c.editions ?? []) as Array<Record<string, unknown>>)
        for (const dl of (e.deadlines ?? []) as Array<Record<string, unknown>>)
          if (!(dl.verification as Record<string, unknown> | undefined)) 記録なし += 1;
    expect(空.length, "空欄の行數が data.json の記録なしと違う").toBe(記録なし);
  });

  it("索引が「上流の集約データの多くは空欄」とは言わない（2026-12-17 実測）", () => {
    const out = builtSite();
    const 項目 =
      readFileSync(join(out, "llms.txt"), "utf8")
        .split("\n")
        .find((l) => l.startsWith("- verification_status：")) ?? "";
    expect(項目, "data.csv の列の項目に verification_status が無い").not.toBe("");
    /* 「空欄が多い」は 2026-10-17 の変更（CSV が `data.json` と同じ狀態を書くようになり、
     * 実測で 5,325 行のうち空欄 325）より前仕様の説明だった。直さないままにすると、
     * `data.csv` の読む人が空欄を普通のこととして扱う。 */
    expect(
      項目.includes("上流の集約データの多くがこれで"),
      "上流の集約行は空欄が多いとまだ書いている",
    ).toBe(false);
    /* 今の説明が書く事 – 確かめきれていない行は空欄では無く集約元 'aggregator' の
     * 'manual-required' に並ぶ、という行き先。 */
    expect(項目, "確かめきれていない行の行き先を説明していない").toContain("aggregator");
    /* 実構築物でも同じ向きか – 確認の記録を伴う行が空欄行を上回っている事。 */
    const 行々 = 解析(readFileSync(join(out, "data.csv"), "utf8"));
    const 頭 = 行々[0];
    const i源 = 頭.indexOf("sources");
    const i狀 = 頭.indexOf("verification_status");
    expect(i源, "data.csv に sources の列が無い").toBeGreaterThanOrEqual(0);
    let 空欄 = 0;
    let 刻印 = 0;
    for (const r of 行々.slice(1)) {
      if (!(r.length > 1 || r[0] !== "")) continue;
      const 源 = r[i源] ?? "";
      if (!源.includes("ccfddl") && !源.includes("aideadlines")) continue;
      const 狀 = (r[i狀] ?? "").trim();
      if (!狀) 空欄 += 1;
      else if (狀 === "manual-required") 刻印 += 1;
    }
    expect(空欄, "この検査の前提: 集約由来に空欄の行が無い").toBeGreaterThan(0);
    expect(
      刻印,
      "空欄が集約由来の記録付き行を上回っている（説明と実データが再びズレた）",
    ).toBeGreaterThan(空欄);
  });
});
