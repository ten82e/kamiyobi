/**
 * SPEC §5 の設定例と README の exclude の案内が、実 config.yaml と
 * コードの読む場所に合っている事を見る。
 *
 * 例は写して使う物なので、実態と逆だと害がある。実際 §5 の例は長く
 * 「PL 系を exclude する・5 分野・hot-chips を always_keep」のままで、
 * 実態（exclude は空で PL 系も SE 丸ごと収録、9 分野、always_keep は
 * iiswc 入り hot-chips 無し）と逆だった。README は存在しない
 * 「その分野の exclude」へ案内していて、従っても何も起きなかった
 * （コードが読むのはトップレベルの exclude だけ。2026-12-11 実測）。
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { load as loadYaml } from "js-yaml";
import { expect, it } from "vitest";
import { REPO_ROOT } from "./helpers.ts";

type Rule = { ccfddl_subs?: string[]; sources?: string[]; venues?: string[] };
type Config = {
  taxonomy: Record<string, Rule>;
  exclude: string[];
  rank_filter: Record<string, unknown>;
};

it("SPEC §5 の設定例が実 config.yaml の収録契約と一致する", () => {
  const config = loadYaml(readFileSync(join(REPO_ROOT, "config.yaml"), "utf8")) as Config;
  const spec = readFileSync(join(REPO_ROOT, "SPEC.md"), "utf8");
  const section = spec.split("## 5. 分類とキュレーション")[1]?.split("\n### ")[0] ?? "";
  const block = /```yaml\n([\s\S]*?)```/.exec(section)?.[1] ?? "";
  expect(block, "SPEC §5 に設定例の yaml が無い").toContain("taxonomy:");
  const example = loadYaml(block) as Config;

  expect(Object.keys(example.taxonomy).sort(), "例の分野が実 config と違う").toEqual(
    Object.keys(config.taxonomy).sort(),
  );
  for (const [name, rule] of Object.entries(example.taxonomy)) {
    const actual = config.taxonomy[name];
    expect(rule.ccfddl_subs, `${name} の ccfddl_subs が実 config と違う`).toEqual(
      actual.ccfddl_subs,
    );
    expect(rule.sources, `${name} の sources が実 config と違う`).toEqual(actual.sources);
    // 例の venues は「...」で略してよいが、書いた会議は実在の名指しでなければならない。
    const written = (rule.venues ?? []).filter((venue) => venue !== "...");
    const missing = written.filter((venue) => !(actual.venues ?? []).includes(venue));
    expect(missing, `${name} の例に実 config へ無い venues がある`).toEqual([]);
  }
  expect(example.exclude, "例の exclude が実 config と違う").toEqual(config.exclude);
  expect(example.rank_filter, "例の rank_filter が実 config と違う").toEqual(config.rank_filter);
});

it("README の exclude の案内がコードの読む場所を指す", () => {
  const readme = readFileSync(join(REPO_ROOT, "README.md"), "utf8");
  // merge.ts が読むのは config.exclude（トップレベル）だけ。分野ごとの
  // exclude へ案内すると、従った編集が黙って無視される。
  expect(readme).not.toContain("その分野の `exclude` に");
  expect(readme).toContain("トップレベルの `exclude` に会議のキーを足す");
});
