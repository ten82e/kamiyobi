import { describe, expect, it } from "vitest";
import { stringLiterals } from "./string_literals.ts";

/* 2026-12-11 に実発生した脱同期の形をそのまま固定する。手書きの走査が
 * 正規表現の中の引用符で崩れ、コメントを文として拾い、本当の文を見落としていた。 */
describe("文字列リテラルの走査", () => {
  it("正規表現・テンプレート式・コメントの中の引用符で同期を失わない", () => {
    const src = [
      'const a = /[",\\r\\n]/; const b = "x";',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: 走査対象のソースそのもの
      'function f(y, z) { return /\\d+/.test(y) ? `t${z.replace(/"/g, "%22")}u${`n${"内"}`}v` : a / b; }',
      "// 'コメント'",
      "/* \"コメント\" */ const c = '終'; const d = 1 / 2;",
      "const e = x.replace(/`([^`]+)`/g, '<code>$1</code>');",
      "const g = `\\u753b\\u9762`;",
    ].join("\n");
    expect(stringLiterals(src)).toEqual([
      { line: 1, text: "x" },
      { line: 2, text: "t" },
      { line: 2, text: "%22" },
      { line: 2, text: "u" },
      { line: 2, text: "n" },
      { line: 2, text: "内" },
      { line: 2, text: "v" },
      { line: 4, text: "終" },
      { line: 5, text: "<code>$1</code>" },
      { line: 6, text: "画面" },
    ]);
  });
});
