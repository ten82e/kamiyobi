import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stringLiterals } from "./string_literals.ts";

/** 利用者に出る文へ残してはならない、戦前の仮名遣いと旧かな・旧字の書き方。
 * 検索語として受け取る表（`words:` の条目や正規表現）は別物なので、ここには入れない
 * （打つ人の字をそのまま受けるための物で、画面の文ではない）。 */
const 古い書き方 = [
  "やうな",
  "やうに",
  "やうだ",
  "言ふ",
  "言ひ",
  "思ふ",
  "考へ",
  "添へ",
  "答へ",
  "居ります",
  "居ます",
  "居ません",
  "居らん",
  "居り",
  "居る",
  "其の",
  "其れ",
  "此の",
  "此れ",
  "其の方",
  "其の儘",
  "侭",
  "其々",
  "夫々",
];

/** 促音を大書きする形（`載つて` `従つて`）。漢字の直後の `つ` は現代かなでは小書きにする。 */
const 促音の大書き = /[一-龥]つ[てた]/g;

/** 旧字体（`scripts/ja-text-audit.ts` と同じ表）。利用者に出る文には使わない。
 * 打つ人が旧字体で打つ語を受ける表は別物なので、下の許し書きに挙げた物だけ外す。 */
const 旧字体 =
  "亞惡壓圍爲醫壹榮衞驛悅圓緣艷鹽奧應歐毆櫻橫溫價畫會懷繪擴殼學嶽樂渴卷陷勸寬歡罐觀關顏歸" +
  "氣龜僞戲犧舊據擧峽狹鄕曉區驅勳薰羣徑惠揭溪經繼莖螢輕鷄藝擊缺儉劍圈檢權獻硏縣險顯驗嚴廣效" +
  "恆鑛號國黑濟碎齋劑冱雜參慘蠶贊殘絲齒兒辭濕實舍壽收從澁獸縱肅處敍將燒獎條狀乘淨剩疊孃讓" +
  "釀囑觸寢愼盡圖粹醉穗隨髓數樞瀨聲靜齊攝竊專淺戰纖禪曾雙壯爭莊搜巢裝騷增藏臟屬續墮體對帶" +
  "滯臺瀧擇澤單膽團彈斷癡遲蟲鑄廳徵聽懲鎭遞鐵點轉傳燈當黨盜稻鬪德獨讀屆繩惱腦霸廢拜賣麥發" +
  "髮拔蠻祕拂佛變邊辨瓣辯舖步寶豐襃沒飜槇每萬滿默彌藥與搖樣謠來賴亂覽龍兩獵綠淚壘禮勵戾靈" +
  "齡曆歷戀鍊爐勞樓郞錄灣眞稱舉產譯譽閱虛蠟淸昻剝摑盃";

/** 打つ人の字をそのまま受ける条目（`words:` の検索語）。利用者に出る文ではないので外す。
 * 旧字体で打たれた語を現代の字へ寄せる表が別にあり、その表を引くために置いてある。 */
const 打つ人の字の許し書き = ["國際", "略稱", "在學証明", "記錄視聴", "殘る", "殘ります"];

/** 画面と機械向けの索引を作る正本。 */
const 見るファイル = [
  "site/app.ts",
  "site/ics.ts",
  "site/latin-retype.ts",
  "site/place-aliases.ts",
  "site/recommendation.ts",
  "site/recommendation-core.ts",
  "site/recommender.ts",
  "site/submission-identity.ts",
  "site/topic-aliases.ts",
  "src/build.ts",
  "src/cli.ts",
  "src/mcp.ts",
];

describe("利用者に出る文の現代かな遣い", () => {
  it("画面と索引の正本に、戦前の書き方が残っていない", () => {
    const 見つけた: string[] = [];
    for (const 道 of 見るファイル) {
      const 本文 = readFileSync(道, "utf8");
      for (const { line: 行, text: 文 } of stringLiterals(本文)) {
        for (const 語 of 古い書き方) {
          if (文.includes(語)) 見つけた.push(`${道}:${行} 「${語}」 ${文.trim().slice(0, 60)}`);
        }
        for (const 当たり of 文.matchAll(促音の大書き)) {
          見つけた.push(`${道}:${行} 促音「${当たり[0]}」 ${文.trim().slice(0, 60)}`);
        }
        /* 旧字体も戦前の書き方である（2026-10-16 実測: `llms.txt` に出る文へ
         * 「實測」「畫面」と書いてしまい、かな遣いの検査だけでは素通りした）。 */
        if (打つ人の字の許し書き.includes(文.trim())) continue;
        const 旧字 = [...new Set([...文].filter((字) => 旧字体.includes(字)))];
        if (旧字.length)
          見つけた.push(`${道}:${行} 旧字体「${旧字.join("")}」 ${文.trim().slice(0, 60)}`);
      }
    }
    expect(見つけた, `現代かな遣いへ直す: \n${見つけた.join("\n")}`).toEqual([]);
  });

  it("画面の雛形（`site/template.html`）の文にも残っていない", () => {
    /* 讀む人に見えるのは要素の文と屬性だけ。樣式と手順の塊（`<style>`・`<script>`）と
     * 註（HTML・CSS・JS の三つ）は外してから見る – 中の語は畫面に出ない
     * （2026-10-16 實測: 樣式の註に「收める」「讀めなくなる」があり、出す文ではない）。 */
    const 本文 = readFileSync("site/template.html", "utf8")
      .replace(/<style>[\s\S]*?<\/style>/g, "")
      .replace(/<script[\s\S]*?<\/script>/g, "")
      .replace(/<!--[\s\S]*?-->/g, "");
    const 見つけた = [
      ...古い書き方.filter((語) => 本文.includes(語)),
      ...[...new Set([...本文].filter((字) => 旧字体.includes(字)))].map((字) => `旧字体「${字}」`),
    ];
    expect(見つけた, `template.html に残る古い書き方: ${見つけた.join("・")}`).toEqual([]);
  });
});
