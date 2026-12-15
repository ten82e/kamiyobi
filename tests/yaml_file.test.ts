import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { loadYamlFile } from "../src/yaml-file.ts";

// src/yaml-file.ts の三つの契約（欠落は {}、読めない物は警告付き {}、
// strict は破損で中断）を固定する。cli.ts / fetch-primary.ts の
// primary_overrides 全滅回归（2026-08-12 whpc）を担う警告経路は
// 今まで直接検査されていなかった（2026-12-15 実測 – tests 配下に
// loadYamlFile を呼ぶ検査は無かった）。

let root: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "kamiyobi-yaml-file-"));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function write(name: string, content: string): string {
  const path = join(root, name);
  writeFileSync(path, content, "utf8");
  return path;
}

it("returns an empty mapping for a missing file without warning", () => {
  const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  try {
    expect(loadYamlFile(join(root, "absent.yaml"))).toEqual({});
    expect(stderrWrite).not.toHaveBeenCalled();
    // strict でも欠落は破損ではなく正常な初期状態として {} になる。
    expect(loadYamlFile(join(root, "absent.yaml"), { strict: true })).toEqual({});
    expect(stderrWrite).not.toHaveBeenCalled();
  } finally {
    stderrWrite.mockRestore();
  }
});

it("parses a YAML mapping document into plain values", () => {
  const path = write(
    "mapping.yaml",
    "title: whpc\nyear: 2026\nnested:\n  key: value\nlist:\n  - a\n  - b\n",
  );
  expect(loadYamlFile(path)).toEqual({
    title: "whpc",
    year: 2026,
    nested: { key: "value" },
    list: ["a", "b"],
  });
});

it("warns and returns an empty mapping for empty, scalar, or array documents", () => {
  const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  try {
    // 空文書は js-yaml 側で YAMLException、スカラー/配列はマッピング検証の
    // TypeError になるが、呼び出し側から見ればどちらも「読めない物」= 警告 + {}。
    const cases: Array<[string, string]> = [
      [write("empty.yaml", ""), "YAMLException"],
      [write("scalar.yaml", "just a string\n"), "must contain a YAML mapping"],
      [write("array.yaml", "- a\n- b\n"), "must contain a YAML mapping"],
    ];
    for (const [path, reason] of cases) {
      expect(loadYamlFile(path)).toEqual({});
      const written = stderrWrite.mock.calls.map((call) => String(call[0])).join("");
      expect(written).toContain(`warning: cannot parse ${path}:`);
      expect(written).toContain(reason);
    }
    // 中身は読めるのに空ファイル扱いで {} になる誤読を防ぐため、
    // 生の内容が磁盘に残っている（write は壊さない）。
    expect(readFileSync(cases[0][0], "utf8")).toBe("");
  } finally {
    stderrWrite.mockRestore();
  }
});

it("throws instead of returning an empty mapping under strict mode", () => {
  const cases: Array<[string, string]> = [
    [write("strict-empty.yaml", ""), "YAMLException"],
    [write("strict-scalar.yaml", "42\n"), "must contain a YAML mapping"],
  ];
  for (const [path, reason] of cases) {
    expect(() => loadYamlFile(path, { strict: true })).toThrow(
      new RegExp(`cannot parse ${escapeRegExp(path)}: .*${reason}`),
    );
  }
  // 破損していない valid mapping は strict でも通る。
  expect(loadYamlFile(write("strict-valid.yaml", "a: 1\n"), { strict: true })).toEqual({ a: 1 });
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
