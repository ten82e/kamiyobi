import { expect, it } from "vitest";
import { toLlmsTxt } from "../src/build.ts";

/** llms.txt の行折返しで、接合部に半角空格や助詞の化けが残った物（2026-12-17 実測）。
 * `Markdown の 方は`・`同じ日時に 重なる行には`・`頁なのへ、` – 索引を読む人が
 * そのまま引く文なので、接合部の空格は綴りの誤りになる。 */
const 假名漢字 = "[\\u3040-\\u30ff\\u4e00-\\u9fff]";
const 接合部の空格 = new RegExp(`${假名漢字} ${假名漢字}`, "g");

it("索引の行折返しに半角空格を混ぜない", () => {
  const text = toLlmsTxt({ site: { upcoming_days: 180 } });
  const 当たり = [...text.matchAll(接合部の空格)].map((m) => {
    const 位置 = Math.max(0, (m.index ?? 0) - 12);
    return JSON.stringify(text.slice(位置, 位置 + 34));
  });
  expect(当たり, `接合部に空格が残っている: ${当たり.join(" / ")}`).toEqual([]);
});

it("today.html の説明は upcoming.html との対比が「頁なのへ」で切れない（2026-12-17 実測）", () => {
  const text = toLlmsTxt({ site: { upcoming_days: 180 } });
  expect(text, "助詞の化けが残っている").not.toContain("頁なのへ");
  expect(text, "upcoming.html との対比が消えた").toContain("頁なのに対し");
});
