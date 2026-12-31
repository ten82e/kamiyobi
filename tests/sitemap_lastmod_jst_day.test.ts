import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { jstCalendarDay, toSitemapXml } from "../src/build.ts";
import { site } from "./built_golden_shared.ts";
import { publicClockGuard } from "./helpers.ts";

/* public/ は検証用の固定時計（2026-08-09T00:00:00Z）で建てる。 */
publicClockGuard();

/* 公開物の「今日」は JST の暦日なのに、`sitemap.xml` の `lastmod` だけ UTC で刻んでいた。
 * 毎日の締切データ更新は 05:17 JST（前日 20:17Z）に走るのと、大晦日→元日のように
 * UTC と JST で年がずれる時刻にビルドすると、索引だけが一日（または一年）古い日を
 * 申告する。実測 2026-12-31（固定時計 `--now 2026-12-31T20:30:00Z` のビルド）:
 * 頁の末尾は「JST では 2027-01-01(金) 05:30」→ `sitemap.xml` は `<lastmod>2026-12-31`。 */
describe("sitemap.xml の lastmod は頁と同じ JST の暦日", () => {
  it("ビルド時計が JST で日付を跨ぐ瞬間は、UTC の暦日ではなく JST の暦日を出す", () => {
    const boundary = new Date("2026-12-31T20:30:00Z"); // JST では 2027-01-01 05:30
    expect(boundary.toISOString().slice(0, 10)).toBe("2026-12-31");
    expect(jstCalendarDay(boundary)).toBe("2027-01-01");
    /* JST の 09:00 を過ぎれば UTC と同じ暦日 – 平常時のビルドは動かさない */
    expect(jstCalendarDay(new Date("2026-08-09T00:00:00Z"))).toBe("2026-08-09");
    /* JST の 00:00（UTC 15:00）を跨いだ瞬間だけ、UTC は前日のまま JST は当日になる */
    expect(jstCalendarDay(new Date("2026-08-08T14:59:00Z"))).toBe("2026-08-08");
    expect(jstCalendarDay(new Date("2026-08-08T15:00:00Z"))).toBe("2026-08-09");
  });

  it("毎日の更新時刻（05:17 JST = 前日 20:17Z）に作っても lastmod は更新当日", () => {
    const xml = toSitemapXml(
      "https://example.test/kamiyobi",
      jstCalendarDay(new Date("2026-12-30T20:17:00Z")),
      ["osdi", "sosp"],
    );
    const mods = [...xml.matchAll(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/g)].map((m) => m[1]);
    const locs = [...xml.matchAll(/<loc>/g)].length;
    expect(mods.length).toBe(locs); // 並ぶ口すべてに付く（4 + c-page + 3）
    expect(locs).toBe(9);
    expect(new Set(mods)).toEqual(new Set(["2026-12-31"]));
  });

  it("書き上がった sitemap.xml の lastmod は catalog の生成時刻の JST 暦日と揃う", () => {
    const xml = readFileSync(join(site, "sitemap.xml"), "utf8");
    const generatedAt = String(
      JSON.parse(readFileSync(join(site, "catalog.json"), "utf8")).generated_at,
    );
    const expected = jstCalendarDay(new Date(generatedAt));
    const mods = [...xml.matchAll(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/g)].map((m) => m[1]);
    expect(mods.length).toBeGreaterThan(100);
    const stale = mods.filter((d) => d !== expected);
    expect(stale, `lastmod が生成時刻の JST 暦日 ${expected} と違う: ${stale.slice(0, 3)}`).toEqual(
      [],
    );
  });
});
