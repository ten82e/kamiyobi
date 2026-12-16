import { expect, it } from "vitest";
import {
  type DeadlineIdentity,
  type DeadlineIdentitySelector,
  identityKey,
  identityMigrationManifestForData,
  isIdentityMigrationManifest,
  matchesIdentitySelector,
  validateIdentityMigrationManifest,
} from "../src/identity-migration.ts";

const to: DeadlineIdentity = { venue: "v", edition: "26", kind: "paper", round: 1, track: "" };
const from: DeadlineIdentitySelector = {
  venue: "legacy",
  edition: "*",
  kind: "paper",
  round: 1,
  track: "*",
};
// A selector only matches its own venue, so selector tests share the target venue.
const selector: DeadlineIdentitySelector = { ...to, edition: "*", track: "*" };

function manifest(migrations: unknown[] = [{ from, to, action: "rename", evidence_ref: "t://x" }]) {
  return {
    schema_version: 1,
    from_identity_revision: "legacy-public-key",
    to_identity_revision: "identity-v1",
    migrations,
  };
}

it("joins the five identity fields with a single pipe", () => {
  expect(identityKey(to)).toBe("v|26|paper|1|");
  expect(identityKey({ venue: "a", edition: "b", kind: "c", round: 2, track: "d" })).toBe(
    "a|b|c|2|d",
  );
});

it("matches selectors through edition and track wildcards", () => {
  expect(matchesIdentitySelector(selector, to, "x", "y")).toBe(true);
  expect(matchesIdentitySelector({ ...selector, edition: "26" }, to, "x", "y")).toBe(true);
  expect(matchesIdentitySelector({ ...selector, edition: "25" }, to, "x", "y")).toBe(false);
  expect(
    matchesIdentitySelector({ ...selector, track: "poster" }, { ...to, track: "poster" }, "x", "y"),
  ).toBe(true);
  expect(matchesIdentitySelector({ ...selector, track: "poster" }, to, "x", "y")).toBe(false);
  for (const patch of [{ venue: "other" }, { kind: "camera-ready" }, { round: 2 }])
    expect(matchesIdentitySelector({ ...selector, ...patch }, to, "x", "y")).toBe(false);
});

it("requires exact time bounds only when the selector declares them", () => {
  expect(
    matchesIdentitySelector(selector, to, "2026-01-02T00:00:00Z", "2026-01-02T23:59:59Z"),
  ).toBe(true);
  const ranged = { ...selector, earliest_utc: "a", latest_utc: "b" };
  expect(matchesIdentitySelector(ranged, to, "a", "b")).toBe(true);
  expect(matchesIdentitySelector(ranged, to, "a", "z")).toBe(false);
  expect(matchesIdentitySelector(ranged, to, "z", "b")).toBe(false);
});

it("rejects wildcards and stray time ranges on the to endpoint", () => {
  const errors = validateIdentityMigrationManifest(
    manifest([{ from, to: { ...to, edition: "*" }, action: "rename", evidence_ref: "t://x" }]),
  );
  expect(errors).toContain("migrations[0].to: to edition cannot be a wildcard");
  const trackErrors = validateIdentityMigrationManifest(
    manifest([{ from, to: { ...to, track: "*" }, action: "rename", evidence_ref: "t://x" }]),
  );
  expect(trackErrors).toContain("migrations[0].to: to track cannot be a wildcard");
  const rangeErrors = validateIdentityMigrationManifest(
    manifest([
      { from, to: { ...to, earliest_utc: "2026-01-01" }, action: "rename", evidence_ref: "t://x" },
    ]),
  );
  expect(rangeErrors).toContain("migrations[0].to: to endpoint must not include a time range");
});

it("validates round and half-open from time ranges", () => {
  const roundErrors = validateIdentityMigrationManifest(
    manifest([{ from: { ...from, round: 0 }, to, action: "rename", evidence_ref: "t://x" }]),
  );
  expect(roundErrors).toContain("migrations[0].from: round must be a positive integer");
  const half = validateIdentityMigrationManifest(
    manifest([
      {
        from: { ...from, earliest_utc: "2026-01-01" },
        to,
        action: "rename",
        evidence_ref: "t://x",
      },
    ]),
  );
  expect(half).toContain("migrations[0].from: from time range must include latest_utc");
  const otherHalf = validateIdentityMigrationManifest(
    manifest([
      { from: { ...from, latest_utc: "2026-01-01" }, to, action: "rename", evidence_ref: "t://x" },
    ]),
  );
  expect(otherHalf).toContain("migrations[0].from: from time range must include earliest_utc");
  const inverted = validateIdentityMigrationManifest(
    manifest([
      {
        from: { ...from, earliest_utc: "2026-01-02", latest_utc: "2026-01-01" },
        to,
        action: "rename",
        evidence_ref: "t://x",
      },
    ]),
  );
  expect(inverted).toContain("migrations[0].from: earliest_utc is after latest_utc");
});

it("flags duplicate sources, split targets, and self-loops", () => {
  const duplicate = validateIdentityMigrationManifest(
    manifest([
      { from, to, action: "rename", evidence_ref: "t://a" },
      { from, to, action: "rename", evidence_ref: "t://b" },
    ]),
  );
  expect(duplicate).toContain(`duplicate migration source: ${identityKey(from)}\0\0`);
  const split = validateIdentityMigrationManifest(
    manifest([
      { from, to, action: "rename", evidence_ref: "t://a" },
      { from, to: { ...to, edition: "27" }, action: "rename", evidence_ref: "t://b" },
    ]),
  );
  expect(split).toContain(`multiple migration targets for ${identityKey(from)}\0\0`);
  const exact = { venue: "v", edition: "26", kind: "paper", round: 1, track: "" };
  const selfLoop = validateIdentityMigrationManifest(
    manifest([{ from: exact, to, action: "rename", evidence_ref: "t://x" }]),
  );
  expect(selfLoop).toContain(`migration self-loop: ${identityKey(to)}`);
});

it("requires duplicate-collapse when several sources share one target", () => {
  const other = { ...from, venue: "legacy2" };
  const strict = validateIdentityMigrationManifest(
    manifest([
      { from, to, action: "rename", evidence_ref: "t://a" },
      { from: other, to, action: "rename", evidence_ref: "t://b" },
    ]),
  );
  expect(strict).toContain(`multiple sources for ${identityKey(to)} require duplicate-collapse`);
  const relaxed = validateIdentityMigrationManifest(
    manifest([
      { from, to, action: "duplicate-collapse", evidence_ref: "t://a" },
      { from: other, to, action: "duplicate-collapse", evidence_ref: "t://b" },
    ]),
  );
  expect(relaxed).toEqual([]);
});

it("recognizes well-formed manifests only", () => {
  expect(isIdentityMigrationManifest(manifest())).toBe(true);
  expect(isIdentityMigrationManifest(undefined)).toBe(false);
  expect(isIdentityMigrationManifest({ ...manifest(), schema_version: 2 })).toBe(false);
  expect(isIdentityMigrationManifest([])).toBe(false);
});

const paperDeadline = {
  kind: "paper",
  round: 1,
  track: "",
  label: "Paper Deadline",
  at_utc: "2026-09-01T23:59:00.000Z",
};

function redirectData(deadlines: unknown[], estimated = false): Record<string, unknown> {
  return {
    legacy_key_redirects: { oldvenue: "newvenue" },
    conferences: [
      { key: "newvenue", editions: [{ id: "newvenue26", year: 2026, estimated, deadlines }] },
    ],
  };
}

it("throws when supplied reviewed migrations fail validation", () => {
  expect(() => identityMigrationManifestForData(redirectData([paperDeadline]))).not.toThrow();
  expect(() =>
    identityMigrationManifestForData(redirectData([paperDeadline]), [
      { from, to: { ...to, edition: "*" }, action: "rename", evidence_ref: "t://x" },
    ]),
  ).toThrow(/invalid reviewed identity migrations/);
});

it("splits same-source candidates by range and drops unresolved ties", () => {
  const split = identityMigrationManifestForData(
    redirectData([paperDeadline, { ...paperDeadline, at_utc: "2026-10-01T23:59:00.000Z" }]),
  );
  const ranges = split.migrations
    .map((migration) => `${migration.from.earliest_utc}~${migration.from.latest_utc}`)
    .sort();
  expect(ranges).toEqual([
    "2026-09-01T23:59:00.000Z~2026-09-01T23:59:00.000Z",
    "2026-10-01T23:59:00.000Z~2026-10-01T23:59:00.000Z",
  ]);
  const tied = identityMigrationManifestForData(
    redirectData([paperDeadline, { ...paperDeadline }]),
  );
  expect(tied.migrations).toEqual([]);
});

it("derives a date-only window range when no exact instant exists", () => {
  const manifest = identityMigrationManifestForData(
    redirectData([
      { ...paperDeadline, at_utc: undefined, local_date: "2026-09-01" },
      { ...paperDeadline, at_utc: undefined, local_date: "2026-10-01" },
    ]),
  );
  expect(manifest.migrations).toHaveLength(2);
  for (const from of manifest.migrations.map((migration) => migration.from))
    expect(Date.parse(String(from.earliest_utc))).toBeLessThan(Date.parse(String(from.latest_utc)));
});

it("skips estimated editions and blank edition ids", () => {
  expect(identityMigrationManifestForData(redirectData([paperDeadline], true)).migrations).toEqual(
    [],
  );
  const blank = {
    legacy_key_redirects: { oldvenue: "newvenue" },
    conferences: [
      { key: "newvenue", editions: [{ id: "  ", year: 2026, deadlines: [paperDeadline] }] },
    ],
  };
  expect(identityMigrationManifestForData(blank).migrations).toEqual([]);
});

it("collapses aliases that share one canonical venue and filters stray reviewed targets", () => {
  const shared = identityMigrationManifestForData({
    legacy_key_redirects: { oldvenue: "newvenue", oldervenue: "newvenue" },
    conferences: [
      { key: "newvenue", editions: [{ id: "newvenue26", deadlines: [paperDeadline] }] },
    ],
  });
  expect(shared.migrations.map((migration) => migration.action)).toEqual([
    "duplicate-collapse",
    "duplicate-collapse",
  ]);
  const reviewedTo: DeadlineIdentity = {
    venue: "newvenue",
    edition: "newvenue26",
    kind: "paper",
    round: 1,
    track: "",
  };
  const filtered = identityMigrationManifestForData(redirectData([paperDeadline]), [
    { from, to: reviewedTo, action: "rename" as const, evidence_ref: "t://known" },
    {
      from: { ...from, venue: "legacy2" },
      to: { ...reviewedTo, venue: "ghost" },
      action: "rename" as const,
      evidence_ref: "t://ghost",
    },
  ]);
  expect(filtered.migrations.map((migration) => migration.evidence_ref)).toEqual([
    "data://legacy-key-redirect/oldvenue->newvenue",
    "t://known",
  ]);
});
