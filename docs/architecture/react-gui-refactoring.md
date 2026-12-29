# react-gui 大規模リファクタリング (2026-08)

`tritium/react-gui` の構造を、機能追加を止めずに作り替えた記録。何をしたか
より **なぜそう切ったか / 何を採らなかったか** を残す。個々の import 規則は
[react-gui-layering.md](react-gui-layering.md)、UI 規約は
[../migration/ui-style-guide.md](../migration/ui-style-guide.md) にある。

## 動機

UXP からの移行 (140/140 完了) を 5 か月で駆け抜けた結果、コードは「移行時の
暫定配置」のまま 916 ファイル・非テスト 91,521 行まで育っていた。機能は揃って
いたが、次の 4 つが同時に起きていた。

**ハブファイルに変更が集中する。** git churn の上位が `App.tsx` (631 行、96
commit)、`WorkerCalls.ts` (812 行、85)、`ipcTypes.ts` (896 行、75)、
`ipcHandlers.ts` (443 行、39) と、**全機能が触る 4 ファイル**だった。無関係な
2 つの作業が必ず同じ行の近くで衝突する。

**同じ処理が複数の入口ごとに書かれている。** 背景色の変更にハンドラが 2 つ
あり、片方は native メニューの radio を更新し、片方はしなかった (B1)。
「どちらが正しいか」ではなく「どちらを踏んだか」で挙動が変わる状態。

**宣言的なデータが手書き JSX で複製されている。** Inspector の 20 個の
`*RendererSection.tsx` は 4,289 行あり、その大半は 139 行分の表を書き下した
もの。`const get = ...` が 39 回コピーされていた。

**境界が守られていない。** renderer の UI が worker service を実行時 import
し (B14)、worker が `components/` を実行時 import していた (B15)。ESLint は
無く、path alias も無く、`../../../` が 68 箇所あった。

## 進め方

**挙動不変を既定とし、挙動を変えるものは分けて出す。** 構造変更 PR は既存
テストが「import パスだけ変わって通る」ことを合格条件にした。バグ修正は
regression test を先に書いて独立 PR にした (Phase 0.5 で 30 件)。

**検証は 実装 -> ユーザー目視 -> test/lint の順。** テストを先に書くと、目視で
仕様が動いたときに手戻りする。実際、ウィンドウ表示の修正では最初の診断が
正しくても修正としては不十分で、**目視で「まだ直っていない」と分かった**
(後述)。

**「前はこうではなかった」は測って切り分ける。** 旧 commit を checkout して
同じ instrumentation でビルド・起動し、ログを比較する。5 分で済み、推測より
確実。

## Phase と結果

| Phase | 内容 | 主な数値 |
|---|---|---|
| 0 | path alias / ESLint / テスト配置 / CI 配線 | 相対 import 223 -> 0、ESLint 導入 (0 error / 128 warning) |
| 0.5 | 潜在バグ 30 件 + 目視で見つけた 3 件 | 高重大度 15 件を含む |
| 1 | 契約と境界 (`Result<T>` / `calls/` 分割 / DTO 移動) | `WorkerCalls.ts` 812 行 -> 20 slice、`ipcTypes.ts` 896 行 -> 13 slice、境界違反 42 -> 0 |
| 2 | 状態アーキテクチャ (provider 化 / ディスパッチ統合 / ポーリング除去) | `App.tsx` 631 -> 27 行、`SidePanel` props 35 -> 1 |
| 3 | component 分割と feature 配置 | `components/` 消滅、32 ダイアログが `DialogShell` に統一 |
| 4 | Inspector の schema 化 | 20 個の `*RendererSection.tsx` (4,289 行) が消滅 |
| 5 | worker service / transport / main の整理 | `ipcHandlers.ts` 443 -> 46 行、`windowManager.ts` 420 行 -> 5 モジュール |
| 6 | この文書 | |

非テスト行は 91,521 -> 96,807 (+5.8%)、テストは 323 ファイル -> 373
ファイル。**行は減っていない。** Inspector の schema 化で約 2,900 行減った分
は、分割で増えた分と新しいテストが埋めている。得たのは行数ではなく、
「1 ファイルが 1 つのことを述べる」状態と、境界を機械的に守る仕組み。

## 設計判断

### feature ディレクトリ (`components/` を解体した)

`panes/` と `panels/` の区別は破綻していた (sidebar section・content tab・
widget が混在)。`features/<domain>/` に component・専用 hook・CSS・テストを
同居させ、`shell/` (App chrome)、`h3-kit/` (デザインシステム)、`dialogs/`
(type-based のまま) を分けた。

**移動は 1 PR で行った。** 分割すると `features/` と `components/` の 2 つの
規約が同時に存在する期間ができ、その間は新規コードの置き場が決まらない。
計画では feature ごとに ~14 PR だったが、これは撤回した。

移動方法は「相対 specifier をファイルの**旧位置**で解決 -> 移動表を通す ->
alias で再出力」。tsc が証明できなかったのは 3 件だけで、いずれも別の検査が
捕まえた: CSS module の import (ビルド)、`vi.mock` のパス (vitest)、
barrel の削除 (呼び出し側の型エラー)。

### hook の置き場は「所有者」で決める (`lib/` を作らなかった)

計画では汎用 hook を `lib/` に集める予定だったが撤回した。`lib` は「feature
でも h3-kit でも worker でもない残り」という**否定でしか定義できない名前**
で、解体しようとしている `hooks/`・`utils/` と同じ catch-all になる。

実測すると hook 71 本のうち **48 本が consumer 1 本** = 共有コードではなく
単一 component の実装だった。そこで規則を「hook はそれを所有するものと同居、
所有者がいないものだけ `hooks/react` (React にしか依存しない) か
`hooks/cuemol` (worker への React binding)」にした。`hooks/react` は ESLint
が CueMol / IPC / `@shared` / feature の import を error にしており、名前が
嘘にならない。

### 状態は context を 3 つに割る (state ライブラリを入れなかった)

`WorkspaceProvider` は tabs を持つが、読み手は 3 つに分かれる: dispatch のみ
(再レンダーしない)、tab strip (タブの並び)、active scene/view (scene 切替時
だけ)。この粒度で hot path は足りたので、state ライブラリは導入していない。
4 つ目の read slice が要るようになったら再検討する。

**`activeSceneId` と `activeMolViewId` を同じ record から同じ render で導出**
することが要点だった。旧実装は別々の出所から来ていて 1 render ずれ、タブ
切替直後の fetch が旧 scene に当たっていた (B10)。

### ディスパッチは `CommandRegistry` 1 本に寄せた

native menu / React MenuBar / toolbar / keyboard / scene-tree ctxmenu の
5 入口が、それぞれ独自の handler table を持っていた (`CommandMap` 48 /
`MENU_ACTION_MAP` 52 / `SceneCtxAction` 44 / navi ctxmenu)。全部
`dispatch(CmdId.X, args)` に着地させ、573 行の switch と 50 フィールドの
context bag を削除した。

**`SceneCtxAction` は menu の wire 型として残した。** dispatch table である
ことをやめただけ。main がテンプレートを組んで選択結果を返す経路は変わらない。

**`useNaviContextMenu` は据え置いた。** 22 の action は右クリックの
`HitTestResult` を唯一の引数とする hit-scoped な one-shot で、第 2 の入口を
持ちえない。CmdId 化しても呼び出し元 1 つの行が 22 増えるだけになる。

### Inspector は schema (rows as data)

20 個の section component を、`PropRowDef[]` の表と 1 つの engine
(`SchemaSection`) に置き換えた。行 component (`NumRow` / `SelRow` / ...) は
再実装せず、engine は schema から既存の行へ prop を配るだけにした。

**predicate は関数だが named combinator のみ** (`eq` / `oneOf` / `isOff` /
`and` / `or` ...)。schema は TS module として bundle されるので直列化の利点が
無く、data DSL にすると evaluator を 2 つ目作ることになる。

**移行前に parity snapshot を作った。** renderer type ごとの `entries` を
**実データから採取**した (tritium/core の jest から native addon を起動し、
1CRN に全 15 renderer を作って `getPropsJSON()` を読む)。section ソースから
key を走査する案は破棄した: `${prefix}.width` のように prefix を計算する
箇所を拾えず、**そこが最も共通化したい部分**だったため。

### worker service はフォルダ、seam は call graph で決める

`.service.ts` が ~250 行超、private helper ~5 個超、または既に sibling の
非 service module を持つならフォルダにする。形は `coloring/` に揃え、
**`.service.ts` 接尾辞を持つのは barrel だけ**。

seam を **subject ではなく call graph** で決めるのが要点。`renderjob/` では
計画どおり movie の frame 機械と encode を分けると循環した: フレームを描くと
「次のフレーム」か「encode」に進み、encode が終わると「最後のフレームが到達
したはずの finish」に着地する。**1 つの状態機械**なので 1 ファイルに残し、
代わりに `encodeSpec.ts` (encode は要るか / ffmpeg はどこか / どの option か
= *答えのある質問*) を下層に切り出した。

`helpers/` に残すのは cross-domain のものだけ、という規則も実際の判断材料に
なった。`parseGenericProps` は 3 ドメインが読むので残し、`resolvePropTarget`
は 1 つしか読まないので `props/` に入れた。

### transport は「返事を待たない呼び出し」を分けた

pointer event ごとに postMessage が 2 往復していた (要求 + 誰も待たない
reply)。`NO_REPLY_SEQ` を導入して input と resize を片道にし、event は
**購読者を引いてから parse** する形にした (購読者のいない slot は
`JSON.parse` しない)。`perf.ts` の A/B フラグは実挙動を gate していたので
dead ではなく、pin テストを書いてから畳んだ。

## 前史: Promise pipelining を戻して worker service にした (2026-04)

このリファクタより前に決まったことだが、worker service 層の前提なのでここに残す。規則そのもの
(renderer で C++ wrapper の `await` を連ねず、worker 側の `*.service.ts` に書く。service は
`import.meta.glob` で自動登録) は `tritium/CLAUDE.md` にある。

renderer -> worker の往復を減らすために、先に Promise pipelining を作った (返り値を待たずに future の
`ObjProxy` を次の呼び出しへ渡す。4e391917 / face755a / d0a59b85 / 3cffd79e / 4a66a54f)。これは
`5e9a8f7e` (PR #346) で丸ごと revert した。延長では直らない限界があったため:

- `Command` / `Object` / `Renderer` のような polymorphic な基底クラスを返す method は、worker 側で実際の
  subclass 名を解決するまで wrapper を作れず、結局 1 往復かかる。`loadObject` から `await` を消しきれなかった。
- future は object に限られ、数値や文字列の返り値は待たずに次の呼び出しへ渡せない。
- `ObjProxy` が `{future: seqno}` を持つことになり、その複雑さが wrapper 層全体に広がった。
- mcwrapgen (`src/perl/TsClass.pm`) に polymorphic な返り値の検出が入り、保守の対象が増えた。

worker の中なら C++ API を同期で呼べるので、重い処理ごと worker に置けば `await` が要らず、型の解決も
TypeScript の `as` で済む。renderer に残るのは service を 1 回呼ぶ薄い呼び出しだけになる。

## 採らなかった案

| 案 | 採らなかった理由 |
|---|---|
| state ライブラリ (zustand 等) の導入 | context 3 分割で hot path の粒度が足りた。依存を 1 つ増やす対価に見合わない |
| `lib/` に汎用 hook を集める | 否定でしか定義できない名前で、catch-all になる (上記) |
| `__test__/` のミラー構成を維持 | 323 本が 1 階層フラットで、141 本は worker・51 本は main のテストだった。colocate にした |
| `components/` を type-based のまま維持 | `panes/` と `panels/` の区別が既に破綻していた |
| worker event の microtask batching | sync な `_methods` の reply が microtask flush より先に post され、event と reply の順序が逆転する |
| clipboard の 5 つの名前生成を `helpers/uniqName` に統合 | 接尾辞が違う (`_1` と `(1)`)。名前は scene tree に出るので、統合は refactor の顔をした挙動変更になる |
| `apbsTypes.ts` を `apbs/` に取り込む | settings pane・dialog・context が読む boundary DTO。`worker/server/` は UI から import できない |
| macOS clipboard peek のキャッシュ (B70) | Electron に prefix 読みが無く、小さな header format の併置も `writeBuffer` が clipboard を置換するため不可。focus 無効化キャッシュは Paste の enable が stale になる。頻度も hot path ではない |

## 分かったこと

**巨大 component / hook の分割は、隠れた closure 依存を検出する。** 5 本の
分割で計 12 件の `exhaustive-deps` 漏れが出た (`ColorPane` 3 / `ScenePane` 1
/ `useRenderSettings` 3 / `AnimElementInspector` 5)。closure 捕捉されていた値
が引数になると ESLint が見えるようになる。すべて抑制ではなく依存に追加して
解消し、warning ベースラインは 128 -> 68 に下がった。

**行数は減るとは限らない。** `DragNumericField` は 851 -> 1,127 行に増えた。
共有 state を明示的に渡す必要が出るため。得るのは「1 ファイル 350 行以下 +
各ファイルが自分の不変条件を述べる」であって行数削減ではない。

**ESLint flat config は rule option を merge せず上書きする。** 後から広い
ブロックを足すと、先に書いた狭いルールが**無言で消える**。新ルールは必ず
わざと違反を書いて error が出ることを確認する。実際 1 度踏んだ。

**jsdom は `getBoundingClientRect().width` が 0。** 幅に依存する挙動は
38 個のテストがあっても regression を捕まえられない。幅をスタブするか、
目視確認の項目に明示的に入れる。

**「レシピの後半だけ」が書かれていることがある。** 両ウィンドウとも
`ready-to-show` ハンドラを持ちながら `show: false` が無く、ハンドラは何も
していなかった。ただし `show: false` を足しても直らない: `ready-to-show` は
**空の root 要素の初回 paint** で発火する (計測: 構築 +47ms が first paint、
中身が届くのが +176ms)。さらに `maximize()` は隠しウィンドウを表示する。
表示のタイミングは renderer 側の申告 (`IPC.WINDOW_REVEAL`) にした。
申告は描画済み frame を待たず task 1 つ後に送る: 表示前のウィンドウには
animation frame が約 1 秒に 1 回しか来ず (Windows で計測、`visibilityState`
は `"visible"` のまま)、frame 2 回待ちで表示が 1-2 秒遅れていた。

**UXP parity は正しさの保証ではない。** coloring の potential 出口欠落は
UXP にも同じバグがあり、移植で継承していた。C++ の実際の enum を確認する。

## 計測 (2026-08-31)

ベースラインは Phase 0 で取り損ねたが、**リファクタ開始前の commit
(`c80fb39a`) を checkout して同じ instrumentation を当て、両方ビルドして
比べれば後から取れる** (ウィンドウ表示の調査で使ったのと同じ手口)。
GUI 操作を人手に頼らず済むよう、drag は main から
`webContents.executeJavaScript` で canvas に `MouseEvent` を dispatch して
駆動した (両ツリーとも canvas に素の DOM listener を張っているので同じ
driver が使える)。各ツリー 3 回、全て同値。

### mouse drag (mousemove 120 回)

| | before (`c80fb39a`) | after |
|---|---|---|
| 送信 (postMessage) | 122 | 122 |
| **入力イベントへの返信** | **122** | **0** |

**pointer event 1 件あたりのメッセージが 2 (要求 + 返信) から 1 (要求のみ) に
なった。** Phase 5-B の `NO_REPLY_SEQ` が設計どおり効いていることの確認。
`mouseDown` / `mouseMove` / `mouseUp` の返信は 1 件も来ない。

### splitter drag (React commit) -- 追加計測

React の `Profiler` は **production ビルドでは no-op** なので、計測時だけ
`node_modules/react-dom/index.js` を profiling ビルドに差し替えた
(`electron.vite.config.ts` の alias では駄目 -- ベースラインには alias ブロック
自体が無く、置換が無言で空振りする)。sash は `[class*="sash"]` の中から
container を除き、縦・高さ 100px 超のものを選ぶ。**駆動は +100px -> -100px の
往復**にして、run 後にレイアウトが開始位置へ戻るようにする。

| (往復 200 step) | before (`c80fb39a`) | after |
|---|---|---|
| commit 数 | 2 / 2 | **0 / 0 / 0** |
| render 時間 | 4.6 / 6.0 ms | **0 ms** |
| 起動時 | 24 commits / 48-52 ms | 26 commits / 37-46 ms |

現ツリーで commit がゼロなのは、splitter のサイズを購読する React state が
無いため (Phase 2-3 で ref + debounce 保存に変更)。ベースラインは `setLayout`
が走って 2 commit / 約 5 ms。

**計測手順で 4 回間違えた。すべて「ゼロが出たとき、それが結果なのか計測失敗
なのか」を確かめる話だった**ので、手順として残す:

1. **sash を掴めていなかった** (`[class*="sash"]` が container にマッチ)。
   pane 幅の前後を測って発覚 -- 幅が動いていない状態の commit 0 は無意味。
2. **Profiler が無効だった** (production ビルド)。**起動時の commit 数**という
   「必ず非ゼロになるはずの値」を見て発覚。
3. **ベースラインだけ Profiler が無効だった**。instrumentation スクリプトの
   `.replace` に `assert` を付けておらず、ベースラインに存在しないコードへの
   置換が無言で失敗していた。**生成系の置換には必ず `assert` を付ける**。
4. **開始位置が run ごとに違った**。片道 +100px の drag が
   `app-state.json` に永続化され、229 -> 1229 px まで累積していた。
   before/after で splitter の位置が違えば再レンダーする木の大きさも違う。
   往復にして解決 (レイアウトを壊さない副次効果もある)。

### T2-1(a): 実装しない (実測による判断)

`EventSlots` のカウンタを露出して測ると **`skipped: 0`** -- 到着したイベントは
すべて observer が見つかる。slot 登録は renderer / worker 両側で対称なので
normal operation に「dead slot」が存在せず、**このフィルタは何も skip しない**。
計画の前提が誤りだった。

代わりに実在する無駄が測れた: drag 中に C++ が発火する view イベントは 117 件
だが renderer には **234 件**届く。`SEM_VIEW` の購読が 2 つあり、C++ の
`ScrEventManager` は**登録フィルタごとに配送する**ため:

| 購読元 | category | evtMask |
|---|---|---|
| `useViewXform` | `''` | `SEM_ANY` |
| `useActiveViewState` | `viewPropChanged` | `SEM_PROPCHG` |

後者は前者に完全に含まれるが、マスクが異なるので単純な dedupe では統合できない
(包含関係の判定か、propname のサーバ側フィルタ = 契約変更が要る)。実測値を
記録し、対処は別途判断とする。

### 比較できなかったもの

同じ drag で `viewPropChanged` イベントの受信数が **before 0 / after 234**
と大きく違ったが、**これはツリーの差ではなく購読の差**なので比較として
成立しない。C++ の `ScrEventManager` は登録されたフィルタに一致する
イベントだけを配送するので、受信数は「その瞬間どの pane が mount されていて
何を購読しているか」で決まる。2 つのビルドで pane の状態を揃える手段が
無かった (揃えるには GUI 操作が要る)。

したがって **drag 中の総メッセージ数については何も主張できない**。計画の
Phase 5 ゲート「mouse drag 中の postMessage 数が半減」は、送信のみを見れば
122 -> 122 で**変わっておらず**、往復回数で見れば 2 -> 1 で半減している。
どちらの意味で書かれたゲートなのかが曖昧だったので、ここに実測を残す。

### 計測して分かった実装漏れ

worker 側にカウンタを入れて測ると `cb=240 posted=240` で、**C++ からの
コールバック 240 回に対して post も 240 回**。Phase 5-B の T2-1(a)
「`WorkerService` が `_liveSlots` を持ち、購読者のいない slot への post を
skip する」は**実装されていない** (`registerWorkerEventListener` に
`isLive` 引数が無い)。5-B で実際に入ったのは (b) の lazy parse と
`NO_REPLY_SEQ` だけだった。

### 測っていないもの

タブ切替と splitter drag の React commit 数は、どちらのツリーにも
`<React.Profiler>` が入っておらず (Phase 2-5 の `RenderProfiler` は結局
実装しなかった)、駆動にも DOM 操作が要るため未計測。animation 再生の
IPC 数も、アニメーションを持つ scene を headless で用意する必要があり未計測。
これらは代わりに性質を test で固定してある (`renderIsolation` /
`LayoutProvider` の drag / `sceneTreeStability`)。

## 残課題

- **B89**: `createDefPaintColoring` の `sceneUid = 0` 既定。呼び出し元は全て
  値を渡しているので実害はないが、型で再発防止するなら既定を外す
- **`cancelled` flag の one-shot fetch** 13 箇所と component 内 fetch guard
  16 箇所を `useStaleGuard` / `useLiveFetch` へ (Phase 2-1 から外した分)
- **view イベントの二重配送**: `SEM_VIEW` を購読する 2 つの hook に C++ が
  それぞれ配送するため drag 中の受信が 2 倍になる (上記「T2-1(a)」)。統合には
  購読の包含判定か propname のサーバ側フィルタが要る
- **タブ切替の commit 数**: 2 つ目の molview タブを headless で作る手段が
  無く未計測 (tab bar に新規タブのボタンが無く、accelerator は native menu が
  消費する)

## 第 2 期 (2026-12)

第 1 期の後に増えた層 (op catalog、console、dialect) を対象に、headless の host を後から足せる形に
することと、テストの整理を行った。headless 化そのものは含まない。規則の現在の形は
[react-gui-layering.md](react-gui-layering.md) にある。

| 項目 | 結果 |
|---|---|
| engine と描画の host を分ける | `WorkerService` は `ViewHost` を受け取り、描画なしでも起動する |
| service の登録 | bundler に依らない表を engine に渡す |
| console の submission | window への依存を `SubmissionHost` にまとめた |
| `tritium_cli` | アプリとの通信を transport の interface の後ろに置いた |
| op の記録と呼び出し | op catalog の型 (`OpArgsMap`) で名前と引数を守る |
| service の失敗 | 全 service が理由 (`error`) を返す |
| plugin の worker | core への入口を `plugin-api/{scene,edit,catalog,actions}` に絞った |
| dialect の共通部品 | 棚卸しの結果、同じ計算は視点の回転 (行列と quaternion) だけだった。`services/view/quat.ts` に置き、両 dialect が `plugin-api/scene` 経由で使う。名前解決・表示状態・色は語彙が違うので統合していない |
| `hooks/` 直下 | 21 本を所有者 (`state/`・`shell/`・`dialogs/`・`utils/`・feature) へ移し、直下は空になった |
| ESLint | warning 0。`no-floating-promises` と `exhaustive-deps` を error に上げた |
| wrapper の型変換 | `MolCoord`・`MolRenderer`・`MolSelection`・`Renderer` への 67 か所を `helpers/wrapperCast.ts` の `asMolCoord()` などに寄せた (このときは型だけ。実行時の確認は第 3 期で入れた) |
| 大きな component | `GetPdbDialog` (709 -> 496 行) から表示部品を `GetPdbInfo.tsx` へ、`AnimElementInspector` (804 -> 477 行) から type ごとの section を `anim/AnimTypeSections.tsx` へ |
| テスト | 実物の addon を通る結合テスト 13 件を追加。過剰な単体テストを 4,300 件から 4,006 件に整理 |

単体テストの行数は 90,118 から 85,472 になった。全体のカバレッジは行 75.4% / 分岐 78.1% / 関数 67.9% で、
着手時 (75.3% / 77.2% / 67.9%) から下がっていない。

## 第 3 期 (2026-12)

第 2 期で host から切り離した engine の中で、変更がいちばん多い層 (op catalog、console の runtime、
dialect) と、画面側に残っていた大きな component を対象にした。PR は 2 本: worker 側を先に、目視が要る
画面側を後にした。

### worker 側

| 項目 | 結果 |
|---|---|
| 結合テストの engine | window の代役 (memory 上の scene タブ) を持ち、scene command・scene file・scene タブの op が app と同じ経路で通る |
| 全 op の結合テスト | 150 個のうち 131 個を実物の engine で 1 回ずつ実行する。19 個は理由つきで除外。op を足すと行が要る |
| op の `run` | 16 行以上の 30 個を読んだ。service の仕事を自前で持つものは無く、移したものは無い。`editOps.ts` は 4 file に分けた |
| dialect の file 系 | PyMOL と ChimeraX で、読み込み (gzip を含む)・部分の保存・scene の保存と読み直しを 1 経路ずつ |
| dialect の補助 | PyMOL の `helpers.ts` (633 行) を 5 file に、ChimeraX の `display.ts` (497 行) を 5 file に。循環 import は無い |
| native の補完 | `native/index.ts` (463 行) を、dialect の定義 / command と help / 補完の候補 に分けた |
| console の runtime | `runCommand.ts` (761 行) を 5 file に: 作業 directory / submission の共有部品 / 行の実行 (script を含む再帰) / txn の外の実行 / 入口 |

全 op の結合テストで見つけた不具合を 2 つ直した: `set_coloring_prop` に存在しない property 名を渡すと理由の無い
失敗になる (service が例外を投げていた)、`reset_prop <node>.*` が `name` / `sel` だけ変更済みのとき失敗する。
`set_frame` が範囲外の frame を断る (Trajectory の pane は丸める) のは、そのままにした。

結合テストは 13 件から 21 件になった (うち 2 件が全 op の表)。単体テストは 4,006 件のまま。

### 画面側

| 項目 | 結果 |
|---|---|
| console の入力 | キーの規則を純関数 (`plugins/console/renderer/consoleKeys.ts` の `promptKey` ほか。「状態と key -> 次の状態と effect」) に出し、入力欄と補完 / 検索の帯を `ConsolePrompt.tsx` に分けた。`ConsolePanel.tsx` は 620 -> 136 行 (toolbar、transcript、dialect の切り替え) |
| `AnimationPanel` の drag | 計算を `features/animation/stripDrag.ts` (delta、preview、commit する値)、状態を `useStripDrag.ts` (hold timer、refetch との突き合わせ) に出した。`AnimationPanel.tsx` は 671 -> 512 行 |
| style lint | 13 件 -> 0 件。値は 1 つも変えていない。token にしたのは 3 か所 (既存の `--titlebar-controls-inset`、新設の `--statusbar-gap` が 2 か所)、残りは目盛りから意図して外れた値なので理由つきで規則を外した |
| wrapper の型変換 | `asMolCoord()` などが wrapper の class を確かめる (下記) |

**wrapper の型変換の確認** (`worker/server/services/helpers/wrapperCast.ts`): 実物の wrapper は
`getClassName()` を持つので、手書きの継承表 `WRAPPER_PARENT` で「読もうとしている class か、その派生か」を
確かめる。`getClassName` を持たない値 (null、単体テストの素の object) は確かめずに返す。

- `asMolCoord` / `asMolSelection` / `asRenderer` (と `...OrNull`) は、合わなければ **throw する**。
- `asMolRenderer` は **`console.warn` だけ**で値を返す。`sel` と `coloring` は `MolRenderer` の系統の外の
  renderer (`MolSurfRenderer` など) も持っていて、それだけを読む呼び出しは誤りではないため。
  警告は観測のどの段階でも 0 件だったが、GUI の全経路を通したわけではないので止めていない。
- 継承表を生成 wrapper から読まないのは、wrapper を値として import すると native addon が付いてくるため。
  生成 wrapper の class がすべて表にあり、親が `extends` と合うことは結合テスト (`integration/wrapperCast.itest.ts`) が見る
  (wrapper は build が生成するので、単体テストには置けない)。同じテストが、library の作れる全 renderer type を
  分子と map に作って警告が出ないことも見る。全 op の結合テストも警告が出たら失敗する。
- 先に警告だけの段階を入れて、単体テスト・結合テスト・実アプリ (3 dialect の command と GUI の操作) を流した。
  見つかった誤った cast は 2 種類で、どちらも専用の型に直した: 色付けの対象 (renderer か分子) を
  `asMolRenderer` で読んでいた 14 か所 (`coloring/colorTargets.ts` の `coloringHost`)、`fitView` を持つ
  map を `asMolCoord` で読んでいた `sceneTree/sceneOps.ts`。表からは `NARenderer` が漏れていて、照合の
  テストが見つけた。

計画から変えた点: style lint は「token に置き換える」つもりだったが、13 件のうち 10 件は目盛りに無い値を
意図して使っていたので、token を増やさず理由を書いて外した。型変換は 4 class すべてを throw にする
つもりだったが、上の理由で `asMolRenderer` を警告のまま残した。

単体テストは 4,006 件から 4,016 件、結合テストは 21 件から 23 件になった。console と animation の
component のテストから、純関数のテストと重なる 5 件を消している。

### 分かったこと

- **op の `run` を単体テストがほとんど呼んでいなかった** (`ops/*.ts` の関数の 6 割以上が未実行)。op ごとに
  単体テストを書く代わりに、表を回す結合テスト 1 件で全部を通した。150 個で約 1 秒。
- **「`run` に service の処理が混ざっている」という見立ては外れた。** 行数の多い `run` は、引数の検査と
  失敗の説明と結果の整形で長いだけだった。読む前に移す計画を立てなくてよかった。
- **op の側が service の失敗の理由を捨てていた。** 第 2 期で service に理由を付けたが、23 個の op が固定の文に
  置き換えていて、console と MCP には届いていなかった。固定の文の後ろに理由を付けた
  (`catalog/errors.ts` の `withReason`)。「id が無い」の言い換え (`NO_OBJECT` など) と、原因を名指しする文は
  そのままにしている ([一覧](../reviews/261226-op-run-classification.md))。
- **file の分割で循環 import を避けるには、互いを呼ぶ関数を先に見つけて同じ file に残す。** `runOp` と色の定義、
  `help` と command の一覧、`runLines` と script の実行は、どれも相互に呼び合っていた。宣言ごとの
  依存を出してから file を決めた。
- **「実行時に確かめる」は、先に警告で流すと安く入る。** 型変換の確認を最初から throw にしていたら、
  色付けの 14 か所は単体テストでしか見つからず、`NARenderer` の漏れは全 renderer の操作を止めていた。
- **mock も一緒に動かす。** `vi.mock('./helpers', ...)` が上書きする名前が別の file に移ると、mock は
  黙って効かなくなる。移した名前ごとに mock を分けた。

## 第 4 期 (2026-12 -)

同じ規則が複数の場所にあって食い違っていたものと、型検査が効いていなかった境界を対象にした。行わなかった候補と判断待ちは
[計画](../plans/261229-react-gui-refactoring-4-plan.md) にある。

### op の省略引数は `null` に揃える

op の `run` は「指定なし」を `null` だけで判定するが、呼び出し側の型 (`CallArgs`) は省略を許す。省略が `undefined` のまま
届き、PyMOL / ChimeraX の `save x.qsc` が常に QDF1 で書き、ChimeraX の `open` が内容による reader の判定を飛ばしていた。

- `invokeOp` (`catalog/opRuntime.ts`) が、省略された optional の引数を `null` にしてから検査・記録・`run` に使う。console の
  command は、要らない引数を書かない (`null` を書くのは「外す」の意味があるときだけ。ラベルの `format` など)。
- GUI の service が使う `recordOp` は `invokeOp` を通らず args をそのまま記録するので、**`null` を省けない**。op の `describe` は
  `null` とだけ比べる。

### 範囲の無い数値入力は制限しない

`NumericField` は `min = 0`、`max = 100` が既定で、範囲を渡さない呼び出し (Generic タブ、CCP4 map の Truncate) では
負の値や 100 を超える値を入力できなかった。既定を無制限にし、`slider` を出すときだけ `min` / `max` を型で必須にした。
下限が要る呼び出しは自分で書く (`MtzOptionsPane` の分解能は 0 以上)。

### 取り消した後に届いた応答を捨てる

- **render と APBS** (`useRenderJob`、`useCalcApbsJob`): 開始ごとに番号を振る。返事が届いたときにその開始が取り消し済みなら、
  job を登録せずに cancel を送る。返事の前の Stop が効かなかった。
- **Mol Struct の遅延取得** (`useMolStructure`): 残基と原子の取得は、chain の取得とは別の `useStaleGuard` で守る。cache を
  消したときだけ進める。取得ごとに進めると、並行する取得が互いを無効にする。
- **gradient の drag** (`MultiGradSection`): commit と abort のときに、溜めていた preview を捨てる。
- PyMOL の `load` は、URL の末尾が `.gz` なら展開する。

### 未使用のコードを消した

worker の class registry の RPC と `AsyncCueMol` の生の transport の口を消した。renderer から worker を呼ぶ口は `invokeService` と
plugin 用の `invokePluginService` だけで、`invokeMethod` / `invokeWorker` は `worker/client/` の中でだけ使う。

### worker の契約のテスト

戻り値や構造を変える前に、テストの無かった契約を固定した (clipboard の重複の除去、APBS の選択の復元、navi の選択式、
`saveScene` の `compat` と `detach`、group の入れ子の拒否、preview では記録しないこと、`contentFirst`、fit で動く側の分子、
console の `undo` / `redo` と log)。各テストは、該当する行を壊すと落ちることを確かめてある。

renderer を自分自身に落とす操作は**拒否しない**。空の group への drop がこの形で届き、`group` だけを変える。

### 画面側と main の契約のテスト

テストの無かった契約を固定し、途中で見つけた不具合を直した。

- **Sequence panel** (`useMolSequenceData`): 1 分子だけの取り直しが、取得中の全体や別の分子の応答を捨てていた。全体の取得と
  分子ごとの取得を別々に守り、全体の取得中に届いた分子ごとの応答は、全体の応答の上に重ねる。
- **Inspector** (`InspectorProvider` の `fetchProps`): 前の対象の取得が後から失敗すると、今の対象の表示を消していた。

### main window の参照は `mainWindowRef.ts` から取る

`main/windows/mainWindow.ts` は menu・IPC・updater を import するので、そこから window の参照を取ると循環する。参照と
focus は、main の何も import しない `main/windows/mainWindowRef.ts` に置いた。main の値 import の循環は 0。

### `as unknown as` は、型が届かない所だけに書く

worker の `X as unknown as T` のうち、元の型がそのまま代入できる約 200 か所を外した。残っているのは、subclass にだけある
member (`helpers/wrapperCast.ts` で表せないもの)、`Vector` などを作るための構造型、`any` を返す API の 3 種類。
wrapper の戻り値が実行時に null になりうるときは、`as T | null` と書いて null の確認を型に残す。

### service は `undoTxnResult` の結果を返す

service の本体は `undoTxnResult` で変更を包み、その結果を返す。C++ が投げた例外も途中の失敗も `Fail` になり、そこまでの変更は
取り消される。`withUndoTxn` は、呼び出し元が例外を結果に変える内部関数 (`appendMeasureLabel`、`propTxn`、`loadPotFile`、
bond の編集など) にだけ残る。結果を捨てる書き方 (式文としての `undoTxnResult(...)`) は ESLint が error にする。

- 失敗しても成功と答えていた所が失敗を返すようになった: navi の右クリックの選択 (選択式が compile できないとき)、Paint の配色、
  camera への view の保存、scene tree の表示の切り替え (対象が無いとき)。
- 途中までの成功を残すのは次だけ。camera file の読み込み後の view・表示設定への適用、renderer の group を変えた後に並べる相手が
  無いとき、複数の node の削除・表示の切り替えで一部だけできたとき。
- op の失敗は、もともと op の実行側 (`catalog/opRuntime.ts`) の外側の transaction が取り消す。op の中の入れ子の rollback は
  深さを戻すだけで、編集は戻さない。

### service の登録は `ServiceMap` と型で照合する

各 `*.service.ts` は `export const services = {...} satisfies ServiceTable` と書き、名前・引数・戻り値を `ServiceMap` の行と
照合する。宣言したのにどの module も登録していない service は、`worker/server/services/serviceContract.ts` の型検査が
その名前を挙げて落とす。値としての key の一覧 (`*_KEYS`、`ALL_SERVICE_KEYS`) と、それを照合するテストは消した。同じ名前を
2 つの module が登録する誤りは型では見えないので、`services/index.test.ts` が見る。

### worker からの push は `PushMap` に行を足す

worker が返信でなく自分から送るものは、`worker/shared/pushChannels.ts` の `PushMap` (channel -> payload) に 1 行ずつある。
送る側の `ctx.svc.pushMessage` と受ける側の `WorkerTransport.subscribe` はこの表で型を検査し、payload は常に 1 つ。
transport が自分で処理する `event-notify`・crash の報告・`task-progress` は表に入れない。plugin の channel も入れず、
`plugin-channel.` で始まる名前の型 (`PluginChannelName`) だけを受ける口を別に持つ。built-in の名前を書き誤ると、
どちらの口にも合わず型エラーになる。

### main からの push は `sendPush` を通す

main が window に送るものは `main/ipc/sendPush.ts` の `sendPush(window, channel, payload)` を通し、`PushChannels`
(`shared/ipcContract.ts`) と型で照合する。window が無いか破棄済みなら何もしない。黙って捨ててはいけない所
(`localApi/relay.ts`、`ipc/windowRelay.ts`) は、送る前に自分で確かめて失敗を返す。生の `webContents.send` は ESLint が
error にする。

### メニュー項目の状態は `menuItemState` が決める

項目の enabled / checked / visible は `shared/menuItemState.ts` の `menuItemState(id, state, gated)` が 1 か所で決める。
native メニュー (`menuStateApply.ts`) と Windows / Linux の React メニュー (`shell/menu/resolveAppMenu.ts`) は、その結果を
描くだけにする。React 側の `useMenuBarState` も、native に送るものと同じ `MenuState` を作る。状態を持つ項目を足すときは、
`MenuState` に slice を、`ITEM_RULES` に 1 行を足す。

これで、React メニューにも Scene > Use color proofing の状態が届き、履歴が空の Undo / Redo は無効になった。無効な項目の
key は消費しないので、text 入力中の Ctrl+Z は Blink の取り消しとして働く (`menuKeyBindings.test.tsx` で固定)。

### 数値の打ち込みは `useNumericDraft` の規則に従う

数値の入力欄は見た目だけが違い、編集の規則は `h3-kit/form/useNumericDraft.ts` が持つ: 確定は Enter か blur で 1 回だけ、
範囲は確定のときに効く、Esc と読めない文字列は編集前の値に戻す、編集中の Esc は dialog に渡さない。`DragNumericField` は
drag と矢印が同じ draft を使うので自分で持ち、読み取り (`readNumber`) だけを共有する。

変わった挙動: `NumericField` は範囲外の途中の値を親に渡さず、確定のときに丸めた値を `onChange` と `onRelease` の両方に渡す。
編集していない欄の blur では `onRelease` を呼ばない。`SliderField` の ▲ / ▼ は打った値から始まる。`NumberCell` は空欄を
元に戻し、空欄に意味がある呼び出し側 (`DashedStippleRows`) だけが `allowEmpty` を渡す。

### colour picker の数値も同じ規則に従う

RGB / HSB の数値欄も `useNumericDraft` に載せた。打鍵中は preview (`completed = false`) で、確定は Enter / blur の 1 回。
以前は 1 打鍵ごとに確定し、undo が桁数だけ積まれた。Esc は、編集を始めたときの色の**文字列**に戻す (`ColorPicker` が持つ。
panel は `$molcol` や `red` を RGB としてしか知らない)。popover を閉じるときは、先に編集中の数値欄を blur して確定させ、
同じ色をもう一度確定しない。▲ / ▼ は今までどおり 1 段ごとに確定する。

### drag 中の preview は `useDragTransaction` に載せる

「元の状態を凍結する、送信は 1 つずつで途中の frame は最新だけ残す、終わったら何も送らない」は
`hooks/react/useDragTransaction.ts` が持つ。`useRealtimeDragProp` (数値の行)、`MultiGradSection` の stop の drag、
`DensityMapPane` の level の drag がこれを使う。level の drag は以前、frame ごとに送っていたので、重い map で遅れた。
property の書き込みの option (preview / commit / abort、元の値に戻ったら abort) は `utils/dragWrites.ts` の `dragWrites` が作り、
`NumRow`・`OptionalNumRow`・`DragRow`・`GenericTab` の複製は無くなった。元の値に戻っても commit する `useAnimTimingDrag` は
対象にしない。

先に固定したテストで、`useRebinnedHistogram` が、対象が無くなった後に届いた古い応答を表示することが分かり、直した。

### C++ の JSON と TS の読み取りを突き合わせる範囲

`worker/integration/joins.itest.ts` に、hit test、sequence panel の行、重ね合わせの統計、gradient の node と map の histogram、
空間群と material の名前、trajectory の状態、scene の quality preset の既定値を足した。preset の既定値は、以前はテストに
手で写した C++ の値と比べていた。GPU の無い結合テストでも、view に大きさを与えれば CPU の hit test が実際に当たる。
生成側のテストが無かった `getSgNamesJSON` と `getMaterialNamesJSON` には gtest を足した。

### inspector の fixture は C++ との差をテストが知らせる

`features/inspector/__fixtures__/rendererProps.json` は手順書を見て取り直すもので、C++ より約 100 項目古くなっていた
(`clip_cap_mode`・`cap_mode`・`map_type_resolved`・label の装飾など、page に出る行が snapshot に無かった)。
`worker/integration/inspectorFixture.itest.ts` が C++ の宣言と比べ、違えば失敗する。`CAPTURE_PROPS=1` を付けると同じテストが
書き直す。snapshot の「何も書かない行」は `(disabled)` と `(not driven)` に分け、上限にある数値は 1 段下げて書き込みを見る。
drawmode の gate は fixture の variant (`draw-lines`) が持つ。

### 構造因子から作る地図 (C++ `src/modules/xtal/`)

- `MapFFT` は単位格子の体積で割る (`CrystalInfo::getVolume`)。以前は `a*b*c` で割っていたので、直交でない cell では密度の
  絶対値が低かった (gamma = 120 度で約 13%)。scene に保存する level は
  `siglevel` (σ の倍数) だけで、絶対値の `level` は `nopersist` なので、保存済みの scene の等高線は変わらない。変わるのは、
  密度の値の表示、script や console で絶対値の level を渡した結果、地図の値による gradient の配色。
- MTZ は DCELL が無ければ `CELL` の cell を使い、どちらも無ければ断る。RESO が無ければ分解能の範囲は 0 (不明) で、grid は
  指数の最大値から決まる。
- mmCIF の構造因子は、空間群の番号が無ければ名前から引く。

### binding と qlib は、誤った呼び出しを黙って通さない

- 未知の property の `getProp` / `setProp`、読み取り専用 property への書き込みは、理由の付いた例外になる
  (`Exception occured in setProp for <name>: no such property` など。`propSetterReason` が理由だけを画面に出せる)。
- `resetProp` は**未知の名前のときだけ**例外になる。読み取り専用と、既定値の無い property は今までどおり何もしない。
  未知の名前を reset すると既定値の表に残り、以後 `hasPropDefault` が true を返していた (`LScrObjBase::resetProperty` で直した)。
- 整数に NaN や範囲外の実数を渡すと例外になる。小数は今までどおり切り捨てる。`0xC8FF8040` のような符号なしの色の code は
  範囲外なので、符号つきの形で渡す。
- 配列と dict の中に変換できない値 (TS の wrapper をそのまま入れたものなど) があると、呼び出し全体が失敗する。以前はその要素が
  黙って落ちた。
- `coloring` を持たない renderer がある呼び出し (coloring の style の適用と「既定に戻す」。tritium と UXP の両方) は、持つときだけ
  reset する。
- dict の未知の key と、`'2.5'` のような文字列が整数として通ることは変えていない。

### 分子の読み書き

- `MOL2MolReader` の `load_as_chain` を script から切り替えられる。既定値は今までの動作と同じ true (SDF は false)。
- `SDFMolWriter` は title の行に残基名を書く。`SDFMolReader` は title を残基名として読むので、残基名が往復で残る。
  原子名は SDF に置き場所が無いので、読むときに元素から付け直される。
- `MmcifMolReader` が読み込みの後で `load_multi_model` と `auto_topogen` を既定値に戻していたのを消した
  (読み込みは済んでいるので効果が無く、次に同じ reader を使うときの設定だけを壊した)。

### テスト suite の整理 (umbreon、ndarray)

- `test_umbreon_export.cpp` は 45 件 / 2,697 行を 32 件 / 約 1,700 行にした。視点・平面・frame の組み立ては file の先頭の helper に
  ある。render の引数が umbreon に届くことは、1 つずつ変えて絵が変わることを見る表 1 つ
  (`EachRenderParameterReachesTheRenderer`) にまとめた。新しい引数はここに 1 行足す。
- まとめて変えて比べていた引数を 1 つずつにしたところ、`aoBentNormal` は CueMol からは絵を変えないと分かった
  (umbreon の空と地面の色が既定の白のままで、設定する口が無い) ので、設定ごと消した。古い scene に残っている値は
  読み込みで無視する。
- Python の ndarray 変換のテストは 4 file / 33 件を 2 file / 16 件 (うち 8 件は要素の型 4 種と複製の有無の組) にした。

### ビルドされていないコードを消した (C++)

`src/modules/lwview/`、使われていない volume renderer と MTZ 読み取り (`xtal`)、`SURF_BUILDER_TEST` の中にあった分子表面の試作
(`surface`)、`TestRenderer` と中身の無い `EditInfo.cpp` (`qsys`)、手書きのテスト基盤と古い XPCOM の登録 (`qlib`、
`src/make_runtest.sh`) を消した。CMake・moddef・UXP の `moz.build`・script のどこからも参照されていないことを確かめてある。必要になったら
git の履歴から戻す。volume renderer は `51e53c264` で消したので、WebGPU で作り直すときは
`git show 51e53c264^:src/modules/xtal/GLSLMapVolRenderer.cpp` (ほかに `.hpp`、`.qif`、`mapvol_vertex.glsl`、`mapvol_frag.glsl`) を参照する。
OpenGL を直接呼ぶ古い GLSL なので、そのままでは動かない。
`data/prot_top.xml` の disulfide の link (`disulfide`、`CYS-MPR`、`MPR-CYS`) は、`TopoDB::findLink` が `poly="true"` の無い link を
飛ばすので今は使われないが、意図して残している。消さない。
`molstr/CnsParFile.cpp` は、XML の toppar が読めないときに通るので残した。
