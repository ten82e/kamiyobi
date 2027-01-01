import { describe, expect, it } from "vitest";
import {
  COUNTRY_ALIASES,
  canonicalCountry,
  countryFromPlace,
  VISA_FREE,
  VISA_REQUIRED,
  VISA_SOURCE,
  visaVerdict,
} from "../src/visa-free.ts";

describe("外務省の査証免除リスト", () => {
  it("74 の国・地域を載せる", () => {
    expect(VISA_FREE).toHaveLength(74);
    expect(new Set(VISA_FREE).size).toBe(74);
  });

  it("出どころを明記する", () => {
    expect(VISA_SOURCE.publisher).toBe("外務省");
    expect(VISA_SOURCE.as_of).toBe("2025-09-01");
    expect(VISA_SOURCE.url).toContain("mofa.go.jp");
  });

  it("自国 Japan は免除一覧に載らない（国内なので）", () => {
    expect(VISA_FREE).not.toContain("Japan");
  });
});

describe("canonicalCountry", () => {
  it("表記ゆれを 1 つの正典名へ寄せる", () => {
    expect(canonicalCountry("USA")).toBe("USA");
    expect(canonicalCountry("United States")).toBe("USA");
    expect(canonicalCountry("united state")).toBe("USA");
    expect(canonicalCountry("Republic of Korea")).toBe("South Korea");
    expect(canonicalCountry("Türkiye")).toBe("Turkey");
  });

  it("括弧・オンライン・州名を落とす", () => {
    expect(canonicalCountry("Germany (hybrid)")).toBe("Germany");
    expect(canonicalCountry("Spain / Online")).toBe("Spain");
    expect(canonicalCountry("China and Online")).toBe("China");
    expect(canonicalCountry("California")).toBe("USA");
  });

  it("末尾の hybrid・online・virtual・only は大小無視で落ちる", () => {
    expect(canonicalCountry("Italy HYBRID")).toBe("Italy");
    expect(canonicalCountry("France Virtual")).toBe("France");
    expect(canonicalCountry("Monaco only")).toBe("Monaco");
    expect(canonicalCountry("UK Online")).toBe("UK");
  });

  it("canonicalCountry も全角コンマを区切りとして扱う（countryFromPlace と揃える）", () => {
    expect(canonicalCountry("Taiwan， China")).toBe("Taiwan");
  });

  it("空文字は null（undefined と同じ扱い）", () => {
    expect(canonicalCountry("")).toBeNull();
  });

  it("都道府県・主要市名から国内と判定する", () => {
    expect(canonicalCountry("札幌市教育文化会館（北海道）")).toBe("Japan");
    expect(canonicalCountry("東京（ハイブリッド）")).toBe("Japan");
    expect(canonicalCountry("北九州市（FIT2026）")).toBe("Japan");
  });

  it("渡航先ではない語は null", () => {
    expect(canonicalCountry("Virtual")).toBeNull();
    expect(canonicalCountry("Online")).toBeNull();
    expect(canonicalCountry("TBD")).toBeNull();
    expect(canonicalCountry("未定")).toBeNull();
    expect(canonicalCountry(undefined)).toBeNull();
  });

  it("判定できない日本語の会場名は null（推測しない）", () => {
    expect(canonicalCountry("能登方面の予定（ハイブリッド）")).toBeNull();
  });
});

describe("countryFromPlace", () => {
  it("末尾の区切りの国名を取り出す", () => {
    expect(countryFromPlace("Boston, USA")).toBe("USA");
    expect(countryFromPlace("ソウル, South Korea")).toBe("South Korea");
    expect(countryFromPlace("USA")).toBe("USA");
  });

  it("全角コンマも区切りとして扱う（canonicalCountry と揃える）", () => {
    expect(countryFromPlace("Boston，USA")).toBe("USA");
  });

  it("国名に文章の句点が貼り付いた上流入力もその国と数える", () => {
    // 実測 2026-12-20: この 4 とおりの会場名が「判定できず」へ落ち、
    // c-page のビザ札と guide.html のビザ三区分から素通りしていた。
    expect(countryFromPlace("Las Vegas, USA.")).toBe("USA");
    expect(countryFromPlace("Rotterdam, The Netherlands.")).toBe("Netherlands");
    expect(countryFromPlace("Vienna, Austria.")).toBe("Austria");
    expect(countryFromPlace("Jeju Island, South Korea.")).toBe("South Korea");
    // 略称自身の終点は従来どおり同一視（`U.S.A.` と `USA` は同じ国）。
    expect(countryFromPlace("Los Angeles, U.S.A.")).toBe("USA");
  });

  it("構成国・正式名称・濁点や語中の句点を交えた上流入力も同じ国に寄せる", () => {
    // 実測 2026-12-24: 上の 7 とおりの会場名（計 11 会期）が「判定できず」に落ち、
    // c-page の 🛂 札と guide.html のビザ三区分から素通りしていた。
    expect(countryFromPlace("Glasgow, Scotland")).toBe("UK");
    expect(countryFromPlace("Egham, England")).toBe("UK");
    expect(countryFromPlace("Canterbury, Great Britain(online)")).toBe("UK");
    expect(countryFromPlace("Hangzhou, Zhejiang, P.R. China")).toBe("China");
    expect(countryFromPlace("Salt Lake City, U.S.A")).toBe("USA");
    expect(countryFromPlace("Mérida, México / Online")).toBe("Mexico");
    expect(countryFromPlace("Istanbul, Turkiye")).toBe("Turkey");
    // 免除の可否は構成国でも英国として出す（UK は免除一覧に載る。中国は載らない）。
    expect(visaVerdict("Scotland")).toEqual({ country: "UK", free: true, stay: "90 日" });
    expect(visaVerdict("P.R. China")).toEqual({ country: "China", free: false, stay: null });
  });

  it("国名の ISO Alpha-2 表記も同じ国に寄せる", () => {
    // 実測 2027-01-01 固定時計ビルド: date 2023 の `Antwerp, BE` 1 会期だけが
    // 🛂 札の無い側に落ち、同じ街の concur 2023 `Antwerp, Belgium` は免除へ寄っていた。
    expect(countryFromPlace("Antwerp, BE")).toBe("Belgium");
    expect(visaVerdict(countryFromPlace("Antwerp, BE") ?? undefined)).toEqual({
      country: "Belgium",
      free: true,
      stay: "90 日",
    });
  });

  it("別名を濁点・句点抜きに畳んだとき、同じ綴りが別の国へ寄らない", () => {
    // 畳んだ先が同じ別名は最初の 1 件だけを拾うので、別の国に寄せる綴りが混ざった時点で
    // 落ちるようにする（`turkey` と `türkiye` のように同じ国同士だけを重ねる）。
    const folded = new Map<string, string>();
    for (const [alias, country] of Object.entries(COUNTRY_ALIASES)) {
      const key = alias
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[.\u3002\uff0e]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      expect(folded.get(key) ?? country).toBe(country);
      if (!folded.has(key)) folded.set(key, country);
    }
  });

  it("句点だけを落としても国に寄らない綴りは null のまま（推測しない）", () => {
    expect(countryFromPlace("Somehow.")).toBeNull();
    expect(countryFromPlace("Undecided.")).toBeNull();
  });

  it("主権名の接尾 `X, China` が会場の地の入境制度を覆さない", () => {
    // 実測 2026-12-23: 固定時計ビルドの c-page 45 頁が Hong Kong・Macau・Taiwan の
    // 会期を 🛂 要ビザと掲げ、guide.html のビザ三区分も要ビザ側に数えていた
    // （iccv 2027 `Hong Kong, China`・bigdata 2025 `Macau SAR, China`・
    // icme 2022 `Taipei, Taiwan, China`・apbc 2026 `Hsinchu, Taiwan， China`）。
    expect(countryFromPlace("Hong Kong, China")).toBe("Hong Kong");
    expect(countryFromPlace("Hong Kong SAR, China")).toBe("Hong Kong");
    expect(countryFromPlace("Macau SAR, China / Online")).toBe("Macau");
    expect(countryFromPlace("Macau, China and Online")).toBe("Macau");
    expect(countryFromPlace("Taipei, Taiwan, China")).toBe("Taiwan");
    expect(countryFromPlace("Hsinchu, Taiwan， China")).toBe("Taiwan");
    // 市名だけの行も同じ（`mexico city` と同じ前例で别名に台北を置く）。
    expect(countryFromPlace("Taipei, China")).toBe("Taiwan");
    expect(countryFromPlace("Taipei")).toBe("Taiwan");
    // 本土だけの会場は今までどおり China（要ビザ側）へ広げない。
    expect(countryFromPlace("Changsha, China")).toBe("China");
    expect(countryFromPlace("Shanghai, China")).toBe("China");
  });

  it("特別行政区の公式綴り `Macao` も Macau に寄せる", () => {
    // 実測 2026-12-24: 固定時計ビルドで `Macao` 綴りの 8 会期が本土名に負けて
    // 🛂 要ビザ（globecom 2026 `Macao, China`・issre 2027 `Taipa, Macao SAR, China`・
    // apsec 2025 `Macao SAR, China`）。`Macau` 綴りの 6 会期だけ免除に寄っていた。
    expect(countryFromPlace("Macao, China")).toBe("Macau");
    expect(countryFromPlace("Macao SAR, China")).toBe("Macau");
    expect(countryFromPlace("Taipa, Macao SAR, China")).toBe("Macau");
    // 句点付きの正式表記（Macao S.A.R.）も同じ引き口
    expect(countryFromPlace("Macao S.A.R., China")).toBe("Macau");
    expect(visaVerdict(countryFromPlace("Macao, China") ?? undefined)?.free).toBe(true);
  });

  it("国を書かず州・特別区だけ書いた会場名もその国に寄せる", () => {
    // 実測 2026-12-27: 固定時計ビルドの 17 会期（17 の会場名）が国を添えず市と州だけで
    // 書かれていて、🛂 札その物が落ち、guide.html の「会場名から国を判定できず 440 件」に
    // 混ぜられていた（aaai 2025 `Philadelphia, Pennsylvania`・icml 2022
    // `Baltimore, Maryland USA`・iiswc 2024 `Vancouver BC Canada`・
    // wowmom 2024 `Perth, Western Australia`・emnlp 2022 `Abu Dhabi (Hybrid)`）。
    expect(countryFromPlace("Philadelphia, Pennsylvania")).toBe("USA");
    expect(countryFromPlace("Nashville, Tennessee")).toBe("USA");
    expect(countryFromPlace("Honolulu, Hawaii")).toBe("USA");
    expect(countryFromPlace("Albuquerque, New Mexico")).toBe("USA");
    expect(countryFromPlace("Portland, Oregon")).toBe("USA");
    expect(countryFromPlace("Indianapolis, Indiana")).toBe("USA");
    expect(countryFromPlace("New Orleans, Louisiana (Hybrid)")).toBe("USA");
    expect(countryFromPlace("Washington, DC and Online")).toBe("USA");
    // 州の後ろに国を添える形（国をそのまま使う）。
    expect(countryFromPlace("Baltimore, Maryland USA")).toBe("USA");
    expect(countryFromPlace("Orlando, Florida USA")).toBe("USA");
    expect(countryFromPlace("St. Petersburg, Florida USA")).toBe("USA");
    expect(countryFromPlace("San Francisco, California USA")).toBe("USA");
    expect(countryFromPlace("Greenville, South Carolina USA")).toBe("USA");
    expect(countryFromPlace("Bedford, PA USA")).toBe("USA");
    expect(countryFromPlace("Vancouver BC Canada")).toBe("Canada");
    // 州・準州名だけの行も同じ国（Perth はオーストラリア側だけ立て替える）。
    expect(countryFromPlace("Perth, Western Australia")).toBe("Australia");
    expect(countryFromPlace("Abu Dhabi (Hybrid)")).toBe("UAE");
    // 免除の札として出る（USA・Australia・UAE は外務省の免除一覧に載る）。
    expect(visaVerdict(countryFromPlace("Baltimore, Maryland USA") ?? undefined)).toEqual({
      country: "USA",
      free: true,
      stay: "90 日",
    });
  });

  it("免除一覧に載らず渡航側も要ビザな国は国名を立て替える", () => {
    // 実測 2026-12-27 固定時計ビルド: mathai 2025/2026 `Sochi, Russia`・
    // mobilehci 2025 `Sharm El-Sheikh, Egypt` の 3 会期が 🛂 札の無い側に落ちていた。
    expect(countryFromPlace("Sochi, Russia")).toBe("Russia");
    expect(countryFromPlace("Sharm El-Sheikh, Egypt")).toBe("Egypt");
    expect(visaVerdict(countryFromPlace("Sochi, Russia") ?? undefined)).toEqual({
      country: "Russia",
      free: false,
      stay: null,
    });
    // コロンビア・フィジー・ルワンダ等は免除一覧（入境側）に載らないが日本の旅券では
    // 不要で、一覧だけを見て要ビザに寄せると実態と逆の札が出る。どちらにも寄せない
    // （`Georgia` と同じ型の押し付け回避。icsme 2023 `Bogota, Colombia` 等）。
    expect(COUNTRY_ALIASES.colombia).toBeUndefined();
    expect(COUNTRY_ALIASES.fiji).toBeUndefined();
    expect(COUNTRY_ALIASES.rwanda).toBeUndefined();
    expect(countryFromPlace("Bogota, Colombia")).toBeNull();
    expect(countryFromPlace("Nadi, Fiji (Hybrid)")).toBeNull();
  });

  it("国と州で二重に読める綴りは判定できずのまま（推測しない）", () => {
    // `Georgia` はグルジア（国）とジョージア州（USA）の両義。州に寄せる側の誤りは
    // 要ビザ → 免除の裏返しになるので、どちらにも寄せない（rv 2022 `Tbilisi, Georgia`）。
    // `Victoria` も同じ理由で入れていない（カナダ・セイシェル等の都市名）。
    expect(COUNTRY_ALIASES.georgia).toBeUndefined();
    expect(COUNTRY_ALIASES.victoria).toBeUndefined();
    expect(countryFromPlace("Tbilisi, Georgia")).toBeNull();
    // 末尾が説明文の会場名も語尾巴から国を推測しない。
    expect(countryFromPlace("Sydney, Australia, co-located with SIGCOMM'24")).toBeNull();
    expect(countryFromPlace("Online / Co-located")).toBeNull();
  });

  it("空・未定義は null", () => {
    expect(countryFromPlace(undefined)).toBeNull();
    expect(countryFromPlace("")).toBeNull();
  });
});

describe("visaVerdict", () => {
  it("免除国は在留期間を添える", () => {
    expect(visaVerdict("USA")).toEqual({
      country: "USA",
      free: true,
      stay: "90 日",
    });
    expect(visaVerdict("Thailand")).toEqual({
      country: "Thailand",
      free: true,
      stay: "15 日",
    });
    expect(visaVerdict("Indonesia")).toEqual({
      country: "Indonesia",
      free: true,
      stay: "15 日",
    });
    expect(visaVerdict("Brunei")).toEqual({
      country: "Brunei",
      free: true,
      stay: "30 日",
    });
    expect(visaVerdict("Qatar")).toEqual({
      country: "Qatar",
      free: true,
      stay: "30 日",
    });
  });

  it("免除に無い国は要ビザ", () => {
    expect(visaVerdict("China")).toEqual({
      country: "China",
      free: false,
      stay: null,
    });
    expect(visaVerdict("Vietnam / Online")).toEqual({
      country: "Vietnam",
      free: false,
      stay: null,
    });
  });

  it("国内はビザ不要（在留期間の話ではない）", () => {
    expect(visaVerdict("Japan")).toEqual({
      country: "Japan",
      free: true,
      stay: null,
    });
  });

  it("判定できない綴りは null", () => {
    expect(visaVerdict("TBD")).toBeNull();
  });
});

describe("COUNTRY_ALIASES", () => {
  it("正典名は免除・要ビザ・自国のいずれかに載る", () => {
    for (const canonical of Object.values(COUNTRY_ALIASES)) {
      const known =
        VISA_FREE.includes(canonical) || VISA_REQUIRED.includes(canonical) || canonical === "Japan";
      expect(known).toBe(true);
    }
  });

  it("免除と要ビザは重なっていない", () => {
    for (const country of VISA_REQUIRED) expect(VISA_FREE.includes(country)).toBe(false);
  });
});
