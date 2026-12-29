import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { REPO_ROOT, tempWork } from "./helpers.ts";

/* 1 回呼び出しの口は、道具が読む語だけを消費する。読み余った語は黙って捨てられ、
 * 部分一致の結果が何食わぬ顔で返っていた（実測 2026-12-29）。読まなかった語を
 * 名指すこと、読んだ分だけを使う従来動作は変えないことをここで押さえる。 */

function sandbox() {
  const root = join(tempWork("kamiyobi-mcp-cli-unread-"), "研究 workspace");
  mkdirSync(root);
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "public"));
  mkdirSync(join(root, "data"));
  cpSync(join(REPO_ROOT, "src/mcp.ts"), join(root, "src/mcp.ts"));
  cpSync(join(REPO_ROOT, "site"), join(root, "site"), { recursive: true });
  symlinkSync(join(REPO_ROOT, "node_modules"), join(root, "node_modules"));
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  writeFileSync(join(root, "clock.mjs"), 'Date.now = () => Date.parse("2026-10-13T00:00:00Z");');
  const data = {
    generated_at: "2026-10-13T00:00:00Z",
    snapshot_metadata: { generated_at: "2026-10-13T00:00:00Z" },
    categories: { systems: "Systems" },
    conferences: ["Alpha", "Beta"].map((name) => ({
      key: name.toLowerCase(),
      title: `GPU ${name}`,
      categories: ["systems"],
      scope: "GPU programming",
      editions: [
        {
          id: `${name}-2026`,
          year: 2026,
          deadlines: [
            { kind: "paper", precision: "exact", utc: "2026-10-15T00:00:00Z", tz_raw: "UTC" },
          ],
        },
      ],
    })),
  };
  for (const file of [
    "public/catalog.json",
    "public/recommendation-index.json",
    "data/snapshot.json",
  ])
    writeFileSync(join(root, file), JSON.stringify(data));
  return root;
}
function run(root: string, args: string[]) {
  const result = spawnSync(
    process.execPath,
    ["--import", join(root, "clock.mjs"), join(root, "src/mcp.ts"), ...args],
    { encoding: "utf8", timeout: 10000 },
  );
  expect(result.status, result.stderr).toBe(0);
  return { stdout: result.stdout, stderr: result.stderr };
}

it("names the words the one-shot search path did not read", () => {
  const root = sandbox();
  // 2 語目は件数の枠なので、limit 自身の断りが名指す（黙ってはいない）。
  const twoWords = run(root, ["search", "GPU", "extra"]);
  expect(twoWords.stdout).toContain("limit は 1 以上の数で指定してください");
  expect(twoWords.stdout).not.toContain("読まなかった引数");

  // 3 語目以降は今まで黙って捨てられていた。ここが今回の直しどころ。
  const multi = run(root, ["search", "GPU", "2", "extra"]);
  expect(multi.stdout).toContain("読まなかった引数");
  expect(multi.stdout).toContain("「extra」");

  // 従来の契約（語 + 直後の件数）は何も変えない。
  const limit = run(root, ["search", "GPU", "2"]);
  expect(limit.stdout).not.toContain("読まなかった引数");
  expect(limit.stdout).toContain("検索語「GPU」に当たる締切: 2 件");

  const explain = run(root, ["explain_word", "GPU", "extra"]);
  expect(explain.stdout).toContain("読まなかった引数");
  expect(explain.stdout).toContain("extra");

  const venue = run(root, ["venue_info", "alpha", "2026"]);
  expect(venue.stdout).toContain("読まなかった引数");
  expect(venue.stdout).toContain("「2026」");
  const venueOnly = run(root, ["venue_info", "alpha"]);
  expect(venueOnly.stdout).not.toContain("読まなかった引数");
});

it("keeps the unread-words notice out of --json stdout", () => {
  const root = sandbox();
  const result = run(root, ["list_upcoming", "30", "paper", "extra", "--json"]);
  expect(result.stderr).toContain("読まなかった引数");
  expect(result.stderr).toContain("「extra」");
  expect(result.stdout).not.toContain("読まなかった引数");
  expect(() => JSON.parse(result.stdout)).not.toThrow();
});
