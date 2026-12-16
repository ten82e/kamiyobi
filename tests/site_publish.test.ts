import { spawnSync } from "node:child_process";
import { createHash, webcrypto } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadPublishedRecommendation } from "../site/publish.ts";
import { REPO_ROOT, tempWork } from "./helpers.ts";

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });

const hash = (text: string): string => createHash("sha256").update(text).digest("hex");
const catalog = { conferences: [{ key: "fallback" }] };

function fixture(overrides: Record<string, unknown> = {}) {
  const index = JSON.stringify({
    build_id: "build-a",
    content_id: "content-a",
    conferences: [],
    embedding_manifest: { profile_hash: "p" },
  });
  const embeddings = JSON.stringify({ manifest: { profile_hash: "p" } });
  const manifest = {
    schema_version: 2,
    build_id: "build-a",
    profile_hash: "p",
    semantic_status: "ready",
    artifacts: {
      "recommendation-index.json": { bytes: Buffer.byteLength(index), sha256: hash(index) },
      "embeddings.json": { bytes: Buffer.byteLength(embeddings), sha256: hash(embeddings) },
    },
    ...overrides,
  };
  const texts: Record<string, string> = {
    "publish.json": JSON.stringify(manifest),
    "recommendation-index.json": index,
    "embeddings.json": embeddings,
  };
  return {
    texts,
    manifest,
    fetch: async (name: string) => {
      if (texts[name] === undefined) throw new Error(name);
      return texts[name];
    },
  };
}

describe("browser publish manifest", () => {
  it("loads publish → index → embeddings and keeps semantic on matching identities", async () => {
    const data = fixture();
    const result = await loadPublishedRecommendation(data.fetch, catalog);
    expect(result.state).toEqual({ semantic: true, reason: null });
  });

  it("accepts validated schema 3 provenance while retaining schema 2 compatibility", async () => {
    const data = fixture({
      schema_version: 3,
      source_commit: "source",
      data_commit: "data",
      workflow_run_id: null,
      dirty_worktree: false,
      inputs: { "config.yaml": { sha256: "a".repeat(64) } },
      promotion_batches: [{ id: "batch", sha256: "b".repeat(64) }],
      build: {
        now: "2026-08-09T00:00:00.000Z",
        offline: true,
        node: "v24.0.0",
        command: "node src/cli.ts build --offline --now <publish.build.now>",
        source_cache: "offline-with-snapshot-fallback",
      },
    });
    expect((await loadPublishedRecommendation(data.fetch, catalog)).state.semantic).toBe(true);
  });

  it("accepts schema 4 only when the content id matches the recommendation index", async () => {
    const provenance = {
      schema_version: 4,
      content_id: "content-a",
      source_commit: "source",
      data_commit: "data",
      workflow_run_id: null,
      dirty_worktree: false,
      inputs: { "config.yaml": { sha256: "a".repeat(64) } },
      promotion_batches: [],
      build: {
        now: "2026-08-09T00:00:00.000Z",
        offline: true,
        node: "v24.0.0",
        command: "node src/cli.ts build --offline --now <publish.build.now>",
        source_cache: "offline-with-snapshot-fallback" as const,
      },
    };
    let data = fixture(provenance);
    expect((await loadPublishedRecommendation(data.fetch, catalog)).state.semantic).toBe(true);
    data = fixture({ ...provenance, content_id: "different" });
    expect((await loadPublishedRecommendation(data.fetch, catalog)).state.reason).toBe(
      "index content_id mismatch",
    );
  });

  it.each([
    ["schema", { schema_version: 1 }],
    ["build", { build_id: "wrong" }],
    ["lexical", { semantic_status: "lexical-only" }],
  ])("keeps lexical results for %s mismatch", async (_name, override) => {
    const data = fixture(override);
    const result = await loadPublishedRecommendation(data.fetch, catalog);
    expect(result.state.semantic).toBe(false);
    expect(result.index.conferences).toEqual(_name === "schema" ? catalog.conferences : []);
  });

  // validSchema3Provenance の各条件は正常系（schema 3 受理）しか検査されていなかった
  //（2026-12-16 実測）。来歴の型が一つでも崩れれば schema 2 相当の経路と同じ
  // manifest/index unavailable に落ちることを固定する。
  const provenance3 = {
    schema_version: 3,
    source_commit: "source",
    data_commit: "data",
    workflow_run_id: null,
    dirty_worktree: false,
    inputs: { "config.yaml": { sha256: "a".repeat(64) } },
    promotion_batches: [{ id: "batch", sha256: "b".repeat(64) }],
    build: {
      now: "2026-08-09T00:00:00.000Z",
      offline: true,
      node: "v24.0.0",
      command: "node src/cli.ts build --offline --now <publish.build.now>",
      source_cache: "offline-with-snapshot-fallback",
    },
  };

  it.each([
    ["non-string source_commit", { source_commit: 42 }],
    ["non-boolean dirty_worktree", { dirty_worktree: "yes" }],
    ["unparseable build.now", { build: { ...provenance3.build, now: "not a date" } }],
    ["non-boolean build.offline", { build: { ...provenance3.build, offline: "true" } }],
    ["unknown build.source_cache", { build: { ...provenance3.build, source_cache: "maybe" } }],
    ["short input sha256", { inputs: { "config.yaml": { sha256: "abc" } } }],
    ["non-string batch id", { promotion_batches: [{ id: 1, sha256: "b".repeat(64) }] }],
    ["missing inputs", { inputs: undefined }],
    ["missing promotion_batches", { promotion_batches: undefined }],
    ["missing build", { build: undefined }],
  ])("rejects schema 3 with %s", async (_name, override) => {
    const data = fixture({ ...provenance3, ...override });
    const result = await loadPublishedRecommendation(data.fetch, catalog);
    expect(result.state).toEqual({ semantic: false, reason: "manifest/index unavailable" });
    expect(result.index).toEqual(catalog);
  });

  it("falls back for an unknown schema version or unparseable manifest json", async () => {
    const data = fixture({ schema_version: 5 });
    expect((await loadPublishedRecommendation(data.fetch, catalog)).state.reason).toBe(
      "manifest/index unavailable",
    );
    const broken = fixture();
    broken.texts["publish.json"] = "not json";
    expect((await loadPublishedRecommendation(broken.fetch, catalog)).state.reason).toBe(
      "manifest/index unavailable",
    );
  });

  it("reports index structure mismatch when conferences is not an array", async () => {
    const data = fixture();
    const index = JSON.stringify({ build_id: "build-a", content_id: "content-a" });
    data.texts["recommendation-index.json"] = index;
    data.manifest.artifacts["recommendation-index.json"] = {
      bytes: Buffer.byteLength(index),
      sha256: hash(index),
    };
    data.texts["publish.json"] = JSON.stringify(data.manifest);
    const result = await loadPublishedRecommendation(data.fetch, catalog);
    expect(result.state).toEqual({ semantic: false, reason: "index structure mismatch" });
    expect(result.index).toEqual(catalog);
  });

  it("reports index build_id mismatch while keeping the fetched index", async () => {
    const data = fixture();
    const index = JSON.stringify({
      build_id: "build-b",
      content_id: "content-a",
      conferences: [],
      embedding_manifest: { profile_hash: "p" },
    });
    data.texts["recommendation-index.json"] = index;
    data.manifest.artifacts["recommendation-index.json"] = {
      bytes: Buffer.byteLength(index),
      sha256: hash(index),
    };
    data.texts["publish.json"] = JSON.stringify(data.manifest);
    const result = await loadPublishedRecommendation(data.fetch, catalog);
    expect(result.state).toEqual({ semantic: false, reason: "index build_id mismatch" });
    expect(result.index.conferences).toEqual([]);
  });

  it("handles index hash, profile, and embeddings hash mismatches", async () => {
    let data = fixture();
    data.texts["recommendation-index.json"] = "changed";
    let result = await loadPublishedRecommendation(data.fetch, catalog);
    expect(result.state.semantic).toBe(false);
    expect(result.index).toEqual(catalog);
    data = fixture();
    data.texts["recommendation-index.json"] = JSON.stringify({
      build_id: "build-a",
      conferences: [],
      embedding_manifest: { profile_hash: "other" },
    });
    data.manifest.artifacts["recommendation-index.json"] = {
      bytes: Buffer.byteLength(data.texts["recommendation-index.json"]),
      sha256: hash(data.texts["recommendation-index.json"]),
    };
    data.texts["publish.json"] = JSON.stringify(data.manifest);
    result = await loadPublishedRecommendation(data.fetch, catalog);
    expect(result.state.semantic).toBe(false);
    expect(result.index.conferences).toEqual([]);
    data = fixture();
    data.texts["embeddings.json"] = "changed";
    result = await loadPublishedRecommendation(data.fetch, catalog);
    expect(result.state.semantic).toBe(false);
    expect(result.index.conferences).toEqual([]);
  });

  it("has no authoritative JavaScript runtime and shares the core", () => {
    expect(existsSync(join(REPO_ROOT, "site", "app.js"))).toBe(false);
    expect(existsSync(join(REPO_ROOT, "site", "recommender.js"))).toBe(false);
    expect(readFileSync(join(REPO_ROOT, "site", "app.ts"), "utf8")).toContain(
      'from "./recommendation.js"',
    );
    expect(readFileSync(join(REPO_ROOT, "site", "recommendation.ts"), "utf8")).toContain(
      'from "./recommender.ts"',
    );
    const benchSource = readFileSync(join(REPO_ROOT, "src", "bench-recommender.ts"), "utf8");
    expect(benchSource).toContain('import("../site/recommendation.ts")');
    expect(benchSource).not.toContain("recommender-api");
  });

  it("emits every module referenced by the template in an offline build", () => {
    const out = tempWork("kamiyobi-site-");
    try {
      const built = spawnSync(
        "node",
        [
          "src/cli.ts",
          "build",
          "--out",
          out,
          "--offline",
          "--cache",
          ".cache",
          "--no-embeddings",
          "--now",
          "2026-08-09T00:00:00Z",
        ],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      expect(built.status, built.stderr).toBe(0);
      for (const name of [
        "app.js",
        "recommender.js",
        "recommendation.js",
        "recommendation-core.js",
        "publish.js",
      ]) {
        expect(existsSync(join(out, name))).toBe(true);
      }
      expect(readFileSync(join(out, "app.js"), "utf8")).toContain('from "./recommendation.js"');
      expect(readFileSync(join(out, "index.html"), "utf8")).toContain('src="app.js"');
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
