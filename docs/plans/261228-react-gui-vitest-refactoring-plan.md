# react-gui の Vitest の refactoring 計画

作成日: 2026-12-28 / 更新: 2026-12-28
([review 1](../reviews/261228-react-gui-vitest-refactoring-plan-review.md)、
[review 2](../reviews/261228-react-gui-vitest-refactoring-plan-review-2.md) を反映)

`tritium/react-gui` の Vitest を、`CLAUDE.md` の「テスト方針」に合わせて必要最低限に絞る計画。
[261227-test-refactoring-plan.md](261227-test-refactoring-plan.md) §3 が「別の調査と計画にする」と
していた UI 側の調査と、一度畳んだ `renderer/worker/` の 2 回目の調査を合わせたもの。

ファイルごとの判定 (どのテストを消し、どのテストがその契約を持ち続けるか) は、全 554 ファイルを
読んだ監査の記録にある。本書はその要約と進め方で、実装するときは監査の記録を作業指示として使う:

| 記録 | 範囲 |
|---|---|
| [A](../reviews/261228-react-gui-vitest-audit/A-inspector-coloring-density-animation.md) | `features/inspector`、`coloring`、`density`、`animation` |
| [B](../reviews/261228-react-gui-vitest-audit/B-features-rest.md) | `features/` の残り (`render`、`molview`、`scene`、`selection`、`file-io`、`settings`、`camera` ほか) |
| [C](../reviews/261228-react-gui-vitest-audit/C-h3-kit.md) | `h3-kit/` |
| [D](../reviews/261228-react-gui-vitest-audit/D-shell-state-dialogs.md) | `dialogs`、`shell`、`state`、`contexts`、`commands`、`hooks`、`utils`、`data` ほか |
| [E](../reviews/261228-react-gui-vitest-audit/E-console-plugins.md) | `plugins/console`、`pymol-console`、`chimerax-console` |
| [F](../reviews/261228-react-gui-vitest-audit/F-main-shared-plugins.md) | `main`、`shared`、`preload`、`plugins/` の残り |
| [G](../reviews/261228-react-gui-vitest-audit/G-worker.md) | `renderer/worker/` (2 回目) |

監査の基準は [RUBRIC.md](../reviews/261228-react-gui-vitest-audit/RUBRIC.md)。

目的は、変更のたびに直すテストの量を減らすこと。成果は件数ではなく、**削除の件数と行数**で測る。
このため監査の案のうち次は行わない (理由は各節):

- assert が減らない畳み込み (行ごとに別の規則を持つテストを `it.each` にまとめるだけのもの、§2)。
  E は 32 件中 29 件がこれなので、領域ごと外す。
- テストの無い契約の追加と、inspector の parity の fixture の取り直し。削減とは別の作業なので
  [261227-test-refactoring-plan.md](261227-test-refactoring-plan.md) §7 に移した。

---

## 1. 現状と見込み

2026-12-28 の `develop` (47a9e8411) で測った値: 554 ファイル、3,835 件 (`it.each` と loop の行を
展開した Vitest の数え方)、85,670 行。全件 pass、`npm test` は 94 秒。本体は 176,177 行。

下の表は `it(` の箇所で数えた値 (`it.each` と loop は 1 件)。

| 領域 | ファイル | テスト | 行 (概算) | 手を入れないファイル |
|---|---|---|---|---|
| A inspector / coloring / density / animation | 50 → 44 | 298 → 199 | 9,800 → 7,000 | 約半分 |
| B features の残り | 51 → 49 | 374 → 216 | 9,500 → 6,300 | 約 1/3 |
| C h3-kit | 31 → 27 | 344 → 241 | 5,700 → 4,500 | 5 |
| D shell / state / dialogs ほか | 106 → 103 | 629 → 434 | 14,800 → 12,200 | 約 45 |
| E console 系 plugin | 61 → 61 | 283 → 251 | 7,100 → 6,900 | 51 |
| F main / shared / plugin の残り | 69 → 68 | 389 → 310 | 9,100 → 8,050 | 46 |
| G worker (2 回目) | 184 → 182 | 1,295 → 1,079 | 29,400 → 27,200 | 103 |
| **計** | **552 → 534** | **3,612 → 2,730** | **85,400 → 72,100** | |

表は監査の案で、畳み込みを含む。`renderer/styles/` の 2 ファイル (`styleTokens.test.ts`、
`textContrast.test.ts`、計 245 行) は監査から漏れていたので表に無い。どちらも CSS の token の
規則 (dark と light の対、文字の contrast の下限) を機械的に確かめるもので、手を入れない。

- 監査の案の約 880 件のうち、約 615 件が削除、約 265 件が FOLD (まとめる)。本計画が行うのは
  削除で、E の 3 件と fixture に依存する 4 件を除いた **約 610 件 (17%)**。
- FOLD のうち、監査が同じ経路の繰り返しとしたものは、まとめずに代表 1 件を残して消す (§2)。
  監査の表の FOLD 164 行のうちおよそ 36 行が当たる (理由の欄の grep による粗い数)。件数は
  その行を開くまで出ない。
- §6.1 の 2 つの線引き (UI 側の wire、h3-kit の操作感の値) による削除も加わる。これも件数は、
  各 Phase で対象を分類し直すまで出ない。
- §3.2 の前提のテストで約 8 件増える。
- 行は約 12,000 行 (14%) 以上減る見込み (監査の概算から E を引いた値)。§5 の helper の共通化で
  さらに約 3,000 行。
- **所要時間はほとんど変わらない。** 94 秒のうちテスト本体は 30 秒 (並列の合算) で、残りは
  ファイルごとの collect と jsdom の起動。ファイルは十数個しか減らない。
- 半分以上のファイルは手を入れない。調査の前に疑っていた「`invokeService` の引数を確かめるだけの
  forwarding が UI 側に大量にある」は一部しか当たらず、forwarding は少数のファイルに集中していた
  (`scene/useSceneTree`、`commands/sceneMenuCommands`、animation の transport)。command の
  テスト、`workspaceReducer`、console の parser と翻訳、inspector の schema のテストは大半が
  TS の持つロジックで、残す。

### 1.1 削るものの型

領域をまたいで繰り返し現れた型。件数は概数で、例の「N → M」は監査の案 (畳み込みを含む)。
「同じ経路の値違い」と「1 つの規則を複数のテストに分ける」は、まとめるのではなく代表 1 件を
残して消す。行ごとに別の規則や別の分岐を持つものは、まとめもせず、そのまま残す (§2)。

| 型 | 例 |
|---|---|
| 1 つの共有経路を consumer ごとに繰り返す | `dialogs/dialogOutsideClick` が 20 個の dialog で同じ `DialogShell` の props を見る (22 → 3)。`useMolEditCommit` のエラーと reset が 5 つの dialog のテストにある。worker で `getSceneOrNull` の「scene が無ければ `ok:false`」を service ごとに持つ (約 25 件) |
| 定数表や `switch` を 1 行ずつ書き写す | `shell/menuDispatch` の 28 行、`molview/NaviContextMenu`、`shared/menuPipelineExhaustiveness` がテスト内の 52 項目の一覧と比べる |
| 同じ経路の値違い | `gradientGeometry` 41 → 28、`selStrFromTree` 18 → 5、`useRenderSettings` 41 → 25、`densityMapPaneWire` が `setMapRendererProp` を prop 名を変えて 4 回 |
| 1 つの規則を複数のテストに分ける | `propModel` の真理値表 14 → 4、`selectionExpr` 29 → 18、`seqPanelOps` の `ok:false` 7 件 |
| より広いテストに含まれる | worker で約 45 件 (`animRemoveElement calls removeAt in an undo txn` は `...cuts loose the elements that chained to it` に含まれる) |
| forwarding、setter、echo | `useAnimTransport` の `play()`、`useSceneTree` の 22 行中 16 行、`main/quitState` (5 → 1) |
| 見た目、class 名、ラベル | `formKit` 15 → 2、`MenuBar` 16 → 6、`ViewportToolPalette` 8 → 2、h3-kit の 3 ファイル |
| 失敗し得ない | `shared/result` 11 → 4、`menuStateApply` の「テスト内の `if` だけを通る」もの、unmount 後の空を確かめるもの |
| 別の層が持つ | 手書きの整った JSON を mock 上で parse するテストで、`joins.itest.ts` が実エンジンの出力で同じ読み取りを確かめているもの (約 10 件) |

---

## 2. 進め方の規則

[261227-test-refactoring-plan.md](261227-test-refactoring-plan.md) の規則をそのまま使う。

- 持ち主のテストを足してから、重複を消す。同じ契約を持つテストを名指しできない削除はしない。
  監査の記録は削除ごとに「残る側のファイルとテスト名」か「契約でない理由」を書いている。実装する
  ときは、残る側のテストが実際にその assert を持つことを開いて確かめてから消す。
- **監査が FOLD とした行は 2 種類に分けて扱う。**
  - 理由が「same-path-repeat」「one rule」「one contract」など、同じ経路を別の値で繰り返して
    いるもの: まとめるのではなく、**代表 1 件を残して残りを消す** (「テスト方針」の「同じ経路を
    別の値で繰り返さない」)。例: `S/renderjob/renderJobAnimation.test.ts` の cancel 2 件と ffmpeg の
    preflight 3 件、`main/quitFunnel.test.ts` の「no close timeout」2 件。
  - 行ごとに別の規則や別の分岐を持つもの (上限と下限の clamp、文法の別の production): まとめても
    assert が減らないので、手を入れない。
  - どちらか迷うものは残す。値が違うだけに見えて別の分岐を通るテストを消すと、§2.1 の coverage の
    差分に「通らなくなった branch」として出るので、出たら戻す。
- 監査の記録が「Unsure」「lower-confidence」としたものは、§6 で決めるまで残す。
- テストを書いていて誤った挙動を見つけたら、それを期待値にしない。
- `worker/server/gfxManagerContract.test.ts` と `gfxManagerDrawState.test.ts` には触らない
  (gfx の計画の持ち分)。
- D と G の記録は、領域をさらに分けて読んだ結果をまとめたもの。まとめた agent は分けた先の判定を
  すべては読み直していない。G で「(skim)」とある行は 6 件未満のファイルで、分類に要る分しか
  読んでいない。この 2 領域は、実装するときに判定をファイルごとに確かめ直す。

### 2.1 回帰を漏らさないための検査

削除の PR ごとに次を行う。

1. **coverage の差分。** `vitest run --coverage` に `json` reporter を足し
   (`coverage-final.json`)、PR の前後で「前は通っていて、後は通らなくなった statement と branch」
   を本体のファイルごとに列挙する script を `tritium/react-gui/scripts/` に置く (Phase 0)。
   新しく通らなくなった行は、PR の説明で 1 行ずつ理由を書けるものだけにする (見た目だけの分岐、
   別の層が持つ分岐)。理由を書けない行が出たら、その削除を戻す。
2. **壊して確かめる。** 「より広いテストに含まれる」「共有の持ち主がいる」として消すものは、
   領域ごとに数件を選び、本体の該当行を一時的に壊して、残した側のテストが落ちることを確かめる。
   全件ではなく、削除の件数が多い型 (§1.1 の上 2 つと「より広いテストに含まれる」) から選ぶ。
3. `npm test`、`npx tsc -p tsconfig.web.json --noEmit`、`tsconfig.node.json`、`npm run lint`。
   happy path を結合テストに任せる削除 (G の型 4) を含む PR は `task test_tritium_integration` も。

coverage は行を通ったかしか見ないので、assert を消しても差分に出ない。1 は「経路ごと消えた」ことの
検出、2 は「assert が消えた」ことの検出として、両方を行う。

---

## 3. 先に直す・足すもの (削除の前)

### 3.1 今の安全網の穴

削る前に、今あるテストが実際には検査していない箇所を直す。どれも小さい。

inspector の parity の fixture (`rendererProps.json` に `cap_mode` と `map_type_resolved` が無い、
snapshot に書き込みの見えない行が 260 ある) は原因が未確認で作業量が読めず、これを前提にする
削除は 4 件だけなので、ここでは扱わない。`dsurfaceRendererSection.test.tsx` と drawmode の gate
3 件は残し、fixture の作業は [261227-test-refactoring-plan.md](261227-test-refactoring-plan.md) §7 に置いた。

| 対象 | 問題 | 直し方 |
|---|---|---|
| `main/renderHistory.test.ts` "ignores a directory outside the temp dir" | 登録しているのは存在しない path で、確かめている directory は登録していない。ユーザーの folder を消さない guard が実質未検査 | temp dir の外の実在する directory を登録し、消えないことを確かめる形に書き直す |
| `main/menu.ts` の rebuild 後の状態の再適用 | "retention across rebuild" のテストは fake 上で純粋関数を動かすだけ | `menuBlock.test.ts` に実コードのテストを書いてから、fake のテストを消す |
| `S/style/styleOpsService.test.ts` "rolls back when createStyleSet returns a negative uid" | 題名と assert が逆 | 題名を直す |
| `S/navi/naviToolServices.test.ts` "calls withUndoTxn even when already selected (toggle path)" | 既に選択済みの経路に到達していない | 到達する形に直す |
| `input/inputDeviceDetector` の `reset` のテスト | latch の clear が抜けても落ちない | 落ちる形に直す |

### 3.2 削除の前提になる持ち主のテスト

これが無いと、消した後に契約を持つテストが 1 つも残らないもの。

| 足すテスト | これを前提にする削除 |
|---|---|
| `hooks/cuemol/useMolEditCommit` の直接のテスト (エラー、reset) | 5 つの dialog のテストにある同じ case |
| `features/molview/usePickClickHandler` の直接のテスト (pick の reject を握りつぶす、Escape の `cleared` の gate) | `useBondEditClickHandler` 5 → 1、`useMeasureClickHandler` 5 → 4 |
| mock 上の tolerant な読み取りのテストに、整った entry を 1 つ足す (mol の chain / residue / atom、scene tree、style set) | G の型 4。happy path を `joins.itest.ts` に任せるが、`npm test` は結合テストを走らせないので、unit 側も reader を一度は通す |
| `SceneColorProof` の menu の check が worker の返す `res.enabled` に従うこと | `commands/sceneMenuCommands.test.tsx` の削除 |

### 3.3 置き場所の誤り (件数は変わらない)

- `shouldRefetchMultiGrad` (renderer の hook の filter) のテストが `S/coloring/multiGradService.test.ts`
  にある → `features/coloring/` へ。A の記録はこれを「テスト無し」としているが、G が見つけた
  このテストが持っている。
- `@shared/menuStateApply` の 3 件が `S/scene/sceneExportCaps.test.ts` にある → `shared/` へ。
  その gate の唯一のテストなので、F の削除と混同しない。
- `notificationReducer` の唯一のテストが `features/update/updateFlow.test.tsx` にある →
  `shell/notifications/` へ。
- `parseVector` / `formatVector` のテストが `inspector/genericObjectEditors.test.tsx` にある →
  `h3-kit/form/` へ (2 件)。

---

## 4. 段階

PR は積まない。1 つを merge してから次を作る。各 PR は `develop` の full build の結果を確かめてから
次へ進む。

| Phase | 内容 |
|---|---|
| 0 | coverage の差分の script (§2.1)。baseline の `coverage-final.json` を取る |
| 1 | 安全網の穴 (§3.1) と、削除の前提になる持ち主のテスト (§3.2)。約 +8 件 |
| 2 | D: `dialogs`、`shell`、`contexts`、`commands`、`state`、`hooks`、`utils`、`data` |
| 3 | B: `features/` の残り |
| 4 | A: `inspector`、`coloring`、`density`、`animation` |
| 5 | C: `h3-kit` |
| 6 | G: `renderer/worker` |
| 7 | F: `main`、`shared`、`plugins` の残り |
| 8 | helper の共通化 (§5): inspector と worker |

- Phase 2 と 3 を先にするのは、削除が多く、削るものの型がはっきりしているから。
- Phase 6 (worker) は 1 ファイルあたりの変更が小さく、1 回目の畳み込みと同じ手順で進められる。
  diff が大きくなるなら `S/` の directory で 2 つの PR に分ける (1 つずつ merge)。
- Phase 3-5 は、監査の記録の削除に加えて §6.1 の線引きによる削除を行う (1 は Phase 3 と 4、
  2 は Phase 5)。対象の分類はその Phase の中で行う。
- 置き場所の誤り (§3.3) は、該当する領域の Phase で一緒に直す。

各 Phase の終わりに §2.1 の検査を行い、PR の説明に削除の件数、行数、coverage の差分、壊して
確かめた箇所を書く。

---

## 5. helper の共通化

テストの件数は変わらないが、行が約 3,000 行減り、mock の形が変わったときに直すファイルの数が
減る。目的に合うので、畳み込みをやめて浮いた分をここに回す。fixture の書き換えなので、
Phase 2-7 とは別の PR にする。

Phase 8 で行うのは効果の大きい 2 つ: inspector の約 20 ファイルと、worker の約 40 ファイル。
残りの行は、そのファイルを次に触るときでよい。

| 手書きの繰り返し | ファイル数 | 行き先 |
|---|---|---|
| input の native setter で値を入れる helper (5 通りの名前) | renderer 全体で 32 | `__test__/helpers/testHarness.tsx` に 1 つ |
| `createRoot` + `act` + 後始末、`makeRenderHook`、`setupElectronAPI`、`flushPromises` の私製版 | 約 30 | 既にある `testHarness.tsx` の `mountTree` / `makeRenderHook` を使う |
| `CommandProvider` の wrapper | 12 | `testHarness.tsx` に `makeCommandHook` |
| **inspector の `entry()` / `rowByLabel()` / `selectValue()` と 3 つの `vi.mock`** | 約 20 (500 行以上) | `features/inspector/__fixtures__/` |
| scene tree の `mkNode` | 8 | `__test__/helpers/` |
| click handler の `makeCm` / `fireFor` / `mount` | 3 (各 60 行) | 同上 |
| **worker の undo / ctx の手書き fixture** | 約 40 (700-1,000 行) | `renderer/worker/testing` (`tritium/CLAUDE.md` は「次に触るときに移す」としている) |

---

## 6. 線引きと、決めること

### 6.1 線引き (決定済み)

監査の判定に加えて、次の 2 つの線引きで削る (2026-12-28 に決定)。監査の記録はこの線引きで
判定していないので、該当する Phase で対象のテストを分類し直してから消す。§2 の規則 (残る側を
名指しできない削除はしない、coverage の差分、壊して確かめる) はそのまま当てはめる。分類して
迷うものは残す。

1. **UI 側の「X が service Y を呼ぶ」テストは、引数を TS が計算しているものだけ残す。**
   (Phase 3 と 4)
   - 残す: 既定値、単位の換算、gate (条件によって呼ばない、別の service を呼ぶ)、位置からの
     index の計算、複数の呼び出しの順序や 1 つの undo txn へのまとめ。
   - 消す: UI の値や id をそのまま渡すだけのもの。
   - 例: `"Redraw" button fires redrawMapCenter` と `selecting a coloring mode fires
     setRendererColoring with the coloringId` は消える。`dropping a row above another fires
     movePaintEntry to that index` は残る。
   - 根拠: payload は `ServiceMap` の型で検査され、本体の呼び出しに `as never` などの cast は
     無い (テストが `cm as never` を渡しているのは fake を渡すためで、本体の型検査には影響しない)。
2. **h3-kit の操作感の値は「見た目」と同じ扱いにする。** (Phase 5)
   - 消す: 目視で決めた値そのものを固定するテスト。Shift の減速率、Ctrl の粗い刻み、
     `pxPerStep`、auto-repeat の間隔など。
   - 残す: undo が依存する begin / update / end / cancel の配線 (preview と commit の区別、
     unmount や Escape での cancel)、clamp、parse と format の往復、回帰の固定 (題名やコメントが
     過去の不具合を指すもの)。
   - 主な対象は `form/DragNumericField.test.tsx` (監査の案で 29 件) と
     `form/timeFieldInteraction.test.tsx` (35 件)。

この 2 つで増える削除の件数は、分類が済むまで出ない。各 Phase の PR の説明に書く。

**worker の手書き guard は分類し直さない。** 「不正な入力を拒否する」型のテストは
`renderer/worker/` に約 220 件あるが、ほとんどは残す側に入る: 名前の重複や空の名前、古い id、
対象の種類の違い、数値の範囲、malformed な JSON の tolerant な読み取り。`NaN` を渡すテストも残す
(renderer からの入口は型だけで、`number` は `NaN` を排除しない)。型と op の検査
(`catalog/argValues.ts` の `checkArg`) が通さない入力だけを確かめるテストは 10 件前後と見られ、
220 件を分類する費用に見合わない。規則は 1 行だけにする: **引数の種類の違いだけを確かめる guard
(テストが cast しないと作れない入力) は、Phase 6 で見つけたら消す。**

### 6.2 決めること (個々のテスト)

監査が判断を保留したもの。決まるまでは残す側に倒す。括弧の中は本書の案。

1. `useRenderSettings` の supersampling と GI lighting の段階値は契約か (契約としない。§6.1-2 と
   同じ扱いで、値違いのテストは消し、表のテストも足さない)。
2. `useRendererColoringState.race`: 過去の不具合の再現だが、今は `useLiveFetch` が同じ guard を
   持つ (hook 側に 1 件だけ残す)。
3. `colorPaneMultiGradWire` "sparse map floors...": pane が voxel 数を渡すことの唯一の固定 (残す)。
4. `propertiesTabSceneFlat` (2 件) と `scenePaneVisibility` の 1 件目: 見た目か、挙動の決定か。
   後者は回帰の経緯がソースにある (`propertiesTabSceneFlat` は消す、`scenePaneVisibility` は残す)。
5. `genericTab` "builds every editor from the form-kit catalog": 型から editor への振り分けの
   唯一の assert (残す)。`formKit` の "no inline sizing" の guard も同じ (残す)。
6. `sceneCtxTemplates`: ラベルを UXP との一致のために固定しているなら、ラベルだけの 1 件は残す
   (action の種類と gate を契約とし、ラベルは 1 件)。
7. `plugins/index` "let the user switch only what is optional": manifest の定数の言い直しか、
   製品の決定か (残す)。
8. `makeMolSurfDialog` と `interactionAnalysisDialog` の reset-on-open: 各 dialog の `onReset` は
   別のコードなので、`cutSurfByPlane` の 1 件では何を残すかの選択までは持てない (残す)。
9. G の lower-confidence の 3 件 (`objectSaveService` の lookup 失敗、`setNodeUiCollapsed rejects
   unsupported node types`、`getSceneCloseInfo` の `name -> sceneName`) (2 件目は消す。
   `nodeType` は型で `'object' | 'rendGroup'` に絞られていて、テストは cast でしか作れない値を
   渡している。ほかは残す)。
10. `clearRendTypeHistory` は本体に呼び出しが無い。テストと一緒に消すか (消す。別の小さな PR)。

決めたこと: `shell/menuDispatch` の 28 行は、理由のある約 5 行 (`EditUndoFocused` /
`EditRedoFocused` ほか) だけを残す。`MENU_ACTION_MAP` 全体の `toEqual` は置かない (§1.1 の
「定数表を書き写す」型そのもの。channel 名は `shared/menuPipelineExhaustiveness.test.ts`、対象が
実在の command であることは `commands/menuActionMap.pureCmdIds.test.ts` が持つ)。
