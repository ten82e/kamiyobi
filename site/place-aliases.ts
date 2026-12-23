/*
 * place-aliases.js — 国名・都市名の日本語の打ち方を、収録の表記へ寄せる表
 *
 * `recommender.js` が読む。表の条目は検索しの寄せ先だけで、収録データの側は変へて居らん。
 * 条目の增減は、検索し 0 件の実測を数へてからこのファイルで行ふ。一行一条目。
 * 三つの検査がこの書式を前提に読んでいる（`tests/place_alias_parity.test.ts`、
 * `tests/place_spelling_variants.test.ts`、`tests/place_query_alias.test.ts`）。
 */
export const PLACE_QUERY_ALIASES_JA: string[][] = [
  // LCN 2027 2026-12-23: a city that reached five recorded rows.
  ["デイトナビーチ", "daytona beach"],
  // Published-data refresh 2026-12-07: cities that reached five recorded rows.
  ["合肥", "hefei"],
  ["ホーフェイ", "hefei"],
  // Published-data refresh 2026-11-25: cities that reached five recorded rows.
  ["イラクリオ", "heraklion"],
  ["ヘラクレオン", "heraklion"],
  // Published-data refresh 2026-11-08: cities that reached five recorded rows.
  ["ブエノスアイレス", "buenos aires"],
  ["グルノーブル", "grenoble"],
  ["貴陽", "guiyang"],
  // Published-data refresh 2026-10-04: cities with at least five recorded rows.
  ["デトロイト", "detroit"],
  ["ケンブリッジ", "cambridge"],
  ["南京", "nanjing"],
  ["コルカタ", "kolkata"],
  ["ローザンヌ", "lausanne"],
  ["ポズナン", "poznan"],
  ["ハンブルク", "hamburg"],
  ["バーミンガム", "birmingham"],
  ["ブカレスト", "bucharest"],
  ["ハイファ", "haifa"],
  ["サンタクルーズ", "santa cruz"],
  ["青島", "qingdao"],
  ["ウェリントン", "wellington"],
  ["スノーバード", "snowbird"],
  ["ブルノ", "brno"],
  ["イオアニナ", "ioannina"],
  ["パエストゥム", "paestum"],
  ["ザールブリュッケン", "saarbrucken"],
  ["エガム", "egham"],
  ["トゥールーズ", "toulouse"],
  ["タリン", "tallinn"],
  ["ジェノバ", "genoa"],
  ["ベネチア", "venice"],
  ["ワイコロア", "waikoloa"],
  ["トレント", "trento"],
  ["アーバイン", "irvine"],
  ["ヒルトンヘッドアイランド", "hilton head island"],
  ["サンアントニオ", "san antonio"],
  ["ブリストル", "bristol"],
  ["ビアリッツ", "biarritz"],
  ["ボゴタ", "bogota"],
  ["昆明", "kunming"],
  ["バッファロー", "buffalo"],
  ["フィレンツェ", "florence"],
  ["ムンバイ", "mumbai"],
  ["横琴", "hengqin"],
  ["コインブラ", "coimbra"],
  ["ステレンボッシュ", "stellenbosch"],
  ["ヒューストン", "houston"],
  ["ポートランド", "portland"],
  ["ウルムチ", "urumqi"],
  ["サンティアゴ", "santiago"],
  ["セントルイス", "st. louis"],
  // Restored historical rows also contain these places.
  ["アントワープ", "antwerp"],
  ["仙台", "sendai"],
  ["くにびきメッセ", "kunibiki messe"],
  ["米国", "usa"],
  ["米国", "america"],
  ["合衆国", "usa"],
  /* `合衆国` は `米国` より 26 行少なかった（2026-09-25 実測: 合衆国 182 行 / 米国 208 行）。
   * 届かなかった行は開催地に `United States` と書く行で（その表記 12 種 – `Wilmington, North
   * Carolina, United States`）、`合衆国` には `usa` と `america` の寄せしかなかった。
   * `米国` は地域まとめの構成員なので地域まとめ側で拾えていた – 同じ国を指す言い方は同じ
   * 寄せ先を持つ。`United States of America` の表記を書く行は 0 行なので `america` は足さない
   * （収録に現れない表記を寄せ先にしない）。 */
  ["合衆国", "united states"],
  /* 「英国」と「イギリス」は同じ国を指すのに、寄せ先が揃っていなかった（2026-09-25 実測・
   * 2026-08-09 生成の実ビルドの品書 872 行で `英国` 18 行 / `イギリス` 32 行 – 開催地に
   * `United Kingdom` と書く行は `イギリス` の表示ラベルでしか当たらず、`英国` は `UK` と
   * `England` を書く行にしか届かなかった）。画面の開催地は「Edinburgh, イギリス」の形で
   * 表示ラベルを出すので、ラベルの語を打った人は当たり、書き言葉でいちばん多く使う
   * 「英国」を打った人だけ 17 行に会えなかった。同じ国を指す言い方は同じ寄せ先を持つ、
   * という形に直す（`米国` / `アメリカ` は既に当たり集合が一致していた – 対称差 0 行）。
   * 上流の誤記 `United Kindom` への寄せは足さない – 収録カタログにその表記を書く行は
   * 0 行だった（2026-09-25 実測）。 */
  ["英国", "uk"],
  ["英国", "england"],
  ["英国", "united kingdom"],
  ["イギリス", "uk"],
  ["イギリス", "england"],
  ["イギリス", "united kingdom"],
  ["豪州", "australia"],
  /* 都市の和名は、同じ読みを表記の違う二通りで書く人がいる。表に載った片方だけを打てば
   * 良いという形にしておくと、もう一方の打ち方が黙って 0 行になる（2026-09-25 実測・
   * 2026-08-09 生成の実ビルドの品書 872 行で `収録 N 行 / 和名で打った行数 / 漏れ`）:
   *   `モントリオール` 13 / 13 / 0 に対して `モントリアル` 13 / 0 / 13
   *   `マドリード` 2 / 2 / 0 に対して `マドリッド` 2 / 0 / 2
   * 長音と小書きの差は検索の折り合わせでは解消されない（片方の表記が 0 行だったことがその
   * 実測になる）。同じ読みを表記の数だけ表に置く。
   * 併せて、収録にあるのに和名の寄せが一度も無かった都市を足す:
   *   `バルパライソ` 4 / 0 / 4、`パナマシティ` 4 / 0 / 4（`パナマ` は国の寄せで 4 行当たっていた）、
   *   `フェニックス` 1 / 0 / 1。
   * 足さなくて良かった語: `フロリアノポリス`（9 行）は追加する前から 9 行当たっていた
   * （実測 – 誤字の `フルリアノポリス` で測って 0 行だったので、欠けていると誤診した）。
   * 当たっている語を足し込むと、後の人が「足す前は何行だったのか」を追えなくなる。
   * 置かなかった語: `ライプル`（インド Raipur 4 行）– 日本人が打つ形が定まらず、`インド`
   * （国の寄せで当たる）で足りる。`サン・フランシスコ`（中黒入り 7 行）は現代の日本語で
   * 中黒を書く人が少ないので置いていない。 */
  ["モントリアル", "montreal"],
  ["マドリッド", "madrid"],
  ["バルパライソ", "valparaiso"],
  ["パナマシティ", "panama city"],
  ["フェニックス", "phoenix"],
  /* 以下は、品書の開催地の都市成分を走査して（和名の寄せが表に無い物を数える）収録にあるのに
   * 和名が 0 行だった都市。日本人が打つ形が一通りに決まる物だけを挙げた
   * （2026-09-25 実測・直し前に各 0 行 / 収録 2〜3 行 / 寄与外 0 行）:
   * `グラナダ` `チャールストン` `リッチモンド` `アリカンテ` `マンガロール` `平昌`
   * `長沙` `無錫` `ゴア`（ゴア州）*/
  ["グラナダ", "granada"],
  ["チャールストン", "charleston"],
  ["リッチモンド", "richmond"],
  ["アリカンテ", "alicante"],
  ["マンガロール", "mangalore"],
  ["平昌", "pyeongchang"],
  ["長沙", "changsha"],
  ["無錫", "wuxi"],
  ["ゴア", "goa"],
  ["東京", "tokyo"],
  ["横浜", "yokohama"],
  ["京都", "kyoto"],
  ["神戸", "kobe"],
  ["奈良", "nara"],
  ["大阪", "osaka"],
  ["名古屋", "nagoya"],
  ["福岡", "fukuoka"],
  // 以下は収録カタログの日本開催行に実際のつづりで現れる都市（2026-09-23 に
  // `data/snapshot.json` の日本開催行 72 行の都市表記 18 種を数えて追記）。
  // 日本語で打つと 0 件、英文字で打つと当たる、という状態を無くす。
  ["金沢", "kanazawa"],
  ["福井", "fukui"],
  ["岐阜", "gifu"],
  ["長崎", "nagasaki"],
  ["沖縄", "okinawa"],
  ["筑波", "tsukuba"],
  ["宮古島", "miyakojima"],
  ["シカゴ", "chicago"],
  ["シドニー", "sydney"],
  ["メルボルン", "melbourne"],
  ["パース", "perth"],
  ["ブリスベン", "brisbane"],
  ["オークランド", "auckland"],
  ["ゴールドコースト", "gold coast"],
  ["ソウル", "seoul"],
  ["テジョン", "daejeon"],
  ["大田", "daejeon"],
  ["香港", "hong kong"],
  ["マカオ", "macao"],
  ["サンディエゴ", "san diego"],
  ["ローマ", "rome"],
  ["ミラノ", "milan"],
  ["ナポリ", "naples"],
  ["バリ", "bari"],
  ["ボローニャ", "bologna"],
  ["バンクーバー", "vancouver"],
  ["ロンドン", "london"],
  ["グラスゴー", "glasgow"],
  ["エジンバラ", "edinburgh"],
  ["ランカスター", "lancaster"],
  ["ウィーン", "vienna"],
  ["リスボン", "lisbon"],
  ["ポルト", "porto"],
  ["バルセロナ", "barcelona"],
  ["マドリード", "madrid"],
  ["バレンシア", "valencia"],
  ["サンフランシスコ", "san francisco"],
  ["ロサンゼルス", "los angeles"],
  ["サンタクララ", "santa clara"],
  ["サンタバーバラ", "santa barbara"],
  ["サンノゼ", "san jose"],
  ["リバサイド", "riverside"],
  ["ピッツバーグ", "pittsburgh"],
  ["トロント", "toronto"],
  ["オタワ", "ottawa"],
  ["アブダビ", "abu dhabi"],
  ["ドバイ", "dubai"],
  ["上海", "shanghai"],
  ["杭州", "hangzhou"],
  ["北京", "beijing"],
  ["広州", "guangzhou"],
  ["深圳", "shenzhen"],
  ["武漢", "wuhan"],
  ["成都", "chengdu"],
  ["瀋陽", "shenyang"],
  ["天津", "tianjin"],
  ["蘇州", "suzhou"],
  ["ハルビン", "harbin"],
  ["ソルトレイクシティ", "salt lake city"],
  ["モントリオール", "montreal"],
  ["ホノルル", "honolulu"],
  ["コペンハーゲン", "copenhagen"],
  ["シアトル", "seattle"],
  ["ダブリン", "dublin"],
  ["リオデジャネイロ", "rio de janeiro"],
  ["フィラデルフィア", "philadelphia"],
  ["ボルチモア", "baltimore"],
  ["台北", "taipei"],
  ["タイペイ", "taipei"],
  ["プラハ", "prague"],
  ["アムステルダム", "amsterdam"],
  ["ロッテルダム", "rotterdam"],
  ["デルフト", "delft"],
  ["アテネ", "athens"],
  ["リマソル", "limassol"],
  ["ハノイ", "hanoi"],
  ["デンバー", "denver"],
  ["オーランド", "orlando"],
  ["クアラルンプール", "kuala lumpur"],
  ["ヘルシンキ", "helsinki"],
  ["タンペレ", "tampere"],
  ["パリ", "paris"],
  ["ニューオーリンズ", "new orleans"],
  /* 開催地の日本語の別の言い方・国・州の正式名（2026-10-18 実測・実ビルドの品書 872 行）。
   * 直し前は下の語を打つと **0 行で案内も無し**、その方の英語の表記は通る（括弧内はその方の行数）。
   * 内訳は三種類 – ① 都市の略した言い方（`ソルトレイク` – 表には `ソルトレイクシティ` が在った）
   * ② 同じ国の別の表記（`ギリシア` – 表には `ギリシャ` が在った）
   * ③ 正式名・州の付き方（`大韓民国`・`ニューヨーク州`・`イングランド` – 収録の原文は `korea`
   * `new york` `england`）。**1 行以上出る条目だけを置く**（この表の決まり – 行を増やさない、
   * 打ち損じの語を勝手に作り出さない）。 */
  ["リバースサイド", "riverside"], // 19 行
  ["ソルトレイク", "salt lake city"], // 9 行
  ["ギリシア", "greece"], // 25 行（`ギリシャ` の別の表記 – 表の側は 1 通りの綴りしか持たなかった）
  ["大韓民国", "korea"], // 14 行（`韓国` は既に通った）
  ["エジプト", "egypt"], // 1 行
  ["ノースカロライナ", "north carolina"], // 1 行
  ["ニューヨーク州", "new york"], // 1 行（`ニューヨーク` は州の寄りに既に在った – その方の原文の行）
  ["イングランド", "england"], // 35 行
  /* 収録カタログの開催地に実際のつづりで現れる都市を、カタカナ入力で引けるようにする
   * （2026-09-23 に `data/snapshot.json` の開催地を数えて、収録 5 行以上かつ表の無かった
   * 都市を挙げた）。海外の出張先はカタカナで覚えるのが普通で、英文字のつづりを
   * 打つ人は多くない。1 行も増やさない条目は置かない（同じ検査を通している）。
   * 開き直しの許す寄せもある: `ワシントン` は `Washington, DC` だけでなく
   * `Bellevue, Washington`（州）や `Washington University ...` にも当たる。開催地には
   * 国・州が併記されるので、当たった行で見分けられると判断した。 */
  ["リール", "lille"],
  ["ツーソン", "tucson"],
  ["チェジュ", "jeju"],
  ["チェジュ島", "jeju island"],
  ["マカオ", "macau"],
  ["ブエナビスタ", "buena vista"],
  ["バンガロール", "bangalore"],
  ["ベンガルール", "bengaluru"],
  ["ルッカ", "lucca"],
  ["レントン", "renton"],
  ["ビルバオ", "bilbao"],
  ["ベルン", "bern"],
  ["ストラスブール", "strasbourg"],
  ["アーヘン", "aachen"],
  ["ワシントン", "washington"],
  ["ヘント", "ghent"],
  ["アーバー", "ann arbor"],
  ["ボイシ", "boise"],
  ["ニューヨーク", "new york"],
  ["テッサロニキ", "thessaloniki"],
  ["シアトル", "seattle"],
  ["シナヤ", "xi'an"],
  ["ヴィリニュス", "vilnius"],
  ["マラケシュ", "marrakesh"],
  ["ストニーブルック", "stony brook"],
  ["パフォス", "paphos"],
  ["ベルファスト", "belfast"],
  ["タンジェ", "tangier"],
  /* インドネシアのバリの島とイタリアのバーリは、日本語では「バリ」と書く人が多いため
   * 同じ見出しから両方に展開する（画面には `Bali, インドネシア` / `Bari, イタリア` のように
   * 国が出るので、当たった行で区別できる）。 */
  ["バリ", "bali"],
  ["ヴァレッタ", "valletta"],
  ["サンマロ", "saint-malo"],
  ["サン・マロ", "saint-malo"],
  ["ソチ", "sochi"],
  ["プロビデンス", "providence"],
  ["プサン", "busan"],
  ["ブサン", "busan"],
  ["クレタ", "crete"],
  ["クレタ島", "crete"],
  ["アイントホーフェン", "eindhoven"],
  ["パドヴァ", "padua"],
  ["シェムリアップ", "siem reap"],
  ["カルガリー", "calgary"],
  ["リマッサル", "limassol"],
  ["トリノ", "turin"],
  ["チューリッヒ", "zurich"],
  ["シンガポール", "singapore"],
  ["エドモントン", "edmonton"],
  ["ドレスデン", "dresden"],
  ["ストックホルム", "stockholm"],
  ["アナハイム", "anaheim"],
  ["ハンティントンビーチ", "huntington beach"],
  ["ニューヨーク", "new york"],
  ["ボストン", "boston"],
  ["バンコク", "bangkok"],
  ["ミュンヘン", "munich"],
  ["ブレーメン", "bremen"],
  ["ハノーファー", "hannover"],
  ["オースティン", "austin"],
  ["ラスベガス", "las vegas"],
  ["アトランタ", "atlanta"],
  ["モンテレー", "monterey"],
  ["ワシントン", "washington"],
  ["ダラス", "dallas"],
  ["ベルリン", "berlin"],
  ["イスタンブール", "istanbul"],
  ["リヨン", "lyon"],
  ["ボルドー", "bordeaux"],
  ["ナント", "nantes"],
  ["オーフス", "aarhus"],
  ["ブダペスト", "budapest"],
  ["ブルッヘ", "bruges"],
  ["トロンヘイム", "trondheim"],
  ["ルーヴェン", "leuven"],
  ["マーストリヒト", "maastricht"],
  ["ユトレヒト", "utrecht"],
  ["サウサンプトン", "southampton"],
  ["ミネアポリス", "minneapolis"],
  ["マイアミ", "miami"],
  ["レイキャビク", "reykjavik"],
  ["ボルダー", "boulder"],
  ["ローリー", "raleigh"],
  ["ベルビュー", "bellevue"],
  ["ニューデリー", "new delhi"],
  ["ラバト", "rabat"],
  ["フロリアノポリス", "florianopolis"],
  /* 開催市の日本語の言い方（2026-09-23 実測で、打ち方が通じず 0 件になっていたもの）。
   * 表は開催地の公式表記を変えないので、日本語で打った人に届くのは検索語側だけ。
   * 置くのは**収録カタログにその都市が現れるとき**に限る（死んだ寄せを作らない）。
   * 表記が迷う語（`アンタルヤ`・`シャニア`）は置いていない。`ワシントン` は上に既に
   * あり（特別区にも州にも当たることをてびきに書いてある）、ここでの再掲はしない。 */
  ["カンクン", "cancun"],
  ["マルメ", "malmo"],
  ["テュービンゲン", "tubingen"],
  ["マラガ", "malaga"],
  ["サクラメント", "sacramento"],
  ["ニージメヘン", "nijmegen"],
  ["ヴェローナ", "verona"],
  ["ハリファックス", "halifax"],
  ["アレクサンドリア", "alexandria"],
  ["ドゥブロブニク", "dubrovnik"],
  ["ロングビーチ", "long beach"],
  ["シャーロット", "charlotte"],
  ["クラクフ", "krakow"],
  ["ピサ", "pisa"],
  ["ノッティンガム", "nottingham"],
  ["マインツ", "mainz"],
  /* 日本開催の行は、開催地のローマ字をそのまま打つ人が少ない（国内なので漢字で打つ）。
   * 収録の日本開催の行を洗い出したところ、`Aizuwakamatsu` の 2 行だけがどの日本語の
   * 言い方でも届かなかった（2026-09-23 実測）。`Miyakojima`（FC の回）は上に
   * `宮古島` で既に寄せてあり、公式の表記（fc25.ifca.ai の "Miyakojima, Japan"）と
   * 揃っている。`宮島`（広島の厳島）は当たる行が無いので置いていない。 */
  ["会津若松", "aizuwakamatsu"],
  ["会津", "aizuwakamatsu"],
  /* 会場名で行を書いている回（表に `Hitotsubashi Hall, 東京, 日本` と出る）。
   * 都市名（`東京`）でも届くが、会場で覚える人がいる。 */
  ["一橋講堂", "hitotsubashi hall"],
  ["日本科学未来館", "miraikan"],
  ["未来館", "miraikan"],
  // 国名の翻訳から守って公式表記のまま置いた州（`PLACE_NAME_SHIELDS_JA`）。
  ["ニューメキシコ", "new mexico"],
  // 2026-10-26 に収録範囲へ戻したプログラミング言語系の開催地。
  ["ベルゲン", "bergen"],
  ["メキシコシティ", "mexico city"],
  ["オークランド", "oakland"],
  ["レンヌ", "rennes"],
  ["広島", "hiroshima"],
  ["広島市", "hiroshima"],
  ["マディソン", "madison"],
  ["ジュネーブ", "geneva"],
];

export default PLACE_QUERY_ALIASES_JA;
