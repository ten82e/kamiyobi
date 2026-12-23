import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { afterAll, expect, it } from "vitest";
import Recommender from "../site/recommender.ts";
import { jsFunction, siteRuntime } from "./runtime_extract.ts";

const repo = join(import.meta.dirname, "..");
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});
function sandbox() {
  const root = mkdtempSync(join(tmpdir(), "kamiyobi-mcp-ongoing-"));
  roots.push(root);
  for (const dir of ["src", "site", "scripts"])
    cpSync(join(repo, dir), join(root, dir), { recursive: true });
  for (const file of ["package.json", "tsconfig.json"]) cpSync(join(repo, file), join(root, file));
  symlinkSync(join(repo, "node_modules"), join(root, "node_modules"));
  mkdirSync(join(root, "data"));
  writeFileSync(
    join(root, "run.ts"),
    'import {runStdio} from "./src/mcp.ts";globalThis.fetch=async()=>{throw new Error("network forbidden")};runStdio(Date.parse(process.argv[2]));',
  );
  return root;
}
interface Deadline {
  venue_key: string;
  kind: string;
  kind_label: string;
  full_name: string;
  edition_id: string;
  year: number | null;
  round: number | null;
  precision: string | null;
  utc: string | null;
  jst: string | null;
  local_date: string | null;
  timezone: string | null;
  event_start: string | null;
  event_end: string | null;
  display: string;
  official_url: string;
}
interface Page {
  total: number;
  returned: number;
  offset: number;
  next_offset: number | null;
  scope: string;
  generated_at: string;
  catalog_fallback: boolean;
  catalog_error?: { code: string };
  rows: Deadline[];
  scope_comparison_error?: {
    code: string;
    reason: string;
    path: string;
    retryable: boolean;
    recovery_command: string | null;
  };
  scope_comparison?: {
    scope: "all";
    matched_before_filters: number;
    total: number;
    generated_at: string | null;
  };
}
function client(root: string, now = "2030-01-01T00:00:00Z") {
  const child = spawn(process.execPath, ["run.ts", now], {
    cwd: root,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const reader = createInterface({ input: child.stdout });
  const replies = reader[Symbol.asyncIterator]();
  let id = 0;
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  return {
    async call(name: string, args: Record<string, unknown>) {
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } })}\n`,
      );
      const reply = await replies.next();
      expect(reply.done, stderr).toBe(false);
      const message = JSON.parse(reply.value!);
      expect(message.id).toBe(id);
      expect(message.error).toBeUndefined();
      expect(message.result.isError, JSON.stringify(message.result)).not.toBe(true);
      return message.result as { structuredContent: Page; content: Array<{ text: string }> };
    },
    close() {
      reader.close();
      child.kill();
    },
  };
}
function venue(key: string, title: string, options: Record<string, unknown> = {}) {
  return {
    key,
    title,
    full_name: `分散システム ${title}`,
    link: `https://${key}.example.org/`,
    categories: ["systems"],
    rank: {},
    tags: [],
    editions: [],
    ...options,
  };
}
function dated(key: string, date: string, extra: Record<string, unknown> = {}) {
  return venue(key, `Delta Distributed ${key}`, {
    editions: [
      {
        id: `${key}-2030`,
        year: 2030,
        place: "Tokyo, Japan",
        estimated: false,
        deadlines: [{ kind: "paper", utc: date, tz_raw: "UTC" }],
      },
    ],
    ...extra,
  });
}
const screenAt = "2030-01-01T00:00:00Z";
const allAt = "2029-12-31T00:00:00Z";
const alpha = venue("alpha", "Alpha Distributed Journal", {
  tags: ["journal"],
  rank: { core: "A" },
});
const beta = venue("beta", "Beta 分散システム論文誌", {
  tags: ["journal", "domestic-jp"],
  rank: { core: "B" },
});
const gamma = venue("gamma", "Gamma Distributed Journal", {
  tags: ["journal"],
  rank: { core: "C" },
});
const screen = [
  dated("conference", "2030-01-03T00:00:00Z"),
  alpha,
  beta,
  dated("special-issue", "2030-01-04T00:00:00Z", { tags: ["journal"] }),
  dated("closed-issue", "2029-12-20T00:00:00Z", { tags: ["journal"] }),
  venue("empty-conference", "Distributed Conference"),
];
const all = screen
  .map((conf) =>
    conf.key === "alpha" ? { ...conf, full_name: "Archive 分散システム Alpha" } : conf,
  )
  .concat(gamma);
const root = sandbox();
mkdirSync(join(root, "public"));
const catalogText = JSON.stringify({ generated_at: screenAt, conferences: screen });
const snapshotText = JSON.stringify({
  snapshot_metadata: { generated_at: allAt },
  conferences: all,
});
writeFileSync(join(root, "public/catalog.json"), catalogText);
writeFileSync(join(root, "data/snapshot.json"), snapshotText);
const keys = (page: Page) => page.rows.map((row) => row.venue_key);

function assertNoDeadline(row: Deadline) {
  expect(row).toMatchObject({
    kind: "journal",
    kind_label: "常時受付",
    edition_id: row.venue_key,
    year: null,
    round: null,
    precision: null,
    utc: null,
    jst: null,
    local_date: null,
    timezone: null,
    event_start: null,
    event_end: null,
  });
  expect(row.display).toContain("常時受付");
  expect(row.display).toContain("会期 該当なし");
  expect(JSON.stringify(row)).not.toContain("2030-01-01");
  expect(row.official_url).toBe(`https://${row.venue_key}.example.org/`);
}

it("returns ongoing submissions through real stdio without inventing deadline metadata", async () => {
  const c = client(root);
  try {
    for (const [query, kind] of [
      ["journal", "journal"],
      ["常時受付", "常時受付"],
      ["", "journal"],
    ]) {
      const result = await c.call("search_deadlines", { query, kind, scope: "screen" });
      const page = result.structuredContent;
      expect(page).toMatchObject({
        total: 2,
        returned: 2,
        scope: "screen",
        catalog_fallback: false,
        generated_at: screenAt,
      });
      expect(keys(page)).toEqual(["alpha", "beta"]);
      page.rows.forEach(assertNoDeadline);
    }
    const regular = (
      await c.call("search_deadlines", { query: "", kind: "paper", scope: "screen" })
    ).structuredContent;
    expect(keys(regular)).toEqual(["conference", "special-issue"]);
    expect(regular.rows[0]).toMatchObject({
      round: 1,
      precision: "exact",
      utc: "2030-01-03T00:00:00Z",
    });
    const upcoming = (await c.call("list_upcoming", { days: 7, scope: "screen" }))
      .structuredContent as unknown as { items: Array<{ type: string; venue_key: string }> };
    expect(upcoming.items.map((item) => [item.type, item.venue_key])).toEqual([
      ["deadline", "conference"],
      ["deadline", "special-issue"],
    ]);
    const stats = await c.call("collection_stats", {});
    expect(stats.content.map((item) => item.text).join("\n")).toContain("締切の行 3 行");
  } finally {
    c.close();
  }
  expect(readFileSync(join(root, "public/catalog.json"), "utf8")).toBe(catalogText);
  expect(readFileSync(join(root, "data/snapshot.json"), "utf8")).toBe(snapshotText);
  expect(existsSync(join(root, ".cache"))).toBe(false);
});

it("keeps dated submissions before journals and pages without duplication on the same connection", async () => {
  const c = client(root);
  try {
    const collected: string[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page: Page = (
        await c.call("search_deadlines", {
          query: "分散システム",
          scope: "screen",
          limit: 1,
          offset,
        })
      ).structuredContent;
      expect(page.total).toBe(4);
      expect(page.offset).toBe(offset);
      expect(page.returned).toBe(1);
      collected.push(...keys(page));
      offset = page.next_offset;
      expect(collected.length).toBeLessThanOrEqual(4);
    }
    expect(collected).toEqual(["conference", "special-issue", "alpha", "beta"]);
    for (const kinds of [[], ["all"], ["paper", "journal"]]) {
      const page = (await c.call("search_deadlines", { query: "", kinds, scope: "screen" }))
        .structuredContent;
      expect(keys(page)).toEqual(collected);
    }
    const withPast = (
      await c.call("search_deadlines", {
        query: "分散システム",
        include_past: true,
        scope: "screen",
      })
    ).structuredContent;
    expect(keys(withPast)).toEqual(["closed-issue", ...collected]);
  } finally {
    c.close();
  }
});

it("applies rank, domestic and participation filters without assuming a journal has a venue", async () => {
  const c = client(root);
  try {
    for (const [extra, expected] of [
      [{ rank: "A" }, ["alpha"]],
      [{ domestic: true }, ["beta"]],
      [{ online: true }, []],
      [{ within_days: 1 }, []],
      [{ kinds: ["paper"] }, ["conference", "special-issue"]],
    ] as const) {
      const response = await c.call("search_deadlines", {
        query: "",
        kind: "journal",
        scope: "screen",
        ...extra,
      });
      const page = response.structuredContent;
      expect(keys(page), JSON.stringify(extra)).toEqual(expected);
      if ("within_days" in extra) {
        expect(response.content.map((item) => item.text).join("\n")).toContain(
          "within_days を省いてください",
        );
        const retry = (await c.call("search_deadlines", { kind: "journal", scope: "screen" }))
          .structuredContent;
        expect(keys(retry)).toEqual(["alpha", "beta"]);
      }
    }
  } finally {
    c.close();
  }
});

it("uses the selected collection for journals and explains a journal outside the screen catalog", async () => {
  const c = client(root);
  try {
    const screenPage = (await c.call("search_deadlines", { query: "Alpha", scope: "screen" }))
      .structuredContent;
    expect(screenPage.rows[0].full_name).toBe(alpha.full_name);
    const allPage = (await c.call("search_deadlines", { query: "", kind: "journal", scope: "all" }))
      .structuredContent;
    expect(keys(allPage)).toEqual(["alpha", "beta", "gamma"]);
    expect(allPage.generated_at).toBe(allAt);
    expect(allPage.rows[0].full_name).toBe("Archive 分散システム Alpha");
    const outside = await c.call("search_deadlines", { query: "Gamma", scope: "screen" });
    expect(outside.structuredContent.total).toBe(0);
    expect(outside.content.map((item) => item.text).join("\n")).toContain(
      "収録の全体には 1 行あります",
    );
    const explanation = await c.call("explain_word", { word: "Alpha", scope: "screen" });
    expect(explanation.content.map((item) => item.text).join("\n")).toMatch(/素の照合で 1 行/);
    expect(explanation.content.map((item) => item.text).join("\n")).toContain("常時受付");
    const unknownScope = await c.call("explain_word", { word: "Gamma", scope: "nosuch" });
    expect(unknownScope.content.map((item) => item.text).join("\n")).toContain(
      "知らない scope「nosuch」",
    );
  } finally {
    c.close();
  }
});

it("keeps ongoing submissions outside the UI's finite deadline windows without hiding them from an unrestricted view", () => {
  const app = siteRuntime();
  const after = new Function(
    `${jsFunction(app, "rowShownDayMs")}\n${jsFunction(app, "rowAfter")}\nreturn rowAfter;`,
  )();
  const now = Date.parse(screenAt);
  const journal = Recommender.journalRows([alpha], now)[0];
  expect(journal).toBeDefined();
  for (const days of [1, 7, 30]) {
    expect(after(journal, now + days * 86400000)).toBe(true);
    expect(after({ ...journal, kind: "paper", t: now, tShown: now }, now + days * 86400000)).toBe(
      false,
    );
  }
  expect(after(journal, Infinity)).toBe(false);
  expect(
    after({ ...journal, kind: "paper", t: now + 86400000, tShown: now + 86400000 }, now + 86400000),
  ).toBe(true);
});

it("does not turn ongoing acceptance into a past deadline as the clock advances", () => {
  const now = Date.parse(screenAt);
  const journal = Recommender.journalRows([alpha], now)[0];
  for (const elapsed of [1, 86400000, 366 * 86400000]) {
    expect(Recommender.deadlineRowIsPast(journal, now + elapsed)).toBe(false);
    expect(Recommender.deadlineRowIsPast({ ...journal, kind: "paper" }, now + elapsed)).toBe(true);
  }
});

it("falls back to collection journals for a missing catalog without treating an empty catalog as missing", async () => {
  rmSync(join(root, "public/catalog.json"));
  let c = client(root);
  try {
    const fallback = (await c.call("search_deadlines", { query: "", kind: "journal" }))
      .structuredContent;
    expect(keys(fallback)).toEqual(["alpha", "beta", "gamma"]);
    expect(fallback).toMatchObject({
      scope: "all",
      catalog_fallback: true,
      generated_at: allAt,
      catalog_error: { code: "CATALOG_NOT_READY" },
    });
  } finally {
    c.close();
    writeFileSync(join(root, "public/catalog.json"), catalogText);
  }
  writeFileSync(
    join(root, "public/catalog.json"),
    JSON.stringify({ generated_at: screenAt, conferences: [] }),
  );
  c = client(root);
  try {
    const empty = (await c.call("search_deadlines", { query: "", kind: "journal" }))
      .structuredContent;
    expect(empty).toMatchObject({ total: 0, scope: "screen", catalog_fallback: false, rows: [] });
  } finally {
    c.close();
    writeFileSync(join(root, "public/catalog.json"), catalogText);
  }
});

it("does not read the history snapshot when the selected catalog supplies the journals", async () => {
  rmSync(join(root, "data/snapshot.json"));
  const c = client(root);
  try {
    const page = (await c.call("search_deadlines", { query: "", kind: "journal", scope: "screen" }))
      .structuredContent;
    expect(keys(page)).toEqual(["alpha", "beta"]);
    expect(page.scope_comparison).toBeUndefined();
    const explanation = await c.call("explain_word", { word: "Alpha", scope: "screen" });
    expect(explanation.content.map((item) => item.text).join("\n")).toContain("素の照合で 1 行");
  } finally {
    c.close();
    writeFileSync(join(root, "data/snapshot.json"), snapshotText);
  }
});

it("finds the complete ongoing collection in English and Japanese from fresh raw inputs", async () => {
  const full = sandbox();
  expect(existsSync(join(full, "public"))).toBe(false);
  expect(existsSync(join(full, "data/snapshot.json"))).toBe(false);
  writeFileSync(
    join(full, "build.mjs"),
    `
import fs from "node:fs";
import {load} from "js-yaml";
import {freshFullVenuePool} from ${JSON.stringify(join(repo, "tests/full_venue_pool.ts"))};
import {setRoot,buildAll} from "./src/build.ts";
const pool=freshFullVenuePool();
if(pool.conferences.length!==752)throw new Error("full venue pool changed");
setRoot(import.meta.dirname);
globalThis.fetch=async()=>{throw new Error("network forbidden")};
const config=load(fs.readFileSync(${JSON.stringify(join(repo, "config.yaml"))},"utf8"));
await buildAll(pool.conferences,config,"public",new Date("2026-10-16T00:00:00Z"),{noEmbeddings:true,localEmbeddingsOnly:true,venuePapers:{},reranker:null});
const published=JSON.parse(fs.readFileSync("public/data.json","utf8"));
if(published.conferences.find(c=>c.key==="jip").editions.flatMap(e=>e.deadlines).length!==3)throw new Error("dated journal submission count changed");
fs.writeFileSync("data/snapshot.json",JSON.stringify({...published,snapshot_metadata:{generated_at:published.generated_at}}));
fs.rmSync(pool.raw,{recursive:true,force:true});
`,
  );
  const built = spawnSync(process.execPath, ["build.mjs"], {
    cwd: full,
    encoding: "utf8",
    timeout: 60000,
  });
  expect(built.error).toBeUndefined();
  expect(built.status, built.stderr).toBe(0);
  const expected = [
    "acm-toit",
    "ccpe",
    "computer-networks",
    "fgcs",
    "ieee-access",
    "ieee-micro",
    "ieee-tnsm",
    "ieice-comex",
    "ieice-elex",
    "ieice-trans-com",
    "ieice-trans-electron",
    "ieice-trans-funda",
    "ieice-trans-inf",
    "internet-of-things",
    "jpdc",
    "jss",
    "tc",
    "tdsc",
    "tmc",
    "ton",
    "tos",
    "tpds",
  ].sort();
  const c = client(full, "2026-10-16T00:00:00Z");
  try {
    for (const scope of ["screen", "all"]) {
      for (const query of ["journal", "常時受付"]) {
        const page = (
          await c.call("search_deadlines", { query, scope, kind: "journal", limit: 100 })
        ).structuredContent;
        expect(keys(page).sort(), `${scope}: ${query}`).toEqual(expected);
        expect(page.total, `${scope}: ${query}`).toBe(22);
        expect(page.generated_at).toBe("2026-10-16T00:00:00Z");
        for (const row of page.rows) {
          expect(row).toMatchObject({
            kind: "journal",
            precision: null,
            utc: null,
            jst: null,
            round: null,
          });
        }
      }
      const broad = (await c.call("search_deadlines", { query: "journal", scope, limit: 100 }))
        .structuredContent;
      expect(broad.total, scope).toBe(25);
      expect(keys(broad).sort(), scope).toEqual([...expected, "jip", "jip", "jip"].sort());
      expect(
        broad.rows.find((row) => row.venue_key === "jip"),
        scope,
      ).toMatchObject({
        kind: "paper",
        precision: "exact",
        local_date: null,
        utc: "2026-11-27T14:59:00Z",
        jst: "2026-11-27(金) 23:59 JST",
      });
    }
    for (const [query, kind, venueKey, count, raw] of [
      // ICCCI 2027 の参加登録締切が画面の期間に入り、ネットワーク単独は 0 件でなくなった。
      ["percom ネットワーク", "registration", "percom", 1, 15],
      ["分散システム", "registration", "percom", 1, 1709],
      ["3DV", "paper", "3dv", 6, 12],
      ["3DV", "abstract", "3dv", 3, 12],
      ["AAAI", "abstract", "aaai", 11, 53],
    ] as const) {
      const filters = { query, kind, include_past: true, limit: 100 };
      const zero = await c.call("search_deadlines", { ...filters, scope: "screen" });
      expect(zero.structuredContent).toMatchObject({
        total: 0,
        rows: [],
        scope: "screen",
        scope_comparison: {
          scope: "all",
          matched_before_filters: raw,
          total: count,
          generated_at: "2026-10-16T00:00:00Z",
        },
      });
      expect(zero.content.map((item) => item.text).join("\n")).toContain(
        `同じ絞り込み条件では ${count} 件です`,
      );
      const retry = (await c.call("search_deadlines", { ...filters, scope: "all" }))
        .structuredContent;
      expect(keys(retry)).toEqual(Array(count).fill(venueKey));
      expect(retry.total).toBe(count);
      expect(new Set(retry.rows.map((row) => `${row.edition_id}|${row.round}`)).size).toBe(count);
    }
  } finally {
    c.close();
  }
  expect(existsSync(join(full, ".cache"))).toBe(false);
  expect(existsSync(join(full, "public/embeddings.json"))).toBe(false);
});

it("reports how many full-collection matches survive the same filters before suggesting a scope retry", async () => {
  const submission = (
    key: string,
    date: string,
    options: {
      kind?: string;
      estimated?: boolean;
      rank?: string;
      domestic?: boolean;
      place?: string;
    } = {},
  ) => ({
    ...venue(key, `Distributed ${key}`),
    rank: { core: options.rank ?? "A" },
    tags: options.domestic === false ? [] : ["domestic-jp"],
    editions: [
      {
        id: `${key}-2030`,
        year: 2030,
        place: options.place ?? "Online",
        estimated: options.estimated ?? false,
        deadlines: [{ kind: options.kind ?? "paper", utc: date, tz_raw: "UTC" }],
      },
    ],
  });
  const full = [
    submission("future", "2030-01-03T00:00:00Z"),
    submission("past", "2029-12-20T00:00:00Z"),
    submission("estimated", "2030-01-04T00:00:00Z", { estimated: true }),
    submission("notice", "2030-01-05T00:00:00Z", { kind: "notification" }),
    submission("far", "2030-01-20T00:00:00Z", { rank: "B", domestic: false, place: "Paris" }),
    venue("ongoing", "Distributed Journal", {
      tags: ["journal", "domestic-jp"],
      rank: { core: "A" },
    }),
  ];
  writeFileSync(
    join(root, "public/catalog.json"),
    JSON.stringify({ generated_at: screenAt, conferences: [] }),
  );
  writeFileSync(
    join(root, "data/snapshot.json"),
    JSON.stringify({ snapshot_metadata: { generated_at: allAt }, conferences: full }),
  );
  const cases: Array<[Record<string, unknown>, string[]]> = [
    [{}, ["future", "far", "ongoing"]],
    [{ kind: "paper" }, ["future", "far"]],
    [{ kind: "journal" }, ["ongoing"]],
    [{ kind: "notification" }, ["notice"]],
    [{ include_past: true }, ["past", "future", "far", "ongoing"]],
    [{ include_estimated: true }, ["future", "estimated", "far", "ongoing"]],
    [
      { include_past: true, include_estimated: true, kinds: ["all"] },
      ["past", "future", "estimated", "notice", "far", "ongoing"],
    ],
    [{ rank: "A" }, ["future", "ongoing"]],
    [{ domestic: true }, ["future", "ongoing"]],
    [{ online: true }, ["future"]],
    [{ within_days: 7 }, ["future"]],
    [{ within_days: 1 }, []],
    [{ rank: "B", kind: "journal" }, []],
    [{ kind: "paper", kinds: ["journal"] }, ["ongoing"]],
    [{ kinds: [] }, ["future", "far", "ongoing"]],
    [{ include_past: "true" }, ["past", "future", "far", "ongoing"]],
    [{ include_estimated: "真" }, ["future", "estimated", "far", "ongoing"]],
    [{ online: "yes" }, ["future"]],
    [{ within_days: "7" }, ["future"]],
  ];
  const c = client(root);
  try {
    for (const query of ["Distributed", "分散システム"]) {
      for (const [filters, expected] of cases) {
        const response = await c.call("search_deadlines", { query, ...filters, scope: "screen" });
        expect(response.structuredContent).toMatchObject({ total: 0, scope: "screen", rows: [] });
        const text = response.content.map((item) => item.text).join("\n");
        expect(text, JSON.stringify(filters)).toContain("収録の全体には 6 行あります");
        expect(text, JSON.stringify(filters)).toContain(
          `同じ絞り込み条件では ${expected.length} 件です`,
        );
        expect(text).toContain('scope: "all"');
        expect(text).not.toContain("で過去の分行が出せます");
        if (expected.length === 0) {
          expect(text).toContain("収録範囲を変えるだけでは結果は増えません");
          expect(text).not.toContain("で引けます");
        }
        const retry = await c.call("search_deadlines", {
          query,
          ...filters,
          scope: "all",
          limit: 100,
        });
        expect(keys(retry.structuredContent)).toEqual(expected);
        expect(retry.structuredContent.total).toBe(expected.length);
      }
    }
  } finally {
    c.close();
    writeFileSync(join(root, "public/catalog.json"), catalogText);
    writeFileSync(join(root, "data/snapshot.json"), snapshotText);
  }
});

it("explains raw full-collection matches without promising filtered-out deadlines on retry", async () => {
  writeFileSync(
    join(root, "public/catalog.json"),
    JSON.stringify({ generated_at: screenAt, conferences: [] }),
  );
  const c = client(root);
  try {
    for (const [word, expected] of [
      ["Delta", 2],
      ["closed-issue", 0],
      ["Gamma", 1],
    ] as const) {
      const response = await c.call("explain_word", { word });
      const text = response.content.map((item) => item.text).join("\n");
      expect(text).toContain(`同じ絞り込み条件では ${expected} 件です`);
      if (expected === 0) {
        expect(text).toContain("収録範囲を変えるだけでは結果は増えません");
        expect(text).not.toContain("で引けます");
      }
      const retry = await c.call("search_deadlines", { query: word, scope: "all" });
      expect(retry.structuredContent.total).toBe(expected);
    }
  } finally {
    c.close();
    writeFileSync(join(root, "public/catalog.json"), catalogText);
  }
});

it("offers an unchanged-filter scope retry when screen matches exist but none qualify", async () => {
  function sample(
    key: string,
    options: {
      kind?: string;
      date?: string;
      estimated?: boolean;
      rank?: string;
      tags?: string[];
      place?: string;
    } = {},
  ) {
    return {
      ...venue(key, `Distributed ${key}`),
      rank: { core: options.rank ?? "A" },
      tags: options.tags ?? ["domestic-jp"],
      editions:
        options.kind === "journal"
          ? []
          : [
              {
                id: `${key}-2030`,
                year: 2030,
                estimated: options.estimated ?? false,
                place: options.place ?? "Online",
                deadlines: [
                  {
                    kind: options.kind ?? "paper",
                    utc: options.date ?? "2030-01-03T00:00:00Z",
                    tz_raw: "UTC",
                  },
                ],
              },
            ],
    };
  }
  const cases = [
    { filters: {}, hidden: { date: "2029-12-20T00:00:00Z" } },
    { filters: {}, hidden: { estimated: true } },
    { filters: { kind: "paper" }, hidden: { kind: "notification" } },
    { filters: { kind: "journal" }, hidden: {}, found: { kind: "journal", tags: ["journal"] } },
    { filters: { rank: "A" }, hidden: { rank: "B" } },
    { filters: { domestic: true }, hidden: { tags: [] } },
    { filters: { online: true }, hidden: { place: "Paris" } },
    { filters: { within_days: 7 }, hidden: { date: "2030-01-20T00:00:00Z" } },
    { filters: { within_days: 7 }, hidden: { kind: "journal", tags: ["journal"] } },
    {
      filters: { include_past: true, kind: "paper" },
      hidden: { kind: "notification" },
      found: { date: "2029-12-20T00:00:00Z" },
    },
    { filters: { kinds: ["paper"], kind: "notification" }, hidden: { kind: "notification" } },
  ];
  try {
    for (const test of cases) {
      const hidden = sample("hidden", test.hidden);
      const found = sample("found", test.found);
      writeFileSync(
        join(root, "public/catalog.json"),
        JSON.stringify({ generated_at: screenAt, conferences: [hidden] }),
      );
      writeFileSync(
        join(root, "data/snapshot.json"),
        JSON.stringify({
          snapshot_metadata: { generated_at: allAt },
          conferences: [hidden, found],
        }),
      );
      const c = client(root);
      try {
        for (const query of ["Distributed", "分散システム"]) {
          const response = await c.call("search_deadlines", {
            query,
            ...test.filters,
            scope: "screen",
          });
          expect(response.structuredContent, JSON.stringify(test)).toMatchObject({
            total: 0,
            returned: 0,
            next_offset: null,
            rows: [],
            scope: "screen",
            generated_at: screenAt,
            scope_comparison: {
              scope: "all",
              matched_before_filters: 2,
              total: 1,
              generated_at: allAt,
            },
          });
          const text = response.content.map((item) => item.text).join("\n");
          expect(text).toContain("同じ絞り込み条件では 1 件です");
          expect(text).toContain('ほかの条件を変えずに scope: "all"');
          expect(text).not.toContain("には 1 行もありません");
          expect(text).not.toContain("include_past / include_estimated / kinds を試してください");
          expect(text).not.toContain("within_days を省いてください");
          const retry = await c.call("search_deadlines", { query, ...test.filters, scope: "all" });
          expect(keys(retry.structuredContent)).toEqual(["found"]);
          expect(retry.structuredContent.total).toBe(
            response.structuredContent.scope_comparison?.total,
          );
          expect(retry.structuredContent.scope_comparison).toBeUndefined();
        }
      } finally {
        c.close();
      }
    }
  } finally {
    writeFileSync(join(root, "public/catalog.json"), catalogText);
    writeFileSync(join(root, "data/snapshot.json"), snapshotText);
  }
});

it("does not suggest a scope change for results, exhausted pages, or nonexistent full-collection matches", async () => {
  const c = client(root);
  try {
    const positive = await c.call("search_deadlines", { query: "Alpha", scope: "screen" });
    expect(keys(positive.structuredContent)).toEqual(["alpha"]);
    expect(positive.structuredContent.scope_comparison).toBeUndefined();
    const end = await c.call("search_deadlines", { query: "Alpha", scope: "screen", offset: 1 });
    expect(end.structuredContent).toMatchObject({
      total: 1,
      returned: 0,
      rows: [],
      next_offset: null,
    });
    expect(end.structuredContent.scope_comparison).toBeUndefined();
    const absent = await c.call("search_deadlines", {
      query: "absent-venue-893104",
      scope: "screen",
    });
    expect(absent.structuredContent.scope_comparison).toEqual({
      scope: "all",
      matched_before_filters: 0,
      total: 0,
      generated_at: allAt,
    });
    expect(absent.content.map((item) => item.text).join("\n")).not.toContain("で取得できます");
    const excluded = await c.call("search_deadlines", { query: "closed-issue", scope: "screen" });
    expect(excluded.structuredContent.scope_comparison).toEqual({
      scope: "all",
      matched_before_filters: 1,
      total: 0,
      generated_at: allAt,
    });
    expect(excluded.content.map((item) => item.text).join("\n")).toContain(
      "収録範囲を変えるだけでは結果は増えません",
    );
    const explanation = await c.call("explain_word", { word: "closed-issue" });
    expect(explanation.content.map((item) => item.text).join("\n")).toContain(
      "同じ絞り込み条件では 0 件です",
    );
  } finally {
    c.close();
  }
});

it("shows full-scope recovery in explanations even when raw screen matches exist", async () => {
  const hidden = dated("closed", "2029-12-20T00:00:00Z");
  const found = dated("future", "2030-01-03T00:00:00Z");
  writeFileSync(
    join(root, "public/catalog.json"),
    JSON.stringify({ generated_at: screenAt, conferences: [hidden] }),
  );
  writeFileSync(
    join(root, "data/snapshot.json"),
    JSON.stringify({ snapshot_metadata: { generated_at: allAt }, conferences: [hidden, found] }),
  );
  const c = client(root);
  try {
    for (const word of ["Distributed", "分散システム"]) {
      const explanation = await c.call("explain_word", { word });
      const text = explanation.content.map((item) => item.text).join("\n");
      expect(text).toContain("素の照合で 1 行");
      expect(text).toContain("同じ絞り込み条件では 1 件です");
      expect(text).toContain('ほかの条件を変えずに scope: "all"');
      const retry = await c.call("search_deadlines", { query: word, scope: "all" });
      expect(keys(retry.structuredContent)).toEqual(["future"]);
    }
  } finally {
    c.close();
    writeFileSync(join(root, "public/catalog.json"), catalogText);
    writeFileSync(join(root, "data/snapshot.json"), snapshotText);
  }
});

it("keeps a valid screen search usable when scope comparison data is unavailable and retries on the same connection", async () => {
  writeFileSync(
    join(root, "public/catalog.json"),
    JSON.stringify({ generated_at: screenAt, conferences: [alpha] }),
  );
  const snapshotPath = join(root, "data/snapshot.json");
  try {
    for (const reason of ["missing", "invalid-json", "invalid-shape", "unreadable"] as const) {
      rmSync(snapshotPath, { recursive: true, force: true });
      if (reason === "invalid-json") writeFileSync(snapshotPath, "{");
      if (reason === "invalid-shape") writeFileSync(snapshotPath, "{}");
      if (reason === "unreadable") mkdirSync(snapshotPath);
      const c = client(root);
      try {
        const args = { query: "Distributed", kind: "paper", scope: "screen" };
        const response = await c.call("search_deadlines", args);
        expect(response.structuredContent).toMatchObject({
          total: 0,
          scope: "screen",
          generated_at: screenAt,
          rows: [],
        });
        expect(response.structuredContent.scope_comparison).toBeUndefined();
        expect(response.structuredContent.scope_comparison_error).toEqual({
          code: "SCOPE_COMPARISON_UNAVAILABLE",
          reason: reason.startsWith("invalid") ? "invalid" : reason,
          path: "data/snapshot.json",
          retryable: true,
          recovery_command: reason === "unreadable" ? null : "npm run build",
        });
        const text = response.content.map((item) => item.text).join("\n");
        expect(text).toContain("収録全体との比較はできていません");
        expect(text).not.toContain("同じ絞り込み条件では 0 件です");
        rmSync(snapshotPath, { recursive: true, force: true });
        writeFileSync(snapshotPath, snapshotText);
        const retry = await c.call("search_deadlines", args);
        expect(retry.structuredContent.scope_comparison_error).toBeUndefined();
        expect(retry.structuredContent.scope_comparison).toEqual({
          scope: "all",
          matched_before_filters: 6,
          total: 2,
          generated_at: allAt,
        });
        const full = await c.call("search_deadlines", { ...args, scope: "all" });
        expect(keys(full.structuredContent)).toEqual(["conference", "special-issue"]);
      } finally {
        c.close();
      }
    }
  } finally {
    rmSync(snapshotPath, { recursive: true, force: true });
    writeFileSync(snapshotPath, snapshotText);
    writeFileSync(join(root, "public/catalog.json"), catalogText);
  }
});

it("compares the consolidated submission count rather than duplicate archival records", async () => {
  const aliases = [
    { key: "jip", id: "jip-compsac2027-si", year: 2027, label: "投稿締切" },
    { key: "ipsj-27-r-compsac", id: "ipsj-27-r26", year: 2026, label: "Submission" },
  ];
  const official = "https://www.ipsj.or.jp/journal/cfp/27-R.html";
  const full = aliases.map((alias) => ({
    ...venue(alias.key, "COMPSAC 特集号"),
    editions: [
      {
        id: alias.id,
        year: alias.year,
        estimated: false,
        link: official,
        deadlines: [
          {
            kind: "paper",
            round: 1,
            label: alias.label,
            precision: "date-only",
            local_date: "2026-12-01",
            utc: null,
            tz_raw: null,
          },
        ],
      },
    ],
  }));
  writeFileSync(
    join(root, "public/catalog.json"),
    JSON.stringify({ generated_at: screenAt, conferences: [] }),
  );
  writeFileSync(
    join(root, "data/snapshot.json"),
    JSON.stringify({ snapshot_metadata: { generated_at: allAt }, conferences: full }),
  );
  const c = client(root, "2026-08-09T00:00:00Z");
  try {
    const zero = await c.call("search_deadlines", { query: "COMPSAC", scope: "screen" });
    expect(zero.structuredContent.scope_comparison).toEqual({
      scope: "all",
      matched_before_filters: 1,
      total: 1,
      generated_at: allAt,
    });
    const retry = await c.call("search_deadlines", { query: "COMPSAC", scope: "all" });
    expect(keys(retry.structuredContent)).toEqual(["jip"]);
    expect(retry.structuredContent.total).toBe(1);
    expect(retry.structuredContent.rows[0].local_date).toBe("2026-12-01");
  } finally {
    c.close();
    writeFileSync(join(root, "public/catalog.json"), catalogText);
    writeFileSync(join(root, "data/snapshot.json"), snapshotText);
  }
});
