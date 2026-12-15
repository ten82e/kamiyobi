/**
 * Identity-shape helpers in src/model.ts: evidenceClassOf, venueIdentityOf,
 * editionIdentityOf, callIdentityOf and promotionRefOf — none of which had
 * direct unit tests.
 */

import { describe, expect, it } from "vitest";
import {
  callIdentityOf,
  editionIdentityOf,
  evidenceClassOf,
  promotionRefOf,
  venueIdentityOf,
} from "../src/model.ts";

describe("evidenceClassOf", () => {
  it("reads the camel and snake keys and trims them", () => {
    expect(evidenceClassOf({ sourceClass: " official " })).toBe("official");
    expect(evidenceClassOf({ source_class: "community" })).toBe("community");
  });

  it("prefers sourceClass over source_class and falls back to empty", () => {
    expect(evidenceClassOf({ sourceClass: "official", source_class: "community" })).toBe(
      "official",
    );
    expect(evidenceClassOf({})).toBe("");
    expect(evidenceClassOf(null)).toBe("");
    expect(evidenceClassOf(undefined)).toBe("");
  });
});

describe("venueIdentityOf", () => {
  it("keeps only the populated fields in snake_case input", () => {
    expect(venueIdentityOf({ venue_id: " icde " })).toEqual({ venueId: "icde" });
    expect(venueIdentityOf({ dblp_key: "conf/icde" })).toEqual({ dblpKey: "conf/icde" });
  });

  it("deduplicates, trims and sorts aliases and official domains", () => {
    const identity = venueIdentityOf({
      aliases: [" ICDE ", "icde", "ICDE 2027", "icde"],
      official_domains: ["www.icde.org", "", "icde.org"],
    });
    expect(identity).toEqual({
      aliases: ["ICDE", "ICDE 2027", "icde"],
      officialDomains: ["icde.org", "www.icde.org"],
    });
  });

  it("drops blank source ids and sorts the remaining keys", () => {
    const identity = venueIdentityOf({
      source_ids: { ccfddl: " conf/icde ", " ": "x", dblp: "conf/icde" },
    });
    expect(identity).toEqual({ sourceIds: { ccfddl: "conf/icde", dblp: "conf/icde" } });
  });

  it("validates provider identities and sorts them", () => {
    const identity = venueIdentityOf({
      provider_identities: [
        { provider: "openreview", provider_key: " ICDE/2027 ", strength: "explicit" },
        { provider: "not-a-provider", providerKey: "x", strength: "weak" },
        { provider: "acm", providerKey: "1234", strength: "nope" },
      ],
    });
    expect(identity).toEqual({
      providerIdentities: [
        { provider: "openreview", providerKey: "ICDE/2027", strength: "explicit" },
      ],
    });
  });

  it("returns undefined for empty shapes and non-objects", () => {
    expect(venueIdentityOf({})).toBeUndefined();
    expect(venueIdentityOf([])).toBeUndefined();
    expect(venueIdentityOf(null)).toBeUndefined();
    expect(venueIdentityOf("icde")).toBeUndefined();
  });
});

describe("editionIdentityOf", () => {
  it("keeps only the populated fields in snake_case input", () => {
    expect(editionIdentityOf({ edition_id: " icde-2027 " })).toEqual({
      editionId: "icde-2027",
    });
    expect(editionIdentityOf({ official_urls: ["https://icde.org/2027", ""] })).toEqual({
      officialUrls: ["https://icde.org/2027"],
    });
  });

  it("drops blank source ids and sorts the remaining keys", () => {
    const identity = editionIdentityOf({
      source_ids: { dblp: " conf/icde/2027 ", " ": "x", ccfddl: "icde-2027" },
    });
    expect(identity).toEqual({
      sourceIds: { ccfddl: "icde-2027", dblp: "conf/icde/2027" },
    });
  });

  it("returns undefined for empty shapes and non-objects", () => {
    expect(editionIdentityOf({})).toBeUndefined();
    expect(editionIdentityOf(null)).toBeUndefined();
    expect(editionIdentityOf(42)).toBeUndefined();
  });
});

describe("callIdentityOf", () => {
  it("requires seriesId, editionId and callId together", () => {
    expect(callIdentityOf({ series_id: "icde", edition_id: "2027", call_id: "cfp" })).toEqual({
      seriesId: "icde",
      editionId: "2027",
      callId: "cfp",
      parentEventId: null,
    });
    expect(callIdentityOf({ seriesId: "icde", editionId: "2027" })).toBeUndefined();
    expect(callIdentityOf({ seriesId: "icde", callId: "cfp" })).toBeUndefined();
  });

  it("treats missing or null parents as null and rejects blank parents", () => {
    expect(
      callIdentityOf({ seriesId: "icde", editionId: "2027", callId: "cfp", parent_event_id: null }),
    ).toEqual({ seriesId: "icde", editionId: "2027", callId: "cfp", parentEventId: null });
    expect(
      callIdentityOf({
        seriesId: "icde",
        editionId: "2027",
        callId: "cfp",
        parent_event_id: " ed-1 ",
      }),
    ).toEqual({ seriesId: "icde", editionId: "2027", callId: "cfp", parentEventId: "ed-1" });
    expect(
      callIdentityOf({ seriesId: "icde", editionId: "2027", callId: "cfp", parent_event_id: "  " }),
    ).toBeUndefined();
  });

  it("rejects arrays and non-objects", () => {
    expect(callIdentityOf([])).toBeUndefined();
    expect(callIdentityOf(null)).toBeUndefined();
    expect(callIdentityOf("icde")).toBeUndefined();
  });
});

describe("promotionRefOf", () => {
  it("trims batch and accepts the snake resolution key", () => {
    expect(promotionRefOf({ batch: " 2027-01 ", resolution_id: " res-9 " })).toEqual({
      batch: "2027-01",
      resolution: "res-9",
    });
  });

  it("requires both fields and rejects arrays and non-objects", () => {
    expect(promotionRefOf({ batch: "2027-01" })).toBeUndefined();
    expect(promotionRefOf({ resolution: "res-9" })).toBeUndefined();
    expect(promotionRefOf([])).toBeUndefined();
    expect(promotionRefOf(null)).toBeUndefined();
  });
});
