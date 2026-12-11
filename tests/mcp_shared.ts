/**
 * MCP 検査で共有する部品（SPEC §8）。
 *
 * mcp_server.test.ts が作業上限（400 KB – tests/lint_budget.test.ts）まで 129 バイトに
 * 迫ったため、検査本体を mcp_server.test.ts と mcp_server_2.test.ts に分け、客の起動や
 * 固定時計の呼び出しなど共有する部品をここに移した（書き写すと正本とズレる – 同じ約束）。
 */

import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterAll, expect } from "vitest";
import Recommender from "../site/recommendation.ts";
import { consolidateReviewedSubmissions } from "../site/submission-identity.ts";
import { NOW, NOW_ARG, publicClockGuard, REPO_ROOT, tempWork } from "./helpers.ts";

/* public/ は検証用の固定時計で建てる（別の時計の物を読むと窓がずれて分からない失敗に成る）。 */
publicClockGuard();

export function displayCandidates(data: Parameters<typeof Recommender.candidateRows>[0]) {
  return consolidateReviewedSubmissions(
    Recommender.candidateRows(data),
    (row) => `${row.conf.key}|${row.ed.year ?? ""}|${row.kind}|${Math.trunc(row.t)}`,
  );
}

export function searchCandidates(
  data: Parameters<typeof Recommender.candidateRows>[0],
  now: number,
) {
  const conferences = (data as { conferences?: unknown[] }).conferences ?? [];
  return [...displayCandidates(data), ...Recommender.journalRows(conferences, now)];
}

export function rawSubmissionIsClosed(
  row: ReturnType<typeof Recommender.venueRecommendations>[number]["row"],
  now: number,
): boolean {
  if (row.kind === "journal") return false;
  if (row.kind === "venue") {
    expect(Number.isFinite(row.t)).toBe(false);
    expect(row.dl.utc).toBeUndefined();
    return false;
  }
  const boundary =
    row.dl.precision === "date-only" ? row.dl.latest_utc : (row.dl.utc ?? row.dl.at_utc);
  expect(boundary, "終了判定に必要な元の締切境界がない").toBeTypeOf("string");
  const time = Date.parse(boundary as string);
  expect(Number.isFinite(time), "元の締切境界を解釈できない").toBe(true);
  return now > time;
}

/** Run missing/corrupt catalog scenarios without changing shared production fixtures. */
export function mcpSandbox(): string {
  const root = realpathSync(tempWork("kamiyobi-mcp-isolated-"));
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "public"));
  copyFileSync(join(REPO_ROOT, "src", "mcp.ts"), join(root, "src", "mcp.ts"));
  for (const name of ["data", "site", "node_modules", "package.json"])
    symlinkSync(join(REPO_ROOT, name), join(root, name));
  return root;
}

/** MCP の客户の眞似をして、行ごとの JSON-RPC をやり取りする。 */
export function mcpClient(extraArgs: string[] = []) {
  const child = spawn(process.execPath, [join(REPO_ROOT, "src", "mcp.ts"), ...extraArgs], {
    cwd: REPO_ROOT,
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  let buffer = "";
  let stderr = "";
  const waiters: Array<(msg: Record<string, unknown>) => void> = [];
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let at = buffer.indexOf("\n");
    while (at >= 0) {
      const raw = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (raw) {
        const msg = JSON.parse(raw) as Record<string, unknown>;
        const next = waiters.shift();
        if (next) next(msg);
      }
      at = buffer.indexOf("\n");
    }
  });
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  const send = (message: Record<string, unknown>): void => {
    child.stdin.write(`${JSON.stringify(message)}\n`);
  };
  const ask = (message: Record<string, unknown>): Promise<Record<string, unknown>> =>
    new Promise((resolve) => {
      waiters.push(resolve);
      send(message);
    });
  return { child, ask, send, stderr: () => stderr };
}

export const client = mcpClient();
/* 時計が絡む検査（第 762・763・865・970 回）は固定時計の側で呼ぶ。実測 2026-11-05:
 * 収録（data/snapshot.json）は日次で更新されるが、検査は commit された収録で走るので、
 * 実時計が進むと「今後の行」が減って前提が崩れる（オンラインの行が 0 になり第 865・970 回が
 * 落ちた）。public/ を建てるのと同じ時計（helpers の NOW_ARG）を MCP の --now で渡し、
 * 前提と道具の両側を同じ時計で揃える。 */
export const fixedClient = mcpClient(["--now", NOW_ARG]);
export const pinnedClient = mcpClient(["--now", "2026-12-01T00:00:00Z"]);
afterAll(() => {
  client.child.kill();
  fixedClient.child.kill();
  pinnedClient.child.kill();
});

/** 道具を呼んで、返つた文字を取る（客は時計の違いだけ）。 */
export async function callWith(
  c: ReturnType<typeof mcpClient>,
  id: number,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const res = (await c.ask({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name, arguments: args },
  })) as { result?: { content?: Array<{ text?: string }> } };
  return String(res.result?.content?.[0]?.text ?? "");
}
export const call = (name: string, args: Record<string, unknown>) =>
  callWith(client, 2, name, args);
export const callAt = (name: string, args: Record<string, unknown>) =>
  callWith(fixedClient, 3, name, args);
export const callPinned = (name: string, args: Record<string, unknown>) =>
  callWith(pinnedClient, 917, name, args);

/* 第 762・763 回: 0 件と「打ち直すなら」を両立たせる語 = 収録の行に当たる語と、
 * 絶対に当たらない語（zzqxxw）の組。当たる語は**収録から**作る – 実測 2026-11-05:
 * 「参加費が高い」は収録に一度も載った事の無い語で、提案の出る検査が data に依って
 * 落ちていた。固定時計（NOW_ARG）で「今後の行」から語を取るので、収録が更新されても
 * 前提は保たれる。 */
export function 当たる語を作る(): string {
  const snap = JSON.parse(readFileSync(join(REPO_ROOT, "data", "snapshot.json"), "utf8")) as never;
  const now = NOW.getTime();
  const rows = searchCandidates(snap, now);
  const 今後 = rows.filter(
    (r) =>
      !Recommender.deadlineRowIsPast(r, now) &&
      !r.est &&
      ["abstract", "paper", "journal"].includes(r.kind) &&
      Number.isFinite(r.t),
  );
  expect(今後.length, "この検査の前提（固定時計で今後の行）が崩れた").toBeGreaterThan(0);
  const 行 = 今後.slice().sort((a, b) => a.t - b.t)[0];
  const 当たる =
    `${String(行.conf?.title ?? "")} ${String(行.conf?.full_name ?? "")}`
      .match(/[\p{L}\p{N}]{2,}/gu)
      ?.find(
        (w) =>
          Recommender.searchMatcher(Recommender.expandRelativeMonths(w, now), now)(行) === true,
      ) ?? "";
  expect(当たる, "この検査の前提（行に当たる語が読めない）").not.toBe("");
  return 当たる;
}

/* 固定時計で**今後の行が一つも無い**会議を収録から選ぶ（前提を作る）。
 * 実測 2026-11-08: AFT に上流由来の推定行が付いて「過去だけの会議」で無くなつた –
 * 会議の名前を打ち込む前提は収録の更新で直ぐ崩れるので、収録から選ぶ。 */
export function 過去だけの会議(): string {
  const snap = JSON.parse(readFileSync(join(REPO_ROOT, "data", "snapshot.json"), "utf8")) as never;
  const now = NOW.getTime();
  const 数 = new Map<string, { total: number; future: number }>();
  for (const r of searchCandidates(snap, now)) {
    const key = String(r.conf?.key ?? "");
    if (!key) continue;
    const e = 数.get(key) ?? { total: 0, future: 0 };
    e.total++;
    if (!Recommender.deadlineRowIsPast(r, now)) e.future++;
    数.set(key, e);
  }
  const 候補 = [...数.entries()]
    .filter(([, e]) => e.total >= 3 && e.future === 0)
    .map(([key]) => key)
    .sort();
  expect(候補.length, "この検査の前提（今後の締切の無い会議）が崩れた").toBeGreaterThan(0);
  return 候補[0]!;
}

/* 固定時計で**推定の行（幅を持つ物）**を収録から選ぶ（前提を作る）。
 * 実測 2026-11-08: ACML に上流の確定行と会期が揃つて acml27-est が無くなつた。 */
export function 推定のある会議(): { key: string; 幅: string } {
  const snap = JSON.parse(readFileSync(join(REPO_ROOT, "data", "snapshot.json"), "utf8")) as never;
  const now = NOW.getTime();
  const 行 = searchCandidates(snap, now)
    .filter((r) => r.est && r.kind === "paper")
    .map((r) => ({
      key: String(r.conf?.key ?? ""),
      幅: String(Recommender.estimateWindowJa(r.ed) ?? ""),
    }))
    .filter((r) => /^[a-z][a-z0-9]*$/.test(r.key) && r.幅.includes("推定期間"))
    .sort((a, b) => a.key.localeCompare(b.key) || a.幅.localeCompare(b.幅));
  expect(行.length, "この検査の前提（推定の行）が崩れた").toBeGreaterThan(0);
  return 行[0]!;
}

/* 収録（snapshot）にも品書由来の募集分野も**持たない**会議を選ぶ（前提を作る）。
 * 実測 2026-11-08: 収録の行が公式 scope を持つ樣に成つたので、SIGMOD は「読めない」
 * ではなく「分野がある」に變はつた。 */
export function 分野の無い会議(): string {
  const snap = JSON.parse(readFileSync(join(REPO_ROOT, "data", "snapshot.json"), "utf8")) as {
    conferences?: Array<Record<string, unknown>>;
  };
  const 候補 = (snap.conferences ?? [])
    .filter((c) => {
      const editions = (c.editions as Array<{ deadlines?: unknown[] }> | undefined) ?? [];
      const 締切あり = editions.some((e) => (e.deadlines ?? []).length > 0);
      const 話題 = [c.official_scope, c.scope]
        .flatMap((s) => (Array.isArray(s) ? s : [s]))
        .filter((t) => typeof t === "string" && t.trim());
      const 出典 = Array.isArray(c.official_scope_sources) && c.official_scope_sources.length > 0;
      return 締切あり && 話題.length === 0 && !出典;
    })
    .map((c) => String(c.key))
    .sort();
  expect(候補.length, "この検査の前提（分野の無い会議）が崩れた").toBeGreaterThan(0);
  return 候補[0]!;
}
/* 客は時計の違いだけ（`callWith` と同じ）。既定は從來の実時計で、固定時計で前提を
 * 保つ検査は `fixedClient` を渡す（ページ送りの検查はどちらの時計でも同じに掛かる）。 */
export async function upcomingText(
  args: Record<string, unknown>,
  c: ReturnType<typeof mcpClient> = client,
): Promise<string> {
  const texts: string[] = [];
  let offset = 0;
  let total: number | undefined;
  let returned = 0;
  for (;;) {
    const response = (await c.ask({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "list_upcoming", arguments: { ...args, offset } },
    })) as {
      result?: {
        isError?: boolean;
        content?: Array<{ text?: string }>;
        structuredContent?: {
          total: number;
          offset: number;
          limit: number;
          returned: number;
          next_offset: number | null;
          items: unknown[];
        };
      };
    };
    expect(response.result?.isError).not.toBe(true);
    const page = response.result?.structuredContent;
    expect(page, "直近一覧のページ情報がない").toBeDefined();
    expect(page!.offset).toBe(offset);
    expect(page!.limit).toBeLessThanOrEqual(100);
    expect(page!.returned).toBe(page!.items.length);
    expect(page!.returned).toBeLessThanOrEqual(page!.limit);
    total ??= page!.total;
    expect(page!.total).toBe(total);
    returned += page!.returned;
    texts.push(String(response.result?.content?.[0]?.text ?? ""));
    if (page!.next_offset === null) break;
    expect(page!.next_offset).toBe(offset + page!.returned);
    expect(page!.next_offset).toBeGreaterThan(offset);
    expect(page!.next_offset).toBeLessThan(total!);
    offset = page!.next_offset;
  }
  expect(returned, "ページ送りで行が欠けている").toBe(total);
  return texts.join("\n");
}

/** 行が締切を過ぎた事を告げる札（畫面の「殘り」欄と同じ語 – 第 1098 回）。 */
export const 過去の札 = /\d+ 日前に終了|本日終了/;
