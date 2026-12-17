import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { REPO_ROOT } from "./helpers.ts";

/* `大きさ` は recursive readdir の 項.name だけを見ると、サブディレクトリの
 * ファイルを 道/素の名前 で statして ENOENT で無視し、約 0 MB と偽る
 * （2026-12-17 実測 – 項.parentPath を使う側へ直した）。 */
it("clean_tmp はサブディレクトリのファイルも数えて MB を報告する", () => {
  const 場 = mkdtempSync(join(tmpdir(), "kamiyobi-clean-tmp-sweep-"));
  try {
    // PID を含まない名前は時間で守られるので、mtime を 2 時間前にして掃出させる。
    const 目録 = join(場, "kamiyobi-sweep-old-x");
    const 深い = join(目録, "sub", "deep.bin");
    mkdirSync(join(目録, "sub"), { recursive: true });
    writeFileSync(深い, Buffer.alloc(1572864)); // ちょうど 1.5 MiB
    const 昔 = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(目録, 昔, 昔);
    const 出力 = execFileSync(process.execPath, ["scripts/clean_tmp.ts", 場], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(出力).toContain("古い目録 1 個を掃いた");
    expect(出力).toMatch(/約 1\.5 MB/);
    // 掃いた後は目録自体が消えている（残っていれば stat が投げる）。
    expect(() => statSync(目録)).toThrow();
  } finally {
    rmSync(場, { recursive: true, force: true });
  }
});
