# react-gui リファクタリング第 3 期 (実行計画)

`tritium/react-gui` の 3 回目のリファクタリングの計画。第 1 期・第 2 期の記録は
[../architecture/react-gui-refactoring.md](../architecture/react-gui-refactoring.md)、
import 規則とテストの基準は [../architecture/react-gui-layering.md](../architecture/react-gui-layering.md)。

状態: **未着手**。範囲 (op catalog と console、PyMOL / ChimeraX dialect、画面側の残り) と
進め方 (§3) は 2026-12-26 に決めた。作業 branch は `refactor/react-gui-3`。

## 0. 方針

第 2 期は engine を host から切り離した。第 3 期の対象は、その engine の中で
**いちばん変更が多いのに、いちばんテストが当たっていない層**である。

> **op は「引数を検査して service を呼ぶ」だけにし、op・console・dialect の経路は
> 実物の engine を通る少数の結合テストで守る。**

- 挙動不変を既定とする。挙動を変えるもの (見つけたバグの修正) は commit を分ける。
- テストは増やさない方向で考える。足すのは表を回す結合テストで、件数ではなく経路を増やす。
- 構造を変える前に、触る境界の観測契約を pin するテストを境界ごとに 1 件だけ先に書く。

## 1. 現状 (2026-12-26 の実測)

「変更」は 2026-09-01 以降の commit 数、カバレッジは単体テスト (`npm test`) のもの。

| 領域 | 非テスト行 | 変更 | 実行される文 | 呼ばれる関数 |
|---|---|---|---|---|
| `worker/server/catalog/` | 8,583 | 421 | 69% | **37%** |
| `plugins/console/` | 7,273 | 258 | 71% | 71% |
| `plugins/pymol-console/` | 10,407 | 223 | 69% | 64% |
| `plugins/chimerax-console/` | 10,197 | 244 | 80% | 76% |
| `features/inspector/` | 9,843 | 106 | 87% | 74% |
| `features/animation/` | 1,802 | 18 | 86% | 83% |

個別の file (変更の多い順):

| file | 行 | 変更 | 関数 |
|---|---|---|---|
| `catalog/ops/fileOps.ts` | 226 | 26 | 9% |
| `catalog/ops/editOps.ts` (op 22 個) | 655 | 20 | **3%** |
| `catalog/ops/rendererOps.ts` | 474 | 21 | 16% |
| `catalog/ops/molOps.ts` | 480 | 20 | 14% |
| `catalog/ops/cameraOps.ts` | 314 | 16 | 6% |
| `console/worker/dialects/native/index.ts` | 463 | 27 | 47% (文 40%) |
| `console/worker/runtime/runCommand.ts` | 761 | 22 | 71% |
| `console/renderer/useConsoleEndpoint.ts` | 138 | 13 | 文 12% |
| `console/renderer/useConsoleRunner.ts` | 154 | 7 | 文 7% |
| `pymol-console/worker/commands/helpers.ts` | 633 | 19 | 78% |
| `pymol-console/worker/commands/fileCommands.ts` | 724 | 11 | 54% |
| `chimerax-console/worker/display.ts` | 497 | 21 | 56% |
| `chimerax-console/worker/commands/fileCommands.ts` | 396 | 16 | 38% |

### op の棚卸し

op は `catalog/ops/` の 21 file に **143 個**。`run` の本体の行数で分けると:

| 種類 | 個数 | 中身 |
|---|---|---|
| service をそのまま呼ぶ (6 行以下) | 64 | 引数の名前を付け替えて 1 回呼ぶ |
| 引数を変換して呼ぶ (7-15 行) | 49 | 既定値、型の変換、結果の整形 |
| `run` の中で判断する (16 行以上) | **30** | E2 の対象 |

`run` の中で判断する 30 個 (括弧は行数):

| file | op |
|---|---|
| `measureOps.ts` | `measure_geometry` (82) |
| `rendererOps.ts` | `add_paint` (45)、`set_renderer_coloring` (38)、`create_renderer` (31)、`create_preset_renderer` (20)、`list_renderer_types` (16) |
| `analysisOps.ts` | `capture_view` (34)、`analyze_interactions` (16) |
| `apbsOps.ts` / `renderOps.ts` | `calc_elepot` (27)、`render_image` (27) |
| `moreOps.ts` | `save_object` (24)、`save_scene` (19)、`set_frame` (19) |
| `propOps.ts` / `editOps.ts` | `list_node_props` (22)、`reset_prop` (18)、`export_scene` (18) |
| `molOps.ts` | `create_symmetry_copy` (20)、`superpose` (18)、`set_secondary_structure` (17) |
| `mapOps.ts` | `set_map_filter` (20)、`fetch_map` (18)、`fetch_map_url` (16) |
| `selectionOps.ts` | `list_residues` (19)、`count_selection` (18) |
| `sceneOps.ts` / `animOps.ts` / `loadFormatOps.ts` | `paste_node` (18)、`set_anim_prop` (17)、`load_mtz` (16)、`load_ccp4` (16) |

engine だけでは通せない op: network が要る 7 個 (`fetch_pdb`、`fetch`、`fetch_url`、`fetch_entry`、
`fetch_map`、`fetch_emdb`、`fetch_map_url`)、window が要るもの (`sceneTabOps.ts` の 4 個と
`.qsc` を開く経路)、GL か外部 program が要るもの (`capture_view`、`export_image`、`render_image`、
`calc_elepot`)。

## 2. 見つかった問題

- **Q1. op の本体を単体テストがほとんど呼んでいない。** `ops/*.ts` の関数の 6 割以上が一度も実行
  されない。結合テストは 13 件で、op を直接通すのは数個。dialect の command は op を 234 か所で
  呼ぶので、op と service の引数の対応がずれても、気付くのは実際に使ったときになる。
- **Q2. op の `run` に、service に置くべき処理が混ざっている。** 上の 30 個は GUI の service とは別の
  実装になり、同じ操作が GUI と console で違う結果になりうる。失敗は `{ ok: false, error }` の
  literal が 206 か所で、service の `fail()` / `FailCode` と揃っていない。
- **Q3. console の runtime が 1 file に集まっている。** `runCommand.ts` (761 行) は作業 directory、
  script file、`.qax` の再生、undo の txn の区切り、scene 無しでの実行、遅延実行を持つ。
  `native/index.ts` (463 行) は help と補完の候補を持ち、補完の側がテストされていない。
- **Q4. console の renderer 側の経路がテストされていない。** `useConsoleEndpoint` と
  `useConsoleRunner` は文の 1 割。`ConsolePanel.tsx` (620 行) は補完・履歴検索・キー操作の
  callback が互いを参照し、表示部品として切り出せる所が無い。
- **Q5. dialect の「何でも置き場」。** `pymol-console/.../helpers.ts` (633 行) と
  `chimerax-console/worker/display.ts` (497 行) は、どの command の変更でも触ることになる。
  dialect 間の重複は第 2 期に調べて視点の回転だけだった (共通化済み)。**統合はしない。**
- **Q6. 画面側の残り。** `AnimationPanel.tsx` (671 行) の drag、型だけの wrapper の型変換、
  `lint:style` の 13 件。

## 3. 進め方 (決定済み)

- **PR は 2 本**。1 本目は worker 側 (E1・E2・G2・G1・F1・F2)、2 本目は目視が要る画面側
  (F3・H1・H3・H2)。1 本目を merge してから 2 本目を作る (PR を積まない)。
- 1 本の branch に step ごとの commit を積む。push と PR の作成は指示を受けてから。
- **E2 で GUI と console の結果が違う op を見つけたら、その場では直さない**。一覧
  (op、GUI の挙動、console の挙動、どちらに揃える案か) にして確認を取ってから直す。
- **H2 (型変換の実行時の確認) は最後に、1 class ずつ行う**。操作が止まった class は確認を入れずに
  元へ戻し、誤った cast の場所を報告する。

### 各 step の終わりに必ず行う検査

時間のかかるものは分けて並列に走らせる。

| 検査 | コマンド (`tritium/react-gui` で) |
|---|---|
| 型 | `npx tsc -p tsconfig.web.json --noEmit` と `tsconfig.node.json` |
| lint | `npx eslint src` (warning 0 を保つ) |
| 単体 | `npx vitest run --project node` と `--project dom --pool=threads --shard=i/2` |
| 結合 | `npx vitest run -c vitest.integration.config.ts` |
| build と起動 | `task build_tritium`、`task run_tritium` で `shader program created OK` まで |

worker の経路を変えた step は、実アプリで `tritium_cli --no-launch -c "..."` を native / pymol /
chimerax の 3 dialect で流す。テストを消す・畳むときは、前後でカバレッジの実行行を比べ、
実装を数か所壊して検知されることを確かめる (第 2 期と同じ)。

## 4. PR 1 本目: worker 側

### E1: 全 op を実物の engine で 1 回ずつ通す

1. `worker/integration/opMatrix.ts` に表を作る。1 行 = op の名前、前提の scene、最小の引数。
   前提は 4 種類にする: 空の scene / 分子 1 つ (`1CRN.pdb` と renderer 1 つ) / 地図 1 つ /
   アニメーション要素 1 つ。引数の uid は前提を作った後に名前から引く。
2. `worker/integration/ops.itest.ts` に **テストを 1 件**書く: 表の各行を `invokeOp` で流し、`ok` を
   見る。失敗は op の名前と `error` をまとめて出す (最初の 1 つで止めない)。
3. 同じ file にもう 1 件: `allOps()` にあって表にも除外の一覧にも無い op があれば落とす。
4. 通せない op は、理由 (`network` / `window` / `gl` / `external`) を付けて除外の一覧に書く。
   上の棚卸しでは 15 個前後。`window` の 4 個は fake の `SceneTabs` で通せるか試し、
   通せるなら表に入れる。
5. 表を埋める途中で失敗する op は、原因を「表の引数の誤り」「op の不具合」「前提の不足」に分ける。
   op の不具合は直さずに一覧にし、報告する。

- pin するもの: op の名前と引数が service に届き、実物の C++ がそれを受けること。
  値の正しさは見ない。
- 完了の条件: 143 個が全部、表か除外の一覧にある。除外の一覧を
  [headless の計画](261211-headless-cli-plan.md) の §3.5 (GL に依存する機能) に写す。
- Git LFS の file を前提に使わない (CI は LFS を取得しない)。

### E2: op の `run` を「検査して service を呼ぶ」に揃える

1. **失敗の literal を揃える** (機械的)。`{ ok: false, error: X }` 206 か所を `fail(X)` に置き換える。
   文言と `OpOutcome` の形は変えない。`FailCode` を付けるのは、service が返した code を
   落としている所だけ。
2. **30 個を 1 つずつ読み、3 つに分ける**: (a) op 固有の整形で service に置く理由が無い
   (console に出す表の整形など)、(b) GUI の service に同じ判断があり重複している、
   (c) GUI と結果が違う。結果を `docs/reviews/` に一覧で出す。
3. (b) は service 側の関数を呼ぶ形に直す。先に E1 の表にその op の行があることを確かめる。
4. (c) は直さずに一覧を提示し、確認を待つ。確認が取れたものだけ、op ごとに commit を分けて直す。
5. `editOps.ts` (op 22 個、655 行) を group ごとの file に分ける。`CORE_OPS` の並び (op の公開順) は
   変えない。

- pin するもの: op の一覧と順序、各 op の名前・引数・説明 (MCP の tool の schema が変わらないこと)。
  schema を snapshot に取るテストが既にあるかを先に確かめ、無ければ 1 件足す。
- 完了の条件: 30 個の分類の一覧があり、(a) と (b) が済んでいる。(c) は一覧と確認の結果が残る。

### G2: dialect の file 系 command を結合テストで通す

1. PyMOL と ChimeraX で 1 件ずつ: `load` (PDB と、E1 と同じくテスト内で作った `.cif.gz`)、
   `save` (座標と scene)、読み直して原子数が合うこと。
2. network が要る `fetch` は対象外。URL の組み立ては既存の単体テストが見る。

- pin するもの: G1 で `helpers.ts` / `display.ts` を分けても、file の読み書きの経路が変わらないこと。

### G1: dialect の補助を主題ごとに分ける (移動だけ)

| 今 | 分けた後 |
|---|---|
| `pymol-console/worker/commands/helpers.ts` (633 行) | `names.ts` (object / renderer の名前解決: `pymolName`・`namesIt`・`sceneRenderers`・`renderersOf`)、`shown.ts` (表示状態: `shownProp`・`readShown`・`writeShown`・side chain helper)、`colours.ts` (`showMolColour`・`definePymolColour`・`sceneColourNames`・`frontColour`)、残りは `helpers.ts` |
| `chimerax-console/worker/display.ts` (497 行) | `targets.ts` (`readSpec`・`targetsOf`・`targetsOfNode`・`wholeMapsOf`)、`selAlgebra.ts` (`union`・`minus`・`intersect`・`readSel`・`writeSel`)、`paint.ts` (`paintCount`・`ensurePaint`・`readPaint`・`replacePaint`・`prependPaint`)、残りは `display.ts` |

1. 関数を移し、import を書き換える。関数の中身と名前は変えない。
2. 元の file からの再 export は置かない (呼ぶ側を全部書き換える)。
3. PyMOL の `helpers.ts` にある `fileStem` は、`.gz` を落とす点で `@shared/fileExt` のものと違う。
   名前を `pymolFileStem` に変えて違いを明示する。統合はしない。

### F1: `native/index.ts` を help と補完に分ける

1. 補完の候補 (`candidates`・`expand`・`refKindOf` と、その下の `sceneNames`・`colorNames`・
   `propEntries`・`writableProps`・`propPathCandidates`) を `native/sources.ts` に移す
   (PyMOL dialect の `sources.ts` と同じ名前)。
2. `worker/testing` の fake の scene で、候補の種類ごとに 1 件 (object 名、色、property の path)。
   今は文の 40% しか通っていない所を、3 件で通す。

### F2: `runCommand.ts` を経路ごとに分ける

1. 先に結合テストで pin する (無ければ 1 件ずつ): 「1 submission は 1 つの undo txn になる」
   「scene command で submission が分かれ、残りは新しい scene に入る」「script file の中の失敗で
   止まり、それまでの変更は 1 回の undo で戻る」。
2. 分ける: `workDir.ts` (作業 directory)、`scriptFile.ts` (`runScriptFile`・`runScriptPath`・
   `scriptRefusal`・`scriptDialectId`)、`qaxRun.ts` (`qaxRunner`・`runQaxInline`・`runQaxStandalone`)、
   `txnRun.ts` (`runLines`・`runOutsideTxn`・`runDeferred`・`runStandalone`)、入口は `runCommand.ts`
   に残す。
3. 互いを呼び合う関数 (`runLines` と script の再帰) は、循環 import にならないよう、
   `Submission` に関数を持たせる今の形を保つ。

- 実アプリの確認: 3 dialect で、複数行の入力、`@script`、`.qax` の再生、`create_scene; load ...`、
  途中で失敗する script、Stop。

### PR 1 本目の終わり

- カバレッジを前後で記録する (`catalog/` の関数 37% がどうなったか。結合テストは単体のカバレッジに
  入らないので、結合テストだけのカバレッジも 1 回測る)。
- 済んだ項目を `docs/architecture/` に書き起こす: `op-catalog.md` に「op の `run` の規則」と
  「全 op の結合テストと、表への行の足し方」、`react-gui-refactoring.md` に第 3 期の表。
- この plan から済んだ項目を消す。

## 5. PR 2 本目: 画面側

### F3: console の renderer

1. `useConsoleEndpoint` と `useConsoleRunner` を、fake の `SubmissionHost` で通すテストを 1 件ずつ
   (要求を受けて `runSubmission` に渡し、結果を返すこと / Stop が届くこと)。
2. `ConsolePanel` の入力の状態を 1 つの reducer にまとめる。今の state は `recall` (履歴の呼び出し)、
   `notes`、`menuView` (補完の menu)、`search` (履歴検索)、`cells` と、textarea の本文と caret。
   キー操作は「状態と key から、次の状態と副作用 (submit、補完の要求、focus)」を返す純関数
   `consoleKeys.ts` にし、その関数を試す (Tab、矢印、Ctrl-R、Enter、Esc、IME 中)。
3. 2 が通ってから、表示を `ConsolePrompt` (入力欄と補完の menu) と transcript に分ける。
4. 既存の `ConsolePanel` のテストは、reducer と純関数のテストと重なる件を畳む。

- 目視: 補完の menu の移動と確定、履歴の上下と検索、複数行、IME の変換中の Enter、dialect の切り替え、
  長い出力の scroll。`inspect-ui` は `view:` か `pane:` で console を対象にする。

### H1: `AnimationPanel` の drag

1. strip の drag (`handleStripEditDown` の約 100 行と、`dragPreview`・「落とした span を保持する」
   state・`holdTimerRef`・`pendingUidRef`) を、「pointer の event 列と timeline から、preview と
   commit を返す」純関数 `stripDrag.ts` にする (`useAnimTimingDrag` と同じ形)。
2. component 側は event を渡して結果を state に置くだけの `useStripDrag` にする。
3. 既存の `animationPanel.test.tsx` の drag の件 (拒否された書き込みで保持を解く、参照先の終わりより前に
   行かない、落とした span を保持する、snap と Alt、左の resize の限界) がそのまま通ることを
   確かめる。通った後で、純関数のテストと重なる件を畳む。

- 目視: 移動、左右の resize、snap と Alt、参照先の終わりより前に行かないこと、
  拒否されたときに元へ戻ること、再生中の表示。

### H3: `lint:style` の 13 件

`_colorpicker.css:229`、`_content-area.css:33,223`、`_dialog.css:65`、`_menubar.css:15`、
`_status-bar.css:19,28`、`md-traj-panel.css:233`、`inspector-generic-tab.css:139`、
`inspector-panel.css:273`、`config-pane.css:113,205,387`。生の px (`10px`、`7px`、`3px`、`14px`、
`8px` の角丸など) を token に置き換える。

1. 値が既存の token と一致するものは置き換える。
2. 一致しないもの (`padding-right: 140px` は window のボタンの幅、`margin-left: -1px` は境界線の重ね) は、
   意味のある名前の token を `_variables.css` に足すか、理由を付けて disable する。
   見た目を変える近い値への丸めはしない。
3. `inspect-ui` で dark / light と 2 つの大きさを見る。

### H2: wrapper の型変換に実行時の確認を入れる

1. `helpers/wrapperCast.ts` に、class を `getClassName()` と継承の表で確かめる版を作る
   (`MolCoord` は subclass を含む)。確かめられないときは `fail` ではなく、今と同じ値を返して
   `console.warn` する **観測の段階**を先に入れる。
2. 観測の段階で E1 の結合テストと実アプリの操作 (3 dialect、GUI の主な pane) を流し、warn を集める。
3. warn が 0 の class から、throw する版に切り替える。1 class = 1 commit。
4. warn が出た class は切り替えず、誤った cast の場所を一覧にして報告する。

## 6. 採らない案

| 案 | 採らない理由 |
|---|---|
| op ごとに単体テストを書く | 143 件増える。`run` は service の呼び出しなので、fake で試すと forwarding の確認になる |
| 2 つの dialect の補助を共通の library にする | 第 2 期の棚卸しで、同じ計算は視点の回転だけだった。語彙が違うものの統合は挙動の変更になる |
| GUI も op を通す | 第 2 期で採らないと決めた (dialog の初期値や drag の途中の値は op にならない) |
| カバレッジの目標値を置く | 数字を埋めるテストを増やす。基準は検知力 |
| H2 を最初から throw にする | 今は通っている誤った cast が、どの操作で止まるか分からない |

## 7. 計測の再現

- 行数と変更: `git log --since=2026-09-01 --name-only --pretty=format: -- src` を file ごとに数える。
- カバレッジ: `task coverage_tritium_react_gui` の `coverage/coverage-final.json` を file ごとに集計。
- op の数と種類: `catalog/ops/*.ts` を `defineOp({` で区切り、`run(...) { ... }` の空行を除いた行数を
  数える (6 行以下 / 7-15 行 / 16 行以上)。
- 失敗の literal: `grep -c "ok: false, error"` を `catalog/ops/` に当てる。
