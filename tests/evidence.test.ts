import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { gcEvidence, verifyEvidence } from "../src/evidence.ts";
import { tempWork } from "./helpers.ts";

it("counts a body_ref-only ledger entry as a live evidence reference", () => {
  const root = tempWork("kamiyobi-evidence-");
  const body = "captured official page";
  const hash = createHash("sha256").update(body).digest("hex");
  mkdirSync(join(root, "data", "evidence", "blobs"), { recursive: true });
  writeFileSync(join(root, "data", "evidence", "blobs", `${hash}.body`), body);
  writeFileSync(
    join(root, "data", "verification-ledger.json"),
    JSON.stringify({ body_ref: `evidence/blobs/${hash}.body` }),
  );

  const report = verifyEvidence(root);
  expect(report.issues).toEqual([]);
  expect(report.orphan_hashes).toEqual([]);
});

it("reports secret headers serialized as JSON", () => {
  const root = tempWork("kamiyobi-evidence-secret-header-");
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(
    join(root, "data", "verification-ledger.json"),
    JSON.stringify({ headers: { authorization: "Bearer secret" } }),
  );
  expect(verifyEvidence(root).issues).toContain(
    "data/verification-ledger.json: secret-like header is stored",
  );
});

it("reports legacy promotion-local bodies outside the canonical CAS", () => {
  const root = tempWork("kamiyobi-evidence-legacy-body-");
  const body = "legacy promotion-local page";
  const hash = createHash("sha256").update(body).digest("hex");
  const legacy = join(root, "data", "promotions", "batch", "bodies");
  mkdirSync(legacy, { recursive: true });
  writeFileSync(join(legacy, `${hash}.body`), body);

  const report = verifyEvidence(root);
  expect(report.index.blobs).toEqual({});
  expect(report.issues).toContain(
    `data/promotions/batch/bodies/${hash}.body: body blob is outside canonical evidence storage`,
  );
});

it("reports a body_ref and content_hash disagreement", () => {
  const root = tempWork("kamiyobi-evidence-conflict-");
  const body = "captured official page";
  const hash = createHash("sha256").update(body).digest("hex");
  mkdirSync(join(root, "data", "evidence", "blobs"), { recursive: true });
  writeFileSync(join(root, "data", "evidence", "blobs", `${hash}.body`), body);
  writeFileSync(
    join(root, "data", "verification-ledger.json"),
    JSON.stringify({ body_ref: `evidence/blobs/${hash}.body`, content_hash: "0".repeat(64) }),
  );

  expect(verifyEvidence(root).issues).toContain(
    "data/verification-ledger.json: body_ref hash conflicts with content_hash",
  );
  writeFileSync(
    join(root, "data", "verification-ledger.json"),
    `body_ref=evidence/blobs/${hash}.body content_hash=${"0".repeat(64)}`,
  );
  expect(verifyEvidence(root).issues).toContain(
    "data/verification-ledger.json: body_ref hash conflicts with content_hash",
  );
});

it("does not cross-compare independent body references in one file", () => {
  const root = tempWork("kamiyobi-evidence-multiple-");
  const bodies = ["first captured page", "second captured page"];
  const records = bodies.map((body) => {
    const hash = createHash("sha256").update(body).digest("hex");
    mkdirSync(join(root, "data", "evidence", "blobs"), { recursive: true });
    writeFileSync(join(root, "data", "evidence", "blobs", `${hash}.body`), body);
    return { body_ref: `evidence/blobs/${hash}.body`, content_hash: hash };
  });
  writeFileSync(join(root, "data", "verification-ledger.json"), JSON.stringify({ records }));

  expect(verifyEvidence(root).issues).toEqual([]);
  records[1]!.content_hash = "0".repeat(64);
  writeFileSync(join(root, "data", "verification-ledger.json"), JSON.stringify({ records }));
  expect(verifyEvidence(root).issues).toContain(
    "data/verification-ledger.json: body_ref hash conflicts with content_hash",
  );

  records[1]!.content_hash = records[1]!.body_ref.match(/[a-f0-9]{64}/)![0];
  writeFileSync(
    join(root, "data", "verification-ledger.json"),
    records.map((record) => JSON.stringify(record)).join("\n"),
  );
  expect(verifyEvidence(root).issues).toEqual([]);
  records[1]!.content_hash = "0".repeat(64);
  writeFileSync(
    join(root, "data", "verification-ledger.json"),
    records.map((record) => JSON.stringify(record)).join("\n"),
  );
  expect(verifyEvidence(root).issues).toContain(
    "data/verification-ledger.json: body_ref hash conflicts with content_hash",
  );
  writeFileSync(
    join(root, "data", "verification-ledger.json"),
    `${records.map((record) => JSON.stringify(record)).join("\n")}\n{malformed`,
  );
  expect(verifyEvidence(root).issues).toContain(
    "data/verification-ledger.json: body_ref hash conflicts with content_hash",
  );
});

it("fails closed when a potential evidence reference cannot be read", () => {
  const root = tempWork("kamiyobi-evidence-unreadable-");
  const body = "captured official page";
  const hash = createHash("sha256").update(body).digest("hex");
  const data = join(root, "data");
  mkdirSync(join(data, "evidence", "blobs"), { recursive: true });
  writeFileSync(join(data, "evidence", "blobs", `${hash}.body`), body);
  symlinkSync("missing-ledger.json", join(data, "verification-ledger.json"));

  expect(() => verifyEvidence(root)).toThrow(/verification-ledger\.json/);
  expect(() => gcEvidence(root, true)).toThrow(/verification-ledger\.json/);
});

it("fails closed when an evidence body is not a regular file", () => {
  const root = tempWork("kamiyobi-evidence-linked-body-");
  const body = "linked captured page";
  const hash = createHash("sha256").update(body).digest("hex");
  const blobs = join(root, "data", "evidence", "blobs");
  mkdirSync(blobs, { recursive: true });
  writeFileSync(join(root, "outside.body"), body);
  symlinkSync(join(root, "outside.body"), join(blobs, `${hash}.body`));

  expect(() => verifyEvidence(root)).toThrow(/body blob must be a regular file/);
  expect(() => gcEvidence(root, true)).toThrow(/body blob must be a regular file/);

  const directoryRoot = tempWork("kamiyobi-evidence-body-directory-");
  mkdirSync(join(directoryRoot, "data", "evidence", "blobs", `${hash}.body`), {
    recursive: true,
  });
  expect(() => verifyEvidence(directoryRoot)).toThrow(/body blob must be a regular file/);
  expect(() => gcEvidence(directoryRoot, true)).toThrow(/body blob must be a regular file/);
});

it("fails closed when an evidence reference directory cannot be traversed", () => {
  const root = tempWork("kamiyobi-evidence-untraversable-");
  const data = join(root, "data");
  const references = join(data, "references");
  mkdirSync(references, { recursive: true });
  writeFileSync(join(references, "ledger.json"), "{}\n");
  chmodSync(references, 0o000);
  try {
    expect(() => verifyEvidence(root)).toThrow(/references|permission|EACCES/);
    expect(() => gcEvidence(root, true)).toThrow(/references|permission|EACCES/);
  } finally {
    chmodSync(references, 0o700);
  }
});

it("reports non-SHA-256 names, oversize bodies and duplicate blobs", () => {
  const root = tempWork("kamiyobi-evidence-blob-name-");
  const blobs = join(root, "data", "evidence", "blobs");
  mkdirSync(join(blobs, "x"), { recursive: true });
  mkdirSync(join(blobs, "y"), { recursive: true });
  const oversized = "a".repeat(5 * 1024 * 1024 + 1);
  const oversizeHash = createHash("sha256").update(oversized).digest("hex");
  writeFileSync(join(blobs, "notes.body"), "not a hash name");
  writeFileSync(join(blobs, `${oversizeHash}.body`), oversized);
  const dupBody = "duplicate captured page";
  const dupHash = createHash("sha256").update(dupBody).digest("hex");
  writeFileSync(join(blobs, "x", `${dupHash}.body`), dupBody);
  writeFileSync(join(blobs, "y", `${dupHash}.body`), dupBody);
  writeFileSync(
    join(root, "data", "verification-ledger.json"),
    JSON.stringify({
      entries: [
        { body_ref: `evidence/blobs/${oversizeHash}.body` },
        { body_ref: `evidence/blobs/x/${dupHash}.body` },
      ],
    }),
  );

  const report = verifyEvidence(root);
  expect(report.issues).toContain(
    "data/evidence/blobs/notes.body: filename is not a SHA-256 body name",
  );
  expect(report.issues).toContain(
    `data/evidence/blobs/${oversizeHash}.body: body exceeds ${5 * 1024 * 1024} bytes`,
  );
  expect(report.issues).toContain(`${dupHash}: duplicate body blobs`);
  expect(report.duplicate_hashes).toEqual([dupHash]);
  expect(report.orphan_hashes).toEqual([]);
  expect(Object.keys(report.index.blobs).sort()).toEqual([dupHash, oversizeHash].sort());
});

it("preserves orphan body blobs when the trash command is unavailable (#758)", () => {
  const root = tempWork("kamiyobi-evidence-gc-fallback-");
  const data = join(root, "data");
  mkdirSync(join(data, "evidence", "blobs"), { recursive: true });
  const body = "orphan captured page";
  const hash = createHash("sha256").update(body).digest("hex");
  const blobPath = join(data, "evidence", "blobs", `${hash}.body`);
  writeFileSync(blobPath, body);
  // Empty ledger with no references -> the blob is an orphan
  writeFileSync(
    join(data, "verification-ledger.json"),
    JSON.stringify({ pages: {}, deadlines: {} }),
  );

  expect(existsSync(blobPath)).toBe(true);
  const originalPath = process.env.PATH;
  process.env.PATH = "";
  try {
    expect(() => gcEvidence(root, false)).toThrow(/requires the trash command.*preserved/);
    expect(readFileSync(blobPath, "utf8")).toBe(body);
    const preview = gcEvidence(root, true);
    expect(preview.removed).toContain(`data/evidence/blobs/${hash}.body`);
    expect(existsSync(blobPath)).toBe(true);
    writeFileSync(join(root, "trash"), "#!/bin/sh\nexit 7\n", { mode: 0o755 });
    process.env.PATH = root;
    expect(() => gcEvidence(root, false)).toThrow();
    expect(readFileSync(blobPath, "utf8")).toBe(body);
  } finally {
    process.env.PATH = originalPath;
  }
});
