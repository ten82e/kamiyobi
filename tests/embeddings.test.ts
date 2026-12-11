/**
 * Embeddings generator and CLI tests.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { env } from "@huggingface/transformers";
import { describe, expect, it } from "vitest";
import { realPaperText } from "../src/bench-recommender.ts";
import {
  benchmarkEmbeddingCacheKey,
  benchmarkEmbeddingManifest,
  benchmarkProfileHash,
  buildEmbeddings,
  EMBEDDING_MODEL,
  EMBEDDING_MULTI_MODEL,
  EMBEDDING_MULTI_REVISION,
  EMBEDDING_REVISION,
  EMBEDDING_RUNTIME_VERSION,
  embeddingBundleKey,
  embeddingManifest,
  embeddingProfileHash,
  getVenuePapers,
  getVenueProfileArtifact,
  main,
  PAPER_VEC_KEYS,
  profileTexts,
  selectVenueMedoids,
  serializeVenueProfileArtifact,
  validateVenueProfileArtifact,
  venuePapersAtCutoff,
  venuePapersHash,
} from "../src/embeddings.ts";
import { tempWork } from "./helpers.ts";

describe("profileTexts", () => {
  const confs = [
    {
      key: "sigcomm",
      title: "SIGCOMM",
      full_name: "ACM SIGCOMM Conference",
      categories: ["networking"],
      tags: ["network", "system"],
    },
    {
      key: "ipsj-dps",
      title: "DPS",
      full_name: "マルチメディア通信と分散処理研究会",
      categories: ["systems"],
      tags: ["domestic-jp"],
    },
    {
      key: "rtss",
      title: "RTSS",
      full_name: "IEEE Real-Time Systems Symposium",
      categories: ["systems"],
      tags: ["real-time"],
    },
    {
      key: "sosp",
      title: "SOSP",
      full_name: "ACM Symposium on Operating Systems Principles",
      categories: ["systems"],
      tags: ["os"],
    },
  ];

  const catNames: Record<string, string> = {
    networking: "Networking and Communications",
    systems: "Computer Systems and Architecture",
  };

  it("builds English profile texts with full category names and papers for non-skip conferences", () => {
    const en = profileTexts(confs, catNames, false);
    expect(en.keys).toEqual(["sigcomm", "ipsj-dps", "rtss", "sosp"]);

    // SIGCOMM: includes expanded category name
    expect(en.texts[0]).toContain("Networking and Communications");
    // Japanese keywords should NOT be in English profile
    expect(en.texts[1]).not.toContain("カーネル");

    // RTSS is in SKIP_EMB_KEYS -> no paper titles in profile text
    expect(en.texts[2]).not.toContain("Pesto");

    // SOSP has papers in VENUE_PAPERS -> papers are included in English profile
    expect(en.texts[3]).toContain("Atmosphere: Practical Verified Kernels with Rust and Verus");
  });

  it("builds Multilingual profile texts with Japanese category keywords for Japanese conferences", () => {
    const multi = profileTexts(confs, catNames, true);
    expect(multi.keys).toEqual(["sigcomm", "ipsj-dps", "rtss", "sosp"]);

    // Japanese conference receives Japanese category keywords in multi mode
    expect(multi.texts[1]).toContain("カーネル");
    expect(multi.texts[1]).toContain("ストレージ");

    // English conferences do not receive Japanese keywords in multi mode
    expect(multi.texts[0]).not.toContain("カーネル");

    // Papers are excluded in multi mode for language separation
    expect(multi.texts[3]).not.toContain("Pesto: Cooking up High Performance BFT Queries");
  });

  it("keeps topic tags but excludes venue attributes from semantic profiles", () => {
    const [text] = profileTexts([
      { key: "workshop", title: "Workshop", tags: ["workshop", "niche", "social-good"] },
    ]).texts;
    expect(text).toBe("Workshop social-good");
  });

  it("handles null, undefined, invalid entries, and empty keys defensively", () => {
    expect(profileTexts(null)).toEqual({ keys: [], texts: [] });
    expect(profileTexts(undefined)).toEqual({ keys: [], texts: [] });
    expect(profileTexts([], null)).toEqual({ keys: [], texts: [] });

    const mixed = [
      null as any,
      undefined as any,
      {},
      { key: "" },
      { key: "   " },
      { key: "clean-conf", title: "Clean Conf", categories: ["hpc"] },
    ];
    const res = profileTexts(mixed, null);
    expect(res.keys).toEqual(["clean-conf"]);
    expect(res.texts[0]).toContain("Clean Conf");
    expect(res.texts[0]).toContain("hpc");
  });

  it("incorporates scope and official_scope into profile texts for both string and array representations", () => {
    const confWithScope = [
      {
        key: "sc-conf",
        title: "SC",
        full_name: "Supercomputing",
        scope: "High performance computing and parallel architectures",
        official_scope: ["MPI", "OpenMP", "GPU acceleration"],
        categories: ["hpc"],
      },
    ];
    const res = profileTexts(confWithScope, { hpc: "High Performance Computing" });
    expect(res.texts[0]).toContain("High performance computing and parallel architectures");
    expect(res.texts[0]).toContain("MPI OpenMP GPU acceleration");
  });

  it("activates Japanese category keywords for domestic-jp and niche-jp tags in multilingual mode", () => {
    const confsWithTags = [
      {
        key: "tag-jp-conf",
        title: "SWoPP",
        full_name: "Summer United Workshops on Parallel, Distributed and Pervasive Computing",
        categories: ["systems"],
        tags: ["domestic-jp"],
      },
    ];
    const multi = profileTexts(confsWithTags, { systems: "Computer Systems" }, true);
    expect(multi.texts[0]).toContain("カーネル");
    expect(multi.texts[0]).toContain("スケジューリング");
  });
});

describe("offline embedding generation", () => {
  it("fails locally and keys failed attempts by cache directory", async () => {
    const dir = tempWork("kamiyobi-offline-embeddings-");
    const previousCache = env.cacheDir;
    const data = join(dir, "data.json");
    writeFileSync(data, JSON.stringify({ conferences: [], categories: {} }));
    try {
      const errors: string[] = [];
      for (const cache of ["empty-cache-a", "empty-cache-b"]) {
        env.cacheDir = join(dir, cache);
        errors.push(
          String(
            await buildEmbeddings(data, join(dir, "embeddings.json"), true).then(
              () => null,
              (reason: unknown) => reason,
            ),
          ),
        );
      }
      expect(errors[0]).toMatch(
        /local file missing|local_files_only|locate file|not found|ENOENT/i,
      );
      expect(errors[0]).toContain("empty-cache-a");
      expect(errors[1]).toContain("empty-cache-b");
      expect(errors.join("\n")).not.toContain("network access is disabled");
    } finally {
      env.cacheDir = previousCache;
    }
  });
});

describe("generated venue profile artifact", () => {
  it("is canonical, versioned, and hash-compatible with runtime profiles", () => {
    const artifactText = readFileSync(
      new URL("../data/venue-profiles.json", import.meta.url),
      "utf8",
    );
    const artifact = JSON.parse(artifactText) as {
      schema: number;
      profiles_hash: string;
      policy: {
        method: string;
        max_prototypes: number;
        source_year_max: number;
        embedding_model: string;
        embedding_revision: string;
      };
      profiles: Record<
        string,
        {
          papers: Array<{
            title: string;
            year: number;
            source: string;
            source_url: string;
            collected_at: string;
          }>;
          prototypes: string[];
          selection: {
            method: string;
            max_prototypes: number;
            source_year_max: number;
            embedding_model: string;
            embedding_revision: string;
          };
        }
      >;
    };
    expect(artifact.schema).toBe(2);
    expect(artifact.profiles_hash).toBe(venuePapersHash());
    expect(artifact).toEqual(getVenueProfileArtifact());
    expect(
      Object.fromEntries(
        Object.entries(artifact.profiles).map(([key, profile]) => [key, profile.prototypes]),
      ),
    ).toEqual(getVenuePapers());
    expect(artifactText).toBe(serializeVenueProfileArtifact(artifact));
    expect(Object.keys(artifact.profiles)).toEqual([...Object.keys(artifact.profiles)].sort());
    expect(
      new Set(Object.values(artifact.profiles).map((profile) => JSON.stringify(profile.selection)))
        .size,
    ).toBe(1);
    expect(artifact.policy).toMatchObject({
      method: "fixed-title-embedding-k-medoids",
      max_prototypes: 8,
    });
    for (const profile of Object.values(artifact.profiles)) {
      expect(profile.prototypes).toHaveLength(8);
      expect(new Set(profile.prototypes).size).toBe(8);
      expect(
        profile.prototypes.every((title) => profile.papers.some((paper) => paper.title === title)),
      ).toBe(true);
    }
  });

  it("keeps profile papers and prototypes disjoint from benchmark evaluation titles", () => {
    // profile に評価対象論文が混入すると semantic 検索が自己参照でカンニングする。
    // 生成スクリプトに機械的なリーク防御が無いため、artifact 側で全数照合して塞ぐ。
    // 正規化はベンチ本体と同じ realPaperText (NFKC + \p{L}\p{N}) を使う。
    // 独自の a-z0-9 正規化では NFD 形の擦り抜けと日本語タイトルの空文字化が起きる。
    const normalize = (title: string) => realPaperText(title);
    const benchTitles = new Set<string>();
    for (const fixtureName of [
      "real-paper-dev.json",
      "real-paper-heldout.json",
      "real-paper-required-dev.json",
      "real-paper-required-heldout.json",
      "real-paper-negative.json",
      "regression-known.json",
    ]) {
      const fixture = JSON.parse(
        readFileSync(new URL(`../data/benchmarks/${fixtureName}`, import.meta.url), "utf8"),
      ) as { records?: Array<{ title?: string }> };
      for (const record of fixture.records ?? []) {
        const normalized = record.title ? normalize(record.title) : "";
        if (normalized) benchTitles.add(normalized);
      }
    }
    expect(benchTitles.size).toBeGreaterThan(100);
    const collisions: string[] = [];
    for (const [key, profile] of Object.entries(getVenueProfileArtifact().profiles)) {
      for (const paper of profile.papers) {
        if (benchTitles.has(normalize(paper.title))) collisions.push(`${key}: ${paper.title}`);
      }
      for (const title of profile.prototypes) {
        if (benchTitles.has(normalize(title))) collisions.push(`${key} (prototype): ${title}`);
      }
    }
    expect(collisions).toEqual([]);
  });

  it("rejects malformed provenance and protects the full-artifact hash", () => {
    const artifact = JSON.parse(
      readFileSync(new URL("../data/venue-profiles.json", import.meta.url), "utf8"),
    );
    const changed = JSON.parse(JSON.stringify(artifact));
    changed.profiles.ches.papers[0].source_url = "https://example.test/changed";
    expect(() => validateVenueProfileArtifact(changed)).toThrow(/hash mismatch/);

    const mixed = JSON.parse(JSON.stringify(artifact));
    mixed.profiles.ches.selection.source_year_max -= 1;
    expect(() => serializeVenueProfileArtifact(mixed)).toThrow(/mixed|cutoff/);

    const future = JSON.parse(JSON.stringify(artifact));
    future.profiles.ches.papers[0].year = 2026;
    expect(() => serializeVenueProfileArtifact(future)).toThrow(/cutoff|future/);
  });

  it("accepts RFC 3339 collected_at without milliseconds and canonicalizes (#768)", () => {
    const artifact = JSON.parse(JSON.stringify(getVenueProfileArtifact()));
    const key = Object.keys(artifact.profiles)[0]!;
    artifact.profiles[key].papers[0].collected_at = "2026-08-25T00:00:00Z";
    const serialized = JSON.parse(serializeVenueProfileArtifact(artifact));
    expect(serialized.profiles[key].papers[0].collected_at).toBe("2026-08-25T00:00:00.000Z");

    const offset = JSON.parse(JSON.stringify(getVenueProfileArtifact()));
    offset.profiles[key].papers[0].collected_at = "2026-08-25T09:00:00+09:00";
    expect(
      JSON.parse(serializeVenueProfileArtifact(offset)).profiles[key].papers[0].collected_at,
    ).toBe("2026-08-25T00:00:00.000Z");

    const invalid = JSON.parse(JSON.stringify(getVenueProfileArtifact()));
    invalid.profiles[key].papers[0].collected_at = "2026-02-30T00:00:00.000Z";
    expect(() => serializeVenueProfileArtifact(invalid)).toThrow(/collected_at/);
  });
});

describe("venue profile medoids", () => {
  const paper = (title: string) => ({
    title,
    year: 2025,
    source: "fixture",
    source_url: "https://example.test/papers",
    collected_at: "2026-08-25T00:00:00.000Z",
  });

  it("is input-order invariant, eliminates duplicate titles, and covers embedding clusters", () => {
    const papers = [
      paper("alpha-one"),
      paper("alpha-two"),
      paper("beta-one"),
      paper("beta-two"),
      paper("gamma-one"),
      paper("gamma-two"),
      paper("alpha-one"),
    ];
    const vectors = {
      "alpha-one": [1, 0],
      "alpha-two": [0.9, 0.1],
      "beta-one": [0, 1],
      "beta-two": [0.1, 0.9],
      "gamma-one": [-1, 0],
      "gamma-two": [-0.9, 0.1],
    };
    const selected = selectVenueMedoids(papers, 3, vectors);
    expect(selected).toHaveLength(3);
    expect(selected.map((item) => item.title)).toEqual(
      selectVenueMedoids([...papers].reverse(), 3, vectors).map((item) => item.title),
    );
    expect(selected.some((item) => item.title.startsWith("alpha-"))).toBe(true);
    expect(selected.some((item) => item.title.startsWith("beta-"))).toBe(true);
    expect(selected.some((item) => item.title.startsWith("gamma-"))).toBe(true);
    expect(selectVenueMedoids(papers, 8, vectors)).toHaveLength(6);
    expect(() => selectVenueMedoids(papers, 2, vectors)).toThrow(/at least 3/);
  });

  it("keeps complete provenance while runtime consumers use only selected prototypes", () => {
    for (const [key, profile] of Object.entries(getVenueProfileArtifact().profiles)) {
      expect(profile.papers.length).toBeGreaterThan(profile.prototypes.length);
      expect(getVenuePapers()[key]).toEqual(profile.prototypes);
      const nonPrototype = profile.papers.find(
        (paper) => !profile.prototypes.includes(paper.title),
      );
      expect(nonPrototype && getVenuePapers()[key]).not.toContain(nonPrototype?.title);
    }
  });
});

describe("recommendation bundle contract", () => {
  it("keeps benchmark profiles and manifest identities cutoff-bound", () => {
    const base = JSON.parse(JSON.stringify(getVenueProfileArtifact())) as any;
    const future = JSON.parse(JSON.stringify(base)) as any;
    const profileKey = Object.keys(future.profiles)[0];
    future.profiles[profileKey].papers.push({
      title: "Future-only profile paper",
      year: 2026,
      source: "fixture",
      source_url: "https://example.test/future",
      collected_at: "2026-08-20T00:00:00Z",
    });
    expect(venuePapersAtCutoff(2024, future)[profileKey]).not.toContain(
      "Future-only profile paper",
    );
    const cutoffText = profileTexts(
      [{ key: profileKey, title: "", full_name: "", categories: [], tags: [] }],
      {},
      false,
      venuePapersAtCutoff(2024, future),
    ).texts[0];
    expect(cutoffText).not.toContain("Future-only profile paper");
    expect(benchmarkProfileHash(2024, base)).toBe(benchmarkProfileHash(2024, future));
    expect(benchmarkProfileHash(2024, base)).not.toBe(benchmarkProfileHash(2025, base));
    expect(benchmarkEmbeddingCacheKey(2024)).not.toBe(benchmarkEmbeddingCacheKey(2025));

    const manifest = benchmarkEmbeddingManifest(2024, ["rtss"]);
    expect(manifest).toMatchObject({
      schema: 1,
      runtime_version: EMBEDDING_RUNTIME_VERSION,
      profile_year_max: 2024,
      models: {
        en: { model: EMBEDDING_MODEL, revision: EMBEDDING_REVISION, dim: 384 },
        multi: { model: EMBEDDING_MULTI_MODEL, revision: EMBEDDING_MULTI_REVISION, dim: 384 },
      },
      paper_vecs: { keys: ["rtss"], dim: 384 },
    });
    expect(manifest.profile_hash_at_cutoff).toBe(benchmarkProfileHash(2024));
    expect(manifest.cache_key).toBe(benchmarkEmbeddingCacheKey(2024));
  });

  it("pins model revisions and derives a complete cache key", () => {
    expect(EMBEDDING_REVISION).toMatch(/^[0-9a-f]{40}$/);
    expect(EMBEDDING_MULTI_REVISION).toMatch(/^[0-9a-f]{40}$/);
    expect(EMBEDDING_REVISION).not.toBe("main");
    expect(EMBEDDING_MULTI_REVISION).not.toBe("main");
    const data = { categories: {}, conferences: [] };
    const manifest = embeddingManifest(data);
    expect(manifest.runtime_version).toBe(EMBEDDING_RUNTIME_VERSION);
    expect(manifest.models.en).toMatchObject({
      model: EMBEDDING_MODEL,
      revision: EMBEDDING_REVISION,
    });
    expect(manifest.models.multi).toMatchObject({
      model: EMBEDDING_MULTI_MODEL,
      revision: EMBEDDING_MULTI_REVISION,
    });
    expect(embeddingBundleKey(embeddingProfileHash(data))).toBe(
      [
        "kamiyobi-recommendation",
        embeddingProfileHash(data),
        EMBEDDING_REVISION,
        EMBEDDING_MULTI_REVISION,
        EMBEDDING_RUNTIME_VERSION,
      ].join("-"),
    );
  });

  it("keeps the embedding runtime identity and overrides in step with the lockfile", () => {
    // 2026-08 のセキュリティ overrides は、上流が進むと要求より下への固定に
    // 逆転した（onnxruntime-node 1.27.0 < 要求 1.30.0）。定数の手書き同期だけでは
    // 再発するので、解決済み lockfile と直接突き合わせる。
    const lock = JSON.parse(
      readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"),
    ) as {
      packages: Record<
        string,
        {
          version?: string;
          dependencies?: Record<string, string>;
          optionalDependencies?: Record<string, string>;
        }
      >;
    };
    const manifest = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { overrides?: Record<string, unknown> };
    const transformers = lock.packages["node_modules/@huggingface/transformers"];
    expect(EMBEDDING_RUNTIME_VERSION).toBe(`transformers-${transformers?.version}`);

    // 範囲指定（^0.35.4 等）と完全一致の下限だけが要るので、最初の x.y.z を比べる。
    const floor = (spec: string) => (spec.match(/\d+\.\d+\.\d+/)?.[0] ?? "").split(".").map(Number);
    const atLeast = (actual: string, required: string) => {
      const [a, b] = [floor(actual), floor(required)];
      return (
        a.length === 3 && b.length === 3 && (a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!) >= 0
      );
    };
    for (const name of ["onnxruntime-node", "sharp"]) {
      const required = transformers?.dependencies?.[name] ?? "";
      const resolved = lock.packages[`node_modules/${name}`]?.version ?? "";
      expect(atLeast(resolved, required), `${name} ${resolved} < required ${required}`).toBe(true);
    }
    for (const [name, override] of Object.entries(manifest.overrides ?? {})) {
      if (typeof override !== "string") continue;
      for (const entry of Object.values(lock.packages)) {
        const required = entry.dependencies?.[name] ?? entry.optionalDependencies?.[name];
        if (required)
          expect(atLeast(override, required), `override ${name} ${override} < ${required}`).toBe(
            true,
          );
      }
    }
  });

  it("promotes generated JSON through a temporary file and rename", () => {
    const source = readFileSync(new URL("../src/embeddings.ts", import.meta.url), "utf8");
    const dollar = String.fromCharCode(36);
    expect(source).toContain(`const tempPath = \`${dollar}{outPath}.tmp.${dollar}{process.pid}\`;`);
    expect(source).toContain("renameSync(tempPath, outPath);");
  });

  it("limits PAPER_VEC_KEYS to usenix-security and rtss", () => {
    expect(PAPER_VEC_KEYS).toEqual(["usenix-security", "rtss"]);
  });

  it("binds paper vector policy into production and benchmark profile hashes", () => {
    const mutableKeys = PAPER_VEC_KEYS as string[];
    const data = { categories: {}, conferences: [] };
    const productionHash = embeddingProfileHash(data);
    const benchmarkHash = benchmarkProfileHash(2024);
    mutableKeys.push("ecrts");
    try {
      expect(embeddingProfileHash(data)).not.toBe(productionHash);
      expect(benchmarkProfileHash(2024)).not.toBe(benchmarkHash);
    } finally {
      mutableKeys.pop();
    }
  });

  it("reflects scope changes in embeddingProfileHash", () => {
    const dataA = {
      categories: { systems: "Systems" },
      conferences: [{ key: "osdi", title: "OSDI", scope: "Operating systems principles" }],
    };
    const dataB = {
      categories: { systems: "Systems" },
      conferences: [{ key: "osdi", title: "OSDI", scope: "Distributed systems and storage" }],
    };
    expect(embeddingProfileHash(dataA)).not.toBe(embeddingProfileHash(dataB));
  });

  it("keeps the vector identity unchanged when only scope references are added", () => {
    const conference = {
      key: "systems",
      title: "Systems",
      official_scope: ["Distributed storage"],
    };
    const data = { conferences: [conference] };
    const referenced = {
      conferences: [{ ...conference, official_scope_sources: ["https://official.example/cfp"] }],
    };
    expect(embeddingProfileHash(referenced, {})).toBe(embeddingProfileHash(data, {}));
  });
});

describe("embeddings CLI main", () => {
  it("returns 0 for --help, -h, help", async () => {
    expect(await main(["--help"])).toBe(0);
    expect(await main(["-h"])).toBe(0);
    expect(await main(["help"])).toBe(0);
  });

  it("returns 2 for wrong number of arguments and handles null/undefined safely", async () => {
    expect(await main(null)).toBe(2);
    expect(await main(undefined)).toBe(2);
    expect(await main([])).toBe(2);
    expect(await main(["one"])).toBe(2);
    expect(await main(["one", "two", "three"])).toBe(2);
    expect(await main(["only-one"])).toBe(2);
  });

  it("returns 1 when data file does not exist", async () => {
    expect(await main(["/tmp/nonexistent-data-12345.json", "/tmp/out.json"])).toBe(1);
  });
});
