/**
 * YAML 入力ファイルの共通読み込み (cli.ts / fetch-primary.ts)。
 * 欠落は {}（未生成・未配置は正常な初期状態）、存在するのに読めない物は
 * 破損として区別する。
 */

import { existsSync, readFileSync } from "node:fs";
import { load as loadYaml } from "js-yaml";
import { warn } from "./model.ts";

export function loadYamlFile(path: string, opts?: { strict?: boolean }): Record<string, unknown> {
  if (!existsSync(path)) return {};
  try {
    const loaded = loadYaml(readFileSync(path, "utf8"));
    if (loaded === null || typeof loaded !== "object" || Array.isArray(loaded)) {
      throw new TypeError(`${path} must contain a YAML mapping`);
    }
    return loaded as Record<string, unknown>;
  } catch (exc) {
    // 静かに {} を返すと primary_overrides 等のエントリが全滅するのにビルドは
    // 成功し続ける（2026-08-12 whpc で実証）。必ず警告を出す。
    if (opts?.strict) {
      // 破損したまま警告だけで続行すると、公式締切の訂正が消えた縮退サイトが
      // 配信されたり（2026-08-13 実証）、fetch-primary の --apply が前回値なしと
      // 等価に扱って取得失敗会議の締切枠ごと上書きで消したりする
      // （2026-12-11 実証）。SPEC.md 3.5 の「縮退した内容を配信しない」契約に
      // 合わせて中断させる（呼び出し側の rejection handler が exit 1 にする）。
      throw new Error(`cannot parse ${path}: ${String(exc)}`);
    }
    warn(`cannot parse ${path}: ${String(exc)}`);
    return {};
  }
}
