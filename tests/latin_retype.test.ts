import { describe, expect, it } from "vitest";
import {
  latinAttestedJa,
  latinNearestJa,
  latinSkeletonJa,
  latinVocabularyJa,
} from "../site/latin-retype.ts";

describe("latinSkeletonJa", () => {
  it("大文字に畳み、空格・ハイフン・点を落とす", () => {
    expect(latinSkeletonJa("Camera-Ready v1.2")).toBe("camerareadyv12");
  });

  it("null・undefined は空の骨", () => {
    expect(latinSkeletonJa(null)).toBe("");
    expect(latinSkeletonJa(undefined)).toBe("");
  });
});

describe("latinVocabularyJa", () => {
  it("二字・三字の略語は子音だけでも数へる（第 680 回の契約）", () => {
    const 語彙 = latinVocabularyJa(["ai", "bts"]);
    expect(語彙.get("ai")?.word).toBe("ai");
    expect(語彙.get("bts")?.word).toBe("bts");
  });

  it("四字以上は母音が必要（子音だけの骨は収録語にしない）", () => {
    const 語彙 = latinVocabularyJa(["btsm", "gkmp"]);
    expect(語彙.has("btsm")).toBe(false);
    expect(語彙.has("gkmp")).toBe(false);
  });

  it("先頭が数字の骨は字種Ja を通らない", () => {
    expect(latinVocabularyJa(["1ab"]).size).toBe(0);
  });

  it("隣合う片を大文字に畳んだ二語の骨も数え、重複は件数を足す", () => {
    const 語彙 = latinVocabularyJa(["camera-ready", "camera ready"]);
    expect(語彙.get("cameraready")?.word).toBe("camera ready");
    expect(語彙.get("cameraready")?.count).toBe(2);
    expect(語彙.get("camera")?.count).toBe(2);
  });

  it("二字未満の片は切り落とす", () => {
    const 語彙 = latinVocabularyJa(["a b c"]);
    expect(語彙.size).toBe(0);
  });
});

describe("latinAttestedJa", () => {
  it("打ち方の違う実在語も同じ骨で通す", () => {
    const 語彙 = latinVocabularyJa(["camera ready"]);
    expect(latinAttestedJa(語彙, "Camera-Ready")).toBe(true);
    expect(latinAttestedJa(語彙, "camera redy")).toBe(false);
  });
});

describe("latinNearestJa", () => {
  const 語彙 = latinVocabularyJa(["xcamara", "camera", "ready", "ai", "bts"]);

  it("空・四字未満の型は candidates なし", () => {
    expect(latinNearestJa(語彙, "")).toEqual([]);
    expect(latinNearestJa(語彙, "cam")).toEqual([]);
  });

  it("同じ骨（打ち方の違いだけ）は返さん", () => {
    expect(latinNearestJa(語彙, "camera")).toEqual([]);
  });

  it("生字の型も骨に畳んでから組む（大文字・ハイフンを渡す門）", () => {
    // `Cammera` はそのままでは `Camera` の骨にならず空振りする – 骨型へ畳んでから編集を組む
    expect(latinNearestJa(語彙, "Cammera").map((x) => x.word)).toContain("camera");
    expect(latinNearestJa(語彙, "Camera")).toEqual([]); // 畳めば同じ骨 – 見当に立てない
    expect(latinNearestJa(語彙, "Cam")).toEqual([]); // 畳んで四字未満なら空
  });

  it("置換・落・插・轉位の各一编辑で辿れる収録語を返す", () => {
    // 轉位 – `camrea` の r/e を戻す
    expect(latinNearestJa(語彙, "camrea").map((x) => x.word)).toContain("camera");
    // 插 – `redy` に a を足す
    expect(latinNearestJa(語彙, "redy").map((x) => x.word)).toContain("ready");
  });

  it("末尾への插（i = 型の長さ）も辿る", () => {
    // `read` は落（三字）・置換・轉位（四字のまゝ）では `ready`（五字）に屆かん –
    // 插のループが `i <= 型の長さ` を回る末の一手が唯一の道（2026-12-16 に実測）。
    const 狭 = latinVocabularyJa(["ready"]);
    expect(latinNearestJa(狭, "read").map((x) => x.word)).toContain("ready");
  });

  it("骨の短い収録語（二字・三字）は門で落とす", () => {
    expect(latinNearestJa(語彙, "aid").map((x) => x.word)).not.toContain("ai");
    expect(latinNearestJa(語彙, "btsa").map((x) => x.word)).not.toContain("bts");
  });

  it("頻度の同じ時は、骨の長さが型に残るほうを先に出す", () => {
    // `xcamera` の落（i=0）は先に語彙へ並ぶが、置換で辿れる `xcamara`（距離 0）を讓る
    const 見当 = latinNearestJa(語彙, "xcamera");
    expect(見当[0].word).toBe("xcamara");
    expect(見当.map((x) => x.word)).toContain("camera");
  });

  it("limit は高々一語に留める（0・負数は 1 扱い）", () => {
    const 広 = latinVocabularyJa(["camera", "camber", "camara", "camera"]);
    expect(latinNearestJa(広, "camner", 1).length).toBe(1);
    expect(latinNearestJa(広, "camner", 0).length).toBe(1);
    expect(latinNearestJa(広, "camner", -3).length).toBe(1);
  });
});
