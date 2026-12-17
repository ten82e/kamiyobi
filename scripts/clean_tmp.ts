import { readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const 分 = Number(process.env.KAMIYOBI_TMP_SWEEP_MINUTES ?? 60);
const 猶予 = (Number.isFinite(分) && 分 > 0 ? 分 : 60) * 60 * 1000;
const 接頭辞 = /^(?:kamiyobi|cfp|build-now-test|tracked-test|aideadlines-shape|ccfddl-shape)-/;
const 場 = process.argv[2] ?? tmpdir();
const 今 = Date.now();
let 消した = 0;
let 空けた = 0;

function 大きさ(道: string): number {
  let 計 = 0;
  for (const 項 of readdirSync(道, { withFileTypes: true, recursive: true })) {
    if (!項.isFile()) continue;
    try {
      // recursive の name は素の名前なので、親は 項.parentPath から取る（道 を組み込むと
      // サブディレクトリのファイルは ENOENT で無視され、約 0 MB と偽る – 2026-12-17 実測）
      計 += statSync(join(項.parentPath, 項.name)).size;
    } catch {
      /* 無視 */
    }
  }
  return 計;
}

function 生きて居る(目録名: string): boolean | null {
  const マッチ = /p(\d+)-/.exec(目録名);
  if (!マッチ) return null;
  try {
    process.kill(Number(マッチ[1]), 0); // 何も送らずに存在だけ見る
    return true;
  } catch (誤) {
    return (誤 as NodeJS.ErrnoException).code === "EPERM"; // あるが触れぬ → 生きている
  }
}

for (const 名前 of readdirSync(場)) {
  if (!接頭辞.test(名前)) continue;
  const 道 = join(場, 名前);
  try {
    const 状態 = 生きて居る(名前);
    if (状態 === true) continue; // 走つている検査の目録
    if (状態 === null && 今 - statSync(道).mtimeMs <= 猶予) continue; // PID の読めぬ物は時間で守る
    空けた += 大きさ(道);
    rmSync(道, { recursive: true, force: true });
    消した += 1;
  } catch {
    /* 消せなければ見送る */
  }
}

console.log(
  `${場}: 古い目録 ${消した} 個を掃いた（約 ${(空けた / 1048576).toFixed(1)} MB – 一時間以内の物は触つて居ない）`,
);
