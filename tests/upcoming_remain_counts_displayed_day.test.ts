import { expect, it } from "vitest";
import { recordsOf, toUpcomingMd } from "../src/build.ts";
import { buildFeed } from "../src/feed.ts";
import type { Conference, Deadline } from "../src/model.ts";
import { makeConference, makeDeadline, makeEdition } from "./helpers.ts";

/**
 * `upcoming.md` の「残り N 日」は、同じ行の日付列に書いた日本時間の暦日から数える。
 *
 * 画面の一覧（`site/app.ts` の `remain()` — 「残りは JST の暦日が正本」）と `feed.json`
 * の `n` はこの数え方なのに、この表だけは経過時刻の 24 時間 floor（日付のみの締切は
 * 不確実性区間の最早の ceil）で数えていた。固定時計ビルド（`--now 2026-08-09T00:00:00Z`）
 * で実測 2026-12-30: 日を出す締切行 877 件のうち 87 件が、日付列は JST で 2 日後・3 日後と
 * 行きながら「1日」「2日」と言い、同じ締切の `feed.json`（`n`）と `today.html` は 2・3 を
 * 出していた。AoE 23:59 の行は JST では翌日の夜なので、このずれが特に多い。
 */

const NOW_EXACT = new Date("2029-06-01T01:00:00Z"); // JST 2029-06-01 10:00
const NOW_EVENING = new Date("2029-06-01T12:00:00Z"); // JST 2029-06-01 21:00

function input(deadlines: Deadline[]): Conference[] {
  return [
    makeConference({
      key: "m",
      title: "m",
      editions: [makeEdition({ year: 2029, deadlines })],
    }),
  ];
}

function remainingColumn(md: string): string {
  const line = md.split("\n").find((l) => l.startsWith("| ") && l.includes("[m 2029]"));
  if (!line) throw new Error("行が出ていない");
  const cells = line.replace(/^\| /, "").split(" | ");
  return cells[1];
}

it("counts 「残り」 from the calendar day shown in the date column (JST), not elapsed hours", () => {
  // 2029-06-03T00:30Z = JST 2029-06-03 09:30。日付列は JST で 2 日後だが、経過は
  // 47 時間半しか無く、経過 floor では「1日」になっていた。
  const md = toUpcomingMd(
    recordsOf(input([makeDeadline("paper", "Paper", new Date("2029-06-03T00:30:00Z"), "UTC")])),
    NOW_EXACT,
    30,
  );
  expect(md).toContain("2029-06-03(日) 00:30:00 UTC（JST では 2029-06-03(日) 09:30）");
  expect(remainingColumn(md)).toBe("2日");
});

it("counts a date-only 「残り」 from the official calendar day late in the JST day", () => {
  // 公式の暦日 2029-06-03（時刻未確認）。JST 21 時の眺めると不確実性区間の最早は
  // 22 時間先で、区間 earliest の ceil では「1日」になっていた（日付列は 2 日後）。
  const md = toUpcomingMd(
    recordsOf(
      input([
        {
          kind: "paper",
          label: "Paper",
          comment: null,
          round: 1,
          precision: "date-only",
          local_date: "2029-06-03",
        },
      ]),
    ),
    NOW_EVENING,
    30,
  );
  expect(md).toContain("2029-06-03(日)（時刻未確認）");
  expect(remainingColumn(md)).toBe("2日");
});

it("keeps rows under 24 hours on hours instead of rounding a calendar day up", () => {
  // JST では明日でも、残り 19 時間の行は日の欄を出さない（画面と同じで「あと 2 時間」を
  // 「あと 1 日」と書かない。急ぎを過小に見せないため）。
  const md = toUpcomingMd(
    recordsOf(input([makeDeadline("paper", "Paper", new Date("2029-06-01T20:00:00Z"), "UTC")])),
    NOW_EXACT,
    30,
  );
  expect(remainingColumn(md)).toBe("19時間");
});

it("says the same remaining days as feed.json for the same deadline", () => {
  const confs = input([
    makeDeadline("paper", "Paper", new Date("2029-06-03T00:30:00Z"), "UTC"),
    makeDeadline("notification", "Acceptance", new Date("2029-06-09T23:59:59Z"), "AoE"),
  ]);
  const records = recordsOf(confs);
  const feed = buildFeed(records, NOW_EXACT, 30);
  const shown = new Map<string, number>();
  for (const line of toUpcomingMd(records, NOW_EXACT, 30).split("\n")) {
    if (!line.startsWith("| ") || !line.includes("[m 2029]")) continue;
    const cells = line.replace(/^\| /, "").split(" | ");
    const day = /JST では (\d{4}-\d{2}-\d{2})/.exec(cells[0])?.[1];
    const days = /^(\d+)日$/.exec(cells[1])?.[1];
    if (day && days) shown.set(`${cells[3]}|${day}`, Number(days));
  }
  expect(shown.size).toBe(feed.items.length);
  for (const item of feed.items) {
    expect(shown.get(`${item.k}|${item.d}`), `${item.k} ${item.d}`).toBe(item.n);
  }
});
