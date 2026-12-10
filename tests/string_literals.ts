/**
 * ソース（TS/JS）から文字列リテラルだけを拾う検査用の部品。
 *
 * 利用者に出る文を見る検査は、コメント（旧字体の作業メモが残る）と正規表現を
 * 外して文字列だけを見る必要がある。以前は検査ごとに手書きの走査を 3 本持ち、
 * どれも正規表現の中の引用符で同期を失っていた（2026-12-11 実測: `csvField` の
 * `/[",\r\n]/` とテンプレート式の中の `replace(/"/g, …)` で崩れ、コメントを文として
 * 拾う一方、本当の文は数百行単位で見落としていた – 検査が通っていたのは、
 * 崩れ方が偶然おとなしかったからである）。TypeScript 7 は JS のパーサ API を
 * 持たないので、字句の規則どおりに読む走査をここに 1 本だけ置く。
 *
 * 正規表現と割り算の見分けは直前の意味のある字句で付ける（式が始まる所にだけ
 * 正規表現が立つ。`return /…/` のようなキーワードの直後も式の始まりである）。
 * テンプレートの `${}` の中は式として再帰的に読み、その中の文字列も拾う。
 */

export interface StringLiteralText {
  /** リテラル（テンプレートは各部）が始まる行（1 始まり）。 */
  line: number;
  /** エスケープを解いた中身。 */
  text: string;
}

/** 直後に式が来るキーワード（正規表現が立てる）。値になる語（`this` 等）は入れない。 */
const EXPRESSION_KEYWORDS = new Set([
  "return",
  "typeof",
  "instanceof",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "case",
  "do",
  "else",
  "throw",
  "yield",
  "await",
  "extends",
  "as",
  "satisfies",
  "keyof",
]);

const IDENTIFIER_START = /[$_\p{L}]/u;
const IDENTIFIER = /^[$_\p{L}][$_\p{L}\p{N}\u200c\u200d]*/u;
const NUMBER =
  /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:[\d_]+(?:\.[\d_]*)?|\.[\d_]+)(?:[eE][+-]?[\d_]+)?)n?/;

export function stringLiterals(src: string): StringLiteralText[] {
  const out: StringLiteralText[] = [];
  let i = 0;
  let line = 1;

  const advance = (count: number): void => {
    for (let n = 0; n < count && i < src.length; n += 1) {
      if (src[i] === "\n") line += 1;
      i += 1;
    }
  };

  /** `\` の次から 1 エスケープを読み、解いた字を返す（行継続は空）。 */
  const escapeSequence = (): string => {
    const c = src[i];
    if (c === undefined) return "";
    if (c === "\n") {
      advance(1);
      return "";
    }
    if (c === "u" && src[i + 1] === "{") {
      const end = src.indexOf("}", i + 2);
      const code = Number.parseInt(src.slice(i + 2, end), 16);
      advance(end + 1 - i);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    }
    if (c === "u" || c === "x") {
      const width = c === "u" ? 4 : 2;
      const code = Number.parseInt(src.slice(i + 1, i + 1 + width), 16);
      advance(1 + width);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    }
    advance(1);
    return { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", "0": "\0" }[c] ?? c;
  };

  const quoted = (quote: string): void => {
    const startLine = line;
    let text = "";
    advance(1);
    while (i < src.length && src[i] !== quote && src[i] !== "\n") {
      if (src[i] === "\\") {
        advance(1);
        text += escapeSequence();
      } else {
        text += src[i];
        advance(1);
      }
    }
    advance(1); // 閉じ引用符（改行で切れた壊れた入力ではその改行）
    out.push({ line: startLine, text });
  };

  const template = (): void => {
    advance(1); // 開きの `
    let startLine = line;
    let text = "";
    const flush = (): void => {
      if (text) out.push({ line: startLine, text });
      text = "";
    };
    while (i < src.length) {
      const c = src[i];
      if (c === "`") {
        advance(1);
        break;
      }
      if (c === "$" && src[i + 1] === "{") {
        flush();
        advance(2);
        code(true);
        startLine = line;
        continue;
      }
      if (c === "\\") {
        advance(1);
        text += escapeSequence();
        continue;
      }
      text += c;
      advance(1);
    }
    flush();
  };

  const regex = (): void => {
    advance(1); // 開きの /
    let inClass = false;
    while (i < src.length && src[i] !== "\n") {
      const c = src[i];
      if (c === "\\") {
        advance(2);
        continue;
      }
      if (c === "[") inClass = true;
      else if (c === "]") inClass = false;
      else if (c === "/" && !inClass) {
        advance(1);
        break;
      }
      advance(1);
    }
    while (i < src.length && /[a-z]/i.test(src[i] as string)) advance(1); // フラグ
  };

  /**
   * コードを読む。`inTemplate` のときは対応する `}` を食べて戻る。
   * `value` は直前の字句が値かどうか（値の直後の `/` は割り算、それ以外は正規表現）。
   */
  const code = (inTemplate: boolean): void => {
    let value = false;
    let depth = 0;
    while (i < src.length) {
      const c = src[i] as string;
      if (/\s/.test(c)) {
        advance(1);
        continue;
      }
      if (c === "/" && src[i + 1] === "/") {
        while (i < src.length && src[i] !== "\n") advance(1);
        continue;
      }
      if (c === "/" && src[i + 1] === "*") {
        const end = src.indexOf("*/", i + 2);
        advance((end === -1 ? src.length : end + 2) - i);
        continue;
      }
      if (c === "}" && inTemplate && depth === 0) {
        advance(1);
        return;
      }
      if (c === '"' || c === "'") {
        quoted(c);
        value = true;
        continue;
      }
      if (c === "`") {
        template();
        value = true;
        continue;
      }
      if (c === "/") {
        if (value) {
          advance(src[i + 1] === "=" ? 2 : 1); // 割り算
          value = false;
        } else {
          regex();
          value = true;
        }
        continue;
      }
      const identifier = IDENTIFIER_START.test(c) ? IDENTIFIER.exec(src.slice(i)) : null;
      if (identifier) {
        advance(identifier[0].length);
        value = !EXPRESSION_KEYWORDS.has(identifier[0]);
        continue;
      }
      const number =
        /[\d]/.test(c) || (c === "." && /\d/.test(src[i + 1] ?? ""))
          ? NUMBER.exec(src.slice(i))
          : null;
      if (number) {
        advance(number[0].length);
        value = true;
        continue;
      }
      if ((c === "+" && src[i + 1] === "+") || (c === "-" && src[i + 1] === "-")) {
        advance(2); // 前置でも後置でも、値かどうかは変わらない
        continue;
      }
      if (c === "{") depth += 1;
      if (c === "}") depth -= 1;
      /* `)` `]` の直後は割り算。`}` の直後に割り算が立つ書き方（`x = {} / 2`）は
       * このリポジトリに無く、ブロックの後に正規表現の文が来る方を取る。 */
      value = c === ")" || c === "]";
      advance(1);
    }
  };

  if (src.startsWith("#!")) {
    while (i < src.length && src[i] !== "\n") advance(1);
  }
  code(false);
  return out;
}
