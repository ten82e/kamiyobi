/**
 * 日本の旅券で「ビザなしで行ける国」の判定。
 *
 * 出どころは外務省「査証免除国・地域（短期滞在）」令和7年9月1日
 * https://www.mofa.go.jp/mofaj/toko/visa/tanki/novisa.html
 * （74 の国・地域。上陸許可の在留期間はインドネシア・タイが 15 日、
 *   ブルネイ・カタールが 30 日、その他は 90 日）。
 *
 * この表が持つのは「ビザ免除かどうか」だけ。入国審査の可否、ESTA の要否、
 * 滞在日数の厳密な判定は持たない（それは外務省と大使館の持ち場）。
 */

/** 外務省の一覧の見出し（頁と日付）。 */
export const VISA_SOURCE = {
  title: "査証免除国・地域（短期滞在）",
  publisher: "外務省",
  as_of: "2025-09-01",
  url: "https://www.mofa.go.jp/mofaj/toko/visa/tanki/novisa.html",
} as const;

/**
 * `place` の末尾に出る国名の表記ゆれを、1 つの正典へ寄せる。
 * 例: `USA` / `United States` / `United State` は同じ `USA`。
 */
export const COUNTRY_ALIASES: Record<string, string> = {
  usa: "USA",
  "u.s.a.": "USA",
  us: "USA",
  "united states": "USA",
  "united state": "USA",
  "united states of america": "USA",
  canada: "Canada",
  mexico: "Mexico",
  "mexico city": "Mexico",
  italy: "Italy",
  uk: "UK",
  "united kingdom": "UK",
  /* 連合王国を構成国で書いた上流入力。入境の可否を出すのは英国なので、構成国の
   * 4 名称と Great Britain はすべて UK に寄せる（実測 2026-12-24: `Glasgow, Scotland`・
   * `Egham, England`・`Canterbury, Great Britain(online)` の 6 会期が「判定できず」に
   * 落ち、🛂 札が出ていなかった）。 */
  england: "UK",
  scotland: "UK",
  wales: "UK",
  "northern ireland": "UK",
  "great britain": "UK",
  germany: "Germany",
  spain: "Spain",
  france: "France",
  portugal: "Portugal",
  netherlands: "Netherlands",
  "the netherlands": "Netherlands",
  greece: "Greece",
  belgium: "Belgium",
  /* 国名を ISO Alpha-2 で書いた上流入力。`BE` は会場名の末尾に立ち、ほかに同じ
   * 意味で末尾へ来る国名略号は無い（実測 2027-01-01 固定時計ビルド: date 2023 の
   * `Antwerp, BE` 1 会期だけが 🛂 札の無い側に落ち、同じ街の `Antwerp, Belgium` は
   * 免除へ寄っていた）。 */
  be: "Belgium",
  ireland: "Ireland",
  sweden: "Sweden",
  hungary: "Hungary",
  denmark: "Denmark",
  czechia: "Czechia",
  "czech republic": "Czechia",
  poland: "Poland",
  romania: "Romania",
  austria: "Austria",
  cyprus: "Cyprus",
  iceland: "Iceland",
  switzerland: "Switzerland",
  estonia: "Estonia",
  bulgaria: "Bulgaria",
  finland: "Finland",
  luxembourg: "Luxembourg",
  malta: "Malta",
  serbia: "Serbia",
  croatia: "Croatia",
  norway: "Norway",
  lithuania: "Lithuania",
  slovakia: "Slovakia",
  slovenia: "Slovenia",
  latvia: "Latvia",
  andorra: "Andorra",
  "san marino": "San Marino",
  monaco: "Monaco",
  montenegro: "Montenegro",
  "north macedonia": "North Macedonia",
  liechtenstein: "Liechtenstein",
  singapore: "Singapore",
  "south korea": "South Korea",
  korea: "South Korea",
  "republic of korea": "South Korea",
  taiwan: "Taiwan",
  "taiwan, china": "Taiwan",
  /* 台北に渡って台湾側の入境制度を受けるのは確かなので、市名だけでも台湾に寄せる
     （`mexico city` と同じ扱い。実測 2026-12-23: `Taipei, China`・`Taipei` が
     それぞれ要ビザ・判定できずになっていた）。 */
  taipei: "Taiwan",
  "hong kong": "Hong Kong",
  "hong kong sar": "Hong Kong",
  macau: "Macau",
  "macau sar": "Macau",
  /* 特別行政区側の公式綴り（`Macao S.A.R.`）を使う上流入力がある。本土名に負けて
     要ビザに落ちる（実測 2026-12-24: 固定時計ビルドで `Macao, China`・`Macao SAR, China`
     の 8 会期が 🛂 要ビザ、guide.html の三区分も要ビザ側に数えていた。`Macao S.A.R.` は
     `foldCountryKey` が句点を落とすので `macao sar` に寄る）。 */
  macao: "Macau",
  "macao sar": "Macau",
  malaysia: "Malaysia",
  thailand: "Thailand",
  indonesia: "Indonesia",
  brunei: "Brunei",
  australia: "Australia",
  "new zealand": "New Zealand",
  brazil: "Brazil",
  argentina: "Argentina",
  uruguay: "Uruguay",
  "el salvador": "El Salvador",
  guatemala: "Guatemala",
  "costa rica": "Costa Rica",
  suriname: "Suriname",
  chile: "Chile",
  "dominican republic": "Dominican Republic",
  panama: "Panama",
  bahamas: "Bahamas",
  paraguay: "Paraguay",
  barbados: "Barbados",
  peru: "Peru",
  honduras: "Honduras",
  uae: "UAE",
  "united arab emirates": "UAE",
  israel: "Israel",
  qatar: "Qatar",
  turkey: "Turkey",
  türkiye: "Turkey",
  tunisia: "Tunisia",
  mauritius: "Mauritius",
  lesotho: "Lesotho",
  japan: "Japan",
  /* 要ビザ（外務省の免除一覧に無い） */
  china: "China",
  /* 公式の正式名称で書いた上流入力（実測 2026-12-24: `Hangzhou, Zhejiang, P.R. China` の
   * 2 会期が「判定できず」に落ち、🛂 札が出ていなかった）。 */
  "p.r. china": "China",
  vietnam: "Vietnam",
  india: "India",
  "south africa": "South Africa",
  morocco: "Morocco",
  ghana: "Ghana",
  nigeria: "Nigeria",
  cambodia: "Cambodia",
  cameroon: "Cameroon",
  ecuador: "Ecuador",
  armenia: "Armenia",
  /* 外務省の免除一覧に無い国で、日本の旅券での渡航側も実際に要ビザな物だけ立て替える
   * （実測 2026-12-27 固定時計ビルド: `Sochi, Russia` の 2 会期と
   *  `Sharm El-Sheikh, Egypt` の 1 会期が 🛂 札の無い側に落ちていた）。
   * コロンビア・フィジー・ルワンダ・グレナダ・セントクリストファー・ネイビスは
   * 同じ一覧に載らないが日本の旅券では不要（免除一覧は入境側なので実態とずれる）。
   * どちらにも寄せず「判定できず」のまま置く（`Georgia` と同じ型の押し付け回避）。 */
  russia: "Russia",
  egypt: "Egypt",
  /* 米国の州・特別区は USA に寄せる。上流は `Baltimore, Maryland USA` のように国を添えず
   * 州だけ、あるいは市と州だけで書く会期があり、州名を引けなければ 🛂 札その物が落ちていた
   * （実測 2026-12-27 固定時計ビルド: `Philadelphia, Pennsylvania`・`Nashville, Tennessee`・
   *  `Honolulu, Hawaii`・`Portland, Oregon`・`Albuquerque, New Mexico`・`Indianapolis, Indiana`
   *  の 6 会期が「判定できず」に落ち、guide.html の 440 件に混ぜられていた）。
   * `Georgia` は国（グルジア）と州が同じ綴りなので入れない – 州と読んだ側が誤りで、
   * 「判定できず」のままが正しい（`Tbilisi, Georgia` が実例）。 */
  ca: "USA",
  alabama: "USA",
  alaska: "USA",
  arizona: "USA",
  arkansas: "USA",
  california: "USA",
  colorado: "USA",
  connecticut: "USA",
  delaware: "USA",
  dc: "USA",
  florida: "USA",
  hawaii: "USA",
  idaho: "USA",
  illinois: "USA",
  indiana: "USA",
  iowa: "USA",
  kansas: "USA",
  kentucky: "USA",
  louisiana: "USA",
  maine: "USA",
  maryland: "USA",
  massachusetts: "USA",
  michigan: "USA",
  minnesota: "USA",
  mississippi: "USA",
  missouri: "USA",
  montana: "USA",
  nebraska: "USA",
  nevada: "USA",
  "new hampshire": "USA",
  "new jersey": "USA",
  "new mexico": "USA",
  "new york": "USA",
  "north carolina": "USA",
  "north dakota": "USA",
  ohio: "USA",
  oklahoma: "USA",
  oregon: "USA",
  pennsylvania: "USA",
  "rhode island": "USA",
  "south carolina": "USA",
  "south dakota": "USA",
  tennessee: "USA",
  texas: "USA",
  utah: "USA",
  vermont: "USA",
  virginia: "USA",
  washington: "USA",
  "west virginia": "USA",
  wisconsin: "USA",
  wyoming: "USA",
  "district of columbia": "USA",
  /* オーストラリアの州・準州。`Victoria` はカナダ・セイシェル等の都市名と重なるので入れない
   * （実測 2026-12-27: `Perth, Western Australia` の 1 会期が 🛂 札の無い側に入っていた）。 */
  "new south wales": "Australia",
  queensland: "Australia",
  "south australia": "Australia",
  tasmania: "Australia",
  "western australia": "Australia",
  "northern territory": "Australia",
  "australian capital territory": "Australia",
  /* 首都名だけでもその国の入境制度を受ける（`mexico city`・`taipei` と同じ扱い。
     実測 2026-12-27: `Abu Dhabi (Hybrid)` の 1 会期が 🛂 札の無い側に入っていた）。 */
  "abu dhabi": "UAE",
};

/** 47 都道府県（会場名から日本の国内開催を見分ける）。 */
const JP_PREFECTURES: readonly string[] = [
  "北海道",
  "青森",
  "岩手",
  "宮城",
  "秋田",
  "山形",
  "福島",
  "茨城",
  "栃木",
  "群馬",
  "埼玉",
  "千葉",
  "東京",
  "神奈川",
  "新潟",
  "富山",
  "石川",
  "福井",
  "山梨",
  "長野",
  "岐阜",
  "静岡",
  "愛知",
  "三重",
  "滋賀",
  "京都",
  "大阪",
  "兵庫",
  "奈良",
  "和歌山",
  "鳥取",
  "島根",
  "岡山",
  "広島",
  "山口",
  "徳島",
  "香川",
  "愛媛",
  "高知",
  "福岡",
  "佐賀",
  "長崎",
  "熊本",
  "大分",
  "宮崎",
  "鹿児島",
  "沖縄",
];

/** 都道府県名を伴わない国内の会場（市名）。 */
const JP_CITIES: readonly string[] = [
  "札幌",
  "函館",
  "仙台",
  "那覇",
  "名古屋",
  "神戸",
  "横浜",
  "川崎",
  "福岡市",
  "京都市",
  "大阪市",
  "松江",
  "倉敷",
  "高山",
  "別府",
  "武蔵野",
  "大津",
  "北九州",
];

/**
 * 会場名が日本のどこかを判定する。
 * `place` が日本語のとき、都道府県名か主要市名が入っていれば `Japan`。
 */
function japanFromJapanesePlace(raw: string): string | null {
  if (!/[\u3040-\u30ff\u4e00-\u9fff]/.test(raw)) return null;
  if (JP_PREFECTURES.some((p) => raw.includes(p))) return "Japan";
  if (JP_CITIES.some((c) => raw.includes(c))) return "Japan";
  return null;
}

/** 外務省の一覧に載る 74 の国・地域（正典名）。 */
export const VISA_FREE: readonly string[] = [
  /* アジア */
  "Indonesia",
  "Singapore",
  "Thailand",
  "Malaysia",
  "Brunei",
  "South Korea",
  "Taiwan",
  "Hong Kong",
  "Macau",
  /* 北米 */
  "USA",
  "Canada",
  /* 中南米 */
  "Argentina",
  "Uruguay",
  "El Salvador",
  "Guatemala",
  "Costa Rica",
  "Suriname",
  "Chile",
  "Dominican Republic",
  "Panama",
  "Bahamas",
  "Paraguay",
  "Barbados",
  "Brazil",
  "Peru",
  "Honduras",
  "Mexico",
  /* 大洋州 */
  "Australia",
  "New Zealand",
  /* 中東 */
  "UAE",
  "Israel",
  "Qatar",
  "Turkey",
  /* アフリカ */
  "Tunisia",
  "Mauritius",
  "Lesotho",
  /* 欧州 */
  "Iceland",
  "Ireland",
  "Andorra",
  "Italy",
  "Estonia",
  "Austria",
  "Netherlands",
  "North Macedonia",
  "Cyprus",
  "Greece",
  "Croatia",
  "San Marino",
  "Switzerland",
  "Sweden",
  "Spain",
  "Slovakia",
  "Slovenia",
  "Serbia",
  "Czechia",
  "Denmark",
  "Germany",
  "Norway",
  "Hungary",
  "Finland",
  "France",
  "Bulgaria",
  "Belgium",
  "Poland",
  "Portugal",
  "Malta",
  "Monaco",
  "Montenegro",
  "Latvia",
  "Lithuania",
  "Liechtenstein",
  "Romania",
  "Luxembourg",
  "UK",
];

/** 上陸許可の在留期間が 90 日でない国・地域。 */
const SHORT_STAY: Record<string, string> = {
  Indonesia: "15 日",
  Thailand: "15 日",
  Brunei: "30 日",
  Qatar: "30 日",
};

/** 上流入力と别名表を同じ形に寄せる: 濁点・半濁点をばらし、句点（和文を含む）を落とし、
 *  語間を 1 つに詰める。`Salt Lake City, U.S.A`（語中の句点）や `Mérida, México / Online`
 *  （濁点）を `usa`・`mexico` の形へ寄せる為のもので、表の引き口を増やさずに済ませる。
 *  濁点の有無で別れる綴り（`turkey` と `türkiye`）も同じ引き口へ寄る
 *  （実測 2026-12-24: `Salt Lake City, U.S.A`・`Mérida, México / Online`・
 *  `Istanbul, Turkiye` の 3 会期が「判定できず」に落ちていた）。 */
function foldCountryKey(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[.\u3002\uff0e]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 别名表の濁点・句点抜き写し。ばらした綴りでも同じ国に寄せる（上の foldCountryKey を見て、
 *  同じ綴りで同じ国にしか寄らないことを tests/visa-free.test.ts が確かめる）。 */
const FOLDED_COUNTRY_ALIASES: Record<string, string> = {};
for (const [alias, country] of Object.entries(COUNTRY_ALIASES)) {
  const folded = foldCountryKey(alias);
  if (!FOLDED_COUNTRY_ALIASES[folded]) FOLDED_COUNTRY_ALIASES[folded] = country;
}

/**
 * `place` の末尾（`Kyoto, Japan` の `Japan`）を正典の国名に寄せる。
 * 判定できない綴り（日本語の会場名など）は `null`。
 */
export function canonicalCountry(raw: string | undefined): string | null {
  if (!raw) return null;
  const key = raw
    .trim()
    .replace(/，/g, ",") // 全角コンマも区切りとして扱う
    .toLowerCase()
    .replace(/\s*\([^)]*\)\s*$/, "") // `Germany (hybrid)` → `Germany`
    .replace(/\s*\/.*$/, "") // `Spain / Online` → `Spain`
    .replace(/\s+(and|&)\s+.*$/, "") // `China and Online` → `China`
    .replace(/\s+(hybrid|online|virtual|only)\s*$/i, "")
    .trim();
  if (COUNTRY_ALIASES[key]) return COUNTRY_ALIASES[key];
  /* 国名に文章の句点を貼り付けた上流入力を、その国と数える（実測 2026-12-20:
   * `Las Vegas, USA.`・`Rotterdam, The Netherlands.`・`Vienna, Austria.`・
   * `Jeju Island, South Korea.` の 4 会期が「判定できず」へ落ちていた）。
   * 略称自身の終点（`u.s.a.`）は上の照合で既に拾えるので、落ちるのは二度目の照合だけ。 */
  const unpunctuated = key.replace(/[.\u3002\uff0e]+$/, "");
  if (unpunctuated && COUNTRY_ALIASES[unpunctuated]) return COUNTRY_ALIASES[unpunctuated];
  /* 語中の句点と濁点を落としても引く（`u.s.a`・`méxico`・`turkiye`）。 */
  const folded = foldCountryKey(key);
  if (folded && FOLDED_COUNTRY_ALIASES[folded]) return FOLDED_COUNTRY_ALIASES[folded];
  /* `Virtual`・`Online`・`TBD`・`未定` は渡航先ではない。 */
  if (/^(virtual|online|tbd|web|未定|online only)$/i.test(key)) return null;
  /* 市・州の後に国を並べた上流入力（`Baltimore, Maryland USA`・`Vancouver BC Canada`・
     `Washington, DC and Online` の `DC`）。末尾の区切りが国ではなく州や特別区で、国がその
     後ろに続く形は上の全一致で拾えない（実測 2026-12-27 固定時計ビルド: icml 2022・
     ipdps 2023・ieee-vr 2024・ipdps 2024・iui 2024・nspw 2024・iiswc 2024 の 7 会期が
     🛂 札の無い側に入っていた）。語の最後の 1 個だけが国名に寄る時だけ立て替え、
     それ以外（`co-located with SIGCOMM'24` など）は推測しない）。 */
  const words = key.split(/\s+/);
  if (words.length > 1) {
    const tail = FOLDED_COUNTRY_ALIASES[foldCountryKey(words[words.length - 1])];
    if (tail) return tail;
  }
  return japanFromJapanesePlace(raw.trim());
}

/** 判定の結果。 */
export interface VisaVerdict {
  /** 正典の国名（判定できたときだけ）。 */
  country: string;
  /** ビザ免除の一覧に載っているか。 */
  free: boolean;
  /** 在留期間（`90 日` など）。免除でなければ `null`。 */
  stay: string | null;
}

/** 外務省の一覧に載らないことが既知の国（要ビザ）。 */
export const VISA_REQUIRED: readonly string[] = [
  "China",
  "Vietnam",
  "India",
  "South Africa",
  "Morocco",
  "Ghana",
  "Nigeria",
  "Cambodia",
  "Cameroon",
  "Ecuador",
  "Armenia",
  "Russia",
  "Egypt",
];

/**
 * `place`（`Boston, USA` のような文字列）から国名だけを取り出す。
 * 末尾の区切りが国名という约定。判定できない綴りは `null`。
 */
export function countryFromPlace(place: string | undefined): string | null {
  if (!place) return null;
  /* `canonicalCountry` と同じく全角コンマも区切りとして扱う。 */
  const parts = place.replace(/，/g, ",").split(",");
  const last = canonicalCountry(parts[parts.length - 1]);
  /* 上流は会場の領土名を主権名の接尾で書く（`Hong Kong, China`・`Macau SAR, China`、
   * `Hsinchu, Taiwan， China`）。外務省の免除一覧は Hong Kong・Macau を国・地域として
   * 単独に数え、台湾側の扱いは上の `taiwan, china` 别名で既に同じ方針。渡航先の入境
   * 制度はこれらの地域が持つので、主権名だけの末尾に負けない（実測 2026-12-23:
   * 固定時計ビルドの c-page 45 頁が `Hong Kong, China` らを 🛂 要ビザと掲げ、
   * guide.html のビザ三区分も要ビザ側に数えていた）。本土だけの会場
   * （`Changsha, China`）は今までどおり China。 */
  if (last === "China") {
    for (let i = parts.length - 2; i >= 0; i -= 1) {
      const region = canonicalCountry(parts[i]);
      if (region && OWN_BORDER_REGIME.includes(region)) return region;
    }
  }
  return last;
}

/** 主権名の接尾に関わらず、入境の可否をその地域自身が持つと判じる名前
 *  （外務省の免除一覧に国・地域として載るものだけ。`VISA_FREE` と二重に数えない）。 */
const OWN_BORDER_REGIME: readonly string[] = ["Hong Kong", "Macau", "Taiwan"];

/** 国の綴りからビザ免除かどうかを判定する。判定できない綴りは `null`。 */
export function visaVerdict(raw: string | undefined): VisaVerdict | null {
  const country = canonicalCountry(raw);
  if (!country) return null;
  /* `Japan` は外務省の一覧に載らない（自国だから）。国内開催にビザは要らない。 */
  if (country === "Japan") return { country, free: true, stay: null };
  const free = VISA_FREE.includes(country);
  return {
    country,
    free,
    stay: free ? (SHORT_STAY[country] ?? "90 日") : null,
  };
}
