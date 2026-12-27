import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { REPO_ROOT, tempWork } from "./helpers.ts";

/* 日付のみ（時刻未確認）の締切を、MCP の面が確定の締切と同じ面持ちで並べないこと。
 * `upcoming.md` は日付列に `2026-10-20(火)（時刻未確認）`、画面は曜日に続けて但し書き、
 * `feed.json`/`conf-index.json` は確かさの札を載せている（2026-12-27 に揃えた）。
 * MCP の行は素の `2026-10-20` だけで、確かさと曜日が落ちていた（2026-12-28 実測:
 * 固定時計ビルドの `list_upcoming 365` 5 行と `search "セキュリティ"` の ICDIACS 2026）。 */

function sandbox() {
  const root = join(tempWork("kamiyobi-mcp-date-only-"), "workspace");
  mkdirSync(root);
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "public"));
  mkdirSync(join(root, "data"));
  cpSync(join(REPO_ROOT, "src/mcp.ts"), join(root, "src/mcp.ts"));
  cpSync(join(REPO_ROOT, "site"), join(root, "site"), { recursive: true });
  symlinkSync(join(REPO_ROOT, "node_modules"), join(root, "node_modules"));
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  const conferences = [
    {
      key: "future-day",
      title: "Future Day Conf",
      full_name: "Future Day Conf",
      link: "https://future-day.example.org/",
      categories: ["systems"],
      rank: {},
      tags: [],
      editions: [
        {
          id: "future-day-2026",
          year: 2026,
          event_start: "2027-05-10",
          event_end: "2027-05-12",
          place: "Sendai, Japan",
          estimated: false,
          deadlines: [
            {
              kind: "paper",
              precision: "date-only",
              local_date: "2026-10-20",
              earliest_utc: "2026-10-19T10:00:00Z",
              latest_utc: "2026-10-21T12:00:00Z",
            },
          ],
        },
      ],
    },
    {
      key: "uncertain-day",
      title: "Uncertain Day Conf",
      full_name: "Uncertain Day Conf",
      link: "https://uncertain-day.example.org/",
      categories: ["systems"],
      rank: {},
      tags: [],
      editions: [
        {
          id: "uncertain-day-2026",
          year: 2026,
          event_start: "2027-06-01",
          event_end: "2027-06-03",
          place: "Osaka, Japan",
          estimated: false,
          deadlines: [
            {
              kind: "paper",
              precision: "date-only",
              local_date: "2026-10-14",
              earliest_utc: "2026-10-12T22:00:00Z",
              latest_utc: "2026-10-15T12:00:00Z",
            },
          ],
        },
      ],
    },
  ];
  const data = {
    generated_at: "2026-10-13T00:00:00Z",
    snapshot_metadata: { generated_at: "2026-10-13T00:00:00Z" },
    categories: { systems: "Systems" },
    conferences,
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
    [join(root, "src/mcp.ts"), ...args, "--now", "2026-10-13T00:00:00Z"],
    { encoding: "utf8", timeout: 20000 },
  );
  expect(result.status, result.stderr).toBe(0);
  return result.stdout;
}

it("keeps the date-only certainty flag and weekday on future and uncertain MCP lines", () => {
  const root = sandbox();
  const upcoming = run(root, ["list_upcoming", "30"]);
  /* 先の行: 画面・upcoming.md と同じ「暦日(曜日)（時刻未確認）」の形。 */
  expect(upcoming).toContain("2026-10-20(火)（時刻未確認） | 論文締切 | Future Day Conf");
  expect(upcoming).not.toMatch(/^2026-10-20 \| /m);
  /* 不確実な行: 倒計時の語が既に「時刻未確認」を言っているので、語を二重にせず曜日だけ。 */
  expect(upcoming).toContain("2026-10-14(水)（時刻未確認。すでに終了している可能性があります）");
  expect(upcoming).not.toContain("（時刻未確認）（時刻未確認");
  /* 時刻の有る行は今まで通り（この直しで触っていないことを見る対照）。 */
  const search = run(root, ["search", "Conf", "5"]);
  expect(search).toContain("2026-10-20(火)（時刻未確認）");
});
