/**
 * MCP 検査の後半（mcp_server.test.ts から分割 – SPEC §8 の作業上限対策）。
 * 共有部品は tests/mcp_shared.ts を使う（書き写さない）。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import Recommender from "../site/recommendation.ts";
import { NOW_ARG, REPO_ROOT } from "./helpers.ts";
import { call, callAt, callPinned, client, fixedClient, 推定のある会議 } from "./mcp_shared.ts";
import { spawnScript as spawnSync } from "./node_script.ts";

it("venue_info の key に略称を渡されたら、name の方を敿へる（第 1028 回）", async () => {
  const res = (await client.ask({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as {
    result?: { tools?: Array<{ name?: string; description?: string }> };
  };
  const 文 = (res.result?.tools ?? []).find((t) => t.name === "venue_info")?.description ?? "";
  expect(文, "key は小文字だけと書いていない").toContain("key は小文字の識別子");

  /* 略称を key に入れたら、name に渡すやうに敿へる。 */
  const 略稱 = await call("venue_info", { key: "KDD" });
  expect(略稱, "name に渡すと言つていない").toContain("name` に「KDD」を渡してください");
  expect(略稱, "当たる会議の key を言つていない").toContain("sigkdd");
  /* `name` に渡せば確かに当たる（敿へた通りの動きになる）。 */
  const nameSa = await call("venue_info", { name: "KDD" });
  expect(nameSa, "name で KDD に当たらない").toContain("KDD");
  /* 全く当たらない key は從つて通りの文（余計な推測を足さない）。 */
  const 無い = await call("venue_info", { key: "nosuchway" });
  expect(無い, "当たらない時に name への敿へを出した").not.toContain("name` に「nosuchway」");
  expect(無い, "収録にないと言つていない").toContain("収録に在りません");
});

it("scope のエイリアスは schema の enum にも載る（第 1029 回）", async () => {
  const res = (await client.ask({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as {
    result?: {
      tools?: Array<{
        name?: string;
        inputSchema?: { properties?: Record<string, { enum?: string[]; description?: string }> };
      }>;
    };
  };
  const 全部 = res.result?.tools ?? [];
  const 持つ道具 = 全部
    .map((t) => ({
      name: String(t.name ?? ""),
      enum: t.inputSchema?.properties?.scope?.enum ?? [],
      文: t.inputSchema?.properties?.scope?.description ?? "",
    }))
    .filter((t) => t.enum.length > 0);
  expect(持つ道具.length, "scope を持つ道具が 4 つない").toBe(4);
  for (const { name, enum: values, 文 } of 持つ道具) {
    for (const 別名 of ["collection", "full", "window", "catalog"]) {
      expect(values, `${name} の enum に ${別名} が無い`).toContain(別名);
    }
    expect(values, `${name} の enum が 6 つ無い`).toHaveLength(6);
    expect(文, `${name} の說明にエイリアスを書いて居ん`).toContain("同じエイリアス");
  }
  /* 実物もその通りに效く（enum に入れただけで実裝が変はつて居ない事の確かめ）。 */
  for (const [別名, 應] of [
    ["collection", "収録の全体"],
    ["full", "収録の全体"],
    ["window", "画面が最初に読む窓"],
    ["catalog", "画面が最初に読む窓"],
  ] as const) {
    const 答 = await call("search_deadlines", { query: "セキュリティ", limit: 1, scope: 別名 });
    expect(答, `scope: ${別名} が ${應} に成つて居ん`).toContain(應);
  }
});

it("種別は行に出す日本語の名でも絞せる（第 1030 回）", async () => {
  const res = (await client.ask({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as {
    result?: {
      tools?: Array<{
        name?: string;
        inputSchema?: { properties?: Record<string, { description?: string }> };
      }>;
    };
  };
  const 全部 = res.result?.tools ?? [];
  for (const n of ["search_deadlines", "list_upcoming"]) {
    for (const k of n === "search_deadlines" ? ["kinds", "kind"] : ["kind", "kinds"]) {
      const 文 = 全部.find((t) => t.name === n)?.inputSchema?.properties?.[k]?.description ?? "";
      expect(文, `${n} の ${k} に日本語の名を書いて居ん`).toContain("日本語の種別名でも受けます");
    }
  }
  /* 実物: 日本語の名と英語のキーで**同じ件数**に成る。固定時計・語なし・収録の全体で
   * 引く: 從來の実時計「セキュリティ」では今後の行が尽きると五つの種別とも 0=0 に成り、
   * 「登録締切」は固定時計でも 0 件で最初から何も比べて居なかつた（2026-12-12 実測:
   * 語なし・全体・固定時計なら論文 544／採否 147／カメラレディ 85／登録 6／概要 167 件）。 */
  const 件 = (t: string): number =>
    Number((t.split("\n")[0].match(/([\d,]+) 件/)?.[1] ?? "0").replace(/,/g, ""));
  for (const 名 of ["論文締切", "採否通知", "カメラレディ締切", "登録締切", "概要締切"]) {
    const 日本 = await callAt("search_deadlines", { scope: "all", limit: 1, kind: 名 });
    const 英語 = await callAt("search_deadlines", {
      scope: "all",
      limit: 1,
      kind: Recommender.kindKeyJa(名),
    });
    expect(件(英語), `「${名}」の件數が 0（この検査が空振り）`).toBeGreaterThan(0);
    expect(件(日本), `「${名}」と英語のキーで件數が違ふ`).toBe(件(英語));
    expect(日本, `「${名}」を知らない種別として弾いた`).not.toContain("知らない種別");
  }
  /* `kinds`（配列）でも同じ。 */
  const 配列日本 = await callAt("search_deadlines", {
    scope: "all",
    limit: 1,
    kinds: ["論文締切", "採否通知"],
  });
  const 配列英語 = await callAt("search_deadlines", {
    scope: "all",
    limit: 1,
    kinds: ["paper", "notification"],
  });
  expect(件(配列英語), "配列の件數が 0（この検査が空振り）").toBeGreaterThan(0);
  expect(件(配列日本), "配列の日本語と英語で件数が違う").toBe(件(配列英語));
  /* 本当に知らない種別は從つて通りの文（余計な推測を足さない）。 */
  const 知らん = await call("search_deadlines", { query: "セキュリティ", limit: 1, kind: "zzz" });
  expect(知らん, "知らない種別に敿へを出した").toContain("知らない種別");
});

it("ランクは行の出し方（CCF A）でも絞せる（第 1031 回）", async () => {
  /* 固定時計の側で呼ぶ: 実時計では「セキュリティ」の CCF A などの今後の行が
   * 尽きて「0 件でない」前提が崩れる（第 752 回と同じ扱い）。 */
  const res = (await client.ask({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as {
    result?: {
      tools?: Array<{
        name?: string;
        inputSchema?: { properties?: Record<string, { description?: string }> };
      }>;
    };
  };
  const 文 =
    (res.result?.tools ?? []).find((t) => t.name === "search_deadlines")?.inputSchema?.properties
      ?.rank?.description ?? "";
  expect(文, "行の出し方でも受けると書いていない").toContain("行の出し方（`CCF A`");

  const 件 = (t: string): number =>
    Number((t.split("\n")[0].match(/([\d,]+) 件/)?.[1] ?? "0").replace(/,/g, ""));
  /* 行の出し方と、等級だけで同じ件数に成る。 */
  for (const [出し方, 等級] of [
    ["CCF A", "A"],
    ["CORE A*", "A*"],
    ["THCPL B", "B"],
  ] as const) {
    const a = 件(
      await callAt("search_deadlines", { query: "セキュリティ", limit: 1, rank: 出し方 }),
    );
    const b = 件(await callAt("search_deadlines", { query: "セキュリティ", limit: 1, rank: 等級 }));
    /* 尺度の名を付けるとその尺度だけ（2026-10-18）。等級だけは全尺度なので、同じか多い。 */
    expect(a, `「${出し方}」が「${等級}」より多い`).toBeLessThanOrEqual(b);
    expect(a, `「${出し方}」が 0 件（検査が空振り）`).toBeGreaterThan(0);
    const 答 = await callAt("search_deadlines", { query: "セキュリティ", limit: 1, rank: 出し方 });
    expect(答, `「${出し方}」を知らないランクとして弾いた`).not.toContain("知らないランク");
  }
  /* 素の `rankPairs` の形（`core:A*`）もそのまま效く。 */
  const ccf = 件(
    await callAt("search_deadlines", { query: "セキュリティ", limit: 1, rank: "core:A*" }),
  );
  const star = 件(
    await callAt("search_deadlines", { query: "セキュリティ", limit: 1, rank: "A*" }),
  );
  expect(ccf, "core:A* と A* で件数が違う").toBe(star);
  /* 本当に知らない等級は從つて通り（余計な推測を足さない）。 */
  const 知らん = await callAt("search_deadlines", { query: "セキュリティ", limit: 1, rank: "D" });
  expect(知らん, "知らない等級に敿へを出した").toContain("知らないランク");
});

it("「収録に見当たらない」は収録の全体で数える（第 1033 回）", async () => {
  const 答 = await call("search_deadlines", { query: "Jeju Island", limit: 1 });
  expect(答, "収録の全体に行があると言つていない").toContain("収録の全体には 4 行あります");
  expect(答, "「jeju」を収録に見当たらないと言つた（逆の事を言つている）").not.toContain(
    "「jeju」は収録データにも見当たりません",
  );
  expect(答, "「island」を収録に見当たらないと言つた（逆の事を言つている）").not.toContain(
    "「island」は収録データにも見当たりません",
  );
  /* 全体に 4 行あるので、「語をすべて含む行はありません」は事実と違う（以前は両方を
   * 言っていた）。0 件の理由は絞り込みの側にある。 */
  expect(答, "全体に行があるのに、語を含む行が無いと言った").not.toMatch(
    /語をすべて含む行はありません/,
  );

  /* 逆に、**本当に**収録のどこにも無い語は從つて通り「見当たらない」と言う。 */
  const 死語 = await call("search_deadlines", { query: "セキュリティ zzz9", limit: 1 });
  expect(死語, "死語の報べが消えた").toContain("「zzz9」は収録データにも見当たりません");
  /* `セキュリティ GPU` の形 – GPU がどこにも無いので、そのまま「見当たらない」が出る。 */
  const gpu = await call("search_deadlines", { query: "セキュリティ GPU", limit: 1 });
  expect(gpu, "gpu の死語の報べが変はつた").toContain("「gpu」は収録データにも見当たりません");
});

it("推定の行は幅を出し、事実のやうに見せない（第 1034 回）", async () => {
  /* 会議は収録から選ぶ（実測 2026-11-08: ACML に確定行が揃つて推定行が無くなつた）。 */
  const 場 = 推定のある会議();
  const acml = await callAt("search_deadlines", {
    query: 場.key,
    scope: "all",
    limit: 10,
    include_estimated: true,
    kinds: ["paper"],
  });
  const 行 = acml.split("\n").filter((l) => l.includes("推定期間"));
  expect(行.length, "推定期間の行が出ていない").toBeGreaterThan(0);
  /* 幅がそのまま出る（正本 `estimateWindowJa` の中身と一致 – べた書きは収録の更新で
   * 直ぐ古くなるので、収録から選んだ行の幅をそのまま期待値にする）。 */
  expect(行[0], "幅が出ていない").toContain(場.幅);
  /* 「残り」は点推定点の分だと言う（幅の終はりまでの残りと誤読しない為）。 */
  expect(行[0], "残りの数え方を書いていない").toContain("（残り日数は点推定の日までの数）");
  // 語の重なった旧い言い方（「点推定点」）は出さない。
  expect(行[0]).not.toContain("点推定点");
  /* 推定の札も残る（從つて通りの印）。 */
  expect(行[0], "推定の札が消えた").toContain("（推定）");

  /* 確定の行には幅を出さない（從つて通りの形）。 */
  const 確定 = await callAt("search_deadlines", {
    query: "セキュリティ",
    limit: 3,
    kinds: ["paper"],
  });
  const 確定の行 = 確定.split("\n").filter((l) => /^2\d{3}-/.test(l));
  expect(確定の行.length, "確定の行が出ていない（この検査が空振り）").toBeGreaterThan(0);
  for (const l of 確定の行) {
    expect(l, "確定の行に推定期間を出した").not.toContain("推定期間");
    expect(l, "確定の行に点推定点の但しを出した").not.toContain("点推定点の分");
  }

  /* **悉皆** – 幅を持つ推定の行全部が、幅を出している（黙つて落としている行が無い）。
   * 固定時計で全ページを送る: 推定の行は並びの後ろに固まるので、從來の先頭 100 件だけ
   * では固定時計でも推定 0 行で、「悉皆」と言ひながら何も見て居なかつた（2026-12-12
   * 実測: 固定時計・全 1,044 件を送ると推定 311 行・先頭 100 件では 0 行、実時計でも 2 行）。 */
  const 推定行: string[] = [];
  for (let offset = 0; ; ) {
    const res = (await fixedClient.ask({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "search_deadlines",
        arguments: { scope: "all", limit: 100, offset, include_estimated: true, kinds: [] },
      },
    })) as {
      result?: {
        content?: Array<{ text?: string }>;
        structuredContent?: { next_offset?: number | null };
      };
    };
    推定行.push(
      ...String(res.result?.content?.[0]?.text ?? "")
        .split("\n")
        .filter((l) => l.includes("（推定）")),
    );
    const 次 = res.result?.structuredContent?.next_offset;
    if (次 === null || 次 === undefined) break;
    offset = 次;
  }
  expect(推定行.length, "推定の行が一つも無い（悉皆が空振り）").toBeGreaterThan(0);
  for (const l of 推定行) {
    expect(l, "幅を持つ推定の行が幅を落としている").toContain("推定期間");
  }
});

it("投稿のトラックも行に出す（第 1035 回）", async () => {
  /* 固定時計（NOW_ARG）で呼ぶ: CLOSER regular (2026-11-17 AoE) が実時計で過ぎた後も
   * 両トラックの表示と悉皆検査の前提を保つ。 */
  const closer = await callAt("search_deadlines", {
    query: "closer",
    scope: "all",
    limit: 20,
    include_estimated: true,
    kinds: [],
  });
  const 行 = closer.split("\n").filter((l) => /^2\d{3}-/.test(l));
  expect(行.length, "closer の行が出ていない").toBeGreaterThan(1);
  expect(
    行.filter((l) => l.includes("論文締切（regular）")).length,
    "regular の締切に出していない",
  ).toBeGreaterThan(0);
  expect(
    行.filter((l) => l.includes("論文締切（position）")).length,
    "position の締切に出していない",
  ).toBeGreaterThan(0);

  /* トラックの**無い**行は從つて通り（余計な括弧を足さない – 5,061 行が空）。 */
  const wsdm = await callAt("search_deadlines", { query: "wsdm", scope: "all", limit: 5 });
  for (const l of wsdm.split("\n").filter((l) => /^2\d{3}-/.test(l))) {
    expect(l, "トラックのない行に空の括弧を出した").not.toMatch(/論文締切（\s*）/);
  }

  /* **悉皆** – トラックを持つ会議を一つづつ引き、行に出るトラックが**収録の中にある値**
   * だけである事を確かめる（でたらめを出さない）。*/
  const 收錄 = JSON.parse(readFileSync(join(REPO_ROOT, "data", "snapshot.json"), "utf8")) as {
    conferences: Array<Record<string, any>>;
  };
  const 值 = new Set<string>();
  const 會議 = new Set<string>();
  for (const c of 收錄.conferences) {
    for (const e of c.editions ?? []) {
      for (const dl of e.deadlines ?? []) {
        const t = String(dl.track ?? "").trim();
        if (t) {
          值.add(t);
          會議.add(String(c.key ?? ""));
        }
      }
    }
  }
  expect([...值], "トラックの値が読めない（この検查が空振り）").toEqual(
    expect.arrayContaining(["regular", "position"]),
  );
  expect(會議.size, "トラックを持つ会議が読めない").toBeGreaterThan(0);
  for (const key of 會議) {
    const 答 = await callAt("search_deadlines", {
      query: key,
      scope: "all",
      limit: 30,
      include_estimated: true,
      kinds: [],
    });
    for (const l of 答.split("\n").filter((l) => /^2\d{3}-/.test(l))) {
      /* 種別の欄の丸括弧（トラック）を拔く。 */
      const 種別の欄 = l.split(" | ")[1] ?? "";
      const m = /（([^）]+)）/.exec(種別の欄);
      if (m) {
        expect(值.has(m[1]), `${key} の行が收錄に無いトラック「${m[1]}」を出した`).toBe(true);
      }
    }
  }

  /* 行の形の說明に「種別の欄の丸括弧は別の物」と書く。 */
  const res = (await client.ask({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as {
    result?: { tools?: Array<{ name?: string; description?: string }> };
  };
  const 文 =
    (res.result?.tools ?? []).find((t) => t.name === "search_deadlines")?.description ?? "";
  expect(文, "種別の欄の丸括弧が別の物だと書いていない").toContain("トラック");
});

it("上流が差し替へた締切も札で言う（第 1037 回）", async () => {
  const edbt = await call("venue_info", { key: "edbt", scope: "all" });
  const 行 = edbt.split("\n").filter((l) => /^2\d{3}-/.test(l));
  const 差し替え = 行.filter((l) => l.includes("前に出ていた締切"));
  expect(差し替え.length, "差し替へた締切を言つていない").toBeGreaterThan(0);
  /* 文組みは同じ正本（`Recommender.deadlineShiftLineJa`）を使うので、画面と同し文に成る。 */
  expect(差し替え[0], "差し替への文が読めない").toMatch(
    /前に出ていた締切: \d{4}-\d{2}-\d{2}\([^)]*\) [\d:]* → \d{4}-\d{2}-\d{2}\([^)]*\) [\d:]*（延長後|前倒し）/,
  );
  /* **悉皆** – 上書きを持つ 24 会議全部が、行に差し替へを出す。 */
  const 收錄 = JSON.parse(readFileSync(join(REPO_ROOT, "data", "snapshot.json"), "utf8")) as {
    conferences: Array<Record<string, any>>;
  };
  const 會議 = new Set<string>();
  let 收錄の行 = 0;
  for (const c of 收錄.conferences) {
    for (const e of c.editions ?? []) {
      for (const dl of e.deadlines ?? []) {
        if (Array.isArray(dl.superseded_deadlines) && dl.superseded_deadlines.length) {
          會議.add(String(c.key ?? ""));
          收錄の行 += 1;
        }
      }
    }
  }
  expect(會議.size, "上書きを持つ会議が読めない").toBeGreaterThan(20);
  /* 記録は夜間の更新で増える。減つたら収録から消えて居る。 */
  expect(收錄の行, "差し替への記録が収録から減つた").toBeGreaterThanOrEqual(35);
  let 行の合計 = 0;
  for (const key of 會議) {
    const 答 = await call("venue_info", { key, scope: "all" });
    const n = 答
      .split("\n")
      .filter((l) => /^2\d{3}-/.test(l) && l.includes("前に出ていた締切")).length;
    expect(n, `${key} が差し替へを言つて居ない`).toBeGreaterThan(0);
    行の合計 += n;
  }
  expect(行の合計, "差し替への行が収録と合はない").toBe(收錄の行);

  /* 差し替への**無い**行は從つて通り（札を足さない）。 */
  const wsdm = await call("venue_info", { key: "wsdm", scope: "all" });
  for (const l of wsdm.split("\n").filter((l) => /^2\d{3}-/.test(l))) {
    expect(l, "差し替へのない行に札を出した").not.toContain("前に出ていた締切");
  }
});

it("会期の見直しの覺え書きも行に出す（第 1038 回）", async () => {
  const 收錄 = JSON.parse(readFileSync(join(REPO_ROOT, "data", "snapshot.json"), "utf8")) as {
    conferences: Array<Record<string, any>>;
  };
  const 版の覺え書き = new Map<string, string>();
  for (const c of 收錄.conferences) {
    for (const e of c.editions ?? []) {
      const note = String((e as any).event_review?.note ?? "").trim();
      const id = String((e as any).id ?? "");
      if (note && id) 版の覺え書き.set(id, note);
    }
  }
  expect(版の覺え書き.size, "覺え書きを持つ版が読めない（この検查が空振り）").toBe(7);

  /* 覺え書きを持つ版の会議を引き、行に覺え書きが出ている事を確かめる。 */
  const 會議 = new Set<string>();
  for (const c of 收錄.conferences) {
    for (const e of c.editions ?? []) {
      const note = String((e as any).event_review?.note ?? "").trim();
      if (note) 會議.add(String(c.key ?? ""));
    }
  }
  expect(會議.size, "覺え書きを持つ会議が読めない").toBe(7);
  for (const key of 會議) {
    const 答 = await call("venue_info", { key, scope: "all" });
    for (const l of 答.split("\n").filter((l) => /^2\d{3}-/.test(l))) {
      /* 行の会期の欄（`| 会期 … |`）に覺え書きが入つているか。 */
      const m = /\| 会期 ([^|]*?)（([^|]+?)） \| /.exec(l);
      if (!m) continue;
      /* 会期の日期の後ろの丸括弧は**二つ**在り得る（差し替への札は別欄）ので、
       * 覺え書きの中に版の id が入つているかで判斷する。 */
      const id = /（([a-z0-9][a-z0-9.'-]*)）\|/.exec(l)?.[1] ?? "";
      if (!版の覺え書き.has(id)) continue;
      expect(
        l.includes(`（${版の覺え書き.get(id)}）`),
        `${key} の行に覺え書きが出て居ない: ${l.slice(0, 120)}`,
      ).toBe(true);
    }
  }
  /* **悉皆の裏** – 覺え書きの**無い**版の行には足さない。 */
  const 無い = await call("venue_info", { key: "adma", scope: "all" });
  for (const l of 無い.split("\n").filter((l) => /^2\d{3}-/.test(l))) {
    if (l.includes("adma22") || l.includes("adma23")) {
      expect(l, "覺え書きのない版に足した").not.toContain("ADMA 2021年版を2022年2月に開催");
    }
  }
});

it("古い key（legacy_keys）でも会議を引ける（第 1039 回）", async () => {
  const 收錄 = JSON.parse(readFileSync(join(REPO_ROOT, "data", "snapshot.json"), "utf8")) as {
    conferences: Array<Record<string, any>>;
  };
  const 古い鍵 = new Map<string, string>();
  for (const c of 收錄.conferences) {
    for (const l of Array.isArray(c.legacy_keys) ? c.legacy_keys : []) {
      if (String(l ?? "").trim()) 古い鍵.set(String(l), String(c.key ?? ""));
    }
  }
  /* `fse` は 2 会議（fse-sc・fse-se）が同じ古い key を持つので、ユニークは 15 に成る
   * （重複は 16 件）。両方に「同じ古い key」がある事は venueMatch の曖昧さと同じ型 –
   * その場合は「どちらとも決められない」と答へるべきで、この検查ではそのまま通す。 */
  expect(古い鍵.size, "古い key が読めない（この検查が空振り）").toBe(15);

  /* **悉皆** – 古い key 全部が、会議を引ける（「収録に在りません」と言はない）。 */
  for (const [古い, 新] of 古い鍵) {
    const 答 = await call("venue_info", { key: 古い, scope: "all" });
    expect(答, `古い key「${古い}」で會議が引けない`).not.toContain("収録に在りません");
    /* 新しい key も言う（次の呼び出しでそれを使へる）。 */
    expect(答, `「${古い}」から新しい key が讀めない`).toContain(`key: ${新}`);
  }

  const cli = spawnSync(
    process.execPath,
    [join(REPO_ROOT, "src", "mcp.ts"), "venue", "ieee-admit-2026"],
    {
      encoding: "utf8",
      timeout: 60000,
    },
  );
  expect(cli.status, `CLI が落ちた: ${cli.stderr?.slice(0, 120)}`).toBe(0);
  expect(cli.stdout, "CLI が古い key を name として渡して仕舞つた").toContain("key: admit-2026");
  expect(cli.stdout, "CLI が「収録に在りません」と言つた").not.toContain("収録に在りません");
});

it("行に足した 3 つの値は、4 つの道具の行と説明に出る（第 1041 回）", async () => {
  /* 固定時計の側で呼ぶ: 実時計では closer の締切（2026-11-18・2026-12-22）が
   * 過ぎた途端に explain_word の行が消える（第 752 回と同じ扱い）。 */
  /* 第 1034・1035・1037 囘で**行**に推定の幅・トラック・差し替へを足した。**說明を
   * 更新し忘れていた** – 悉皆 2026-11-19: 4 つの道具のうち `search_deadlines` は
   * トラックだけ言つて居て、`list_upcoming`・`recommend_venues`・`explain_word` は
   * **三つとも黙つていた**。行だけ直しても、說明が「この欄は会期…」と書くだけなので、
   * AI は幅を期待しない。「同じ形がもう一箇所」のまた一つ。 */
  const res = (await client.ask({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as {
    result?: { tools?: Array<{ name?: string; description?: string }> };
  };
  const 文 = (n: string): string =>
    (res.result?.tools ?? []).find((t) => t.name === n)?.description ?? "";
  /* 直接書く 2 つ。 */
  for (const n of ["search_deadlines", "list_upcoming"]) {
    const d = 文(n);
    expect(d, `${n} の說明に推定期間が無い`).toContain("推定期間");
    expect(d, `${n} の説明にトラックが無い`).toContain("トラック");
    expect(d, `${n} の説明に差し替へが無い`).toContain("前に出ていた締切");
  }
  /* 残る 2 つは「`search_deadlines` と同じ欄」と參照している – その參照が実際に效く事を
   * **実物**で確かめる（說明だけ合つて居て行が出して居ない、の逆を防ぐ）。 */
  const 推薦 = await callAt("recommend_venues", { paper: "CLOSER の position", limit: 5 });
  const 推薦の行 = 推薦.split("\n").filter((l) => /^\d\. /.test(l));
  expect(推薦の行.length, "推薦の行が出ていない").toBeGreaterThan(0);
  expect(
    推薦の行.some((l) => /論文締切（[^）]+）/.test(l)),
    "推薦の行にトラックが出て居ない（search_deadlines と同じ欄の筈）",
  ).toBe(true);
  const 語 = await callAt("explain_word", { word: "closer" });
  const 語の行 = 語.split("\n").filter((l) => /^-\s*2\d{3}-/.test(l));
  expect(語の行.length, "explain_word の行が出ていない").toBeGreaterThan(0);
  for (const l of 語の行) {
    /* 差し替への札が出る筈（closer は 2026-11-18 が regular・2026-12-22 が position）。 */
    if (l.includes("closer")) {
      expect(l, "explain_word の行にトラックが出て居ない").toMatch(/論文締切（[^）]+）/);
    }
  }
});

it("端数の limit は黙つて切り捨てない（第 1043 回）", async () => {
  /* `0.9` は「1 以上では無い」ので第 878 囘の文（黙つて既定に戾さない）になる –
   * そちらで黙つて居ないのでこの対象外。 */
  const 小 = await call("search_deadlines", { query: "セキュリティ", limit: 0.9 });
  expect(小, "0.9 を黙つて扱つた").toContain("limit は 1 以上の数で指定してください");
  for (const 値 of [3.7, 2.5, 100.1]) {
    const 答 = await call("search_deadlines", { query: "セキュリティ", limit: 値 });
    expect(答, `limit: ${値} を默つて切り捨てた`).toContain(
      `（${値} は端数なので、${Math.floor(値)} として切りました）`,
    );
  }
  /* 整数は黙る（そのまま使う – 第 852 回と同じ決まり）。 */
  const 整數 = await call("search_deadlines", { query: "セキュリティ", limit: 3 });
  expect(整數, "整数の limit に斷りを出した").not.toContain("端数なので");
  /* 読めない値は第 878 囘の文（黙つて既定に戾さない）。 */
  const 讀めない = await call("search_deadlines", { query: "セキュリティ", limit: -5 });
  expect(讀めない, "読めない limit の文が消えた").toContain(
    "limit は 1 以上の数で指定してください",
  );

  /* 推薦も同じ。 */
  for (const 値 of [3.7, 2.5]) {
    const 答 = await call("recommend_venues", { paper: "分散システム", limit: 値 });
    expect(答, `推薦の limit: ${値} を默つて切り捨てた`).toContain(
      `（${値} は端数なので、${Math.floor(値)} として切りました）`,
    );
  }
  const 推薦の整數 = await call("recommend_venues", { paper: "分散システム", limit: 5 });
  expect(推薦の整數, "推薦の整数 limit に斷りを出した").not.toContain("端数なので");
});

it("端数と上限は両方続けて言う（第 1044 回）", async () => {
  const 帶 = (t: string): string => t.split("\n")[0] ?? "";
  for (const [名, 引數, 端數の文, 上限の文] of [
    [
      "list_upcoming",
      { days: 900.5 },
      "900.5 日は端数なので、900 日として切りました",
      "上限 400 を超えたので 400 日として切りました",
    ],
    ["list_upcoming", { days: 400.5 }, "400.5 日は端数なので、400 日として切りました", ""],
    ["list_upcoming", { days: 900 }, "", "上限 400 を超えたので 400 日として切りました"],
    ["list_upcoming", { days: 3.7 }, "3.7 日は端数なので、3 日として切りました", ""],
  ] as const) {
    const 頭 = 帶(await call(名, 引數));
    if (端數の文)
      expect(頭, `${名} ${JSON.stringify(引數)} の端數を言つて居ん`).toContain(端數の文);
    if (上限の文)
      expect(頭, `${名} ${JSON.stringify(引數)} の上限を言つて居ん`).toContain(上限の文);
    if (!端數の文)
      expect(頭, `${名} ${JSON.stringify(引數)} に端數の文を出した`).not.toContain("端数なので");
    if (!上限の文)
      expect(頭, `${名} ${JSON.stringify(引數)} に上限の文を出した`).not.toContain(
        "上限 400 を超えた",
      );
  }
  for (const [引數, 端數の文, 上限の文] of [
    [
      { query: "セキュリティ", limit: 999.9 },
      "999.9 は端数なので、999 として切りました",
      "上限 100 を超えたので 100 として切りました",
    ],
    [{ query: "セキュリティ", limit: 100.5 }, "100.5 は端数なので、100 として切りました", ""],
    [{ query: "セキュリティ", limit: 3.7 }, "3.7 は端数なので、3 として切りました", ""],
  ] as const) {
    const 頭 = 帶(await call("search_deadlines", 引數));
    if (端數の文) expect(頭, `${JSON.stringify(引數)} の端數を言つて居ん`).toContain(端數の文);
    if (上限の文) expect(頭, `${JSON.stringify(引數)} の上限を言つて居ん`).toContain(上限の文);
    if (!上限の文)
      expect(頭, `${JSON.stringify(引數)} に上限の文を出した`).not.toContain("上限 100 を超えた");
  }
  /* 推薦も両方。 */
  const 推薦 = 帶(await call("recommend_venues", { paper: "分散", limit: 999.9 }));
  expect(推薦, "推薦の上限を言つていない").toContain("上限 30 を超えた");
});

it("ヘルプの例は 7 つの道具を全部覆ひ、実際に效く（第 1046 回）", async () => {
  /* 例の実走は CLI の `--now` で固定時計にする: 実時計では収録の今後の行が尽きた途端に
   * `list_upcoming 30` の例が 0 件になり「使へない例」と誤つて落ちる
   * （2026-12-11 実測: 時計を 2029-01-01 へ進めると落ちた。第 752 回と同じ扱い）。 */
  const res = (await client.ask({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as {
    result?: { tools?: Array<{ name?: string }> };
  };
  const 道具 = (res.result?.tools ?? []).map((t) => String(t.name ?? ""));
  expect(道具.length, "道具が読めない").toBe(7);

  const 手引き = spawnSync(process.execPath, [join(REPO_ROOT, "src", "mcp.ts"), "--help"], {
    encoding: "utf8",
    timeout: 60000,
  });
  expect(手引き.status, `ヘルプが落ちた: ${手引き.stderr?.slice(0, 120)}`).toBe(0);
  const 例 = 手引き.stdout.split("\n").filter((l) => l.startsWith("  例: node src/mcp.ts "));
  expect(例.length, "例が読めない（この検查が空振り）").toBe(7);

  /* 全部の例が**效く**（0 件・知らない道具・落ちる、の何れでもない）。 */
  for (const l of 例) {
    const 引數 = l
      .replace("  例: node src/mcp.ts ", "")
      .split(" ")
      .filter((s) => s.length > 0);
    const r = spawnSync(
      process.execPath,
      [join(REPO_ROOT, "src", "mcp.ts"), ...引數, "--now", NOW_ARG],
      {
        encoding: "utf8",
        timeout: 60000,
      },
    );
    const 出た = r.stdout.split("\n")[0] ?? "";
    expect(r.status, `例が落ちた: ${l}`).toBe(0);
    expect(出た, `例が知らない道具を返した: ${l}`).not.toContain("知らない道具");
    /* 「130 件」の中の「0 件」に誤爆していた。先頭が 0 の
     * 件数（「0 件」・「: 0 件」）だけを「使へない例」と見る。 */
    expect(出た, `例が 0 件を返した（使へない例）: ${l} → ${出た.slice(0, 60)}`).not.toMatch(
      /(?:^|[^0-9])0 件/,
    );
  }

  /* 7 つの道具全部が例にある（漏れが無い）。 */
  for (const n of 道具) {
    /* 短い別名で例を書いている道具（ヘルプの例は人が打つので短い方が良い）。 */
    const 短い: Record<string, string> = {
      search_deadlines: "search",
      collection_stats: "stats",
      recommend_venues: "recommend",
    };
    const 烙印 = 短い[n] ?? n;
    /* 烙印の後ろは空白**または行末**（`stats` は引数が無いので行末）。 */
    const 一歡 = 例.some((l) => {
      const 打たれた = l.replace(/^\s*例: node src\/mcp\.ts\s*/, "");
      return 打たれた === 烙印 || 打たれた.startsWith(`${烙印} `);
    });
    expect(一歡, `${n} に例が無い`).toBe(true);
  }
});

it("推薦は論文の中の行数も切ったと言う（第 1050 回）", async () => {
  const T = "Title: 分散システムのスケジューリング";
  const 候補數 = async (行數: number): Promise<number> => {
    const paper =
      行數 === 1 ? T : [T, ...Array.from({ length: 行數 - 1 }, (_, i) => `filler ${i}`)].join("\n");
    const 答 = await call("recommend_venues", { paper, limit: 100 });
    return Number(答.match(/合う投稿先: ([\d,]+) 件/)?.[1]?.replace(/,/g, "") ?? "0");
  };

  /* 20 行以下は黙る（切つて居ない – 第 852 回と同じ決まり）。 */
  const 短い = await call("recommend_venues", { paper: T, limit: 3 });
  expect(短い, "短い論文に截りの文を出した").not.toContain("行のうち");

  /* 21 行以上は「論文の中の N 行のうち、最初の 20 行」と言う。 */
  for (const 行數 of [21, 25, 100, 1000]) {
    const paper = [T, ...Array.from({ length: 行數 - 1 }, (_, i) => `filler ${i}`)].join("\n");
    const 答 = await call("recommend_venues", { paper, limit: 3 });
    expect(答, `${行數} 行の論文に截りの文が無い`).toContain(
      `（論文の中の ${行數} 行のうち、最初の 20 行で調べました – 残りの行は参考にしていません）`,
    );
  }

  /* **截つた行を使う**ので、21 行以降は候補が変はらない（未截りだと 1,000 行で 0 件に
   * 成つていた – 軸が filler で壊ける）。 */
  const 二十一 = await 候補數(21);
  const 一百 = await 候補數(100);
  const 千 = await 候補數(1000);
  expect(二十一, "21 行で候補が読めない").toBeGreaterThan(0);
  expect(一百, "100 行と 21 行で候補が違う（未截りを使っている）").toBe(二十一);
  expect(千, "1,000 行で候補が 0 件に成つた（未截りを使っている）").toBe(二十一);

  /* 複数論文（25 件）は從つて通りの文（論文数で切る）。 */
  const 多 = Array.from({ length: 25 }, (_, i) => `論文${i} | kw${i}`).join("\n");
  const 複數 = await call("recommend_venues", { paper: 多, limit: 3 });
  expect(複數, "複数論文の截りの文が消えた").toContain("（25 行のうち、最初の 20 行（題名・概要）");
});

it("推定の幅は一つの正本から両方が出る（第 1053 回）", async () => {
  const R = (await import("../site/recommender.ts")).default;
  /* 正本の動き。 */
  expect(
    R.estimateWindowJa({
      estimated: true,
      estimate: { window_start: "2026-11-05", window_end: "2027-05-06" },
    }),
  ).toBe("推定期間 2026-11-05〜2027-05-06");
  /* 推定で無い・幅が無い時は空（黙る）。 */
  expect(
    R.estimateWindowJa({ estimated: false, estimate: { window_start: "a", window_end: "b" } }),
  ).toBe("");
  expect(R.estimateWindowJa({ estimated: true, estimate: {} })).toBe("");
  expect(R.estimateWindowJa({})).toBe("");

  /* MCP の行がその正本を通している（実物）。 */
  /* 会議は収録から選ぶ（実測 2026-11-08: ACML の推定行が無くなつた）。 */
  const 場 = 推定のある会議();
  const mcp = await callAt("search_deadlines", {
    query: 場.key,
    scope: "all",
    limit: 5,
    kinds: [],
    include_estimated: true,
  });
  const mcp行 = mcp.split("\n").filter((l) => l.includes("推定期間"));
  expect(mcp行.length, "MCP の行に幅が出ていない").toBeGreaterThan(0);
  expect(mcp行[0]).toMatch(/推定期間 \d{4}-\d{2}-\d{2}〜\d{4}-\d{2}-\d{2}/);

  /* **建造物**（`upcoming.md`）が同じ書式を出している – 両方が同じ正本を使うので、
   * べた書きの時代の「片方が古くなる」が起きない。 */
  const md = readFileSync(join(REPO_ROOT, "public", "upcoming.md"), "utf8");
  /* 散文の説明行（「『推定期間 A〜B』の形」）ではなく、**表の行**だけを見る。 */
  const md行 = md.split("\n").filter((l) => l.includes("推定期間") && l.startsWith("| "));
  expect(md行.length, "upcoming.md に幅が出ていない").toBeGreaterThan(0);
  for (const l of [...mcp行.slice(0, 3), ...md行.slice(0, 3)]) {
    expect(l).toMatch(/推定期間 \d{4}-\d{2}-\d{2}〜\d{4}-\d{2}-\d{2}/);
  }
});

it("時刻未確認の行は「いつ終はつたか」を言う（第 1055 回）", async () => {
  const R = (await import("../site/recommender.ts")).default;
  const D = 86400000;
  const now = Date.parse("2026-11-01T00:00:00Z");
  const mk = (t: number, tLast: number) => ({ dateOnly: true, t, tLast, localDate: "2026-10-11" });
  /* 正本の動き（3 状態 + null）。 */
  expect(R.dateOnlyStateJa(mk(now + 10 * D, now + 11 * D), now)).toBe("definitely-future");
  expect(R.dateOnlyStateJa(mk(now - D, now + D), now)).toBe("uncertain-on-date");
  expect(R.dateOnlyStateJa(mk(now - 11 * D, now - 10 * D), now)).toBe("definitely-past");
  expect(R.dateOnlyStateJa({ dateOnly: false, t: now, tLast: now }, now)).toBeNull();
  /* 邊境（その日にちょうど = uncertain・t が数で無い = null）。 */
  expect(R.dateOnlyStateJa(mk(now, now), now)).toBe("uncertain-on-date");
  expect(R.dateOnlyStateJa({ dateOnly: true }, now)).toBeNull();

  /* **実物** – 時刻未確認の行が「すでに終了している可能性」を言う。
   * 時計は 2026-12-01 に固定する（callPinned）。実時計では ICDE の未来行が
   * 過ぎ去ると「あと N 日」の前提が崩れる（第 982・988 回と同型）。 */
  const 答 = await callPinned("venue_info", { key: "stacs-2027-first", scope: "all" });
  const 行 = 答.split("\n").filter((l) => /^2\d{3}-/.test(l) && l.includes("時刻未確認"));
  expect(行.length, "時刻未確認の行が出ていない").toBeGreaterThan(0);
  const sourceRows = R.candidateRows(
    JSON.parse(readFileSync(join(REPO_ROOT, "data/snapshot.json"), "utf8")),
  ).filter((r) => r.conf.key === "stacs-2027-first" && r.dateOnly);
  for (const l of 行) {
    const row = sourceRows.find((r) => l.startsWith(String(r.localDate)));
    if (!row) throw new Error(`収録に行がありません: ${l}`);
    const state = R.dateOnlyStateJa(row, Date.parse("2026-12-01T00:00:00Z"));
    if (state === "definitely-past") expect(l).toContain("締切日経過");
    else if (state === "uncertain-on-date")
      expect(l).toContain("すでに終了している可能性があります");
    else expect(l).not.toContain("締切日経過");
    /* 二重に「（時刻未確認）」と並べない（重複は slops）。 */
    expect(l.split("（時刻未確認）").length - 1, "「（時刻未確認）」が重なっている").toBe(0);
  }
  /* **確認された時刻の行**は畫面と同じ「あと N 日」の札が付く。 */
  const icde = await callPinned("venue_info", { key: "icde", scope: "all" });
  const 確定 = icde.split("\n").filter((l) => /^2\d{3}-/.test(l) && /あと \d+ 日/.test(l));
  expect(確定.length, "確定の行に「あと N 日」が出ていない").toBeGreaterThan(0);
});

it("札の「未確認」は正本から取る（第 1058 回）", async () => {
  const R = (await import("../site/recommender.ts")).default;
  const 正本 = String(R.unconfirmedLabelJa() ?? "").trim();
  expect(正本, "正本が読めない").toBe("未確認");

  /* **実物** – 札の「未確認」が、正本と同じ値で出る。 */
  const 答 = await call("venue_info", { key: "stacs-2027-first", scope: "all" });
  expect(答, "札の「未確認」が出ていない").toContain("未確認");
  const 行 = 答.split("\n").filter((l) => /^2\d{3}-/.test(l));
  for (const l of 行) {
    for (const 欄 of l.split("|").slice(1)) {
      const 値 = 欄
        .trim()
        .replace(/（[^）]*）/g, "")
        .replace(/\s*https?:\/\/\S*/g, "")
        .trim();
      if (値.includes("未確")) {
        /* 「会期 未確認」・「ランク未確認」は欄名を添へる別の語。之れも正しい –
         * 確かめるのは「未確認」**その物**が立つ欄（場所・年数）だけ。 */
        if (値 !== "ランク未確認" && 値 !== "会期 未確認") {
          expect(値, "札が正本と違う").toBe(正本);
        }
      }
    }
  }
});

it("常時受付の行も版の識別子を持つ（第 1059 回）", async () => {
  const R = (await import("../site/recommender.ts")).default;
  const now = Date.parse("2026-11-19T00:00:00Z");
  const 品書 = JSON.parse(readFileSync(join(REPO_ROOT, "public", "catalog.json"), "utf8"));
  const 期刊行 = R.journalRows(品書.conferences, now) as Array<{
    ed: { id?: string };
    conf: { key?: string };
  }>;
  expect(期刊行.length, "常時受付の行が読めない（この検查が空振り）").toBeGreaterThan(0);
  for (const r of 期刊行) {
    expect(String(r.ed?.id ?? "").trim(), "常時受付の行に id がない").toBe(
      String(r.conf?.key ?? ""),
    );
    expect(String(r.ed?.id ?? ""), "空文字の id").not.toBe("");
  }

  /* **実物** – 推薦の行に「（undefined）」が出ない。 */
  const 答 = await call("recommend_venues", { paper: "ネットワーク", limit: 30 });
  expect(答, "推薦に「（undefined）」が出ている").not.toContain("（undefined）");
  expect(答, "推薦の行が出ていない").toMatch(/^1\. /m);
  /* 常時受付の行は「会期 該当なし」。 */
  const 常時 = 答.split("\n").filter((l) => /^\d\. /.test(l) && l.includes("常時受付"));
  for (const l of 常時) expect(l, "常時受付の行に会期が出ている").toContain("会期 該当なし");
});

it("読めない字を実答に出さない（第 1060 回）", async () => {
  /* 固定時計の側で呼ぶ: 実時計では今後の行が尽きると検索・一覧の行の文が答えから消え、
   * 行の組み立てに出る読めない字を見ずに通る（2026-12-12 実測: 主な 8 呼び出しの
   * 日付の行は固定時計 273 行・2029-01-01 では venue_info の 21 行だけ）。 */
  const 全部: Array<[string, Promise<string>]> = [
    ["search_deadlines", callAt("search_deadlines", { query: "セキュリティ", limit: 100 })],
    [
      "search_deadlines2",
      callAt("search_deadlines", {
        query: "ネットワーク",
        scope: "all",
        limit: 100,
        kinds: [],
        include_estimated: true,
      }),
    ],
    ["search_deadlines3", callAt("search_deadlines", { query: "", kind: "journal", scope: "all" })],
    ["list_upcoming", callAt("list_upcoming", { days: 400 })],
    ["venue_info", callAt("venue_info", { key: "icde", scope: "all" })],
    ["venue_info2", callAt("venue_info", { name: "a", scope: "all" })],
    ["explain_word", callAt("explain_word", { word: "セキュリティ" })],
    ["recommend_venues", callAt("recommend_venues", { paper: "分散システム", limit: 30 })],
    ["recommend_venues2", callAt("recommend_venues", { paper: "ネットワーク", limit: 30 })],
    ["collection_stats", callAt("collection_stats", {})],

    [
      "真偽に讀めない値",
      callAt("search_deadlines", { query: "セキュリティ", include_past: "zzz" }),
    ],
    ["推薦の端数", callAt("recommend_venues", { paper: "分散", limit: 3.7 })],

    ["venue key が對象", callAt("venue_info", { key: {} })],
    ["venue key が配列", callAt("venue_info", { key: [] })],
    ["venue key が數", callAt("venue_info", { key: 123 })],
    ["推薦 paper が對象", callAt("recommend_venues", { paper: {} })],
    ["推薦 paper が配列", callAt("recommend_venues", { paper: [] })],
    /* **種別の入口**。 */
    [
      "search kinds が對象の配列",
      callAt("search_deadlines", { query: "セキュリティ", kinds: [{}] }),
    ],
    ["list kind が對象", callAt("list_upcoming", { kind: {} })],
    ["list kinds が對象の配列", callAt("list_upcoming", { kind: [{}] })],
    /* **語の入口**。 */
    ["query が對象", callAt("search_deadlines", { query: {} })],
    ["word が對象", callAt("explain_word", { word: {} })],
  ];
  let 日付の行 = 0;
  for (const [名, 約束] of 全部) {
    const 答 = await 約束;
    日付の行 += 答.split("\n").filter((l) => /^2\d{3}-/.test(l)).length;
    for (const 字 of ["undefined", "NaN", "[object Object]", "[object Null]"]) {
      expect(答, `${名} の實答に「${字}」が出て居る`).not.toContain(字);
    }

    for (const 字 of ["\u503c"]) {
      expect(答, `${名} の實答に簡体字「${字}」が出て居る`).not.toContain(字);
    }
  }
  expect(日付の行, "日付の行が一つも無い（この検査が空振り）").toBeGreaterThan(0);
});

it("説明の欄数と実答の欄数が合う（第 1061 回）", async () => {
  const res = (await client.ask({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as {
    result?: { tools?: Array<{ name?: string; description?: string }> };
  };
  const 文 = (n: string): string =>
    (res.result?.tools ?? []).find((t) => t.name === n)?.description ?? "";
  for (const n of ["search_deadlines", "list_upcoming", "venue_info"]) {
    expect(文(n), `${n} の欄數が 6 つか 7 つに成つて居ん`).toContain("確認状態（ある場合）");
  }

  /* **実答** – 全部の行が 6 か 7 に割れる（札がある時だけ 7）。 */
  const 答 = await call("venue_info", { key: "icde", scope: "all" });
  const 行 = 答.split("\n").filter((l) => /^2\d{3}-/.test(l));
  expect(行.length, "締切の行が出ていない").toBeGreaterThan(0);
  for (const l of 行) {
    const 欄 = l.split("|").length;
    expect(欄, `欄の數が 6 か 7 でない（${欄}）: ${l.slice(0, 50)}`).toBeGreaterThanOrEqual(6);
    expect(欄, `欄の數が 6 か 7 でない（${欄}）: ${l.slice(0, 50)}`).toBeLessThanOrEqual(7);
  }
  /* **參照が效く** – `explain_word` の行も同じ 6 か 7 に割れる。 */
  /* 固定時計の側で呼ぶ: 実時計では「セキュリティ」の今後の行が尽きると此の輪が
   * 0 行に成る（2026-12-12 実測: 固定時計 3 行・2029-01-01 で 0 行）。 */
  const 語 = await callAt("explain_word", { word: "セキュリティ" });
  const 語の行 = 語.split("\n").filter((l) => /^-\s*2\d{3}-/.test(l));
  expect(語の行.length, "explain_word の行が出ていない（この検査が空振り）").toBeGreaterThan(0);
  for (const l of 語の行) {
    const 欄 = l.replace(/^-\s*/, "").split("|").length;
    expect(欄, `explain_word の欄の數が 6 か 7 でない（${欄}）`).toBeGreaterThanOrEqual(6);
    expect(欄, `explain_word の欄の數が 6 か 7 でない（${欄}）`).toBeLessThanOrEqual(7);
  }
});

it("型の違う数の引数は黙つて読み替へない（第 1063 回）", async () => {
  /* 固定時計の側で呼ぶ: 実時計では「セキュリティ」の行が 5 件を割つて
   * 「その値はそのまま使う」側が見えなくなる（第 752 回と同じ扱い）。 */
  /* 文字列の「5」は読めるが、**変へた事を言う**。 */
  const 文字 = await callAt("search_deadlines", { query: "セキュリティ", limit: "5" });
  expect(文字, "型を黙つて読み替へた").toContain(
    '／limit は数で指定してください（いま "5" – 数値に変換しました）',
  );
  /* その値はそのまま使う（5 件の表示に成る – 既定に戾さない）。 */
  expect(文字.split("\n").filter((line) => /^2\d{3}-/.test(line))).toHaveLength(5);

  /* **整数**は黙る（そのまま使う）。 */
  const 整數 = await callAt("search_deadlines", { query: "セキュリティ", limit: 5 });
  expect(整數, "整数に斷りを付けた").not.toContain("数値に変換しました");

  /* 読めない形（`"abc"`）は第 878 囮の文（変はない）。 */
  const abc = await callAt("search_deadlines", { query: "セキュリティ", limit: "abc" });
  expect(abc, "読めない形の文が消えた").toContain("limit は 1 以上の数で指定してください");
  expect(abc, "読めない形の文が違う").toContain('（いま "abc"）');

  /* **他の数の引数**も同じ（`days`・`within_days`）。 */
  const days = await callAt("list_upcoming", { days: "30" });
  expect(days, "days の型を黙つて読み替へた").toContain(
    '／days は数で指定してください（いま "30" – 数値に変換しました）',
  );
  const 窓 = await callAt("search_deadlines", { query: "セキュリティ", within_days: "30" });
  expect(窓, "within_days の型を黙つて読み替へた").toContain(
    '／within_days は数で指定してください（いま "30" – 数値に変換しました）',
  );
});

it("長すぎる語は切ったと言う（第 1076 回）", async () => {
  /* 400 字までは截らない（黙る – 第 852 囮と同じ決まり）。 */
  const ぴったり = await call("explain_word", { word: "x".repeat(400) });
  expect(ぴったり, "400 字を截つた").not.toContain("残りは参考にしていません");
  /* 401 字以上は截つて、その旨を言う。 */
  for (const 字 of [401, 1000, 10000]) {
    const 答 = await call("explain_word", { word: "x".repeat(字) });
    expect(答, `${字} 字を默つた`).toContain(
      `（${字} 字のうち、最初の 400 字（1 つの語として）で調べました – 残りは参考にしていません）`,
    );
  }
  /* 本物の語（短い）は変はない（截りの文を付けない）。 */
  for (const g of ["カメラレディ", "セキュリティ", "ネットワーク"]) {
    const 答 = await call("explain_word", { word: g });
    expect(答, `${g} に截りの文を付けた`).not.toContain("残りは参考にしていません");
    expect(答, `${g} の行數が變はつた`).toMatch(/素の照合で [0-9]+ 行/);
  }
});

it("検索語が長すぎても切ったと言う（第 1077 回）", async () => {
  /* 800 字までは黙る。 */
  const ぴったり = await call("search_deadlines", { query: "x".repeat(800), limit: 1 });
  expect(ぴったり, "800 字を截つた").not.toContain("残りの語は参考にしていません");
  /* 801 字以上は截つて、その旨を言う。 */
  for (const 字 of [801, 5000, 100000]) {
    const 答 = await call("search_deadlines", { query: "x".repeat(字), limit: 1 });
    expect(答, `${字} 字を默つた`).toContain(
      `（${字} 字のうち、最初の 800 字で調べました – 残りの語は参考にしていません）`,
    );
  }
  /* 本物の検索語は変はない（正式名・複数語は全部 800 字未滿）。 */
  for (const g of [
    "セキュリティ",
    "ネットワーク データベース 人工知能",
    "The 9th IEEE International Workshop on Big Spatial Data (BSD 2026)",
  ]) {
    const 答 = await call("search_deadlines", { query: g, limit: 3 });
    expect(答, `「${g}」に截りの文を付けた`).not.toContain("残りの語は参考にしていません");
  }
});

it("知らない種別は例を 3 つ出して残りは数える（第 1078 回）", async () => {
  /* 3 個以下は全部出す（数へる迄も無い）。 */
  const 三 = await call("search_deadlines", { query: "x", kinds: ["k1", "k2", "k3"] });
  expect(三, "3 個を全部出せていない").toContain("k1・k2・k3");
  expect(三, "3 個で「ほか」を付けた").not.toContain("ほか");
  /* 4 個以上は例 3 つ + 数。 */
  for (const [個, 數] of [
    [4, 1],
    [10, 7],
    [10000, 9997],
  ] as const) {
    const 答 = await call("search_deadlines", {
      query: "x",
      kinds: Array.from({ length: 個 }, (_, i) => `k${i}`),
    });
    expect(答, `${個} 個で例が出て居ん`).toContain("k0・k1・k2");
    expect(答, `${個} 個で殘りの數が出て居ん`).toContain(`**ほか ${數} 個**`);
    /* **全部は列舉しない** – 末尾の語は出て居ない。 */
    expect(答, `${個} 個を全部列舉した`).not.toContain(`k${個 - 1}・`);
  }
});

it("打たれた語が空で見えない（第 1080 回）", async () => {
  /* MCP の經路: key に存在しない語を渡す。 */
  const 答 = await call("venue_info", { key: "xxx" });
  expect(答, "打たれた語が見えない").toContain("その会議（key: `xxx`）は収録に在りません");
  expect(答, "空の key を見せている").not.toContain("key: ``");
  /* **CLI の經路**（人の入口 – `node src/mcp.ts venue xxx`）。 */
  const cli = spawnSync(process.execPath, [join(REPO_ROOT, "src", "mcp.ts"), "venue", "xxx"], {
    encoding: "utf8",
    timeout: 60000,
  });
  expect(cli.status, `CLI が落ちた: ${cli.stderr?.slice(0, 120)}`).toBe(0);
  expect(cli.stdout, "CLI で打たれた語が見えない").toContain(
    "その会議（name: `xxx`）は収録に在りません",
  );
  /* 両方空（省略）なら黙つて「ください」に落ちる。 */
  const 空 = await call("venue_info", {});
  expect(空, "空の時に key を表示した").not.toContain("その会議（key:");
  expect(空, "空の時の文が消えた").toContain(
    "key（会議の識別子）か name（会議名の一部）をください。",
  );
});

it("投稿トラックを MCP・ICS・Markdown で区別できる", async () => {
  /* MCP の計画の計画。 */
  const 答 = await call("venue_info", { key: "closer", scope: "all" });
  const 行 = 答.split("\n").filter((l) => /^2\d{3}-/.test(l));
  const 論文 = 行.filter((l) => l.includes("論文締切"));
  expect(論文.length, "別トラックの締切を読み取れない").toBe(2);
  expect(
    論文.some((l) => l.includes("論文締切（regular）")),
    "regular トラックが表示されていない",
  ).toBe(true);
  expect(
    論文.some((l) => l.includes("論文締切（position）")),
    "position トラックが表示されていない",
  ).toBe(true);
  /* **計画の計画（ICS）** – 計画の計画・計画の計画の両方。 */
  const ics = readFileSync(join(REPO_ROOT, "public", "deadlines.ics"), "utf8");
  expect(ics, "ICS に投稿トラックが表示されていない").toContain("CLOSER 2027：論文締切（regular）");
  expect(ics, "ICS に投稿トラックが表示されていない").toContain(
    "CLOSER 2027：論文締切（position）",
  );
  /* **計画の計画（計画の計画）** – 計画の計画の計画に入つている。 */
  const md = readFileSync(join(REPO_ROOT, "public", "upcoming.md"), "utf8");
  expect(md).toContain("[CLOSER 2027]");
  /* 計画の計画の計画（計画の計画）は計画の計画の計画の計画に計画の計画を計画の計画
   * に計画の計画している – 計画の計画の計画の計画を計画の計画に計画の計画する。 */
  expect(md).toMatch(/CLOSER 2027\][^|]*\| 論文締切（regular） \| R1/);
  expect(md).toMatch(/CLOSER 2027\][^|]*\| 論文締切（position） \| R1/);
});

it("投稿トラックのある複数の締切を MCP と ICS で区別できる", async () => {
  const 會議 = ["closer", "cpal", "eudat-conference"];
  for (const key of 會議) {
    const 答 = await call("venue_info", { key, scope: "all" });
    const 計畫の行 = 答
      .split("\n")
      .filter(
        (l) =>
          /^2\d{3}-/.test(l) &&
          /（(regular|position|first-intake|second-intake|proceedings|recent-spotlight)）/.test(l),
      );
    expect(計畫の行.length, `${key} に行が出て居ん`).toBeGreaterThan(0);
  }
  /* **ICS** – 計画の計画の計画の計画の中で瞬間を持つ計画の計画の計画の計画だけ。 */
  const ics = readFileSync(join(REPO_ROOT, "public", "deadlines.ics"), "utf8");
  for (const 語 of [
    "論文締切（regular）",
    "論文締切（position）",
    "論文締切（second-intake）",
    "論文締切（second-intake）",
    "採否通知（first-intake）",
  ]) {
    expect(ics, `ICS に「${語}」が出て居ん`).toContain(語);
  }
});

it("推薦の說明に「順位表に入る条件」を書く（第 1090 回）", async () => {
  const res = (await client.ask({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as {
    result?: { tools?: Array<{ name?: string; description?: string }> };
  };
  const 文 =
    (res.result?.tools ?? []).find((t) => t.name === "recommend_venues")?.description ?? "";
  expect(文, "順位表に入る条件が書かれていない").toContain("順位表に入る");
  expect(文, "実質の一致が条件だと書かれていない").toContain("実質的な一致がある");
  /* 変更の理由（證據が無い会議を薦めていた）も添へる – それが何を直したかが読める。 */
  expect(文, "何を直したかが書かれていない").toContain("証拠がない会議");
});

/* 畫面は分野を札で出し、配付の ICS も本文に `分野:` を書くのに、**MCP の行だけ出して
 * いなかった**（2026-10-17 実測: `search_deadlines` の構造化の行に `categories` が無く、
 * AI は「この締切はどの分野か」を会場ごとの別の呼び出しでしか知れなかった）。 */
it("search_deadlines の構造化の行に、分野を持つ（第 1107 回）", async () => {
  /* 固定時計の客で引く: 実時計では ACISP の今後の行が過ぎた途端に前提が崩れる
   * （scope: all でも未来の行は尽きる – 第 752 回と同じ扱い）。 */
  const R = (await import("../site/recommender.ts")).default;
  /* 画面も ICS も同じ語を使う（正本は `Recommender.categoryLabelJa`）。 */
  const 畫面 = readFileSync(join(REPO_ROOT, "site", "app.ts"), "utf8");
  expect(畫面, "一覧の分野の札が正本を呼んでいない").toContain("Recommender.categoryLabelJa");
  const ics = readFileSync(join(REPO_ROOT, "site", "ics.ts"), "utf8");
  expect(ics, "ICS の分野の語が正本を呼んでいない").toContain("Recommender.categoryLabelJa");

  /* `call` は本文だけを返すので、構造化の側は客の `ask` を直に見る。 */
  const 答 = (await fixedClient.ask({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "search_deadlines", arguments: { query: "ACISP", limit: 3, scope: "all" } },
  })) as { result?: { structuredContent?: { rows?: Array<Record<string, unknown>> } } };
  const rows = 答.result?.structuredContent?.rows;
  expect(rows?.length, "行が返らない（前提が崩れた）").toBeGreaterThan(0);
  const 行 = rows![0];
  expect(Array.isArray(行.categories), "行に categories が無い").toBe(true);
  expect(Array.isArray(行.categories_ja), "行に categories_ja が無い").toBe(true);
  expect((行.categories as string[]).length, "分野の鍵が空").toBeGreaterThan(0);
  /* 日本語は正本と同じ語（書き写すと、語を変えた日に片方だけ古くなる）。 */
  for (const key of 行.categories as string[])
    expect(行.categories_ja as string[], `${key} の日本語が正本と違う`).toContain(
      R.categoryLabelJa(key),
    );
});

/* 畫面の分野のチップに当たる絞り込みが、MCP の引数に無かった（種別・ランク・国内・
 * オンライン・締切までは有るのに、分野だけ抜けて居た – 2026-10-17 実測）。 */
it("search_deadlines の category が、畫面のチップと同じ分野で絞る（第 1108 回）", async () => {
  const 呼ぶ = async (引: Record<string, unknown>) =>
    (await client.ask({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "search_deadlines",
        arguments: { ...引, limit: 100, scope: "all", include_past: true },
      },
    })) as {
      result?: { structuredContent?: { total?: number; rows?: Array<Record<string, unknown>> } };
    };

  /* 鍵・畫面の札・英字の名のどれでも同じ結果になる（畫面のチップは鍵で動く）。 */
  const 鍵 = await 呼ぶ({ category: "security" });
  const 日本語 = await 呼ぶ({ category: "セキュリティ" });
  const 英字 = await 呼ぶ({ category: "Security and Privacy" });
  const 件数 = 鍵.result?.structuredContent?.total ?? 0;
  expect(件数, "分野で絞れて居ない（0 件）").toBeGreaterThan(0);
  expect(日本語.result?.structuredContent?.total, "日本語の札で絞れて居ない").toBe(件数);
  expect(英字.result?.structuredContent?.total, "英字の名で絞れて居ない").toBe(件数);
  /* 返った行は、その分野を持つ物だけ。 */
  for (const row of (鍵.result?.structuredContent?.rows ?? []).slice(0, 20))
    expect(row.categories as string[], "別の分野の行が混ざった").toContain("security");
  /* 別の分野とは別の行が返る（絞り込みが効いて居る事の裏取り – 語を省いた呼び出しは
   * 「検索語が空です」で返るので、比較の土台には使へない）。 */
  const 別 = await 呼ぶ({ category: "hpc" });
  for (const row of (別.result?.structuredContent?.rows ?? []).slice(0, 10))
    expect(row.categories as string[], "別の分野の行が混ざった（hpc）").toContain("hpc");
  /* 複数は「どれか」で絞る（畫面のチップと同じ）。 */
  const 複数 = await 呼ぶ({ categories: ["db", "hpc"] });
  expect(複数.result?.structuredContent?.total ?? 0, "複数の分野で絞れて居ない").toBeGreaterThan(
    件数,
  );
  /* 知らない値は黙って外さず、選べる値を言う。 */
  const 知らん = await call("search_deadlines", {
    category: "nonexistent",
    limit: 1,
    scope: "all",
  });
  expect(知らん, "知らない分野を黙って外した").toContain("知らない分野");
  expect(知らん, "選べる分野を言って居ない").toContain("security(セキュリティ)");
});

/* **MCP の既定の kind は、畫面の初期一覧より広い**（常時受付の期刊行も出す）。
 * 畫面は概要と論文だけを出し、常時受付は「種別」で選んだ時に出す。この差は
 * 意図した物である（常時受付も「投稿先」として探す物だから）が、**件数を畫面と
 * 比べる時に効く**ので、書いておく – 2026-10-17 実測: 「security」で畫面 32 件・
 * MCP 33 件（差は IEEE TDSC の常時受付）。 */
it("search_deadlines の既定の種別は、畫面より広い（常時受付を含む・第 1109 回）", async () => {
  const 引く = async (args: Record<string, unknown>) =>
    (await client.ask({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "search_deadlines", arguments: { ...args, limit: 100, scope: "screen" } },
    })) as {
      result?: { structuredContent?: { total?: number; rows?: Array<Record<string, unknown>> } };
    };

  const 既定 = await 引く({ query: "TDSC" });
  const rows = 既定.result?.structuredContent?.rows ?? [];
  expect(rows.length, "行が返らない（前提が崩れた）").toBeGreaterThan(0);
  /* 常時受付（journal）も既定で出る（畫面は「種別」で選んだ時にだけ出す – 其の差を書いた）。 */
  expect(
    rows.some((r) => r.kind === "journal"),
    "既定で常時受付を出さない（既定の kind が変わった？）",
  ).toBe(true);
  /* 概要と論文だけに絞れば、畫面の初期一覧と同じ範囲になる。 */
  const 畫面と同じ = await 引く({ query: "TDSC", kinds: ["abstract", "paper"] });
  expect(
    (畫面と同じ.result?.structuredContent?.rows ?? []).length,
    "kinds で絞っても常時受付が出る",
  ).toBe(0);
  /* 選べば出る（畫面の「種別」で「常時受付」を選ぶのと同じ）。 */
  const 期刊 = await 引く({ query: "TDSC", kind: "journal" });
  const 期刊行 = 期刊.result?.structuredContent?.rows ?? [];
  expect(期刊行.length, "kind: journal で常時受付を出せない").toBeGreaterThan(0);
  for (const r of 期刊行) expect(r.kind, "journal を指定したのに別の種別が出た").toBe("journal");
});

/* 配付カレンダーの UID を、AI が行から名指せるようにした（2026-10-17 まで、行から
 * カレンダーの予定へ渡る手掛かりが無かった）。**初期カタログの行にだけ**入る –
 * 収録全体の行は収録 snapshot（上流データ）から組むので、UID を持たない。 */
it("search_deadlines の行が、配付カレンダーの UID を持つ（第 1110 回）", async () => {
  /* 時計は固定（fixedClient）。配付カレンダー（public/）は固定時計で建てるので、窓の行も
   * 同じ時計で引く。実測 2026-12-02: 実時計では ACISP の窓の行（締切 2026-12-01）が
   * 過ぎて 0 件になり、この検査が落ちた。 */
  const 引く = async (scope: string) =>
    (await fixedClient.ask({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "search_deadlines", arguments: { query: "ACISP", limit: 3, scope } },
    })) as { result?: { structuredContent?: { rows?: Array<Record<string, unknown>> } } };

  const 畫面 = (await 引く("screen")).result?.structuredContent?.rows ?? [];
  expect(畫面.length, "行が返らない（前提が崩れた）").toBeGreaterThan(0);
  const uid = String(畫面[0].ics_uid ?? "");
  expect(uid, "初期カタログの行に ics_uid が無い").toMatch(/^kamiyobi-.+@kamiyobi$/);
  /* 同じ UID が配付のカレンダーにも在る（同じ締切を指している）。 */
  /* 配付のカレンダーは、此の検査が使つて居るのと同じ組み立て（`REPO_ROOT/public`）を讀む。 */
  const ics = readFileSync(join(REPO_ROOT, "public", "deadlines.ics"), "utf8").replace(
    /\r\n[ \t]/g,
    "",
  );
  expect(ics, "カレンダーに同じ UID の予定が無い").toContain(`UID:${uid}`);
  /* 収録全体の行でも、**品書に載っている締切**には同じ UID が付く（収録 snapshot には
   * 無いので、品書から引いている）。同じ締切が道具に依って UID を持ったり持たなかったり
   * しない事を、両方の scope で見る。 */
  const 全 = (await 引く("all")).result?.structuredContent?.rows ?? [];
  expect(全.length, "収録全体の行が返らない").toBeGreaterThan(0);
  expect(String(全[0].ics_uid ?? ""), "収録全体の行に UID が付かない（品書から引けていない）").toBe(
    uid,
  );
});

/* 分野の語は、MCP の中でも 1 つの正本（`Recommender.categoryLabelJa`）から取る。
 * `venue_info` の「分野:」の行と `search_deadlines` の `categories_ja` が別々の語を持つと、
 * 同じ会議について AI が 2 通りの言い方をする（画面のチップとも食い違う）。 */
it("MCP の中でも、分野の語は 1 つの正本から取る（第 1111 回）", async () => {
  /* 同じ正本を呼んでいる事（書き写しではない事の裏取り）。 */
  const src = readFileSync(join(REPO_ROOT, "src", "mcp.ts"), "utf8");
  expect(src, "venue_info の分野が正本を呼んでいない").toContain(
    "Recommender.categoryLabelJa(key)",
  );
  /* 両方の道具が、同じ会議について同じ語を同じ順で言う。 */
  /* 時計は固定（callAt / fixedClient）。実測 2026-12-02: 実時計では acisp の窓の行が
   * 締切（2026-12-01）を過ぎて消え、前提が崩れてこの検査が落ちた。 */
  for (const key of ["acisp", "sc"]) {
    const v = await callAt("venue_info", { key, scope: "all" });
    const 分野 = (v.match(/分野: ([^\n]*)/) ?? [])[1] ?? "";
    expect(分野, `${key} の分野が空`).not.toBe("");
    const s = (await fixedClient.ask({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "search_deadlines", arguments: { query: key, limit: 1, scope: "screen" } },
    })) as { result?: { structuredContent?: { rows?: Array<Record<string, unknown>> } } };
    const row = (s.result?.structuredContent?.rows ?? [])[0];
    expect(row, `${key} の行が search_deadlines に無い（前提が崩れた）`).toBeTruthy();
    const 語 = row!.categories_ja as string[];
    expect(Array.isArray(語), `${key} の categories_ja が配列でない`).toBe(true);
    expect(分野, `${key}: venue_info と search_deadlines の分野の語が違う`).toBe(語.join("・"));
  }
});

/* `list_upcoming` の締切の行にも、同じ UID を付ける（2026-10-17 実測: 此方には 1 つも
 * 無く、`search_deadlines` の初期カタログの行にだけ在った – 同じ締切が道具に依って
 * UID を持ったり持たなかったりすると、AI が「カレンダーのどの予定か」を言へない）。 */
it("list_upcoming の締切の行にも、カレンダーの UID が付く（第 1112 回）", async () => {
  /* 固定時計の側で呼ぶ: 実時計では収録の今後の行が尽きた途端に前提が崩れる
   * （2026-12-11 実測: 時計を 2029-01-01 へ進めると落ちた。第 752 回と同じ扱い）。 */
  const r = (await fixedClient.ask({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "list_upcoming", arguments: { days: 60, limit: 100 } },
  })) as {
    result?: { structuredContent?: { items?: Array<Record<string, unknown>> } };
  };
  const 締切 = (r.result?.structuredContent?.items ?? []).filter((x) => x.kind);
  expect(締切.length, "締切の行が返らない（前提が崩れた）").toBeGreaterThan(0);
  const 付いた = 締切.filter((x) => typeof x.ics_uid === "string" && x.ics_uid);
  expect(付いた.length, "締切の行に 1 つも UID が付かない").toBeGreaterThan(0);
  /* 付いた UID は、實際に配付のカレンダーに在る。 */
  const ics = readFileSync(join(REPO_ROOT, "public", "deadlines.ics"), "utf8").replace(
    /\r\n[ \t]/g,
    "",
  );
  for (const row of 付いた.slice(0, 10))
    expect(ics, `${row.ics_uid} がカレンダーに無い`).toContain(`UID:${row.ics_uid}`);
});

/* 三つの道具（`search_deadlines`・`list_upcoming`・`venue_info`）の構造化の行は、
 * 同じ組み立て（`structuredDeadline`）を使う。**同じ締切に同じ UID**が付く事を、
 * 會場の側からも見る（2026-10-17 実測: `venue_info` の rows にも UID が在る）。 */
it("venue_info の締切の行にも、カレンダーの UID が付く（第 1113 回）", async () => {
  const r = (await client.ask({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "venue_info", arguments: { key: "icde", scope: "all" } },
  })) as { result?: { structuredContent?: { rows?: Array<Record<string, unknown>> } } };
  const rows = r.result?.structuredContent?.rows ?? [];
  expect(rows.length, "締切の行が返らない（前提が崩れた）").toBeGreaterThan(0);
  const 付いた = rows.filter((x) => typeof x.ics_uid === "string" && x.ics_uid);
  expect(付いた.length, "venue_info の行に 1 つも UID が付かない").toBeGreaterThan(0);
  const ics = readFileSync(join(REPO_ROOT, "public", "deadlines.ics"), "utf8").replace(
    /\r\n[ \t]/g,
    "",
  );
  for (const row of 付いた.slice(0, 5))
    expect(ics, `${row.ics_uid} がカレンダーに無い`).toContain(`UID:${row.ics_uid}`);
});

/* 會期の行（`type: event`）にも、締切の行と同じ欄を揃へる（2026-10-17 実測: 締切の行には
 * `categories`・`rank`・`domestic` が在るのに、會期の行には 1 つも無かつた – 「今度開かれる
 * 私の分野の會議」を AI が答えられない）。 */
it("list_upcoming の會期の行にも、締切と同じ欄がある（第 1114 回）", async () => {
  /* 固定時計の側で呼ぶ: 実時計では収録の今後の行が尽きた途端に前提が崩れる
   * （2026-12-11 実測: 時計を 2029-01-01 へ進めると落ちた。第 752 回と同じ扱い）。 */
  const r = (await fixedClient.ask({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "list_upcoming", arguments: { days: 180, limit: 100 } },
  })) as {
    result?: { structuredContent?: { items?: Array<Record<string, unknown>> } };
  };
  const 會期 = (r.result?.structuredContent?.items ?? []).filter((x) => x.type === "event");
  expect(會期.length, "會期の行が返らない（前提が崩れた）").toBeGreaterThan(0);
  const 分野付き = 會期.filter(
    (x) => Array.isArray(x.categories) && (x.categories as string[]).length,
  );
  expect(分野付き.length, "分野を持つ會期の行が無い（前提が崩れた）").toBeGreaterThan(10);
  for (const row of 分野付き.slice(0, 20)) {
    expect(Array.isArray(row.categories_ja), "categories_ja が無い").toBe(true);
    expect((row.categories_ja as string[]).length, "categories と categories_ja の數が違う").toBe(
      (row.categories as string[]).length,
    );
    expect(row, "rank の欄が無い").toHaveProperty("rank");
    expect(typeof row.domestic, "domestic が真偽値でない").toBe("boolean");
    expect(row, "full_name の欄が無い").toHaveProperty("full_name");
    /* 締切の行と同じ語（正本は `categoryLabelJa`）。 */
    const R = (await import("../site/recommender.ts")).default;
    for (const key of row.categories as string[])
      expect(row.categories_ja as string[]).toContain(R.categoryLabelJa(key));
  }
});

/* 行から画面の深いリンク（`index.html?row=…`）を組める事を、道具の説明に書いた。
 * 鍵の形は `<venue key>|<year>|<kind>|<ミリ秒>` で、ミリ秒は `utc`（時刻のある行）か
 * `uncertainty.earliest_utc`（日付のみの行）– **畫面が自分で作る鍵と同じ物**である
 * （2026-10-17 実測: 畫面の鍵 1787565600000 は、その行の `earliest_utc` と一致した）。 */
it("search_deadlines の行が、画面の深いリンクを組める欄を持つ（第 1115 回）", async () => {
  /* 固定時計の客で引く: 実時計では画面の窓の今後の行が尽きた途端に前提が崩れる
   * （第 752 回と同じ扱い）。 */
  const r = (await fixedClient.ask({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: {
      name: "search_deadlines",
      arguments: { query: "2027", limit: 20, scope: "screen" },
    },
  })) as { result?: { structuredContent?: { rows?: Array<Record<string, unknown>> } } };
  const rows = r.result?.structuredContent?.rows ?? [];
  expect(rows.length, "行が返らない（前提が崩れた）").toBeGreaterThan(0);
  let 組めた = 0;
  for (const row of rows) {
    const ミリ秒 = row.utc
      ? Date.parse(String(row.utc))
      : Date.parse(String((row.uncertainty as Record<string, unknown> | null)?.earliest_utc ?? ""));
    if (!Number.isFinite(ミリ秒)) continue;
    const 鍵 = `${row.venue_key}|${row.year}|${row.kind}|${ミリ秒}`;
    /* 形が合っている（畫面が受け取る物と同じ形）。 */
    expect(鍵, "深いリンクの鍵の形が違う").toMatch(/^[^|]+\|\d{4}\|[a-z_]+\|\d+$/);
    組めた++;
  }
  expect(組めた, "深いリンクを組める行が 10 件未満（前提が崩れた）").toBeGreaterThan(10);
  /* 説明にも書いてある（AI が索引を読まずに組める様に）。 */
  const tools = (await client.ask({ jsonrpc: "2.0", id: 2, method: "tools/list" })) as {
    result?: { tools?: Array<{ name: string; description?: string }> };
  };
  const t = tools.result?.tools?.find((x) => x.name === "search_deadlines");
  expect(t?.description, "深いリンクの組み方を説明していない").toContain("index.html?row=");
});

/* **収録の全体の出所を名指して書く。** MCP の `scope: all` は収録の元データ
 * （`data/snapshot.json`）を読む。公開している `data.json` は重複をまとめた後なので行数が
 * 違う（実測 2026-10-17: 元データ 5,069 行に対し、公開の `data.json` は 4,990 行）。
 * この違いを書かずに置くと、AI が「画面の件数と合わない」と誤った報告をする。 */
it("collection_stats が、収録の出所と件数を実際のファイルと合わせて言う（第 1116 回）", async () => {
  const 文 = await call("collection_stats", {});
  /* **言った出所のファイル**と突き合わせる（今は収録の元データ。將來どちらへ變へても、
   * 名指した方を讀むので檢查は成り立つ – 出所を言はない實装に成つたら落ちる）。 */
  const 出所 = /収録（([^）]+)）/.exec(文)?.[1] ?? "";
  expect(出所, "収録の出所を名指していない").not.toBe("");
  const 元 = JSON.parse(readFileSync(join(REPO_ROOT, 出所), "utf8")) as {
    conferences?: Array<{ editions?: Array<{ deadlines?: unknown[] }> }>;
  };
  const 会議 = (元.conferences ?? []).length;
  const 版 = (元.conferences ?? []).reduce((n, c) => n + (c.editions ?? []).length, 0);
  const 締切 = (元.conferences ?? []).reduce(
    (n, c) => n + (c.editions ?? []).reduce((m, e) => m + (e.deadlines ?? []).length, 0),
    0,
  );
  expect(会議, "元データの会議が 100 未満（前提が崩れた）").toBeGreaterThan(100);
  expect(文, `会議の数が元データと違う（${会議} のはず）`).toContain(`会議 ${会議} 件`);
  expect(文, `版の数が元データと違う（${版} のはず）`).toContain(`版 ${版} 件`);
  expect(文, `締切の行数が元データと違う（${締切} のはず）`).toContain(
    `締切の行 ${締切.toLocaleString("en-US")} 行`,
  );
});

/* カレンダーの UID は、**カレンダーに予定がある締切**に付く。遠い締切（初期カタログの窓の
 * 外）は公開の `data.json` にしか UID が無いので、そちらからも引く（実測 2026-10-17:
 * 元データの 5,069 行に UID は 1 つも無く、公開の側から 928 行へ補へた）。 */
it("窓の外の締切にも、カレンダーの UID が付く（第 1117 回）", async () => {
  /* 見本の選定は生成時刻（固定時計）の窓が基準なので、引く側も同じ時計の客に
   * 揃える。実時計では見本の締切が過ぎた途端に返らなくなる。 */
  /* 窓（生成から 180 日）の外にある締切を、公開の `data.json` から 1 つ選ぶ。 */
  const 公開 = JSON.parse(readFileSync(join(REPO_ROOT, "public", "data.json"), "utf8")) as {
    window?: { upcoming_days?: number };
    generated_at?: string;
    conferences?: Array<{
      key?: string;
      title?: string;
      editions?: Array<{
        id?: string;
        estimated?: boolean;
        deadlines?: Array<Record<string, unknown>>;
      }>;
    }>;
  };
  const 窓の果て =
    Date.parse(String(公開.generated_at ?? "")) + (公開.window?.upcoming_days ?? 180) * 86400000;
  let 見本: { 語: string; 版: string; 種別: string; 回: number; uid: string } | null = null;
  for (const c of 公開.conferences ?? [])
    for (const e of c.editions ?? [])
      for (const dl of e.deadlines ?? []) {
        /* 推定の版は既定で出ない（檢索の既定と同じ條件にする）。 */
        if (e.estimated === true) continue;
        const t = typeof dl.utc === "string" ? Date.parse(dl.utc) : Number.NaN;
        if (!Number.isFinite(t) || t <= 窓の果て) continue;
        if (typeof dl.ics_uid !== "string" || !dl.ics_uid) continue;
        見本 = {
          語: String(c.title ?? c.key ?? ""),
          版: String(e.id ?? ""),
          種別: String(dl.kind ?? ""),
          回: Number(dl.round ?? 1),
          uid: dl.ics_uid,
        };
        break;
      }
  expect(見本, "窓の外に UID を持つ締切が無い（前提が崩れた）").not.toBeNull();

  const r = (await fixedClient.ask({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: {
      name: "search_deadlines",
      arguments: { query: 見本!.語, limit: 100, scope: "all" },
    },
  })) as { result?: { structuredContent?: { rows?: Array<Record<string, unknown>> } } };
  /* **同じ行**を選ぶ（版だけで選ぶと、同じ版の別の回を拾って別の UID と比べてしまう –
   * 実測 2026-10-17 に VLDB 2027 でそれをやった）。 */
  const 行 = (r.result?.structuredContent?.rows ?? []).find(
    (x) => x.edition_id === 見本!.版 && x.kind === 見本!.種別 && Number(x.round ?? 1) === 見本!.回,
  );
  expect(行, `窓の外の版（${見本!.版}）が返らない`).toBeTruthy();
  expect(String(行!.ics_uid ?? ""), "窓の外の締切に UID が付かない").toBe(見本!.uid);
});

/* README は人（研究者）が読む。MCP の `scope` の説明が索引と道具の説明にだけ直って、
 * README が古いままだと、**「収録の全体」という同じ語で違う数を答える**状態に戻る
 * （第 55 回に直した型）。README の文が、実際に読んでいるファイルを名指しているかを見る。 */
it("README の scope の説明が、実際に読んでいるファイルを名指している（第 1118 回）", async () => {
  const 文 = await call("collection_stats", {});
  const 出所 = /収録（([^）]+)）/.exec(文)?.[1] ?? "";
  expect(出所, "collection_stats が収録の出所を名指していない").not.toBe("");
  const readme = readFileSync(join(REPO_ROOT, "README.md"), "utf8");
  const 行 = readme.split("\n").find((l) => l.includes('scope: "all"')) ?? "";
  expect(行, "README に scope の説明が無い").not.toBe("");
  expect(行, `README が ${出所} を名指していない`).toContain(出所);
  /* 画面が読む物（公開の `data.json`）との違いも書いてある（数を比べる時のため）。 */
  expect(行, "公開のデータと違う事を書いていない").toContain("data.json");
});

it("月の語の後ろに語が続いても、判定はその月だけと言う（年全体と名乗らない）", async () => {
  const 答 = await call("search_deadlines", { query: "来月の国内研究会", limit: 1 });
  const 判定 = 答.split("\n").find((l) => l.startsWith("判定: ")) ?? "";
  expect(判定, "判定の行が無い").toMatch(/^判定: \d{4}年\d{1,2}月 = \d{4}年\d{1,2}月の締切/u);
  expect(判定).toContain("その月だけ");
  // 以前は問いが月で終わらないため「2026年 = 2026年の締切（1〜12 か月）」と出していた。
  expect(判定).not.toContain("1〜12 か月");
});

it("「国際会議」は国内研究会・国内シンポジウム以外の会議として引く（名前の International に頼らない）", async () => {
  /* 時計は固定（fixedClient / callAt）。前提（ネットワークに国内の行がある）は実時計では
   * 崩れる – 実測 2026-12-07: 国内の研究会の行は 2026 年内の締切が過ぎると 0 件になり、
   * main・data 更新 branch のどちらの収録でもこの検査が落ちた（PR #981 の CI）。 */
  type 行 = {
    venue_key?: string;
    edition_id?: string;
    domestic?: boolean;
    kind?: string;
    utc?: string;
  };
  const 引く = async (query: string, id: number): Promise<行[]> => {
    const 答 = (await fixedClient.ask({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: "search_deadlines", arguments: { query, limit: 400, scope: "all" } },
    })) as { result?: { structuredContent?: { rows?: 行[] } } };
    return 答.result?.structuredContent?.rows ?? [];
  };
  const 鍵 = (r: 行) => `${r.venue_key}|${r.edition_id}|${r.kind}|${r.utc}`;
  const 全部 = await 引く("ネットワーク", 31);
  const 国際 = await 引く("ネットワークの国際会議", 32);
  expect(
    全部.some((r) => r.domestic),
    "前提（ネットワークに国内の行がある）が崩れた",
  ).toBe(true);
  expect(国際.length, "国際会議で 0 行").toBeGreaterThan(0);
  // 国内の行と、会議ではない論文誌・特集号を除いた物と同じ（SenSys・NOMS の様に名前に
  // International の無い会議も残る）。特集号の行の kind は「論文締切」になるので、
  // 収録のタグ（special-issue）で判定する — 実測 2026-12-07: IEEE Network / WCM の
  // 特集号 2 件が固定時計では「全部」に入り、実時計では両側から落ちて見えなかった。
  const 収録 = JSON.parse(readFileSync(join(REPO_ROOT, "data", "snapshot.json"), "utf8")) as {
    conferences?: Array<{ key?: string; tags?: string[] }>;
  };
  const 特集号 = new Set(
    (収録.conferences ?? [])
      .filter((c) => (c.tags ?? []).includes("special-issue"))
      .map((c) => c.key),
  );
  expect(
    全部.some((r) => r.kind === "journal"),
    "前提（論文誌の行がある）が崩れた",
  ).toBe(true);
  expect(国際.map(鍵).sort()).toEqual(
    全部
      .filter((r) => !r.domestic && r.kind !== "journal" && !特集号.has(r.venue_key))
      .map(鍵)
      .sort(),
  );
  const 本文 = await callAt("search_deadlines", { query: "ネットワークの国際会議", limit: 1 });
  expect(本文).toContain("「国際会議」は国内研究会・国内シンポジウム以外の会議で探しています");
});

it("推薦の並びと参考点の違い、意味検索への切り替え方を言う", async () => {
  const 答 = await call("recommend_venues", {
    paper: "GPUクラスタにおける深層学習ジョブのスケジューリング",
    limit: 5,
  });
  expect(答).toContain("論文と募集分野の一致順");
  expect(答).toContain("参考点は一致評価の参考値で、順位や採択の見込みを表す値ではありません");
  // 語の一致だけで答えた時は、意味検索を使う引数を名指す（道具の説明と同じ名前）。
  expect(答).toContain('retrieval: "semantic" を指定してください');
});

it("rank に尺度の名（`CCF A`）を付けると、その尺度の等級だけで絞る", async () => {
  /* 固定時計の側で呼ぶ: 実時計では CCF A の今後の行が尽きて空振りする
   * （第 752 回と同じ扱い。NOW では CCF A 72 行・等級だけは上限の 100 行）。 */
  /* 2026-10-18 – AI の初回利用の試しで、「CCF A」が CCF B・C の行（CORE A など別の尺度で A の行）まで
   * 返した。尺度の名が付いていれば其の尺度だけを見る。等級だけ（`A`）はどの尺度でも当たる。 */
  const rows = (text: string) =>
    text.split("\n").filter((line) => /CCF .*・CORE .*・THCPL /.test(line));
  const ccf = rows(await callAt("search_deadlines", { rank: "CCF A", limit: 100 }));
  expect(ccf.length, "「CCF A」の行が無い（検査が空振り）").toBeGreaterThan(0);
  for (const line of ccf) expect(line, "CCF が A でない行が混ざった").toMatch(/CCF A・/);
  const any = rows(await callAt("search_deadlines", { rank: "A", limit: 100 }));
  expect(any.length, "等級だけは全尺度で当たる").toBeGreaterThan(ccf.length);
  const core = rows(await callAt("search_deadlines", { rank: "core:A*", limit: 100 }));
  expect(core.length).toBeGreaterThan(0);
  for (const line of core) expect(line).toMatch(/CORE A\*・/);
  expect(await callAt("search_deadlines", { rank: "CCF A", limit: 1 })).toContain("ランク CCF A");
});

/* 「投稿先を探す」のカードは会場のランク（CCF・CORE・THCPL）を札で出す。MCP の構造化の行に
 * はランクが無く、AI は会場ごとに `venue_info` を呼ばないとランクを知れなかった
 * （本文の行には出ていた）。`rank` は 1 起点の順位なので、会場のランクは別の名前にする。 */
it("recommend_venues の構造化の行に、会場のランクを持つ（`rank` は順位のまま）", async () => {
  const 答 = (await client.ask({
    jsonrpc: "2.0",
    id: 61,
    method: "tools/call",
    params: {
      name: "recommend_venues",
      arguments: { paper: "Low-Latency Networking | network", limit: 10 },
    },
  })) as { result?: { structuredContent?: { rows?: Array<Record<string, unknown>> } } };
  const rows = 答.result?.structuredContent?.rows ?? [];
  expect(rows.length, "行が返らない（前提が崩れた）").toBeGreaterThan(0);
  rows.forEach((row, index) => {
    expect(row.rank, "`rank` が順位でなくなった").toBe(index + 1);
    expect("venue_rank" in row, "行に venue_rank が無い").toBe(true);
    const rank = row.venue_rank as Record<string, unknown> | null;
    if (!rank) return;
    for (const scale of Object.keys(rank))
      expect(["ccf", "core", "thcpl"], `知らない尺度: ${scale}`).toContain(scale);
  });
  expect(
    rows.some((row) => row.venue_rank && Object.keys(row.venue_rank as object).length > 0),
    "ランクのある会議が 1 件も無い（検査が空振り）",
  ).toBe(true);
  // 説明文にも欄を書く（構造化の欄は説明が契約 – 第 1008 回と同じ約束）。
  const 一覧 = (await client.ask({ jsonrpc: "2.0", id: 62, method: "tools/list" })) as {
    result?: { tools?: Array<{ name?: string; description?: string }> };
  };
  const 説明 =
    (一覧.result?.tools ?? []).find((tool) => tool.name === "recommend_venues")?.description ?? "";
  expect(説明, "説明に venue_rank を書いていない").toContain("venue_rank");
});

/* 画面の推薦モードには「ランク」の欄がある（2026-10-18）。MCP の推薦だけが rank を
 * 「無視した絞り込み」として返していたので、同じ判定（`rankGradeJa`・`rankScaleJa`・
 * `rankMatches`）で候補を絞る。 */
it("recommend_venues の rank は、会場のランクで候補を絞る（尺度の名も受ける）", async () => {
  const 論文 = "Distributed Systems | distributed, systems";
  const 件数 = (text: string) =>
    Number(/に合う投稿先: ([\d,]+) 件/.exec(text)?.[1]?.replace(/,/g, "") ?? -1);
  const 全部 = await call("recommend_venues", { paper: 論文, limit: 30 });
  const 絞つた = await call("recommend_venues", { paper: 論文, limit: 30, rank: "A*" });
  const 尺度付き = await call("recommend_venues", { paper: 論文, limit: 30, rank: "CCF A" });
  expect(件数(全部), "前提（候補がある）が崩れた").toBeGreaterThan(0);
  expect(件数(絞つた), "rank で絞れていない").toBeLessThan(件数(全部));
  expect(絞つた, "頭にランクを書いていない").toContain("／ランク A*");
  expect(尺度付き).toContain("／ランク CCF A");
  // 構造化の行も、その等級を持つ会議だけになる（`venue_rank` で確かめる）。
  const 構造 = (await client.ask({
    jsonrpc: "2.0",
    id: 71,
    method: "tools/call",
    params: { name: "recommend_venues", arguments: { paper: 論文, limit: 30, rank: "A*" } },
  })) as {
    result?: {
      structuredContent?: { ignored_filters?: string[]; rows?: Array<Record<string, unknown>> };
    };
  };
  const rows = 構造.result?.structuredContent?.rows ?? [];
  expect(rows.length, "構造化の行が無い").toBeGreaterThan(0);
  for (const row of rows) {
    const rank = row.venue_rank as Record<string, string> | null;
    const 等級 = Object.values(rank ?? {});
    expect(
      等級.some((grade) => grade.replace("＊", "*") === "A*"),
      "A* でない会議が混ざった",
    ).toBe(true);
  }
  expect(
    構造.result?.structuredContent?.ignored_filters ?? [],
    "rank を今も無視している",
  ).not.toContain("rank");
  // 知らない等級は、締切検索と同じ断り方で 0 件。
  const 知らない = await call("recommend_venues", { paper: 論文, limit: 30, rank: "Z" });
  expect(知らない).toContain("知らないランク（等級は");
  expect(件数(知らない)).toBe(0);
});
