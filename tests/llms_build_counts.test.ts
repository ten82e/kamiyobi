import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { RERANKER_ALGORITHM_REVISION, RERANKER_FEATURE_SCHEMA } from "../site/recommender.ts";
import {
  EMBEDDING_MODEL,
  EMBEDDING_REVISION,
  serializeVenueProfileArtifact,
} from "../src/embeddings.ts";
import type { Conference, Edition, EventDatePrecision } from "../src/model.ts";
import { cacheMetadata, cacheSlot, extractedRoot } from "../src/sources/base.ts";

const repo = join(import.meta.dirname, "..");
describe.each(["API", "CLI", "upstream CLI", "archive CLI"])("%s build", (entry) => {
  const root = mkdtempSync(join(tmpdir(), "kamiyobi-llms-build-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ["src", "site", "scripts"])
    cpSync(join(repo, dir), join(root, dir), { recursive: true });
  for (const file of ["package.json", "tsconfig.json"]) cpSync(join(repo, file), join(root, file));
  symlinkSync(join(repo, "node_modules"), join(root, "node_modules"));
  writeFileSync(
    join(root, "build.mjs"),
    `
import {readFileSync} from 'node:fs';
import {setRoot,buildAll} from './src/build.ts';
globalThis.fetch=async()=>{throw new Error('network forbidden in count build')};
setRoot(import.meta.dirname);
const confs=JSON.parse(readFileSync('input.json','utf8'));
for(const conf of confs) for(const ed of conf.editions)
  for(const key of ['event_start','event_end']) if(ed[key]) ed[key]=new Date(ed[key]);
await buildAll(confs,{},'out',new Date('2026-08-09T00:00:00Z'),{
  noEmbeddings:true,localEmbeddingsOnly:true,venuePapers:{},reranker:null
});
`,
  );
  if (entry !== "API") {
    expect(existsSync(join(root, "data"))).toBe(false);
    mkdirSync(join(root, "data"));
    // Count tests supply fresh, unrelated profile inputs; no published artifacts are copied.
    const policy = {
      method: "count-test",
      max_prototypes: 3,
      source_year_max: 2025,
      embedding_model: EMBEDDING_MODEL,
      embedding_revision: EMBEDDING_REVISION,
    };
    const titles = ["Test profile alpha", "Test profile beta", "Test profile gamma"];
    writeFileSync(
      join(root, "data/venue-profiles.json"),
      serializeVenueProfileArtifact({
        policy,
        profiles: {
          fixture: {
            selection: policy,
            prototypes: titles,
            papers: titles.map((title) => ({
              title,
              year: 2025,
              source: "fixture",
              source_url: "https://example.org/fixture",
              collected_at: "2026-01-01T00:00:00Z",
            })),
          },
        },
      }),
    );
    writeFileSync(
      join(root, "config.yaml"),
      JSON.stringify({
        rollforward: { enabled: false },
        taxonomy: { test: { venues: ["A", "B", "C", "up-ccf", "up-ai"] } },
        categories: { test: {} },
      }),
    );
    writeFileSync(
      join(root, "guard.mjs"),
      "globalThis.fetch=async()=>{throw new Error('network forbidden in CLI count build')};",
    );
    writeFileSync(
      join(root, "data/recommender-reranker.json"),
      JSON.stringify({
        version: 1,
        algorithm_revision: RERANKER_ALGORITHM_REVISION,
        feature_schema: RERANKER_FEATURE_SCHEMA,
        intercept: 0,
        weights: Object.fromEntries(RERANKER_FEATURE_SCHEMA.map((name) => [name, 0])),
        blend: 0,
        confidence_thresholds: { sufficient: 0.8, ambiguous: 0.5 },
        confidence_policy: { sufficient_enabled: false },
      }),
    );
  }
  if (entry === "archive CLI") {
    writeFileSync(
      join(root, "guard.mjs"),
      `
const originalFetch=globalThis.fetch;
const routes={
  'https://codeload.github.com/ccfddl/ccf-deadlines/tar.gz/refs/heads/main':'ccfddl',
  'https://codeload.github.com/huggingface/ai-deadlines/tar.gz/refs/heads/main':'aideadlines'
};
globalThis.fetch=(url,opts)=>{
  const route=routes[String(url)];
  if(!route) throw new Error('unexpected upstream request: '+url);
  return originalFetch(process.env.COUNT_ARCHIVE_ORIGIN+'/'+route,opts);
};
`,
    );
    writeFileSync(
      join(root, "archive-runner.mjs"),
      `
import {createServer} from 'node:http';
import {readFileSync,appendFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
const server=createServer((req,res)=>{
  const name=req.url?.slice(1);
  if(!['ccfddl','aideadlines'].includes(name)){res.writeHead(404).end();return;}
  appendFileSync('requests.jsonl',JSON.stringify(name)+'\\n');
  res.writeHead(200,{'Content-Type':'application/gzip'});
  res.end(readFileSync('archives/'+name+'.tar.gz'));
});
server.listen(0,'127.0.0.1',()=>{
  const child=spawn(process.execPath,process.argv.slice(2),{
    stdio:'inherit',env:{...process.env,COUNT_ARCHIVE_ORIGIN:'http://127.0.0.1:'+server.address().port}
  });
  child.on('error',err=>{console.error(err);server.close(()=>process.exit(1));});
  child.on('exit',code=>server.close(()=>process.exit(code??1)));
});
`,
    );
  }
  const upstreamEntry = entry === "upstream CLI" || entry === "archive CLI";
  function clearOnlineOutputs() {
    for (const path of ["data/snapshot.json", "data/source-snapshots"])
      rmSync(join(root, path), { recursive: true, force: true });
  }
  function assertNoGeneratedInputs() {
    for (const path of [
      "public",
      ".cache",
      "data/snapshot.json",
      "data/curated.generated.yaml",
      "empty-cache",
      "data/source-snapshots",
      "data/primary_overrides.yaml",
    ])
      expect(existsSync(join(root, path)), `generated input present: ${path}`).toBe(false);
    if (entry === "API") expect(existsSync(join(root, "data"))).toBe(false);
  }
  const zero = {
    "exact-range": 0,
    "single-day": 0,
    "month-only": 0,
    "split-dates": 0,
    unverified: 0,
    "not-announced": 0,
  };
  function edition(precision: EventDatePrecision, dated = false): Edition {
    return {
      year: 2028,
      edition_id: precision,
      link: "https://example.org/",
      place: "Tokyo",
      date_text: "",
      event_date_precision: precision,
      event_start: dated ? new Date("2028-05-01T00:00:00Z") : null,
      event_end: dated ? new Date("2028-05-02T00:00:00Z") : null,
      deadlines: [],
      estimated: false,
      source: "manual",
    };
  }
  function conference(key: string, editions: Edition[]): Conference {
    return {
      key,
      title: key,
      full_name: key,
      link: "https://example.org/",
      rank: {},
      dblp: null,
      upstream_sub: null,
      tags: [],
      categories: ["test"],
      editions,
      sources: ["manual"],
    };
  }
  function buildAndCheck(
    confs: Conference[] | null,
    expected: typeof zero,
    other: number,
    dated: number,
  ) {
    if (entry === "archive CLI") {
      rmSync(join(root, "archive-cache"), { recursive: true, force: true });
      rmSync(join(root, "requests.jsonl"), { force: true });
      clearOnlineOutputs();
      expect(existsSync(join(root, "archive-cache")), "archive cache must start empty").toBe(false);
    }
    assertNoGeneratedInputs();
    writeFileSync(join(root, "input.json"), JSON.stringify(confs));
    if (entry === "CLI")
      writeFileSync(
        join(root, "data/manual.yaml"),
        JSON.stringify({
          conferences: confs!.map((conf) => ({
            ...conf,
            editions: conf.editions.map((ed) => ({ ...ed, id: ed.edition_id })),
          })),
        }),
      );
    const command =
      entry === "API"
        ? ["build.mjs"]
        : [
            "--import",
            "./guard.mjs",
            "src/cli.ts",
            "build",
            "--out",
            "out",
            "--config",
            "config.yaml",
            "--cache",
            entry === "archive CLI"
              ? "archive-cache"
              : entry === "upstream CLI"
                ? "upstream-cache"
                : "empty-cache",
            ...(entry === "archive CLI" ? [] : ["--offline"]),
            "--no-embeddings",
            "--now",
            "2026-08-09T00:00:00Z",
          ];
    const child = spawnSync(
      process.execPath,
      entry === "archive CLI" ? ["archive-runner.mjs", ...command] : command,
      {
        cwd: root,
        encoding: "utf8",
        timeout: 60000,
      },
    );
    expect(child.error).toBeUndefined();
    expect(child.status, `${child.stdout}\n${child.stderr}`).toBe(0);
    const data = JSON.parse(readFileSync(join(root, "out/data.json"), "utf8")) as {
      conferences: {
        editions: {
          event_date_precision: keyof typeof zero;
          event_start: string | null;
          source: string;
        }[];
      }[];
    };
    const editions = data.conferences.flatMap((conf) => conf.editions);
    const actual = { ...zero };
    for (const ed of editions) actual[ed.event_date_precision]++;
    expect(actual, "published data must retain the independently specified input counts").toEqual(
      expected,
    );
    const uncertain = editions.filter(
      (ed) => !["exact-range", "single-day"].includes(ed.event_date_precision),
    );
    expect(uncertain).toHaveLength(other);
    const withDates = uncertain.filter((ed) => ed.event_start !== null);
    expect(withDates).toHaveLength(dated);
    const llmsText = readFileSync(join(root, "out/llms.txt"), "utf8");
    const upcomingNote = llmsText.split("\n").find((line) => line.startsWith("- upcoming.md："));
    expect(upcomingNote).toContain("MCP の `list_upcoming` でも会期を取得できます");
    expect(upcomingNote).toContain("MCP の対象期間は `days` で指定します");
    expect(upcomingNote).toContain("購読カレンダー `deadlines.ics` は会期を並べず");
    expect(upcomingNote).not.toMatch(
      /この表にだけ|MCP.*締切の行だけ|同じ会期の行|締切のみ|締切だけ/,
    );
    const lines = llmsText.split("\n").filter((line) => line.includes("- event_date_precision:"));
    expect(lines).toHaveLength(1);
    const matches = [...lines[0].matchAll(/'([^']+)'（[^）]*・([\d,]+) 版）/g)];
    expect(matches).toHaveLength(6);
    const published = Object.fromEntries(
      matches.map((m) => [m[1], Number(m[2].replaceAll(",", ""))]),
    );
    expect(published, "llms.txt must count the same editions as data.json").toEqual(actual);
    const coverage = /以外の ([\d,]+) 版のうち、([\d,]+) 版には event_start/.exec(lines[0]);
    expect(coverage).not.toBeNull();
    expect(
      Number(coverage![1].replaceAll(",", "")),
      "llms.txt uncertain count must match data.json",
    ).toBe(uncertain.length);
    expect(
      Number(coverage![2].replaceAll(",", "")),
      "llms.txt dated count must match data.json",
    ).toBe(withDates.length);
    if (upstreamEntry) {
      expect(existsSync(join(root, "data/manual.yaml"))).toBe(false);
      expect(new Set(editions.map((ed) => ed.source))).toEqual(new Set(["ccfddl", "aideadlines"]));
      expect(child.stderr).not.toContain("が取得できない");
    }
    if (entry === "archive CLI") {
      expect(
        readFileSync(join(root, "requests.jsonl"), "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
          .sort(),
        "both archives must be downloaded over HTTP",
      ).toEqual(["aideadlines", "ccfddl"]);
      for (const [name, repoName, dir] of [
        ["ccfddl", "ccfddl/ccf-deadlines", "conference"],
        ["aideadlines", "huggingface/ai-deadlines", "src/data/conferences"],
      ]) {
        const slot = cacheSlot(join(root, "archive-cache"), repoName, "main");
        expect(
          cacheMetadata(slot)?.contentHash,
          "downloaded archive bytes must reach cache metadata",
        ).toBe(
          createHash("sha256")
            .update(readFileSync(join(root, "archives", `${name}.tar.gz`)))
            .digest("hex"),
        );
        const extracted = extractedRoot(slot);
        expect(extracted, "downloaded archive must be extracted").not.toBeNull();
        expect(
          readFileSync(join(extracted!, dir, "counts.yaml"), "utf8"),
          "downloaded rows must reach extracted cache",
        ).toBe(readFileSync(rawPath(repoName, dir), "utf8"));
      }
      clearOnlineOutputs();
    }
    assertNoGeneratedInputs();
  }
  function rawPath(repoName: string, dir: string) {
    return entry === "archive CLI"
      ? join(root, "archive-input", repoName.replaceAll("/", "__"), "raw", dir, "counts.yaml")
      : join(cacheSlot(join(root, "upstream-cache"), repoName, "main"), "raw", dir, "counts.yaml");
  }
  if (!upstreamEntry) {
    it("rebuilds llms.txt counts from all published editions as editions are added and removed", () => {
      expect(existsSync(join(root, "out"))).toBe(false);
      const confs = [
        conference("A", [edition("exact-range", true), edition("unverified")]),
        conference("B", [edition("month-only", true)]),
      ];
      buildAndCheck(confs, { ...zero, "exact-range": 1, unverified: 1, "month-only": 1 }, 2, 1);
      confs[1].editions.push(
        edition("unverified", true),
        edition("not-announced"),
        edition("single-day", true),
        edition("split-dates", true),
      );
      buildAndCheck(
        confs,
        {
          ...zero,
          "exact-range": 1,
          unverified: 2,
          "month-only": 1,
          "not-announced": 1,
          "single-day": 1,
          "split-dates": 1,
        },
        5,
        3,
      );
      confs.splice(0, 1);
      buildAndCheck(
        confs,
        {
          ...zero,
          unverified: 1,
          "month-only": 1,
          "not-announced": 1,
          "single-day": 1,
          "split-dates": 1,
        },
        4,
        3,
      );
    });
    it("rebuilds precision and coverage counts when the same edition changes certainty and dates", () => {
      const event = edition("unverified", true);
      const confs = [conference("C", [event, edition("not-announced")])];
      buildAndCheck(confs, { ...zero, unverified: 1, "not-announced": 1 }, 2, 1);
      event.event_date_precision = "exact-range";
      buildAndCheck(confs, { ...zero, "exact-range": 1, "not-announced": 1 }, 1, 0);
      event.event_date_precision = "month-only";
      buildAndCheck(confs, { ...zero, "month-only": 1, "not-announced": 1 }, 2, 1);
      event.event_start = null;
      event.event_end = null;
      buildAndCheck(confs, { ...zero, "month-only": 1, "not-announced": 1 }, 2, 0);
      if (entry === "CLI") {
        const configPath = join(root, "config.yaml");
        writeFileSync(
          configPath,
          JSON.stringify({ ...JSON.parse(readFileSync(configPath, "utf8")), exclude: ["C"] }),
        );
        buildAndCheck(confs, zero, 0, 0);
      } else buildAndCheck([], zero, 0, 0);
    });
  } else {
    function rawInputs() {
      return {
        ccf: [
          {
            title: "UP-CCF",
            sub: "DS",
            confs: [
              {
                year: 2027,
                id: "ccf27",
                date: "May 1-2, 2027",
                link: "https://ccf.example.org/2027",
              },
              {
                year: 2028,
                id: "ccf28",
                date: "May 1-2, 2028",
                link: "https://ccf.example.org/2028",
              },
            ],
          },
        ],
        ai: [
          {
            title: "UP-AI",
            year: 2027,
            id: "ai27",
            date: "June 1, 2027",
            link: "https://ai.example.org/2027",
          },
          { title: "UP-AI", year: 2028, id: "ai28", date: "", link: "https://ai.example.org/2028" },
        ],
      };
    }
    function writeRaw(input: ReturnType<typeof rawInputs>) {
      const cache = join(root, "upstream-cache");
      rmSync(cache, { recursive: true, force: true });
      for (const [repoName, dir, rows] of [
        ["ccfddl/ccf-deadlines", "conference", input.ccf],
        ["huggingface/ai-deadlines", "src/data/conferences", input.ai],
      ] as const) {
        const path = join(rawPath(repoName, dir), "..");
        mkdirSync(path, { recursive: true });
        writeFileSync(join(path, "counts.yaml"), JSON.stringify(rows));
        if (entry === "archive CLI") {
          mkdirSync(join(root, "archives"), { recursive: true });
          execFileSync("tar", [
            "-czf",
            join(
              root,
              "archives",
              repoName.startsWith("ccfddl/") ? "ccfddl.tar.gz" : "aideadlines.tar.gz",
            ),
            "-C",
            join(root, "archive-input", repoName.replaceAll("/", "__")),
            "raw",
          ]);
        }
      }
    }
    function writeOverrides(editions: Record<string, unknown>) {
      writeFileSync(
        join(root, "data/overrides.yaml"),
        JSON.stringify({ conferences: { "up-ccf": { editions } } }),
      );
    }
    it("tracks additions and removals from both raw upstream sources after overrides", () => {
      const input = rawInputs();
      writeRaw(input);
      writeOverrides({ ccf28: { event_date_precision: "month-only" } });
      buildAndCheck(
        null,
        { ...zero, "exact-range": 1, "single-day": 1, "month-only": 1, unverified: 1 },
        2,
        1,
      );
      input.ccf[0].confs.push({
        year: 2029,
        id: "ccf29",
        date: "TBA",
        link: "https://ccf.example.org/2029",
      });
      input.ai.push({
        title: "UP-AI",
        year: 2029,
        id: "ai29",
        date: "June 1-2, 2029",
        link: "https://ai.example.org/2029",
      });
      writeRaw(input);
      buildAndCheck(
        null,
        {
          ...zero,
          "exact-range": 2,
          "single-day": 1,
          "month-only": 1,
          unverified: 1,
          "not-announced": 1,
        },
        3,
        1,
      );
      input.ccf[0].confs.shift();
      input.ai.splice(0, 1);
      writeRaw(input);
      buildAndCheck(
        null,
        { ...zero, "exact-range": 1, "month-only": 1, unverified: 1, "not-announced": 1 },
        3,
        1,
      );
    });
    it("tracks override-only precision, date coverage and edition removal with unchanged upstream inputs", () => {
      const input = rawInputs();
      writeRaw(input);
      const before = [...Object.values(input).map((rows) => JSON.stringify(rows))];
      writeOverrides({ ccf28: { event_date_precision: "month-only" } });
      buildAndCheck(
        null,
        { ...zero, "exact-range": 1, "single-day": 1, "month-only": 1, unverified: 1 },
        2,
        1,
      );
      writeOverrides({
        ccf28: {
          event_date_precision: "unverified",
          date_text: "",
          event_start: null,
          event_end: null,
        },
      });
      buildAndCheck(null, { ...zero, "exact-range": 1, "single-day": 1, unverified: 2 }, 2, 0);
      writeOverrides({
        ccf28: {
          event_date_precision: "single-day",
          event_start: "2028-05-03",
          event_end: "2028-05-03",
        },
      });
      buildAndCheck(null, { ...zero, "exact-range": 1, "single-day": 2, unverified: 1 }, 1, 0);
      writeOverrides({
        ccf27: { drop: true },
        ccf28: {
          event_date_precision: "split-dates",
          event_start: "2028-05-03",
          event_end: "2028-05-05",
        },
      });
      buildAndCheck(null, { ...zero, "single-day": 1, "split-dates": 1, unverified: 1 }, 2, 1);
      expect([JSON.stringify(input.ccf), JSON.stringify(input.ai)]).toEqual(before);
      expect(readFileSync(rawPath("ccfddl/ccf-deadlines", "conference"), "utf8")).toBe(before[0]);
      expect(
        readFileSync(rawPath("huggingface/ai-deadlines", "src/data/conferences"), "utf8"),
      ).toBe(before[1]);
    });
  }
  if (entry === "CLI") {
    it("keeps configured upcoming windows consistent across CLI tables, catalogs and the index", () => {
      const configPath = join(root, "config.yaml");
      const config = JSON.parse(readFileSync(configPath, "utf8"));
      const near = edition("single-day", true);
      Object.assign(near, {
        year: 2026,
        edition_id: "near",
        event_start: new Date("2026-08-10T00:00:00Z"),
        event_end: new Date("2026-08-10T00:00:00Z"),
        link: "https://example.org/near",
      });
      const far = edition("single-day", true);
      Object.assign(far, {
        year: 2026,
        edition_id: "far",
        event_start: new Date("2026-09-10T00:00:00Z"),
        event_end: new Date("2026-09-10T00:00:00Z"),
        link: "https://example.org/far",
      });
      for (const [value, expectedDays] of [
        [7, 7],
        [undefined, 180],
        [-50, 180],
        [0, 180],
        [1.5, 180],
        ["invalid", 180],
        [999, 400],
        [400, 400],
        ["14", 14],
      ] as const) {
        writeFileSync(configPath, JSON.stringify({ ...config, site: { upcoming_days: value } }));
        buildAndCheck([conference("A", [near, far])], { ...zero, "single-day": 2 }, 0, 0);
        const md = readFileSync(join(root, "out/upcoming.md"), "utf8");
        const llms = readFileSync(join(root, "out/llms.txt"), "utf8");
        const note = llms.split("\n").find((line) => line.startsWith("- upcoming.md："));
        const catalog = JSON.parse(readFileSync(join(root, "out/catalog.json"), "utf8"));
        expect(md, String(value)).toContain(`# 直近 ${expectedDays} 日の締切と開催`);
        expect(catalog.window.upcoming_days, String(value)).toBe(expectedDays);
        expect(note, String(value)).toContain(`直近 ${expectedDays} 日の締切と開催`);
        expect(md).toContain("https://example.org/near");
        expect(md.includes("https://example.org/far"), String(value)).toBe(expectedDays >= 32);
      }
    });

    it("申告する頁の大きさは書いた成果物自身の gzip 実測と一致する", () => {
      /* 索引 `llms.txt` は頁の大きさを定数で申告しており、実測と食い違う日が来ていた
       * （2026-12-19 実測: `guide.html` 申告「約 8 KB」に対し実測 4.0 KB、`today.html`
       * 「約 9 KB」に対し 10.9 KB、`index.html`「239 KB」に対し 232 KB）。固定された
       * 申告はフィクスチャの頁では当然にも実測と違うので、この検査は修正前に落ちる。 */
      buildAndCheck(
        [conference("A", [edition("single-day", true)])],
        { ...zero, "single-day": 1 },
        0,
        0,
      );
      const llms = readFileSync(join(root, "out/llms.txt"), "utf8");
      const noteOf = (name: string): string =>
        llms.split("\n").find((line) => line.startsWith(`- ${name}：`)) ?? "";
      const kibOf = (rel: string): number =>
        gzipSync(readFileSync(join(root, "out", rel))).length / 1024;
      const claim = (note: string, re: RegExp, what: string): number => {
        const m = re.exec(note);
        expect(m, `${what} の申告が無い`).not.toBeNull();
        return Number(m![1]);
      };
      const near = (got: number, want: number, what: string): void => {
        expect(
          Math.abs(got - want),
          `${what}: 申告 ${got} / 実測 ${want.toFixed(2)}`,
        ).toBeLessThanOrEqual(0.5);
      };
      const todayNote = noteOf("today.html");
      const confNote = noteOf("conf.html");
      near(
        claim(todayNote, /`index.html`（gzip ([\d.]+) KB）と/, "今日頁の索引申告"),
        kibOf("index.html"),
        "今日頁の索引申告",
      );
      near(
        claim(todayNote, /`data.json`（同 ([\d.]+) KB）/, "今日頁の索引申告"),
        kibOf("data.json"),
        "今日頁の索引申告",
      );
      near(
        claim(todayNote, /1 往復（gzip 約 ([\d.]+) KB）/, "今日頁自身の申告"),
        kibOf("today.html"),
        "今日頁自身の申告",
      );
      near(
        claim(noteOf("guide.html"), /を待たずに読める（gzip 約 ([\d.]+) KB）/, "読み物の申告"),
        kibOf("guide.html"),
        "読み物の申告",
      );
      near(
        claim(confNote, /待たない（頁そのものは gzip 約 ([\d.]+) KB）/, "会議頁の申告"),
        kibOf("conf.html"),
        "会議頁の申告",
      );
      const cPageKibs = readdirSync(join(root, "out", "c-page"))
        .map((name) => kibOf(`c-page/${name}`))
        .sort((a, b) => a - b);
      expect(cPageKibs.length).toBeGreaterThan(0);
      near(
        claim(noteOf("c-page"), /）は gzip 約 ([\d.]+) KB で、/, "静的頁の申告"),
        cPageKibs[Math.floor((cPageKibs.length - 1) / 2)],
        "静的頁の申告",
      );
      /* 索引の申告も同じ実測道を通す。#1107 で索引が 67→79 KB に増えた日に、
       * 「索引 67 KB を引かない」の定数が噓をついた（2026-12-20 実測: 申告 67 KB /
       * 実測 79.2 KB）。 */
      near(
        claim(noteOf("c-page"), /飛ぶ（索引 ([\d.]+) KB を引かない）/, "静的頁の索引申告"),
        kibOf("conf-index.json"),
        "静的頁の索引申告",
      );
    });

    it("申告する `data.csv` の行数は書いた表自身から測る", () => {
      /* 索引 `llms.txt` は `data.csv` の行数を「2026-10-06 の実測」の定数で 2 箇所に
       * 持ち、同じビルドの中で 5,232 行（`- data.csv:`）と 4,984 行（`- deadline_utc:`）を
       * 並べ、そのビルドが書いた data.csv（5,363 行・締切ではない日 314 行）のどちらとも
       * 違う事を言っていた（2026-12-23 実測）。この検査は書いた表そのものから数え直すので、
       * 定数を置いた修正前に落ちる。 */
      const ed = edition("single-day", true);
      // `data/manual.yaml` に書くので、raw の締切形（date/kind/tz）で渡す
      // （CLI は src/sources/local.ts の manual ローダを通す）。
      (ed.deadlines as unknown[]).push(
        { kind: "paper", label: "paper", date: "2027-03-01 11:59:00", tz: "AoE" },
        { kind: "notification", label: "noti", date: "2027-01-05 09:00:00", tz: "UTC" },
        { kind: "notification", label: "noti2", precision: "date-only", date: "2027-02-01" },
      );
      buildAndCheck([conference("A", [ed])], { ...zero, "single-day": 1 }, 0, 0);
      const csv = readFileSync(join(root, "out/data.csv"), "utf8").replace(/^\uFEFF/, "");
      const lines = csv.trimEnd().split("\n");
      const 列 = (line: string): string[] =>
        line
          .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
          .map((f) => f.replace(/^"|"$/g, "").replace(/""/g, '"'));
      const header = 列(lines[0]);
      const rows = lines.slice(1).map(列);
      const 欄 = header.indexOf("date_field");
      const utc = header.indexOf("deadline_utc");
      expect(欄, "data.csv に date_field 列が無い").toBeGreaterThanOrEqual(0);
      expect(utc, "data.csv に deadline_utc 列が無い").toBeGreaterThanOrEqual(0);
      // `toCsv` は空欄の date_field を「締切」として書く（索引の行数申告と同じ目）。
      const notDeadline = rows.filter((r) => (r[欄].trim() || "締切") !== "締切");
      const withUtc = notDeadline.filter((r) => r[utc].trim() !== "");
      expect(
        [rows.length, notDeadline.length, withUtc.length],
        "フィクスチャが締切ではない行を持つ前提",
      ).toEqual([3, 2, 1]);
      const llms = readFileSync(join(root, "out/llms.txt"), "utf8");
      const noteOf = (name: string): string =>
        llms.split("\n").find((line) => line.startsWith(`- ${name}：`)) ?? "";
      const format = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      expect(noteOf("data.csv"), "data.csv の項が書いた表の行数を実測で言っていない").toContain(
        `ビルド時の実測では ${format(rows.length)} 行のうち ${format(notDeadline.length)} 行が締切ではない日で`,
      );
      expect(
        noteOf("deadline_utc"),
        "deadline_utc の列の辞書が書いた表の行数を実測で言っていない",
      ).toContain(
        `ビルド時の実測では ${format(rows.length)} 行のうち ${format(notDeadline.length)} 行がそうで、うち ${format(withUtc.length)} 行はこの列に日を書いている`,
      );
    });

    it("スキーマ要約が申告する件数は同じビルドの data.json と一致する", () => {
      /* 索引 `llms.txt` のスキーマ要約は「どの欄にどの値が幾つ」を 2026-10-16/17 の
       * 実測という定数 8 箇所で写し、2026-12-25 にはすべて実数から崩れていた
       * （'thcpl' は 696 のうち 344 の物を実測 767 のうち 369、推定 48 版は 36 版、
       * conflicts 51 行は 59 行、evidence の件数は 5,118 から崩れた）。`確認欄の數`
       * （2026-12-24）と `data.csv` の行数（2026-12-23）と同じ作りに直し、この検査は
       * 同じビルドが書いた data.json から数え直すので、定数の頃は落ちる。 */
      const near = edition("single-day", true);
      (near.deadlines as unknown[]).push({
        kind: "paper",
        label: "paper",
        date: "2027-03-01 11:59:00",
        tz: "AoE",
      });
      const far = edition("single-day", true);
      (far.deadlines as unknown[]).push({
        kind: "notification",
        label: "noti",
        date: "2027-04-01 09:00:00",
        tz: "UTC",
      });
      const confs = [conference("A", [near]), conference("B", [far])];
      confs[0].rank = { ...confs[0].rank, thcpl: "B" };
      buildAndCheck(confs, { ...zero, "single-day": 2 }, 0, 0);
      const 記錄 = (value: unknown): Record<string, unknown>[] =>
        (Array.isArray(value) ? (value as unknown[]) : []).filter(
          (item): item is Record<string, unknown> => item !== null && typeof item === "object",
        );
      const 會議 = 記錄(JSON.parse(readFileSync(join(root, "out/data.json"), "utf8")).conferences);
      const 版 = 會議.flatMap((c) => 記錄(c.editions));
      const 締切 = 版.flatMap((e) => 記錄(e.deadlines));
      const 確認元 = 締切.flatMap((d) => 記錄(d.evidence));
      const 上書き = 締切.flatMap((d) => 記錄(d.superseded_deadlines));
      const 入る = (row: Record<string, unknown>, 欄: string): boolean => {
        const v = row[欄];
        return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== "";
      };
      const want = {
        "conf-total": 會議.length,
        "conf-thcpl": 會議.filter((c) => 入る((c.rank as Record<string, unknown>) ?? {}, "thcpl"))
          .length,
        "ed-total": 版.length,
        "ed-segments": 版.filter((e) => 入る(e, "event_segments")).length,
        "ed-estimate": 版.filter((e) => 入る(e, "estimate")).length,
        "ed-estimate-medium": 版.filter(
          (e) => (e.estimate as Record<string, unknown> | undefined)?.confidence === "medium",
        ).length,
        "ed-estimate-low": 版.filter(
          (e) => (e.estimate as Record<string, unknown> | undefined)?.confidence === "low",
        ).length,
        "ed-sourceids": 版.filter(
          (e) =>
            Object.keys(
              ((e.identity as Record<string, unknown> | undefined)?.sourceIds as object) ?? {},
            ).length > 0,
        ).length,
        "dl-total": 締切.length,
        "dl-ics": 締切.filter((d) => 入る(d, "ics_uid")).length,
        "dl-superseded": 締切.filter((d) => 入る(d, "superseded_deadlines")).length,
        "dl-conflicts": 締切.filter((d) => 入る(d, "conflicts")).length,
        "ev-total": 確認元.length,
        "ev-rows": 締切.filter((d) => 入る(d, "evidence")).length,
      };
      // フィクスチャの単位が見かけではなく実数で分かれている事（会議と版が同じ数だと
      // 会議用の件数が版を数え替えても通ってしまう）。
      expect(
        [want["conf-total"], want["conf-thcpl"], want["ed-total"], want["dl-total"]],
        JSON.stringify([會議, 版, 締切]),
      ).toEqual([2, 1, 2, 2]);
      const llms = readFileSync(join(root, "out/llms.txt"), "utf8");
      const format = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      const lineWith = (needle: string): string =>
        llms.split("\n").find((line) => line.includes(needle)) ?? "";
      expect(lineWith("- rank: object")).toContain(
        `このビルドの実測で ${format(want["conf-total"])} のうち ${format(want["conf-thcpl"])}`,
      );
      expect(lineWith("- event_segments:")).toContain(
        `版 ${format(want["ed-total"])} のうち ${format(want["ed-segments"])} 版`,
      );
      expect(lineWith("- estimate:")).toContain(
        `このビルドの実測: ${format(want["ed-estimate"])} 版`,
      );
      expect(lineWith("- estimate:")).toContain(
        `medium ${format(want["ed-estimate-medium"])}・low ${format(want["ed-estimate-low"])}`,
      );
      expect(lineWith("- identity: object：明示的な同一性。{editionId")).toContain(
        `ビルド時の実測では ${format(want["ed-total"])} のうち ${format(want["ed-sourceids"])}`,
      );
      expect(lineWith("- ics_uid:")).toContain(
        `このビルドの実測: 締切 ${format(want["dl-total"])} のうち ${format(want["dl-ics"])}`,
      );
      expect(lineWith("- superseded_deadlines:")).toContain(
        `締切 ${format(want["dl-total"])} のうち ${format(want["dl-superseded"])} 行`,
      );
      expect(lineWith("- conflicts:")).toContain(
        `このビルドの実測: ${format(want["dl-conflicts"])} 行`,
      );
      expect(lineWith("- evidence:")).toContain(
        `このビルドの実測: 締切 ${format(want["dl-total"])} のうち ${format(want["ev-rows"])} が持ち、件数は ${format(want["ev-total"])}`,
      );
      // 値の数えは data.json に証拠が載った時だけ目盛りが見える。載っていない
      // ビルドでは 0 申告になるので、載った方だけ値ごとに照合する。
      if (確認元.length > 0) {
        for (const 値 of ["official", "aggregator", "estimated"]) {
          expect(lineWith("- evidence:")).toContain(
            `'${値}'(${format(確認元.filter((e) => e.confidence === 値).length)})`,
          );
        }
        for (const 値 of [
          "official-cfp",
          "publisher",
          "curated-manual",
          "aggregator",
          "assumption",
        ]) {
          expect(lineWith("- evidence:")).toContain(
            `'${値}'(${format(確認元.filter((e) => e.sourceClass === 値).length)})`,
          );
        }
      }
      if (上書き.length > 0) {
        expect(lineWith("- superseded_deadlines:")).toContain(
          `'manual-resolution'(${format(上書き.filter((s) => s.reason === "manual-resolution").length)})|'official-extension'(${format(上書き.filter((s) => s.reason === "official-extension").length)})`,
        );
      }
    });
  }
});
