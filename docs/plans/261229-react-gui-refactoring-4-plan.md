# react-gui リファクタリング 第 4 期と、テスト整理の残りの計画

作成日: 2026-12-29

`tritium/react-gui` を 8 領域に分けて調査した結果から、効果の大きいものを選んだ計画。第 1-3 期の記録と
採らなかった案は [../architecture/react-gui-refactoring.md](../architecture/react-gui-refactoring.md)、
層の規則は [../architecture/react-gui-layering.md](../architecture/react-gui-layering.md) にある。

先にあったテストの refactoring の plan (`261227-test-refactoring-plan.md`、削除済み) の残りも本書に含む:
テストの無い契約 (T1-T4) と、C++・node addon・Python に残った不具合とテストの整理 (N1-N5)。
経緯はその [review 1](../reviews/261227-test-refactoring-plan-review.md)・
[review 2](../reviews/261227-test-refactoring-plan-review-2.md) と、react-gui の
[監査の記録](../reviews/261228-react-gui-vitest-audit/) にある。本書の
[レビュー](../reviews/261229-react-gui-refactoring-4-plan-review.md) の指摘は P1・P3・P7・N5 に反映した。

react-gui の層の分け方は保たれていて、全体の作り直しは要らない。P1-P13 の対象は次の 2 種類である。

- **同じ規則が複数の場所にあり、もう食い違っているもの** (メニューの状態、数値入力、drag の preview、op の省略引数)
- **型検査が効いていない境界** (service の登録、push channel、不要な cast)

パスは断りがなければ `tritium/react-gui/src/` から。`S/` は `renderer/worker/server/services/`。
不具合は、特記したものを除きコードを読んで確かめただけで、アプリでの再現はしていない。

---

## 1. 進め方

- **1 項目 1 PR。前の PR を develop にマージしてから次を始める** (積み上げない)。
- 不具合の修正は、再現するテストを先に書く。テストが失敗しなければ見立てが誤りなので、直さずに記録を改める。
- 挙動を変えない PR と変える PR を混ぜない。変える点は各項目の「挙動の変化」に書いたものだけにする。
- UI が変わる PR は、build -> 起動 -> `task inspect_tritium_ui` -> ユーザーの目視 -> テスト整備の順。
- テストは `CLAUDE.md` の「テスト方針」に従い、各項目の「テスト」に書いた分だけ足す。
- テストを消すのは、同じ契約を持つテストを名指しできるときだけ。持ち主の層に足してから、上の層の重複を消す。
- テストを書いていて不具合を見つけたら、誤った挙動を期待値にしない。小さければ同じ PR で直し、そうでなければ §9 に書く。
- 毎回の確認 (`build_scripts/` で): `task typecheck_tritium`、`task lint_tritium`、`task test_tritium_react_gui`。
  worker を触る PR は `task test_tritium_integration`、CSS を触る PR は `task lint_tritium_style` も。
  C++ を触る PR は `task build_libcuemol2`、`task run_gtest`、addon を触る PR は `task test_tritium_core`。
- **着手の前に libcuemol2 と addon をビルドし直す。** 生成 wrapper が古いと型検査が落ちる (2026-12-29 の手元では `GUIView.ts` に
  `hitTestRequest` / `hitTestResult` が無く、`S/helpers/pickAt.ts` で 2 件)。型検査が 0 件の状態から始める。

**react-gui**

| 順 | PR | 規模 | 挙動 | 目視 |
|---|---|---|---|---|
| 1 | P1 op の省略引数を null に揃える | S | 不具合の修正 | 要 |
| 2 | P2 数値入力の範囲の既定値 | S | 不具合の修正 | 要 |
| 3 | P3 単独の不具合 4 件 | S | 不具合の修正 | 要 |
| 4 | T1 worker の契約のテスト | S-M | 不変 | 不要 |
| 5 | T2 画面側と main の契約のテスト | S-M | sequence の不具合 1 件を修正 | sequence だけ |
| 6 | P4 未使用のコードと依存の削除 | S | 不変 | slider だけ |
| 7 | P5 main の循環 import | S | 不変 | 終了操作だけ |
| 8 | P6 不要な cast の除去 | M | 不変 (型だけ) | 不要 |
| 9 | P7 `undoTxnResult` への統一 | M | 失敗時だけ変わる | 要 |
| 10 | P8 service の登録の型照合 | M | 不変 (型だけ) | 不要 |
| 11 | P9 worker からの push の型付け | S-M | 不変 | 不要 |
| 12 | P10 main からの push の型付け | S | 不変 | 不要 |
| 13 | P11 メニューの状態の一本化 | M | Win/Linux だけ変わる | 要 (Win/Linux) |
| 14 | P12a 数値入力の編集処理の統一 | M | 変わる | 要 |
| 15 | P12b colour picker の数値入力 | S | 変わる | 要 |
| 16 | P13 drag の preview / commit の統一 | M | 一部変わる | 要 |
| 17 | T3 C++ の JSON と TS の読み取りの突き合わせ | M | 不変 | 不要 |
| 18 | T4 inspector の parity の fixture | S-M | 不変 | 不要 |

**C++・addon・Python** (react-gui の PR とは独立。間に挟んでよいが、同時に開く PR は 1 本にする)

| 順 | PR | 規模 | 挙動 |
|---|---|---|---|
| a | N1 地図と結晶の読み込みの不具合 | S-M | 密度の絶対値が変わる |
| b | N2a addon が配列と dict の値を黙って落とす | S | 誤った引数が例外になる |
| c | N2b qlib と binding の、誤りを知らせない経路 | S-M | 誤った引数が例外になる (UXP も) |
| d | N3 分子の読み書きの小さな不具合 | S | 一部変わる |
| e | N4 umbreon と ndarray の suite を畳む | M | 不変 |
| f | N5 ビルドされていないコードの削除 | S (削除は多い) | 不変 |

P1-P3 は利用者に影響するので先に出す。T1 と T2 は P7 以降の構造変更が触る境界を先に固定するので、その前に置く。
P4 と P6 で対象を減らしてから P7-P10 に進む。P7 は service の戻り値を変えるので、戻り値を型で照合する P8 より先。
P12a は P2 の後、P12b は P12a の後。それ以外の順序は入れ替えられる。

**変えないもの** (gfx の refactoring [261227-webgpu-ready-gfx-refactoring-plan.md](261227-webgpu-ready-gfx-refactoring-plan.md) と CI が使う):

- 場所と呼び出し方: `src/tests/qsys/test_frame_pipeline_trace.cpp`、`src/tests/gfx/test_uniformblock.cpp`、
  `tritium/react-gui/e2e/gfxShots.mjs`・`gfxCases.mjs`、`build_scripts/gfx_shots_uxp.py`・`check_shader_wgsl.py`、
  task の `run_gtest` (`FILTER=`)・`gfx_shots_tritium`・`gfx_shots_uxp`・`check_shader_wgsl`
- `worker/server/gfxManagerContract.test.ts` と `gfxManagerDrawState.test.ts` は gfx 側に任せる
- `src/tests/modules/xtal/test_mapsurf_pin.cpp` の suite 名とテスト名。`test_xtal_mc_serial` が
  `--gtest_filter=MapSurfPin.*` で別に走らせ、並列と直列の出力の一致を見ている
- `src/tests/modules/importers/test_load_object_command_guess.cpp` の `"mmcif" || "mmcifmap"` は片方に絞らない
  (候補の順が Itanium ABI と MSVC ABI で入れ替わる)

---

## 2. 不具合の修正

### P1. op の省略引数を `null` に揃える

**問題**: 型 `CallArgs` (`renderer/worker/server/catalog/opArgs.ts`) は nullable な引数の省略を許し、`run` 側の型は
`T | null`。`invokeOp` (`catalog/opRuntime.ts`) は補わないので、省略すると `undefined` が届く。op の `run` は
`!== null` で判定するため、省略が「指定あり」になる。

- PyMOL / ChimeraX の `save x.qsc` は `path` だけを渡すので、`catalog/ops/moreOps.ts` の `encoding` が真になり、
  常に QDF1 で保存される (native と MCP は null を渡すので正しい)。
- ChimeraX の `open` は `reader` を省くので、`catalog/ops/fileOps.ts` の `loadFile` が reader の指定ありとして
  `readerTarget` に入り、内容による判定を飛ばす。

**変更**:

1. `invokeOp` の入口で、`op.params` のうち `optional` で値が `undefined` のものを `null` にした args を作り、
   以後の検査・記録・`run` にそれを使う。
2. **`invokeOp` を通る呼び出し** (`runOp` など。約 60 呼び出し、約 130 個) の `xxx: null` の羅列と、「省略すると
   undefined」という注意書きを消す。
   **`recordOp` の `null` は消さない。** GUI の service が使う `recordOp` (`worker/server/actions/serviceOps.ts`) は
   `invokeOp` を通らず、args をそのまま記録する。型は同じ `CallArgs` なので、省いても tsc は通る。op の `describe` には
   `null` とだけ比べるものが 13 あり (`save_style_file` の `a.path === null` など)、省くと Action History に
   「Save style set X to undefined」と出る。
3. `ops/viewOps.ts` と `cameraOps.ts` の `replay` にある `!== undefined` は残す (`recordOp` の記録も読むため)。

`catalog/` を grep した範囲で、省略と null を区別する op は見つかっていない。1 のときに `optional` の全 param を見直す。

**テスト**: `opRuntime` に「省略した optional は null で `run` に届く」を 1 件。結合テストに、PyMOL の `save` が
scene の形式を変えないことを 1 件。`chimerax-console/worker/commands/viewCommands.test.ts` の
「one left out reaches the op as undefined」は前提が変わるので消す。

**挙動の変化**: 上の 2 件が直る。op の記録 (Action History、qax) の args は、省略した分が `undefined` から `null` に変わる。
`describe` が `null` を前提にするので、記録から `null` を落とさない。console の op を 1 つ記録し、Action History の文と
qax の書き出し・再生が変わらないことを見る。

### P2. 数値入力の範囲の既定値

**問題**: `renderer/h3-kit/form/NumericField.tsx` は `min = 0`、`max = 100` が既定で、1 打鍵ごとに clamp する。
範囲を渡さない呼び出しでは、範囲外の値を入力できない。

| 呼び出し | 影響 |
|---|---|
| `features/inspector/GenericTab.tsx` | 数値 property 全般。`-5` は 0、`500` は 100 として C++ に書かれる |
| `dialogs/fopen-opt-dlgs/panes/Ccp4MapOptionsPane.tsx` (2 か所) | map の Truncate minimum / maximum。負の密度を指定できない |
| `dialogs/fopen-opt-dlgs/panes/MtzOptionsPane.tsx` | 分解能の範囲が不明なとき |

**変更**: 既定を「制限なし」にする。`slider` を出すときは `min` / `max` を必須にする (props を union にして tsc で守る)。
`<input>` の `min` / `max` 属性は有限のときだけ付ける。

**先に確認**: `NumericField` を直接使う dialog に、暗黙の 0-100 に頼っている呼び出しが無いかを調べ、あれば明示する (schema の行と
`SettingRow` は、型で `min` / `max` が必須なので対象外)。逆に `features/inspector/PropEditors.tsx` は `prop.min ?? 0` /
`prop.max ?? 100` と自分で補っていて、新しい既定値が届かない。slider の無い行では補うのをやめる。

**テスト**: `NumericField.test.tsx` に「範囲を渡さなければ負の値と 100 超がそのまま届く」を 1 件。

### P3. 単独の不具合 4 件

| 不具合 | 場所 | 直し方 |
|---|---|---|
| render / APBS の開始直後の Stop が効かない。`renderStart` の返事の前は `pendingRef` が null なので取り消しが送られず、返事の後に job が登録されて続く | `features/render/useRenderJob.ts`、`dialogs/useCalcApbsJob.ts` | 開始ごとに番号を振る。返事が届いたとき、その開始が取り消し済み (または `reset` 済み) なら登録せずに cancel を送る |
| gradient の drag を Esc で取り消した後、溜めていた preview が送られる | `features/coloring/MultiGradSection.tsx` の `sendPreview` | commit / abort のときに `pending` を捨てる。P13 でこの部分ごと置き換える |
| 分子を切り替えた後、前の分子の残基・原子が cache に入る | `features/selection/useMolStructure.ts` の `loadResidues` / `loadAtoms` | 遅延取得用に別の guard を置き、cache を消したときより前の応答を捨てる (下記) |
| PyMOL の `load <url>.gz` が展開されない | `pymol-console/worker/commands/fileCommands.ts` の `loadUrl`、`modelStates.ts` | URL の末尾が `.gz` なら `gzip: true` を渡す。`modelStates.ts` の `ModelSource` にも持たせる |

`useMolStructure` の guard の置き方:

- 既存の `guard` は共用しない。`fetchChains` が object のイベントのたびに `next()` で進めるので、選択や表示を変えただけで
  取得中の正しい応答まで捨てられる。
- 取得ごとに `next()` を呼ぶ形にもしない。複数の chain を並行して取得するので、後の取得が先の取得を無効にする。
- 遅延取得用の `useStaleGuard` をもう 1 つ置き、`clearLazyCaches` のときだけ `next()` で進めて、戻り値の token を ref に
  持つ。取得の開始時にその token を控え、応答が届いたときに古ければ cache に入れない。
- 古い取得の `finally` は in-flight の表に触らない (同じ key の新しい取得を消してしまうため)。

render と APBS の hook の共通化は今回行わない (§8)。

**テスト**: 1 不具合につき 1 件。`useRenderJob.test.ts`、`gradientStopBar` か `MultiGradSection` の wire テスト、
`useMolStructure` (分子を切り替えた後に届いた応答を捨て、イベントでは捨てない)、PyMOL の file 系。APBS は同じ直し方なので
足さない。

---

## 3. 掃除

### P4. 未使用のコードと依存の削除

消す前に、文字列での参照 (template literal、class 名の組み立て) も含めてもう一度 grep する。

- file: `renderer/utils/fileIcon.ts`、`renderer/utils/time.ts`、`renderer/App.module.css`
- npm: `react-complex-tree`、`react-tabs`
- transport: `AsyncCueMol` の、`worker/` の外から呼ばれない口 (`invokeWorkerWithTransfer`、`invokeMethodTyped`、
  `invokeRpc`、`getSeqNo`、`hasClass`、`getAllClassNamesJSON` など 11 個) と、それで不要になる `ObjectFactory.ts`、
  `RpcMap`。`WorkerService` の `_rpcHasClass`・`_rpcGetAllClassNamesJSON` とその登録、`WorkerTransport.invokeRpc` も消す。
  `WorkerTransport` の `invokeWorkerWithTransfer` は `client/apis/viewApi.ts` が使うので残す (消すのは `AsyncCueMol` の口だけ)。
  テスト 4 本の `invokeWorker` は `invokeService` にし、`asyncCueMolInvoke.test.ts` の `invokeWorkerWithTransfer` の 1 件は消す。
  `WorkerService._methods` の型 (`RpcKey` を使う) と、`tritium/CLAUDE.md` の `RpcMap`・`invokeRpc`・`invokeMethodTyped` の
  説明も直す
- render window: `show-source` 一式、`RenderPanel` の `onOpenSettings`
- export: `CATEGORY_LABELS`、`defaultQualitySteps`、`ModalOpenCounterTestProvider`、`styleutil.contains`、`isOk`、
  `isPluginServiceName`、`WireRequest`、`WireReply`、`isMovieArtifact`、`getLastTrajPath`
- CSS 約 164 行: `inspector-panel.css` の `.insp-prop-row` 系・`.insp-numeric-row`・`.insp-slider`・
  `.insp-render-backend-bar`・`.inspector-placeholder*`、`_content-area.css` の `.editor-content`・`.code-*`・`.line-*`、
  `.color-mol-row`、`.tab-badge`、`.status-branch`
- token: `--swatch-text`、`--accent-hover`、`--fs-xs`、`--fs-icon`、`--ls-wider` (`ui-style-guide.md` の該当行も)
- 文書: `react-gui-refactoring.md` の「残課題」から、済んでいる「残り ~85 の flat service」を消す

**消さないもの**: `features/log/LogReplDraft.tsx` (意図して残した下書き。§9)、`GES_*` / `SEM_LOG` (C++ の定数の写し)。

### P5. main の循環 import

値 import の循環が 6 file (`windows/mainWindow`、`ipcHandlers`、`localApi/index`、`updater/index`、`windowActions`、
`appQuit`) にある。window の参照と focus を `main/windows/mainWindowRef.ts` に切り出して末端に置き、
`windowActions.ts` の `focusMainWindow()` の再実装を消す。重複している `isPidAlive` (`movieOutput.ts` と
`renderHistory.ts`) も 1 つにする。

`main/` 直下の file の移動は行わない (差分が大きく、得るものは探しやすさだけ)。

**テスト**: `quitApp` が `tritium_cli` に返す結果 (`'quit'` / `'cancelled'`) を先に 1 件で固定する。

### P6. 不要な `as unknown as` の除去

`S/` の 282 か所のうち、161 か所は元の型がそのまま代入できる (調査の script の計測)。残っていると、member 名の誤りや
wrapper の改名を tsc が見つけられない。

- 生成 wrapper が今の `.qif` と合っていることを確かめてから数え直す (§1)。「型に無い member」には、古い wrapper のために
  そう見えるものが混じりうる。
- TypeScript の checker で、元の型が cast 先に代入可能な `X as unknown as T` を列挙し、機械的に外す。
  `| null` を足しているだけのもの (13 か所) は単純な `as` にする。
- 必要なもの (57)、型に無い member (34)、元が `any` のもの (19) などは残す。`.qif` 側に member があるのに型に出ていない
  ものが見つかれば、ここでは直さず記録する。

確認は `task typecheck_tritium` と既存のテストで足りる。新しいテストは足さない。

---

## 4. 型と失敗処理の抜け道を塞ぐ

### P7. service の失敗処理を `undoTxnResult` に統一

**問題**: `S/withUndoTxn.ts` は `undoTxnResult` を既定としているが、`withUndoTxn(` の呼び出しが 98 あり、うち 84 は同じ関数に
try が無い (数は `S/` の分。ほかに `catalog/ops/` に 5、plugin の `mdtools/worker/trajectory.ts` に 3、
`sequence/worker/seqPanelOps.ts` に 2 あり、これらも対象にする)。C++ が投げると例外が service の外に出て、「service は throw せず `Result` を返す」契約に反する。
また約 23 か所は `let ok = false; withUndoTxn(...); return ok ? ... : fail()` の形で、失敗を返すのに途中までの変更を
commit する。

**変更**: 呼び出しを次の 3 つに分けて置き換える。多い file は `coloring/applyColoring.ts` (11)、
`sceneTree/sceneOps.ts`・`navi/naviCtxtMenu.ts`・`coloring/paintCrud.ts`・`camera/cameraOps.ts` (各 6)、
`clipboard/paste.ts` (5)。

| 種類 | 扱い |
|---|---|
| service の本体 | `undoTxnResult` にする |
| 外側の service が例外を `Result` に変える内部関数 | `withUndoTxn` のまま残す |
| 途中までの成功を意図して残すもの (bulk の操作、分子を作った後の後処理) | 個別に読み、残すなら理由をコメントに書く |

**`undoTxnResult` の戻り値は、必ず返すか判定する。** 今の service には `withUndoTxn(...); return { ok: true }` の形が多い。
関数名だけを替えると、今は外に出ている例外が `fail()` になって捨てられ、失敗が成功として返る。tsc は戻り値を捨てても
エラーにしないので、式文としての `undoTxnResult(...)` を ESLint (`no-restricted-syntax`) で error にし、わざと違反を書いて
確かめる。`eslint.config.mjs` には、同じ file を対象に `no-restricted-syntax` を持つ block が既にある
("The engine does not depend on the bundler"。`import.meta` と `serviceModules` の import を禁じる)。別の block を足すと
その禁止が黙って消えるので、**この block の配列に selector を足す**。`import.meta` の違反が今までどおり error になることも見る。

`coloring/applyColoring.ts` の `applyPaintChoice` は、上の表のどれにも入らない。戻り値が `void` の内部関数で、外側の
`setRendererColoring` は例外を `Result` に変えず、coloring を作れなかったときも `ok: true` を返す。`Result` を返す形に直し
(作れなければ `fail`)、`setRendererColoring` がそれを返す。ほかの `void` の内部関数も同じように扱う。

**入れ子の txn では、内側の失敗を外側の body から返す。** C++ の `UndoManager::rollbackTxn` は、入れ子のときは深さを減らすだけで
編集を戻さない。外側が commit すると、途中の変更が残る。`catalog/ops/styleOps.ts` の `define_color` と `molOps.ts` の
`define_selection` がこの形で、外側の `withUndoTxn` の中で service を呼び、失敗を変数に入れるだけで commit する
(新しく作った style set が空のまま残る)。外側も `undoTxnResult` にし、内側の `Fail` をそのまま返す。

`recordOp` を結果が出る前に呼んでいる `style/styleFile.ts` と `styleOps.ts` は、C++ の呼び出しが成功した後、
**txn の body の中で**呼ぶ形に直す。`recordOp` は txn が開いている間しか記録しないので、`undoTxnResult` が返った後に呼ぶと
何も残らない。C++ が `false` や無効な id を返したときは、body の中で `fail` を返す。
目的は、失敗した操作を Undo と記録に残さないこと。書きかけの file は rollback では戻らない。

**挙動の変化**: 失敗したときだけ。例外が `fail()` に、途中の commit が rollback になる。Undo に空または途中の行が残らない。
`naviCtxtMenu` (選択式の compile) と `applyPaintChoice` (coloring の作成) は、失敗しても `ok: true` を返しているので、
失敗を返すようにする。

**テスト**: rollback の規則は `withUndoTxn.test.ts` が持つので、service ごとには足さない。足すのは `naviCtxtMenu` と
`applyPaintChoice` の失敗を 1 件ずつ、結合テストに「`define_color` が失敗したとき、新しい style set が残らない」を 1 件と、途中までの成功を残すと決めたもののうち今テストの無いものだけ。

### P8. service の登録を `ServiceMap` と型で照合

**問題**: `S/index.ts` は `fn as ServiceFn<ServiceKey>` で登録するので、実装の引数・戻り値と `ServiceMap` のずれを tsc が
見ない。`tritium/CLAUDE.md` の「`register<K>` で型検査される」は、この経路では成り立っていない。全 barrel を仮に照合した
結果、今のずれは 0 件。

**変更**:

1. 各 `*.service.ts` の `services` を `satisfies` で照合する。barrel (24) と slice (22) は 1 対 1 でないので、相手は slice ではなく
   全体の map から作った `Partial` の型にする。
2. 全 barrel の key の和が `ServiceKey` と一致することを型で確かめる。置き場所は、worker の型検査だけが読む file
   (`S/serviceContract.ts` など)。`worker/shared` に置くと server を import する向きになる。
3. `shared/calls/*.ts` の `*_KEYS` (約 320 行) と `ALL_SERVICE_KEYS`、`shared/calls/index.test.ts` を消す。
   **同じ名前を 2 度登録しないことのテストは残す** (型では見つからない)。`S/index.test.ts` が持っているが、
   `ALL_SERVICE_KEYS` も使っているので、その部分を外す。
4. `tritium/CLAUDE.md` の service の足し方を直す。

1 と 2 は、repo に書かずに型検査だけの実験で成り立つことを確かめてある (24 barrel すべてが通り、循環は無く、全体で約 7.5 秒)。

**確認**: わざと引数・戻り値・名前を誤らせ、3 つとも tsc が落ちることを見る。

### P9. worker からの push に型を付ける

**問題**: `WorkerService.pushMessage(channel: string, ...args: unknown[])` は channel も payload も検査しない。受け側の
`renderer/worker/client/WorkerTransport.ts` には、同じ形の配信ブロックと listener の Set が 6 組ある。

**変更**: `worker/shared/pushChannels.ts` に `PushMap` (channel -> payload) を置き、`pushMessage<K>` と `subscribe<K>`、
listener の Map 1 つにする。`'stream-progress'` は定数にし、payload を `{ reqId, bytes }` 1 つにまとめる。
`event-notify`、crash の報告、`task-progress` は transport 自身が処理するので、配信の Map には入れない。
plugin の channel は `PushMap` に入れない (型の map は built-in だけのもの、という規則のため)。ただし `string` を受ける口を
残すと、built-in の名前の誤りがそこを通ってしまう。`worker/shared/pluginCalls.ts` の `pluginChannelName()` の戻り値を
`` `plugin-channel.${string}` `` 型にし、plugin 用の overload はその型だけを受ける。
受け側の `plugin-host/pluginChannels.ts` の `PluginChannel.channel` (今は `string`)、`subscribePluginChannel`、`isPluginChannel` も
同じ型にする。
`AsyncCueMol` の `subscribeXxx` は残し、中身だけを `subscribe<K>` にする。

**テスト**: 既存の `workerTransportStreamProgress.test.ts`、`streamLoadDensityMapService.test.ts`、
`streamLoadFromUrlService.test.ts` を新しい payload に合わせる。先に
`WorkerTransport._handleWorkerCrash` が実行中の呼び出しを reject し、busy の counter を戻すことを 1 件で固定する
(今は `terminate()` の経路だけ)。

### P10. main からの push に型を付ける

**問題**: `shared/ipcContract.ts` の `PushChannels` は受け側 (preload の `onPush`) だけに効いている。main には生の
`webContents.send` が約 20 か所あり、`ipc/windowRelay.ts` は `as never` で通している。

**変更**: `sendPush<C extends PushChannel>(target, channel, ...payload)` を `main/ipc/` に置いて置き換える。破棄済みの
window の確認もここで行う。target は `BrowserWindow` と `WebContents` の両方と、
`null` / `undefined` (何もしない) を受ける (`menu.ts` の編集の push は `WebContents`)。

型検査の実験では、機械的に置き換えて型エラーになるのは 3 か所だけだった。

- `menu.ts` の `DEDICATED_DIRECT_CHANNELS` を回す所: `shared/menuActionMap.ts` の型を、直接送る channel だけに狭める
- `menu.ts` の `focusRouted`: channel の `string` を狭める
- `ipc/windowRelay.ts`: kind と payload の対応が型で追えず、cast が 1 つ残る

`localApi/relay.ts` は、window が無いときに黙って捨てずに reject する必要があるので、自前の確認を残す。

生の `send` は ESLint (`no-restricted-syntax`) で禁じ、わざと違反を書いて error になることを確かめる。

**テスト**: `sendPush` が破棄済みの window に送らないことを 1 件。

---

## 5. 食い違った規則を 1 つにする

### P11. メニューの enabled / checked

**問題**: native メニューは `shared/menuStateApply.ts`、Windows / Linux の React メニューは
`renderer/shell/menu/resolveAppMenu.ts` が、同じ id の規則を別々に持つ。React 側には次が無い。

- `sceneColorProof`: Scene > Use color proofing が常に無効で、印も付かない (値は `useActiveViewState` が取得済み)
- `undo` / `redo`: 履歴が空でも有効に見える

**変更**:

1. `shared/menuItemState.ts` に純関数 `menuItemState(id, state: MenuState) -> { enabled?, checked?, visible? }` を置く。
   GUI gate と exporter の有無による表示もここで決める。
2. `applyMenuStateTo` は、その結果を native の item に書くだけにする。
3. `useMenuBarState` は `MenuState` を返す形にし、`resolveAppMenu` の 4 つの `getXxxState` を消す。undo / redo は
   `state/undoRedo` から読む。

ショートカットも `useMenuBarState` を読むので、無効な項目のキーは効かなくなる。履歴が空のときの Undo は元から何もしない
command だが、**text 入力中の Undo を止めないこと**を確かめる (`../architecture/focus-aware-edit-shortcuts.md`)。
`UndoRedoLockContext` との組み合わせも同じ。

main に送る経路 (`MENU_UPDATE_STATE` を 5 か所から送っている) と、`deliver` の 3 方式はこの PR では変えない。

**テスト**: 規則は `menuItemState` の 1 か所に置き、`menuStateApply.test.ts` の規則の部分を移す。`MenuBar.test.tsx` には
「color proofing の状態が届く」の 1 件を足す。先に、`useActiveViewState` の取得中に tab が切り替わったときの guard を 1 件で固定する。macOS では React メニューが出ないので、Windows か Linux での目視が要る。

### P12a / P12b. 数値入力の編集処理

P12a は `useNumericDraft` と form-kit の部品、P12b は colour picker。確定の仕組みと目視の対象が違うので PR を分ける。

**問題**: 「編集中の文字列を持ち、確定で数値にする」処理が 7 か所にあり、規則が違う。

| | clamp | Esc | 知られている不具合 |
|---|---|---|---|
| `NumericField` | 1 打鍵ごと | 無し | Enter の後の blur でもう一度 commit する |
| `SliderField` | 確定時 | 無し | 打った直後に ▲ を押すと、打った値が捨てられる |
| `DragNumericField` (`useNumericEdit`) | 確定時 | 破棄 | - |
| `RejectNumberInput` | 範囲外は棄却 (意図した違い) | 無し | - |
| `NumberCell` / `VectorField` | 無し | 無し | 数値でない文字を打つと、そのまま表示に残る |
| `RgbHsbPanel` (colour picker) | 1 打鍵ごと | 無し | 1 打鍵ごとに確定し、undo が桁数だけ積まれる |
| `dialogs/SymmetryChangeDialog` | - | - | - |

**変更**: `h3-kit/form/useNumericDraft.ts` に、draft、Enter / blur / Esc、IME、確定を 1 回にする処理、外から値が変わったときの
追従を置く。見た目の部品は統合しない (style guide が使い分けを決めている)。揃える規則は次のとおり。

- 確定は Enter か blur で 1 回だけ。Esc は編集前の値に戻す
- 範囲の扱いは `policy: 'clamp' | 'reject'`。どちらも確定のときに効く
- step への丸めは今の部品ごとの挙動を保つ (`NumericField` は丸めない)
- 解釈できない文字列は、確定のときに編集を始めたときの値へ戻す。**空欄に意味があるかは呼び出し側が渡す**: `rows/DashedStippleRows.tsx` の
  `NumberCell` は、空欄を「この破線の区間を使わない」(-1) として使っている。`VectorField` は戻してよい
- `NumericField` の `onChange` は打鍵ごとに呼び続けるが、範囲外の途中の値は渡さない。確定時に clamp した値は `onChange` と
  `onRelease` の両方に渡す (`SettingRow`、`ImageSettingsPanel`、dialog の多くは `onChange` しか使わない)
- `NumericField` の Esc と、解釈できない文字列の確定では、編集を始めたときの値で `onChange` を呼ぶ (親は打鍵ごとに更新済みなので、
  表示だけ戻すと食い違う)。値は変わらないので `onRelease` は呼ばない
- `SliderField` の ▲ / ▼ は、打った文字列を解釈した値を起点にする。押したときの blur では確定せず、離したときに 1 回だけ確定する
- colour picker の数値は、打鍵中は preview (`completed = false`)、Enter / blur で確定 (P12b)。Esc は、編集を
  始めたときの `value` の**文字列**を `completed = false` で送る。`handleClose` は最後の preview の文字列が `value` と違えば確定する
  ので、RGB から作り直した `#RRGGBB` を送ると、元が `$molcol` や `red` のときに色の参照が失われる。`RgbHsbPanel` は RGB しか
  知らないので、文字列は `ColorPicker` が持つ

`SymmetryChangeDialog` は form-kit への移行 (§8) で直すので、ここでは触らない。Esc は dialog を閉じる key でもあるので、
編集中の 1 回目は入力欄が受けて dialog に渡さない。

**挙動の変化**: 上の規則のとおり。Properties、Generic、設定、dialog、色の編集を目視する。
色の数値を編集中に欄外を click して閉じたとき、close と blur で二重に確定しない (undo が 1 段) ことも見る。

**テスト**: 規則は `useNumericDraft` のテストが 1 度だけ持つ。各部品には配線の 1 件を残し、重なるものは消す。P12b は、
`$molcol` を編集して Esc で取り消し、閉じても何も確定しないことを 1 件。

### P13. drag の preview -> commit -> abort

**問題**: 「drag 中は undo なしで反映し、離したら 1 回だけ undo に積み、Esc で戻す」実装が 3 つある。

| 実装 | 送信をまとめるか | 終了後に送らないか |
|---|---|---|
| `renderer/hooks/react/useRealtimeDragProp.ts` | する | する |
| `features/coloring/MultiGradSection.tsx` | する | しない (P3 で応急の修正) |
| `features/density/DensityMapPane.tsx` の level | しない (frame ごとに送る) | - |

さらに、「元の値に戻ったら abort、そうでなければ元の値つきで commit」の約 25 行が `NumRow`、`OptionalNumRow`、`DragRow`、
`GenericTab` に複製されている。

**変更**:

1. `hooks/react/useDragTransaction.ts` に、値の型に依らない部分 (元の値の凍結、送信を 1 つずつにまとめること、終了後に
   送らないこと) を置く。`useRealtimeDragProp` はその上に作り直す。
2. `MultiGradSection` と level の drag を載せる。元の値の表示に戻す処理と safety timer は `MultiGradSection` に残す。
3. 複製された約 25 行を、書き込みの option を作る純関数 1 つにする。`features/inspector/anim/useAnimTimingDrag.ts` は元の値に
   戻っても commit するので、この関数には載せない。

`useRealtimeDragProp` は `MultiNumRow` と `DerivedNumRow` も使うので、戻り値と callback の形を変えない。level では、drag を
始めたときの `siglevel` の既定の flag を凍結することと、drag なしの click でその時点の flag を使って commit することを保つ。

`features/animation/useStripDrag.ts` は C++ への preview が無く性質が違うので、対象にしない。

**テスト**: 先に次の 2 件で固定する: density の Level / Extent の drag の payload (`mode`、`originalValue`、
`originalWasDefault`)、`h3-kit/gradient/useRebinnedHistogram` の再取得の規則 (1 bin の中の pan では取らない、`paused`、
古い結果の破棄)。`useRealtimeDragProp.test.ts` の規則の部分は `useDragTransaction` に移す。

**目視**: gradient の stop と level の drag、Esc、undo / redo、重い map での追従。

---

## 6. テストの無い契約 (react-gui)

監査で見つかった、壊れても今は気付けないもの。**1 項目 1 件**で足し、規則ごとに値を変えて並べない。どの項目も、
足した後に本体の該当行を一時的に壊し、テストが落ちることを見る。P5・P9・P11・P13 が触るものは各 PR に書いた。

### T1. worker の契約

P7 が触る service を先に固定する。

| 対象 | 固定すること |
|---|---|
| `S/clipboard/copy.ts` | group とその member を両方選んだときの重複の除去 (過去に壊れた) |
| `S/apbs/grid.ts` | `mol.sel` の復元 |
| `S/navi/naviTool.ts` の `naviResidSel` | extend の範囲の文字列 |
| `S/navi/naviCtxtMenu.ts` の `buildSelStr` | 選択され、記録にも残る文字列 |
| `S/scene/saveScene.ts` | `compat = '3.0'` の既定と、`write()` が投げたときの `detach()` |
| `S/sceneTree/reorderSceneNode.ts` | group を group の中に入れない。自分自身への移動の拒否は object の分が既にあるので、renderer の分だけ足す |
| `S/sceneTree` の `recordDeleteNode`、`S/map/props.ts` の `recordPropWrite` | preview と abort では呼ばれないこと。記録の内容は `actions/actionLog.test.ts` が持っているので足さない |
| `S/coloring` の `pastePaintEntries` | N 行を 1 つの txn に入れる |
| `S/file` の `loadObject` と `getCompatibleRendererNames` | `contentFirst` を `pickReaderName` に渡す (内容優先と拡張子優先で結果が変わる file を使う) |
| `pymol-console` の `fitCommands.ts` | 動く側の分子 (`align` / `super` / `pair_fit` は `mobile, target`、`cealign` は `target, mobile`) |
| console の `undo` / `redo` | 単独では txn なしで走り、長い行の中では拒否する |
| `plugins/console/worker/runtime` の `qaxLog.ts`・`commandLog.ts` | 読み取りだけの行は記録しない、二重に記録しない、追記は既存の file を読む、書き込みに失敗したら閉じる |

### T2. 画面側と main の契約

| 対象 | 固定すること |
|---|---|
| `state/inspector/InspectorProvider` の `fetchProps` | 古い応答の破棄 |
| `features/scene/useSceneTree` | `ui_collapsed` の PROPCHG filter (壊れると開閉のたびに再取得) |
| `h3-kit/MolSelList/useSelHitCount` | debounce と古い結果の破棄 |
| `plugins/sequence` の `useMolSequenceData` | 選択が変わったときの部分的な再取得 |
| `features/scene` の `resolveBulkItems` | group と一緒に選ばれた renderer を落とす (壊れると二重に削除する) |
| `features/inspector/PropertiesTab.tsx` | `isObject` のとき object 用の共通ページを選ぶ |
| `hooks/sceneTree/sceneClipIo.ts` の `writeSceneClip` | `CLIPBOARD_CUEMOL_WRITE` の payload と、失敗したとき false を返す |
| `WorkspaceProvider.closeTab` | `removeView` が reject したとき |
| `shell/useElectronIpc` | listen する channel と、`SCENE_FILE_OPENED` / `OBJ_FILE_OPENED` を command の引数に組み替える形 |
| `crash/installGlobalCrashHandlers` | `onerror` と `unhandledrejection` に付ける source |
| `main/handlers/fileSystem` | 保存の前の `.bak` への rename |
| `main/windowState` の `isVisibleOnAnyDisplay` | 保存した位置が画面の外のとき |
| `main` の `parseFileArgs` | dev 起動での `argv.slice(2)` (`'.'` を捨てる処理が誤りを隠す) |

`useMolSequenceData` は、部分的な再取得が全体の取得と同じ token を進めるので、取得中に別の分子の選択が変わると先の結果が
捨てられ、全体の取得が追い越されると `loading` も true のまま残る (コードを読んだだけ)。テストで再現させて直す。token を全体用と
部分用の 2 つに分けるだけでは、別々の分子の選択が続けて変わったときに先の部分取得が消える。部分取得は `molUid` ごとに token を
持ち、全体の取得と scene の切り替えで全部を無効にする。

### T3. C++ の JSON と TS の読み取りの突き合わせ

生成側の gtest と、`worker/integration/joins.itest.ts` の結合テストを 1 件ずつ。gtest が既にあれば結合テストだけ。

- hit test の JSON (gfx の計画の非同期化は済んでいる)。GPU が使えないときは CPU の経路に落ちるが、描画の host の無い結合テストで
  実際に当たるかを先に確かめる。当たらなければ、形の突き合わせは「何も無い」の応答だけにする
- 重ね合わせの統計 (`superposeMol.ts` の `readStats`)、空間群の名前 (`symmetryPanelOps.ts` の `getSpaceGroupNames`)
- material の名前、gradient の node
- `getMapHistogram` (手書きの fake のテストは `S/map/histogram.test.ts` にある)
- `plugins/sequence` の `getSeqPanelData`、`plugins/mdtools` の `getTrajectoryState`
- scene の preset の既定値。テストに手で写した C++ の値を、実物の engine から読む形にする

### T4. inspector の parity の fixture

`features/inspector/__fixtures__/rendererProps.json` を取り直す。

1. `cap_mode`、`map_type_resolved`、ballstick の `clip_cap_mode` を含める。今は Seal boundary と Map kind の行が
   `rendererSectionParity.test.tsx` の snapshot に一度も現れない。
2. 書き込みが記録されない行 (`-> (nothing)`、260 行) を分ける。半分強は disabled の行で、何も書かないのが正しい。
   有効な行のうち数値の行 ("Opacity"、nucl の "Base thick"、"Arrow height" の %) は、値が上限にあって step が clamp されている
   ので、書き込みが見える値に変える。数値でない行 (Selection、Color、Anchor selection など) は値を変えても直らない。テストの
   操作で動かせない行として、snapshot の中で区別する。
3. drawmode の gate 3 件を fixture の variant に移し、`schema/dsurfaceRendererSection.test.tsx` と、`isosurfRendererSection.test.tsx`・
   `molsurfRendererSection.test.tsx` の中の同じテストを消す。

snapshot の差分は、意図した変更だけであることを読んで確かめる。

---

## 7. C++・node addon・Python

どの不具合も、再現するテストを先に書く。

### N1. 地図と結晶の読み込み (`src/modules/xtal/`)

ソースを読んで見つけたもので、再現はしていない。

- `MapFFT.cpp` の `doFFT`: 体積の代わりに `a*b*c` で割る。直交でない cell で密度の絶対値がずれる (gamma = 120 度で
  約 13% 低い)。sigma 単位の contour には影響しない。**直すと、絶対値の level を保存した既存の scene の見た目が変わる**ので
  リリースノートに書く。
- `MTZ2MapReader.cpp`: DCELL だけを読み `CELL` を無視する。DCELL の無い file では cell が、RESO の無い file では分解能の
  範囲が未初期化のまま使われる。`CELL` を代わりに使い、どちらも無ければ理由の付いた例外にする。
- 同じ PR で `opMatrix.ts` の `load_mtz` (今は `NOT_RUN` の `fixture`) を `ROWS` に移す。`test_sf_to_map.cpp` がメモリ上で
  組み立てている MTZ と同じ形の fixture を、結合テストの中で作る。
- `MmcifMapReader.cpp`: `_symmetry.Int_Tables_number` が無いと例外になる。読んでいる空間群の名前から引く。

### N2a. addon が配列と dict の値を黙って落とす (`tritium/core/cxx_src/wrapper.cpp`)

- 配列の引数の中に TS の wrapper をそのまま入れると、黙って落ちる (単独の引数なら例外)。理由の付いた例外にする。
- dict の値も同じ形で落ちる。同じように直す。

テストは `tritium/core/src/tests/binding-contracts.test.ts` に 2 件。

### N2b. qlib と binding の、誤りを知らせない経路

`src/libcuemol2_api/binding.cpp` と `src/qlib/` は **UXP の GUI と Python も使う**。直した後は、結合テスト (全 op) と tritium の
起動に加えて、develop の build CI で UXP のビルドまで見る。落ちるようになった呼び出しは同じ PR で直す。

| 問題 | 場所 | 直し方 |
|---|---|---|
| 未知の property の `getProp` / `setProp` と、読み取り専用 property への書き込みの例外にメッセージが無い | `binding.cpp` の `getProp` / `setProp` が `false` を理由なしで返す | `errmsg` に理由を入れる。文の形は今の例外と同じ `Exception occured in setProp for <name>: <理由>` にする (`S/props/write.ts` の `propSetterReason` がこの形を読んで、理由だけを画面に出す) |
| 未知の名前の `resetProp` が成功する | `binding.cpp` の `resetProp` が `resetNestedProperty` の戻り値を捨てている | **未知の名前のときだけ**、理由を付けて失敗にする (下記) |
| 未知の名前の `hasPropDefault` が Vector で true を返す | `qlib/LScrObjects.cpp` の `hasPropDefault` と、Vector の property の spec | 原因を確かめてから |
| 整数に NaN や範囲外の実数を渡すと、0 や 2147483647 になる | `qlib/LWrapper.cpp` の `convToIntValue` | 例外にする |
| `is not founnd` の綴り | `qlib/ClassRegistry.cpp` (2 か所) | 直す |

`resetNestedProperty` は、読み取り専用のときと既定値が無いときも `false` を返す。戻り値をそのまま失敗にすると、今動いている reset まで
例外になるので、これらは今のまま成功として扱う。未知の名前でも、頼っている呼び出しを先に直す。

- tritium: `S/coloring/applyColoring.ts` の `applyStyleColoring` は `coloring` と `defaultcolor` を無条件に reset し、その後で
  `applyStyles` を呼ぶ。`coloring` を持たない renderer (`MapRenderer` など) では例外で止まりうるので、持つときだけ reset する。
  `S/props/write.ts`、`S/map/props.ts`、`S/anim/genericProps.ts` も見る
- UXP (`uxp_gui/cuemol2/base/content/`): `cuemol2.js` の coloring style の適用 (同じ形。例外になると rollback される)、
  `coloring-panel.js`、`propeditor-generic-page.js`
- Python: `src/python/cuemol/cmd.py` の reset は、未知の名前で例外になってよい

範囲外の整数は、丸めずに例外にするところまでにする。UINT32 の全域を往復させるには `LByteArray::getAt` の戻り値 (`int`。INT_MAX を
超えると今も例外) の型から変える必要があり、使う場面が無い。符号なしの形 (`0xC8FF8040`) で色の code を渡す呼び出しが残っていないかを
先に調べ、あれば符号つきの形にする。

**dict の未知の key** と **`'2.5'` のような文字列が数値として通ること**は、頼っている呼び出しがあるかを先に調べ、あれば変えない。

**テスト**: 変換と property の規則は gtest に置く。`binding-contracts.test.ts` には未知・読み取り専用の property で投げるテストが
既にあるので、件数を増やさず、メッセージに理由が入ることの検査を加える。

### N3. 分子の読み書きの小さな不具合

- `MOL2MolReader.qif` に `load_as_chain` が無く、app から切り替えられない (`SDFMolReader.qif` にはある)。
  同じ形で足すが、既定値は今の挙動に合わせて `true` にする (SDF は `false`)。
- `SDFMolWriter` が title を固定の文字列で書く。残基名を title に書く。読む側は既に title を残基名にしているので、直すのは
  writer だけ。`test_sdfmolreader.cpp` の `ReadsBackWhatTheWriterWrote` に残基名の検査を足す。原子名は SDF に置き場所が
  無いので対象にしない。
- `MmcifMolReader.cpp` の 100 万原子超の分岐で、`m_bLoadMultiModel` と `m_bAutoTopoGen` に既定値を入れ直している。
  読み込みの後なので効果は無い。git の履歴で意図を確かめ、無ければ消す。
- `test_trajio.cpp` の一時 file が消されない。lazy な reader が後で開き直すので、テストの寿命で消す。

### N4. 残った suite を畳む

- `src/tests/modules/rendering/test_umbreon_export.cpp` (45 件): 同じ経路の繰り返しと smoke が約 10 件、scene の組み立ての
  コピーが約 1,000 行ある。`ENABLE_UMBREON` は既定 OFF なので、ON でビルドして畳む。
- Python の ndarray 変換の 4 file (33 件 -> 12 件程度): 同じ参照カウントの経路の繰り返しがある。`task build_pytest` で
  ローカルで回してから畳む。

### N5. ビルドされていないコードの削除

消す前に、CMake・moddef・UXP の build・script での参照を確かめる。

- `src/modules/lwview/` (丸ごと)
- `src/modules/xtal/` の `GLSLMapVolRenderer.cpp`、`MTZFileIO.cpp`
- `src/modules/surface/` の `RSCompBuilder.cpp`、`RSComponent.cpp`、`SESArc.cpp`、`SESTgBuilder.cpp`、`TgConcSphere.cpp`、
  `TgSphere.cpp`、`TgTorus.cpp`、`MS2TestRenderer.cpp`。これらを参照する無効なコードも一緒に消す (残すと header が消せない):
  `MolSurfBuilder.cpp` の `#ifdef SURF_BUILDER_TEST` の部分 (396-561 行。file の残りは使われている)、全体がその中にある
  `MolSurfBuilder.hpp`、`surface.hpp` のコメントアウトされた `#define`、`surface.cpp` と `surface.moddef` の
  コメントアウトされた `MS2TestRenderer` の行
- `src/qsys/` の `EditInfo.cpp`、`TestRenderer.cpp`。`CMakeLists.txt` の header の一覧の `TestRenderer.hpp` の行も消す。
  `EditInfo.hpp` は `UndoManager.hpp` などが使うので残す
- `src/qlib/` の旧い手書きのテスト基盤 (`TestClass.hpp`、`test_main.cpp`、`run_test.sh`)。`CMakeLists.txt` の header の一覧の
  `TestClass.hpp` の行も消す。`TestClass.hpp` を参照する `ClassA.qif`、`ClassB.qif`、`ClassS.qif`、`TestClass_mcinfo.cpp` も
  消す候補だが、`qlib.moddef` と `qlib_xpcom.cpp` にも名前が出るので、そこが使われていないことを確かめてから

対になる header と `.qif` は、ほかから include されていなければ一緒に消す。`molstr/CnsParFile.cpp` は XML の toppar が
読めないときに通るので消さない。Windows の UXP は macOS では確かめられないので、develop の build CI の結果まで見る。

---

## 8. 今回行わないもの

次の回の候補。その領域を触るときに見直す。

| 候補 | 根拠 |
|---|---|
| データ取得の guard の残り | 約 23 file。`useLiveFetch` に移せるもの、1 回だけの取得、初期取得 + push の 3 種類に分かれる |
| inspector の対象の種類を表にする | `InspectorProvider.tsx` と `InspectorPanel.tsx`。種類を 1 つ足すと約 10 か所を触る |
| 旧 dialog を form-kit に移す | `SymmetryChangeDialog`、`ApplyRendStyleDialog`、`CreateRendStyleDialog`、`TextPromptDialog`、`QscWriterOptionDialog`。その後 ESLint で固定 |
| render window の型の複製 | `shared/types/renderWindow.ts` が renderer の型を写していて、食い違いを cast で通している |
| 設定の保存と読み込み | 7 つの context が load / save を個別に実装。`SettingsPane` は読みと書きで別の振り分けを持つ |
| scene tree の置き場所 | `features/scene` と `state/sceneTree` が循環している |
| render と APBS の job hook の共通化 | 同じ状態遷移が 2 つ (P3 は両方を直すだけ) |
| file-open dialog を形式ごとの記述に | 形式を足すと 4 種類の場所を触る |
| 分子の選択を設定する処理 | `*selection` renderer を作る処理が 6 か所にある |
| dialect の「無視する引数」の宣言、読み取り helper の共有 | 宣言と警告が別々で、食い違っている |
| PyMOL console で op の失敗の理由を見せる | 約 26 か所が固定の文に置き換えている |
| 記録の node 引数を catalog から導く | `recordOp` の 81 か所が引数名を手書きしている |

調査で見つかり、この計画で扱わない不具合:

- scene を切り替えた直後に、前の scene の undo 履歴が表示されうる (`state/undoRedo/useUndoRedoState.ts`)
- 動画の結果と Morph の dialog で、対象を速く切り替えると古い応答が残りうる
- `CenterUpdateRow` の reset が undo 2 段になる
- inspector の参照先の一覧と Selection の候補が、分子の読み込みや切り替えに追従しない
- 計測の取り消しと hit test が重なると、消した印が再び出る
- console / MCP の `paste_node` の記録に 64 KB の上限が効かない
- 送信中の dialog を Escape で閉じられる
- C++ の例外の文に、ソースの絶対パスが入る。`propSetterReason` が画面に出す前に落としていて、消すと例外の書式を読む側も
  変えることになるので、益が小さい

---

## 9. 決めてから着手するもの

**console / agent の実行中の GUI の編集**: console の行、MCP、agent、マクロは `txnBusy()` を見て重なりを断るが、GUI の
service は見ない。そのため `fetch` の待ち時間などに GUI で編集すると、console 側の txn に入りうる。その行が失敗して rollback
されると GUI の編集も戻り、op の実行中は GUI の操作が記録されない。直し方で操作感が変わるので、方針を決めるまで着手しない。

| 案 | 利点 | 欠点 |
|---|---|---|
| 実行中は GUI の編集を断る | 単純で、結果が予測できる | 長い `fetch` や agent の間、編集できない |
| 終わるまで待たせる | 編集が失われない | 反応が無いように見える。待つ間に対象が消えうる |
| 待ち時間の間は txn を閉じる | 操作を妨げない | console の 1 行が 1 つの undo にならない場合がある |

着手する前に、`fetch` 中に色を変えて失敗させ、実際に起きることを確かめる。

**`features/log/LogReplDraft.tsx` (225 行)**: どこからも使われていないが、意図して残した下書きと書いてある。消してよければ
P4 に加える。

---

**libcuemol2 の、意図を確かめないと直せないもの**: 決まったものは N3 と同じ形の PR にする。

| 対象 | 今の挙動 | 決めること |
|---|---|---|
| `View::setRotQuat` | ゼロや非有限の四元数を、単位四元数ではなくゼロ四元数にする。`RotQuatFallbackOnZeroQuat` がこの挙動を固定している | 単位四元数にしてよいか (テストも直す) |
| `View::getForwardVector` (`forward_vec`) | 回転なしで (0, 0, +1)。camera が -z を見るなら符号が逆 | 符号を直すか、「手前向き」と文書にするか。script から使える property |
| `RainbowColoring` の `incr_mode=resid` | 色相の幅を残基数 N で割り、最後の残基が `end_hue` に届かない | N - 1 で割るか。既存の scene の色が変わる |
| `LScrTime` の文字列 | 小数部がゼロ詰めされないミリ秒 (`"1.5"` は 1 秒 5 ミリ秒) | 読みの互換を保って書式を変えるか、今のまま文書にするか |
| 辞書の disulfide の link | `TopoDB::findLink` が `poly="true"` の無い link を飛ばすので、`data/prot_top.xml` の `disulfide` / `CYS-MPR` / `MPR-CYS` は使われない。SG-SG は file の record からだけできる | 機能として実装するか、データを消すか |

---

## 10. 終わったら

各 PR で、済んだ項目を本書から消し、結果と計画から変えた点を `../architecture/react-gui-refactoring.md` の「第 4 期」に書く。
規則が変わるもの (P4、P8、P9、P10、P12a、P12b) は `react-gui-layering.md`、`tritium/CLAUDE.md`、`ui-style-guide.md` の該当箇所も直す。
T と N の結果は `react-gui-layering.md` の「テストの配置」か、対象の機能の architecture のページに書く。
§1 の「変えないもの」は、webgpu の plan が終わるまでに `../architecture/gfx-picture-check.md` に移す。
P・T・N が済んだら、§8 と §9 の残りだけの plan に書き直す。
