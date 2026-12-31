import { expect, it } from "vitest";
import { toLlmsTxt } from "../src/build.ts";

/**
 * 索引 `llms.txt` の `verification` の説明が申告する 2 つの件数（`verification` を持つ締切と、
 * その中の `provider_identity` を持つ締切）は、実測を語の直後に置く。
 * 2026-12-31 の実物では「`provider_identity` は {…}…。このビルドの実測: 締切 5,393 のうち
 * 5,068 が持つ。」と書いていた – 5,068 は `verification` を持つ締切の数で、
 * `provider_identity` を持つのは 750 しかなく、直前の語に誤った数が付いていた
 * （同じ行が「数は語の側に付ける」と書いている）。
 */

type 締切 = Record<string, unknown>;

function 確認(値?: Record<string, unknown>): 締切 {
  return 値 === undefined ? { kind: "paper" } : { kind: "paper", verification: 値 };
}

function 提供者(): Record<string, unknown> {
  return { provider: "easychair", providerKey: "example-org", strength: "provider-scoped" };
}

function データ(...組: 締切[][]) {
  return { conferences: 組.map((deadlines) => ({ editions: [{ deadlines }] })) };
}

function 確認の行(input: Record<string, unknown> | null | undefined): string {
  const lines = toLlmsTxt({}, undefined, input)
    .split("\n")
    .filter((line) => line.includes("- verification: object"));
  expect(lines).toHaveLength(1);
  return lines[0];
}

function 申告(行: string, 語: string): number {
  const matched = new RegExp(`\`${語}\` を持つのは ([\\d,]+)`).exec(行);
  expect(matched, `索引に ${語} を持つ締切の件数が付いていない: ${行}`).not.toBeNull();
  return Number(matched![1].replaceAll(",", ""));
}

it.each([undefined, null])("%j ではどちらの件数も値の無いことを値として出す", (input) => {
  const line = 確認の行(input);
  expect(line).toContain(
    "このビルドの実測: 締切 ― のうち `verification` を持つのは ―、うち `provider_identity` を持つのは ―。",
  );
});

it.each([{}, データ()])("%j では生成物が無くても 0 を実数として出す", (input) => {
  const line = 確認の行(input);
  expect(line).toContain(
    "このビルドの実測: 締切 0 のうち `verification` を持つのは 0、うち `provider_identity` を持つのは 0。",
  );
});

it("verification を持つ締切と provider_identity を持つ締切の数を、別々の語に付ける", () => {
  const input = データ([
    確認({ status: "manual-required" }),
    確認({ status: "verified", provider_identity: 提供者() }),
    確認({ status: "manual-required", provider_identity: 提供者() }),
    確認(),
    確認({}),
    確認({ status: "manual-required", provider_identity: {} }),
  ]);
  const line = 確認の行(input);
  // 総数 6、verification を持つのは 4（空の verification は数えない）、
  // provider_identity を持つのは 2（空の provider_identity は数えない）。
  expect(line).toContain("このビルドの実測: 締切 6 のうち");
  expect(申告(line, "verification")).toBe(4);
  expect(申告(line, "provider_identity")).toBe(2);
  // 以前の書き置きは 4 を provider_identity の直後に置いていた。2 つの数が同じ値なら
  // 見分けが付きませんので、このフィクスチャでは分かれていなければなりません。
  expect(申告(line, "provider_identity")).not.toBe(申告(line, "verification"));
  expect(申告(line, "provider_identity")).not.toBe(6);
});

it("会議と開催回をまたいで両方の件数を数え、足し替わりでも追随する", () => {
  const input = データ(
    [
      確認({ status: "manual-required" }),
      確認({ status: "verified", provider_identity: 提供者() }),
      確認(),
    ],
    [確認({ status: "pending" }), 確認({})],
  );
  let line = 確認の行(input);
  expect(line).toContain("このビルドの実測: 締切 5 のうち");
  expect(申告(line, "verification")).toBe(3);
  expect(申告(line, "provider_identity")).toBe(1);
  // 同じ入力のまま verification だけ増やす（総数 6、verification 4、provider_identity 1）。
  input.conferences[1].editions[0].deadlines.push(確認({ status: "manual-required" }));
  line = 確認の行(input);
  expect(line).toContain("このビルドの実測: 締切 6 のうち");
  expect(申告(line, "verification")).toBe(4);
  expect(申告(line, "provider_identity")).toBe(1);
  // provider_identity を増やした方だけ動く。
  input.conferences[0].editions[0].deadlines.push(
    確認({ status: "verified", provider_identity: 提供者() }),
  );
  line = 確認の行(input);
  expect(申告(line, "verification")).toBe(5);
  expect(申告(line, "provider_identity")).toBe(2);
});

it("4 桁を越えるどちらの件数も 3 桁ごとに区切る", () => {
  const input = データ([
    ...Array.from({ length: 1_002 }, () => 確認({ status: "manual-required" })),
    ...Array.from({ length: 1_001 }, () =>
      確認({ status: "verified", provider_identity: 提供者() }),
    ),
    確認(),
  ]);
  const line = 確認の行(input);
  expect(line).toContain("`verification` を持つのは 2,003");
  expect(line).toContain("`provider_identity` を持つのは 1,001");
});
