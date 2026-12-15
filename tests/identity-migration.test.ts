import { expect, it } from "vitest";
import {
  type DeadlineIdentity,
  type DeadlineIdentitySelector,
  identityKey,
  isIdentityMigrationManifest,
  matchesIdentitySelector,
} from "../src/identity-migration.ts";

const identity: DeadlineIdentity = {
  venue: "sigconf",
  edition: "2026",
  kind: "paper",
  round: 1,
  track: "main",
};

function selector(overrides: Partial<DeadlineIdentitySelector> = {}): DeadlineIdentitySelector {
  return { ...identity, ...overrides };
}

it("joins the five identity fields with a pipe separator", () => {
  expect(identityKey(identity)).toBe("sigconf|2026|paper|1|main");
  expect(identityKey({ ...identity, round: 2, track: "workshop" })).toBe(
    "sigconf|2026|paper|2|workshop",
  );
});

it("matches a fully specified selector only on exact fields", () => {
  expect(matchesIdentitySelector(selector(), identity, "a", "b")).toBe(true);
  for (const patch of [
    { venue: "other" },
    { edition: "2025" },
    { kind: "poster" },
    { round: 2 },
    { track: "late" },
  ] as const)
    expect(matchesIdentitySelector(selector(patch), identity, "a", "b")).toBe(false);
});

it("treats a wildcard edition or track as matching any value", () => {
  expect(matchesIdentitySelector(selector({ edition: "*" }), identity, "a", "b")).toBe(true);
  expect(matchesIdentitySelector(selector({ track: "*" }), identity, "a", "b")).toBe(true);
  expect(matchesIdentitySelector(selector({ edition: "*", track: "*" }), identity, "a", "b")).toBe(
    true,
  );
});

it("requires an exact range only when the selector declares one", () => {
  expect(matchesIdentitySelector(selector(), identity, "x", "y")).toBe(true);
  const ranged = selector({
    earliest_utc: "2026-01-01T00:00:00Z",
    latest_utc: "2026-01-02T00:00:00Z",
  });
  expect(
    matchesIdentitySelector(ranged, identity, "2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z"),
  ).toBe(true);
  expect(
    matchesIdentitySelector(ranged, identity, "2026-01-01T00:00:00Z", "2026-01-03T00:00:00Z"),
  ).toBe(false);
  expect(
    matchesIdentitySelector(ranged, identity, "2026-01-02T00:00:00Z", "2026-01-02T00:00:00Z"),
  ).toBe(false);
});

it("accepts a well-formed manifest and rejects malformed ones", () => {
  const migration = {
    from: selector({ edition: "2025" }),
    to: identity,
    action: "rename",
    evidence_ref: "data/overrides.yaml#sigconf",
  };
  const manifest = {
    schema_version: 1,
    from_identity_revision: "legacy",
    to_identity_revision: "identity-v1",
    migrations: [migration],
  };
  expect(isIdentityMigrationManifest(manifest)).toBe(true);
  expect(isIdentityMigrationManifest(undefined)).toBe(false);
  expect(isIdentityMigrationManifest(null)).toBe(false);
  expect(isIdentityMigrationManifest([])).toBe(false);
  expect(isIdentityMigrationManifest({ ...manifest, schema_version: 2 })).toBe(false);
  expect(isIdentityMigrationManifest({ ...manifest, migrations: "none" })).toBe(false);
});
