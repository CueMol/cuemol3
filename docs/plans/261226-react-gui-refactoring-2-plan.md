# react-gui リファクタリング第 2 期 (提案と計画)

`tritium/react-gui` の 2 回目の大規模リファクタリングの提案。第 1 期 (2026-08) の記録は
[../architecture/react-gui-refactoring.md](../architecture/react-gui-refactoring.md)、
import 規則は [../architecture/react-gui-layering.md](../architecture/react-gui-layering.md)。

状態: **未着手**。範囲と順序は 2026-12-26 に決めた (§4 の冒頭)。残る判断は §6。

## 0. 方針

軸は 2 つある。

**(1) headless CLI を後から載せられる形にする。headless 化そのものは、このリファクタリングでは
やらない。** [headless CLI の計画](261211-headless-cli-plan.md) は、worker の service 群を
Electron なしの Node で動かす host を作る。今回は、その host を後で**足すだけで済む形**に
コードを整えるところまでで止める。

**(2) テストを整理する。** 不足している部分を埋め、不必要に過剰な部分を畳む (§3 の P5、Phase T)。

(1) の目標の構造は次の 1 文:

> **worker の engine (service・op catalog・console の runtime・dialect) は、Web Worker と Node の
> どちらの host からも同じように起動でき、GL と window への依存は host が注入する。**

範囲の線引き:

- **やる**: host に依らない engine の切り出し、host が注入する口 (描画、window、submission) の
  定義、その境界を ESLint とテストの実行環境で守ること。どれも GUI の挙動は変えない。
- **やらない (headless の計画の側)**: Node の host そのもの、window の代役の Node 実装、
  `--headless` の引数、GL 依存の op が返すエラーの文言、packaging、`install.sh`、spike。

headless に直接は効かないが、同じ層を触るので一緒に片付けるもの (service の結果の形、
op の呼び出しと記録の型、plugin の worker の入口) を Phase B に置く。テストの整理 (Phase T) は
A・B と並行して進める。renderer の UI の残りは最後で、採否は別に決める。

## 1. 現状 (2026-12-26 の実測)

第 1 期の完了時 (非テスト 96,807 行) から 4 か月で、非テストは **173,508 行 (1.8 倍)** になった。
増えたのは renderer の UI ではなく、第 1 期の後に作った層である。

| 領域 | 非テスト行 | 備考 |
|---|---|---|
| `renderer/worker/server/services/` | 29,055 | 24 フォルダ + flat 5 本 |
| `renderer/worker/server/catalog/` + `actions/` | 約 10,500 | op 147 個 (`defineOp`) |
| `plugins/` (9 plugin) | 約 39,400 | `pymol-console` 10,429 / `chimerax-console` 10,176 / `console` 7,236 |
| `renderer/features/` | 約 33,400 | `inspector` が 10,119 |
| テスト | 93,833 | 550 ファイル / 4,297 件 |

2026-09-01 以降の commit 数の上位 40 ファイルは、ほぼ全部が op catalog (`catalog/ops/*.ts`
14 本、`catalog/index.ts`、`op.ts`) と console の dialect (`dialects/native/fromCatalog.ts` 27、
`runCommand.ts` 21、`chimerax-console/worker/display.ts` 19、
`pymol-console/worker/commands/helpers.ts` 17) である。第 1 期で解体したハブは上位に出てこない。
ESLint は 0 error / 67 warning で、境界違反は無い。

headless が使うのは、まさにこの churn の高い層 (catalog、console の runtime、dialect) である。

## 2. headless の妨げになっている継ぎ目

grep と読んだ範囲での確認で、動かして確かめたものではない。

### H1. `WorkerService` が engine と描画の両方を持つ

`worker/server/WorkerService.ts` (613 行) は、service の登録と dispatch、`WorkerContext` の組み立て、
event の push に加えて、`GfxManager` の生成 (`initCueMol` の中で無条件に `new`)、canvas の bind、
view の追加と破棄、resize を持つ。`postMessage` は constructor で注入済みなので、Node から
呼ぶこと自体はできる。問題は `import { GfxManager }` が module の評価時に描画系
(`gfx_manager.ts`、`gfx/`、`textRender.ts` の `OffscreenCanvas`) を引き込むことと、
`performIdleTasks()` を回すのが rAF のループ (`gfx/ViewLoopController.ts`) だけであること。

良い点: `services/`・`catalog/`・`actions/` と plugin の worker からは、描画系への参照が
grep で見つからなかった。ブラウザの global に触るのは `worker_launcher.ts`、`gfx_manager.ts`、
`gfx/*`、`textRender.ts` に限られる。切る線ははっきりしている。

### H2. service の登録が bundler に固定されている

`services/index.ts` は `import.meta.glob` (vite 専用) で core と plugin の service を集める。
CLI の bundle は esbuild (`cli/scripts/build.mjs`) なので、headless の計画 §3.3 が書くとおり
そのままでは載らない。dialect の登録 (`plugins/*/worker/dialect.service.ts` の `registerDialect`) と
plugin の op の登録 (`plugins/mdtools/worker/mdtools.service.ts` の `registerPluginOps`) は、
glob が `*.service.ts` を評価したときの副作用として行われていて、同じ経路に乗っている。

### H3. submission の経路が renderer の中にある

console の 1 回の submit を実行する `plugins/console/renderer/runSubmission.ts` (124 行) と
`sceneRequest.ts` (51 行) は、依存を引数で受け取る形になっているが、置き場が `renderer/` で、
型を `@renderer/plugin-host/api` (`AsyncCueMol`、`SceneTabs`) から、`quit` を `@shared/ipcChannels`
と `window.electronAPI` から取っている。headless の計画 §3.4 はこの 2 本を GUI と共有するとしている。

同じことが window への依頼にもある。worker が `WINDOW_REQUEST_CHANNEL` で頼む「scene タブの
一覧・作成・切り替え・閉じる、`.qsc` を開く」に答えるのは React の component
(`plugin-host/WindowHostResponder.tsx`) で、答えの組み立てが hook (`useSceneTabs` /
`useOpenSceneFile`) の中にある。dialect の一覧も renderer の plugin manifest から来る。

### H4. CLI が HTTP を直接呼ぶ

`tritium/cli/src/tritium_cli.ts` (908 行) と `runs.ts` が `connection.ts` の `post('/console/...')` を
直接呼ぶ。headless の計画 §3.2 は、これを `info()` / `run()` / `complete()` / `quit()` と中断の
1 つの interface にまとめ、実装を HTTP と直接呼び出しの 2 つにするとしている。前半 (interface に
まとめて HTTP の実装 1 つにする) は挙動を変えないリファクタリングで、先に済ませられる。

### H5. 「Node で動く」を守る仕組みが無い

`vitest.config.ts` は全 550 ファイルを `jsdom` で走らせるので、worker のコードが DOM の global に
触っても、テストは通る。ESLint にも worker でブラウザの global を禁じる規則は無い。
headless の計画 §5 の未確認の点「module の評価時に browser の global を前提にする service が
無いか」は、いまは動かさないと分からない。

## 3. headless とは独立に見つかった問題

### P1. service の結果の形が 3 種類ある

`worker/shared/serviceResult.ts` 自身が「3 つの形が並んで育った」と書いている: `Result<T>`、
理由の無い `{ ok: boolean }`、`{ ok, error?, count? }`。`ok: boolean` を自前で宣言する箇所が
worker と plugin に 149 行あり、`Result<` を使う service 側の箇所は 46。op・console・MCP は
`normalizeServiceResult(result, fallbackError)` で吸収している。headless では失敗の理由が
stderr の文言そのものになるので、理由の無い失敗の害が GUI より大きい。

### P2. GUI の service と op が、型のつながらない写像を 2 本持つ

scene を変える操作は、同じ内容を 3 か所に書いている。`merge_molecules` の例:

- service の DTO: `{ sceneId, fromObjId, toObjId, selStr, copy }` (`services/molops/mergeMol.ts`)
- op の params: `{ fromId, toId, selection, copy }` と、op から service への写像 (`catalog/ops/molOps.ts`)
- service から op への逆写像: `recordOp(ctx, scene.uid, 'merge_molecules', { fromId: args.fromObjId, ... })`

逆写像の `recordOp` は **op 名が `string`、引数が `Record<string, unknown>`** で、60 ファイル
129 か所ある。op の param 名を変えても compile は通り、History の記録と qax の再生だけが壊れる。
GUI で記録した qax を headless で再生する、という使い方をすると、このずれが表に出る。

同じ型の穴が逆向きにもある。dialect の plugin が op を呼ぶ `runOp(ctx, cc, tag, name, args)`
(`plugins/console/worker/runtime/opContext.ts`) も `name: string`、`args: Record<string, unknown>` で、
plugin に op の呼び出しが約 200 か所ある。同名の wrapper が `pymol-console/worker/commands/helpers.ts`
と `chimerax-console/worker/display.ts` にもあり、口は 3 つある。op の名前や param を変えたとき、実行時に
`no operation <name>` になるか、引数の検査で落ちるまで気付けない。

### P3. plugin の worker 側に、core への入口が無い

renderer 側は `@renderer/plugin-host/api` が単一の入口 (plugin からの import 62 件)。worker 側には
入口が無く、plugin の worker は core の worker を **61 個の別々の module** から直接 import している
(`services/helpers/*` 54 件、`services/select/*` 19 件、`services/props/*` 14 件、`catalog/refs`
12 件ほか)。headless の bundle には plugin の worker (console、dialect 2 つ、mdtools の op) が
丸ごと入るので、「plugin が core の何に依ってよいか」は「Node で動かなければならない面」と同じになる。

### P4. dialect plugin 2 つが、同じ種類の補助を別々に持つ

`pymol-console` と `chimerax-console` は互いを import しない (ESLint で強制、意図した設計)。
その結果、同じ種類のものが両方にある: 視点の行列と quaternion の変換 (`viewMatrix.ts` と
`camera.ts`)、object / renderer の名前解決 (`commands/helpers.ts` 627 行と `models.ts` /
`names.ts` / `display.ts`)、dialect が所有する renderer の名前付け、表示状態の読み取り。
**重複の実量は未調査**で、関数名の対応を見ただけである。

### P5. テストが、ある所では過剰で、ある所では不足している

全体: 550 ファイル / 4,297 件 / 93,833 行で、非テストの 54%。所要 102 秒。

**過剰な部分** (CLAUDE.md の「テスト方針」が「書かないもの」とする種類が多い):

- **UI の見た目と活性の確認**。`.tsx` のテスト 1,205 件のうち 178 件の題が
  `renders` / `shows` / `disables` / `enables` / `hides` で始まる。例: inspector の section の
  テストは「行が出る」「simple のとき無効になる」を property ごとに繰り返す
  (`atomIntrRendererSection.test.tsx` は 117 行の schema に対して 586 行)。目視で確定する種類のもの。
- **同じ経路を別の値で繰り返す**。`rendererColoringService.test.ts` (1,836 行、89 件) は
  `CPK molcol` / `CPK dark gray` / `CPK light gray` を別々の件にしている。
- **失敗の入口の繰り返し**。「scene が見つからないと `ok:false`」の類の件が 99 件ある。
  どの service も同じ `getSceneOrNull` を通る。
- **mock が呼ばれたことの確認**。550 ファイルのうち 264 が `vi.mock` を使い、`expect` 10,218 個の
  うち 2,566 個 (25%) が `toHaveBeenCalled*`。「`removeAt` を呼ぶ」のような forwarding の確認は、
  実装を書き写しているだけで、仕様が壊れても気付けず、実装を変えるたびに直す必要がある。
- **薄い barrel に対する大量のテスト**。`anim.service.ts` (61 行) に 4 ファイル 2,277 行 119 件、
  `rend.service.ts` (57 行) に 10 ファイル 1,881 行 102 件、`props.service.ts` (21 行) に
  2 ファイル 837 行 54 件。中身は barrel の先の module を試しているので、置き場と単位が合っていない。

**不足している部分**:

- **実物の engine を通るテストが react-gui に 1 つも無い。** worker の service・op・dialect の
  テストは全部、fake (`worker/testing/fakes.ts`) か `vi.mock` の上で動く。C++ の property 名、
  enum の文字列 ID、wrapper の method の引数は、fake が正しいと仮定しているだけである。
  CLAUDE.md が「wrapper の型は生成 TS だけで判断しない」「UXP parity は正しさの保証ではない」と
  書いている種類の誤りは、今のテストでは 1 件も捕まえられない。native addon を起動するテストは
  `tritium/core` の Jest (24 本、wrapper 単体) にあるだけで、service より上の層は通らない。
- **層をまたぐ契約**。op の名前と引数 (P2 の `recordOp` 129 か所と `runOp` 約 200 か所) は型でも
  テストでも守られていない。「GUI の操作が記録した op を qax に書き、再生すると同じ scene になる」
  というラウンドトリップは、codec の単体 (`qaxCodec.test.ts`) はあるが、記録から再生までを
  通すものは無い。
- **テストが、変更の多い層ではなく、変更の少ない層に厚い。** カバレッジ (2026-12-26、
  `npm run test:coverage`) は全体で行 75.3% / 分岐 77.2% / 関数 67.9%。領域ごとに見ると、
  9 月以降の変更がほとんど無い層が厚く、変更が集中している層が薄い:

  | 領域 | 行 | 関数 | 9 月以降の変更 |
  |---|---|---|---|
  | `h3-kit/form` | 96.8% | 96.3% | 少ない |
  | `data` | 99.0% | 94.6% | 少ない |
  | `worker/server/services/` の主なフォルダ (`anim`・`rend`・`molops`・`select`・`coloring`) | 89-93% | 91-96% | 少ない |
  | **`worker/server/catalog`** (op の本体) | 67.7% | **31.7%** | 最も多い |
  | **`plugins/pymol-console`** | 68.9% | 60.0% | 多い |
  | `plugins/console` | 71.3% | 66.3% | 多い |
  | `plugins/chimerax-console` | 80.2% | 73.8% | 多い |
  | `plugins/mdtools` / `plugins/agent` / `plugins/mcp` | 54-59% | 45-61% | 中 |

  変更が多くて薄い file の上位: `console/worker/dialects/native/index.ts` (変更 26 回、41%)、
  `catalog/ops/editOps.ts` (19 回、60%)、`rendererOps.ts` (19 回、58%)、`molOps.ts` (18 回、65%)、
  `analysisOps.ts` (16 回、48%)、`measureOps.ts` (11 回、35%)、
  `chimerax-console/.../fileCommands.ts` (15 回、54%)、`pymol-console/.../fileCommands.ts` (10 回、55%)、
  `console/renderer/useConsoleEndpoint.ts` (12 回、11%)。
  catalog の関数の 7 割が一度も実行されていないのは、op の `run` の多くをどのテストも
  呼んでいないため。
- UI で全く通っていない大きな file は `RenderWindowApp.tsx`、`SettingsPane.tsx`、`MolViewPane.tsx`、
  `features/styles` (11%)、`features/actions` (37%)。これらは目視で確定する種類なので、
  そのままでよいかは T2 で 1 つずつ判断する (割合を上げるためには足さない)。

**置き場と実行環境**:

- `src/renderer/__test__/` は「移行途中の名残」のはずが **351 本 / 66,899 行**残り、9 月以降も
  57 本が足された。うち 128 本は worker/server のテスト。
- 全ファイルが jsdom で走るので、environment の累計が 169 秒 (並列の合算) かかっている。

### P6. renderer 側の小さな残り

- `hooks/` 直下に 21 本 (規則は「直下への新規追加は禁止」)。18 本は consumer が 1 以下。
- 450 行を超える `.tsx` が 17 本 (`AnimElementInspector` 804、`GetPdbDialog` 709 ほか)。
- ESLint の warning 67 件 (`no-floating-promises` 44、`exhaustive-deps` 14)。
- worker と plugin の非テストに `as unknown as` が 414 件。上位は C++ wrapper の downcast。

## 4. 提案する Phase

決まっていること (2026-12-26): 範囲は A・B・T まで。C (dialect の共通部品、renderer の残り) は
A・B・T の後に採否を決める。実物の engine を通る結合テストは react-gui の vitest
(node environment) に置く。ビルド済みの addon が要るので、既定の `npm test` とは別の project に
分ける (T2)。vitest から addon を読めるかは A1 の中で先に確かめ、読めなければ
vitest の側で対処を探す (`tritium/core` の Jest には置かない。理由は T2)。
カバレッジは `@vitest/coverage-v8` で測る (導入済み。CI に入れず、閾値も置かない。
[react-gui-layering.md](../architecture/react-gui-layering.md) の「テストの配置」)。

進め方は第 1 期と同じ。

- **挙動不変を既定**とし、挙動を変えるもの (見つけたバグの修正) は別 PR に分ける。
- **1 項目 = 1 PR で、済んだらすぐ merge してから次に進む** (PR を積まない)。
- 構造を変える前に、触る境界の観測契約を pin するテストを境界ごとに 1 件だけ先に書く。
- 各 PR で `task build_tritium` と起動確認 (`shader program created OK` まで) を行う。
  描画の経路を触る A2 は、ユーザーの目視 (描画、resize、タブの切り替え、アニメーションの再生) を通す。

| Phase | 内容 | headless との関係 | 規模 | 危険 |
|---|---|---|---|---|
| A1 | テストの実行環境を分け、worker でブラウザの global を禁じる (H5) | 未確認の点を 1 つ潰す | 小 | 低 |
| A2 | `WorkerService` を engine と描画の host に分ける (H1) | 前提 | 中 | **中** |
| A3 | service と dialect の登録を bundler から切り離す (H2) | 前提 | 小 | 低 |
| A4 | submission と window への応答を host に依らない場所へ (H3) | 前提 | 中 | 低 |
| A5 | CLI の送り先を interface にまとめる (H4) | 前提 (`tritium/cli`) | 小-中 | 低 |
| B1 | service の結果を `Result<T>` に統一 (P1) | エラーの文言の質 | 中 | 低 |
| B2 | plugin の worker 用の入口 `plugin-api` (P3) | Node で動く面の確定 | 中 | 低 |
| B3 | op の記録 (`recordOp`) と呼び出し (`runOp`) を op catalog の型につなぐ (P2) | qax の再生の信頼性 | 中-大 (最初の試しで見直す) | 低 |
| T1 | テストの colocate (P5) | A1 の効果が出きる | 中 | 低 |
| T2 | 不足を埋める: 実物の engine を通る結合テスト、変更が多くて薄い所 (P5) | A2 の engine を使う | 中 | 低 |
| T3 | 過剰を畳む (P5) | 無し | 大 | 中 |
| C1 | dialect の共通部品 (P4) | 無し | 中-大 | 中 |
| C2 | renderer の残り (P6) | 無し | 中 | 中 |
| D | architecture への書き起こし、この plan の削除 | - | 小 | - |

順序: A1 -> T1 -> A2 -> T2 -> (A3・A4・A5・B1・B2・B3 は互いに独立) -> T3。
T3 を最後にするのは、B1 と B3 が「失敗の入口の繰り返し」と「op の名前の確認」の一部を
型で不要にし、T2 が mock のテストの代わりを先に用意するため。
A2 の直後の T2 に入るのは、実物の engine を通る結合テストだけである。層をまたぐ契約のテストは
T2 にまとめず、各 Phase の「pin するもの」としてその Phase の PR で書く。

headless の計画の spike (§4 の 1) は、このリファクタリングの外で行う。行うなら **A1 の後、
A2 の前**がよい。A1 は spike の前提を安く確かめ、spike の結果は A2-A4 で切る線を確定させる
(§6 の判断 1)。

### A1: 実行環境で境界を守る

- `vitest.config.ts` で environment を置き場で分ける: `src/renderer/worker/server/**`、
  `src/renderer/worker/shared/**`、`src/plugins/*/worker/**`、`src/main/**`、`src/shared/**` は
  `node`、残りは `jsdom`。**node で落ちたテストが、DOM に依っている worker のコードの一覧になる**。
  描画系 (`gfx/`、`gfx_manager.ts`、`textRender.ts`) のテストは jsdom に残す。
  `__test__/` にある worker のテスト 128 本は T1 の colocate で動かすまで jsdom のままなので、
  T1 を A1 の直後に行う。
- ESLint の `no-restricted-globals` / `no-restricted-properties` で、`worker/server/**` と
  `plugins/*/worker/**` から `window` / `document` / `navigator` / `OffscreenCanvas` /
  `requestAnimationFrame` / `self` (global として) を禁じる。除外は `worker_launcher.ts` と描画系だけ。
  flat config の上書きの罠があるので、わざと違反を書いて error を確かめる。
- **vitest から native addon を読めるかを、ここで確かめる** (T2 の置き場がこれで決まる)。
  node environment で `@cuemol/core` の `getModule()` を呼び、scene を 1 つ作る捨てテストを 1 本
  書いて走らせる (確認用で、commit しない)。素の Node で addon を読めること自体は、core の Jest が
  同じ addon を読んでいるので確認済み。未確認なのは、vitest の module 変換の下で
  `bindings('cuemol_internal.node')` が addon の場所を解決できるかどうかで、捨てテストが見るのは
  この点である。読めない場合は vitest の側で対処を探す (`@cuemol/core` の external 化、
  `server.deps` の設定など)。結果をこの plan の T2 に書く。
- node で落ちたテストの一覧は、テストが import する module にしか効かない (catalog の関数の
  カバレッジは 31.7%)。全 module を node で評価する確認は A2 の pin テストで行う。
- 完了条件: 全テストが通る。所要時間を前後で記録する (現状 102 秒)。

### A2: engine と描画の host を分ける

- `WorkerService` を 2 つにする。
  - **engine** (host に依らない): `initCueMol`、core の service singleton の解決、service の登録と
    `invoke`、`WorkerContext` の組み立て、event / log / progress の push、action log の通知。
    描画系を import しない。
  - **描画の host** (Web Worker 専用): `GfxManager` の生成、`bindCanvas` / `addView` /
    `activateView` / `removeView` / `resized`、rAF のループ。engine に自分を渡して載る。
- engine が host に求めるものを小さい interface にする: view の描画への attach / detach、
  idle の駆動 (`performIdleTasks` とアニメーションの進行 `pumpAnimProgress` を誰が回すか)、
  「GL があるか」の問い合わせ。Web Worker の host は今の実装をそのまま入れる。
  Node の host (headless の計画の側) は timer で回し、GL は無いと答える。
- `worker_launcher.ts` は「engine を作り、描画の host を載せ、`onmessage` をつなぐ」だけにする。
- wire は変えない: method 名、seq、`NO_REPLY_SEQ`、push の channel、`ServiceMap`。
- pin するもの (先に書く): `workerServiceDispatch.test.ts` と view の lifecycle の既存テスト
  (`activateView` / `removeView` / `workerTeardown`) が import パス以外そのまま通ること。
  足すのは 1 件: 「描画の host を載せない engine に `registerAllServices` を通してから、
  service を 1 つ呼べて push が届く」(node environment)。`registerAllServices` を通すのは、
  core と plugin の worker の module を全部 node で評価させるため (`import.meta.glob` は vitest でも
  解決される)。headless の計画 §5 の未確認の点「module の評価時に browser の global に触るもの」が、
  この 1 件で閉じる。これが headless の host の最小の形にもなる。
  **このテストは `@cuemol/core` を mock する** (既存の worker のテストと同じ)。`tritium/core/src/index.ts` は
  module の最上位で addon を読むので、mock しないとビルド済みの addon が要る。目的は module の評価の
  確認なので mock で足り、source だけで走る既定の `npm test` に残せる。
- 危険: 初期化の順序 (GfxManager の生成が `ScrEventManager` の listener 登録より前にある) と、
  タブを閉じたときの view の破棄。第 1 期でウィンドウ表示の順序を 2 度直した領域なので、
  順序は変えずに移すだけにし、目視を必ず通す。

### A3: 登録を bundler から切り離す

- `import.meta.glob` を呼ぶ場所を 1 つの module (`services/serviceModules.ts` のような、
  vite の entry だけが import するもの) に閉じ込め、`registerAllServices(svc, modules)` が
  表を引数で受け取る形にする。Web Worker の entry は今の glob の結果を渡す。
- Node 用の表をどう作るか (vite の Node 向け build で同じ glob を使う / 一覧を生成する) は
  headless の計画 §3.3 の決定で、ここでは決めない。どちらでも engine 側の変更が要らない形にする。
- plugin の worker の登録も同じ表に載せる。dialect (`dialect.service.ts` の `registerDialect`) と
  plugin の op (`mdtools.service.ts` の `registerPluginOps`) は、いま module の評価の副作用で
  登録しているので、表から呼ばれる明示の `register(...)` に直す。
- pin するもの: 既存の `calls/index.test.ts` (`ServiceMap` と登録の 1 対 1) がそのまま通ること。

### A4: submission と window への応答を host に依らない場所へ

- `runSubmission.ts` と `sceneRequest.ts` を `plugins/console/renderer/` から
  `plugins/console/shared/` (renderer と Node の両方が読める場所) へ移す。依存は 1 つの
  interface で受ける: service の呼び出し、`ensureActiveScene`、scene タブの操作、`.qsc` を開く、
  `quit`。`@renderer/plugin-host/api`、`@shared/ipcChannels`、`window.electronAPI` を import しない。
  GUI 側は `useConsoleEndpoint` / `useConsoleRunner` がこの interface の実装を渡す。
- scene タブの型 (`SceneTabs`、`NumberedScene`) と、番号で scene を選ぶ純関数 (`listScenes` /
  `createScene` / `switchScene` / `closeScene` のうち React に依らない部分) を
  `worker/shared/` へ移し、`plugin-host/api` は re-export する (plugin から見た入口は変えない)。
- `WindowHostResponder.tsx` から、`WindowKind` ごとの答えの組み立てを純関数
  (`answerWindowRequest(kind, args, tabs)`) に切り出す。component は hook から `tabs` を作って
  渡すだけにする。headless の「window の代役」はこの関数に Node の `tabs` を渡せば済む。
- dialect の一覧: worker が登録済みの dialect を返す service を「正」とし、renderer の manifest
  (`contributes.extensions['console.dialect']`) は有効 / 無効の絞り込みだけに使う形にできるか、
  着手時に確かめる。挙動が変わるなら見送り、headless の計画どおり静的な一覧にする。
- pin するもの: 既存の `runSubmission.test.ts`、`sceneTabOps.test.ts`、`main/localApi/consoleEndpoint.test.ts`
  がそのまま通ること。足すのは 1 件: 「`quit` を含む submission が、注入した `quit` を 1 回呼ぶ」。

### A5: CLI の送り先を interface にまとめる (`tritium/cli`)

- `ConsoleTransport` (`info` / `run` / `complete` / `quit` / `cancel`) を定義し、引数と戻り値は
  console-kit の `/console/*` の wire の型をそのまま使う。`tritium_cli.ts` と `runs.ts` の `post` の
  直接呼び出しを、この interface 越しにする。実装は今の HTTP の 1 つだけ。
- app の探索と起動 (`ensureApp`)、token、`CONSOLE_PROTOCOL` の照合、編集ロックは HTTP の実装の
  中に入れる (headless の実装はこれらを持たない)。
- ついでに `tritium_cli.ts` (908 行) を、引数の解釈からの振り分け / 対話 / バッチに分ける。
- pin するもの: 既存の `connection.test.ts` と、`-c` の 1 回の実行が `/console/run` に送る body。

### B1: `Result<T>` に統一

- service の戻り値を `worker/shared/result.ts` の `Result<T>` / `ok` / `fail` / `failFrom` に揃える。
  service フォルダ単位で進める (24 フォルダ。小さいものはまとめて 4-6 PR)。
- 理由の無い `{ ok: false }` には、いま op 側が `normalizeServiceResult` の第 2 引数で補っている
  文言を service 側に移す。全部済んだら fallback を消す。
- `count` などの追加の値は `data` に入れる。**読み手の修正が要る service はその PR で callsite
  まで直す** (`ServiceMap` の型が compile error で誘導する)。
- pin するもの: 代表の service 1 本の「失敗の wire 形」を 1 件。

### B2: plugin の worker 用の入口

- `renderer/worker/server/plugin-api.ts` を作り、plugin の worker が使ってよいものだけを
  re-export する。中身は、いま import されている 61 module を分類して決める: 公開する (scene /
  object の解決、selection、property の読み取り、txn、`Result`、op の定義と実行)、core に戻す、
  plugin の中に移す。**公開するものは A1 の「node で動く」側にあることを条件にする**。
- ESLint の `PLUGIN_WORKER_PATTERNS` を「`plugin-api` と `worker/shared/**` だけ」に絞る。
  ChimeraX dialect の「読み取り専用の補助だけ」という既存の制限は、`plugin-api` の読み取り用の
  export 群として残す。
- `docs/architecture/tritium_plugin/api.md` の「worker 側で使うもの」を書き直す。
- 完了条件: plugin の worker から `@renderer/worker/server/services/**` の名指しが 0 件。

### B3: op の記録と呼び出しを型でつなぐ

今のコードからは `OpArgsMap` をそのまま導けない。**最初の手順として、`merge_molecules` と plugin の
op 1 つ (`mdtools`) だけで型を通す試しを行い、その結果で規模と進め方を見直す。** 試しで確かめる点:

- **op 名の literal が残らない。** `Op<P>` の `name` は `string` (`catalog/op.ts`) で、`MOL_OPS` などの
  配列は `AnyOp[]`。147 個の `defineOp` に名前の型引数を足す (か、`as const` で残す) 変更が前提になる。
- **省略された引数が全部 error になる。** `ArgsOf` (`catalog/params.ts`) は全 key 必須で、optional は
  `T | null`。呼び出し側は optional を省略している (例: `pymol-console/worker/commands/fileCommands.ts`
  の `fetch_url` は `gzip` を渡さない)。呼び出し用の型では nullable の key を省略可にする。
  そうしないと compile error が「記録のずれ」ではなく「省略」の一覧になる。
- **`runOp` の口は 3 つある** (P2)。spread (`...rend`、`...common`) や定数名 (`ADD_TRAJ_BLOCK`) で
  渡す呼び出しもある。
- **型の循環。** `actions/serviceOps.ts` -> catalog の op の型 -> `run` が呼ぶ service ->
  `serviceOps.ts` と回る。`import type` で値の循環は避けられるが、推論の循環 (TS7022) が出ないかは
  試さないと分からない。出るなら、型マップを op の定義から導かず、`params` だけを別 module に
  出すなどの形を検討する。

試しの結果、費用が益に見合わない (147 個の定義の書き換えが大きい、推論の循環を避けられない) と
分かった場合は、型付けをやめて T2 の候補 7 (全 op の定義の検査) と同じ形の実行時の検査
(記録された op 名と引数を catalog の定義に照らす 1 件) で代える。この判断はユーザーに確認する。

以下は、試しが通った場合の進め方。

- catalog 側に op 名から引数型への型マップ (`OpArgsMap`) を出し、`recordOp` を
  `recordOp<K extends keyof OpArgsMap>(ctx, sceneId, op: K, args: OpArgsMap[K], refParams?)` にする。
  `actions/serviceOps.ts` は catalog を値として import できない (循環) ので `import type` で読む。
- plugin が足す op (`mdtools`) は、型マップの拡張 (declaration merging) か、専用の
  `recordPluginOp` か、着手時に小さい方を選ぶ。
- 型を付けた時点の compile error が、いまある記録のずれの一覧になる。ずれの修正は qax の中身が
  変わる挙動の変更なので、**型付けの PR と修正の PR を分ける**。
- 同じ型マップで、dialect が op を呼ぶ `runOp` (3 つの口、約 200 か所) も `name: K`、
  `args: OpArgsMap[K]` にする。op の名前を変数で組み立てている呼び出しがあれば、そこだけ型なしの口を残す。
- 完了条件: op の param 名を 1 つわざと変えて、対応する `recordOp` と `runOp` が compile error になること。

### T1: テストの colocate

- **1 PR で行う** (第 1 期の教訓: 2 つの規約が並ぶ期間を作らない)。`__test__/` の 351 本を
  対象 module の隣へ `git mv` し、`vi.mock` のパスと fixtures / helpers の参照を直す。
  barrel (`*.service.ts`) を試している体裁のテストは、実際に試している module の隣に置く。
- 済んだら `__test__/` への新規追加を ESLint か CI で落とす。これで A1 の node environment が
  worker のテスト全部に効く。
- 中身は変えない (消す・足すは T2 と T3)。開いている feature branch が少ない時点で行う。

### T2: 不足を埋める

足す件数は少なくする。目安は全部で 20 件前後。

- **実物の engine を通る結合テスト** (新しい層)。A2 で切り出した engine を node environment で
  起動し、native addon を読んで、fake なしで service と op を走らせる。候補 (各 1 件):
  1. 分子を読む -> renderer を作る -> property を変える -> undo で戻る
  2. scene を保存 -> 読み込み -> 同じ tree と property になる
  3. GUI の service の操作が op を記録する -> qax に書く -> 新しい scene で再生 -> 同じ結果になる
  4. selection の文字列の compile と、命中数
  5. coloring を 1 種類当てて、renderer の coloring の class が変わる
  6. native / PyMOL / ChimeraX の各 dialect で、数行の script が同じ scene の状態に着く (各 1 件)
  7. 全ての op について、`params` の既定値だけで `readToolArgs` と引数の検査が通る
     (op を走らせはしない。catalog の定義の破損を 1 件で見る)

  置き場は react-gui の vitest。addon を読めるかは A1 で確かめてある前提で着手する。

  **既定の `npm test` には入れない。** 今の react-gui の vitest は source だけで走る前提で、CI
  (`.github/workflows/build2.yml` の「Source-only checks」) も `task test_tritium_react_gui` も addon の
  場所を渡していない。結合テストを既定に混ぜると、addon をビルドしていない checkout (新しい worktree
  など) で `npm test` 全体が落ちる。そこで次のようにする。

  - 結合テストは別の vitest project と別の script (`npm run test:integration` のような名前) にし、
    専用の task を足す。`pool: 'forks'` の明示もこの project に置く。
  - CI と Taskfile の変更を T2 の作業に含める。addon をビルドした後の leg で、core の Jest
    (`build_scripts/test_tritium_core_posix/run.sh`) と同じ環境変数 (`LD_LIBRARY_PATH=$INST_PATH/lib`
    など) を付けて走らせる。`sysconfig.xml` の場所の渡し方も core の Jest に合わせる。

  `tritium/core` の Jest は代わりにならない: core から react-gui の engine を読むには `@renderer` /
  `@plugins` の alias と transform の設定が要り、依存の向きも core -> react-gui と逆になる。
  `pool: 'forks'` を明示するのは、`EcTimerImpl` が `uv_default_loop()` を使うため
  (vitest 3 の既定は forks だが、既定に頼らない)。
  engine を Node で起動する部分は headless の spike と同じ確認になるが、
  ここで作るのはテスト用の最小の起動だけで、headless の host ではない。

  **候補 3 が記録のずれで落ちた場合** (B3 より前に走るので、B3 が見つけるはずのずれに先に当たり
  うる): §6 の判断 3 と同じ扱いにする。テストは通る操作で書いて入れ、落ちた操作は一覧にして
  報告し、修正は別 PR にする。テストを通すためにその場で記録を直さない。
- **層をまたぐ契約**は T2 では足さない。B3 の型で守れるもの (op の名前と引数) はテストを書かず、
  型で守れないもの (plugin の worker が登録する service 名と renderer 側の `calls` の一致、
  dialect の一覧の出どころなど) は、各 Phase の「pin するもの」としてその Phase の PR で書く。
- **変更が多くて薄い所** (P5 の表)。op の `run` は、上の結合テストの 1-6 が通る分で足りるかを
  カバレッジで確かめ、通らない op のうち引数の写し方が単純でないもの (既定値の補い、
  複数の service の組み合わせ) にだけ 1 件ずつ足す。dialect の `fileCommands` と native の
  `index.ts` は、落ちたときの文言ではなく「どの op に、どの引数で着くか」を pin する。
  割合を上げることを目的にしない。

### T3: 過剰を畳む

- 基準は CLAUDE.md の「テスト方針」。畳む種類は P5 に挙げた 5 つ:
  UI の見た目と活性の確認、同じ経路の値違い、失敗の入口の繰り返し、mock の forwarding の確認、
  薄い barrel への集中。
- **T2 の結合テストが入った後に行う。** 実物を通るテストが無いまま mock のテストを消すと、
  いま間接的に守られているものまで失う。
- 残すもの: wire 形式 / channel 名 / payload の契約、tolerant な読み込みの fallback、undo txn の
  粒度、ラウンドトリップ、状態同期のループ防止、過去に実際に壊れた挙動 (件名や comment に
  bug の番号や経緯があるもの)。
- 進め方: 領域ごとの PR。大きい順 (`rendererColoringService`、anim の 4 本、rend の 10 本、
  inspector の section 系、`colorPaneWire`、`DragNumericField`、`animationPanel`)。
  領域ごとに「消す件・畳む件・残す件と理由」の一覧を先に出し、**ユーザーが確認してから消す**。
  最初は coloring の 1 領域だけ一覧を出し、基準が合っているかを確かめてから残りへ進む。
- 値違いの繰り返しは、消すのではなく `it.each` の 1 件に畳む (検知力は変えずに行数を減らす)。
- 完了の記録: テストの行数・件数・所要時間と、カバレッジ (`task coverage_tritium_react_gui`) を前後で残す。数値目標は置かない。
  カバレッジの割合が下がること自体は問題にしない (下がった行が、残した契約のどれにも
  当たらないことを確かめる)。

### C1: dialect の共通部品

- 最初に棚卸しをする: 2 つの dialect の補助を、同じ計算をしているもの / 似ているが語彙が違う
  もの / 片方にしか要らないもの、に分ける。この結果で範囲を決め直す。
- 同じ計算をしているものだけを移す。CueMol の状態を読むものは B2 の `plugin-api`、console の
  都合のものは `console/worker/dialect-api`、視点の quaternion / 行列は `services/view/` の純関数。
- dialect 同士を import させる規則の緩和はしない。語彙が違うだけに見えるものは統合しない
  (第 1 期の「clipboard の 5 つの名前生成」と同じで、統合が挙動の変更になる)。

### C2: renderer の残り

- `hooks/` 直下の 21 本を所有者 / `shell/` / `state/` / `dialogs/` へ移す。consumer が 0 の 2 本
  (`useElectronIpc`、`useTabDragDrop`) は使われていないことを確かめて消す。
- 巨大 component の分割は churn のあるものだけ (`AnimElementInspector`、`AnimationPanel`、
  `GetPdbDialog`、`ConsolePanel`)。`inspect-ui` とユーザーの目視を通す。
- ESLint の warning の解消: `no-floating-promises` 44 件を解消して error に上げる。
  `exhaustive-deps` 14 件は effect の再実行条件が変わる挙動の変更なので、1 件ずつ別 PR で、
  直さないと決めたものは理由を付けて disable する。
- C++ wrapper の downcast (約 80 件) を型付きの補助に寄せる。最初は型だけで、実行時の class の
  確認は別 PR (今は通っている誤った cast が throw になりうるため)。

### D: 文書

- 済んだ Phase の仕様と判断を `docs/architecture/` に書き起こす: 第 2 期の記録
  (`react-gui-refactoring.md` に追記するか別ページ)、`react-gui-layering.md` の表に
  「engine / 描画の host」と「worker でブラウザの global を禁じる」を足す。
- [headless の計画](261211-headless-cli-plan.md) の §1・§3.3・§3.4 を、切り出した後の module 名と
  interface に合わせて書き直す (「切り出す」と書いてある項目が「済んでいる」になる)。
- この plan から済んだ項目を消し、全部済んだらファイルと `_index.md` の行を消す。

## 5. 採らない案

| 案 | 採らない理由 |
|---|---|
| worker の engine を別 package (`@cuemol/engine`) に出す | 境界は ESLint と実行環境で守れる。package にすると plugin の worker と `worker/shared` も動かすことになり、移動だけで全ファイルに触る。headless が実際に載った後で要るなら検討する |
| GUI も headless と同じ host 抽象 (in-process) にして Web Worker をやめる | 描画と入力の経路の作り直しで、第 1 期に測った transport の最適化を捨てる。headless に要るのは engine が host を選ばないことだけ |
| GUI も op を通す (`invokeService` 293 か所を `invokeOp` にして `recordOp` を無くす) | GUI の service は dialog の初期値や drag の途中の値など op にならないものを多く持つ。型でつなぐ (B3) だけで「変えたら気付く」は得られる |
| service の DTO と op の params を 1 つの定義から生成する | `op-catalog.md` が共通化しないと決めている。名前を揃えるだけでも wire の変更になる |
| dialect 2 つを 1 つの plugin にまとめる | 「外せる plugin」の単位が崩れる |
| `dialogs/` を feature へ分配する、Provider を glob で自動登録する | Provider は 34 本で計 800 行、追加の手間は 1 行。しかも glob は H2 と逆向き |
| テストの件数やカバレッジの目標値を置く、CI でカバレッジの閾値を強制する | 「消しやすいものを消す」「数字を埋めるテストを足す」方向に働く。基準は検知力 |
| fake (`worker/testing/fakes.ts`) を実物に置き換えて全テストを実 engine で走らせる | 遅くなり、失敗の原因が遠くなる。実物を通すのは少数の結合テストに限り、単体は fake のままにする |

## 6. 残っている判断

1. **headless の spike を先に挟むか**。headless 化はこのリファクタリングではやらないので、
   既定は「spike を待たずに A2-A4 へ進む」。`WorkerService` の分割は GUI にも T2 の結合テストにも
   益がある。ただし spike をしていないので、host に求める interface の形は headless の実装時に
   直す可能性がある。それを避けたければ、A1 の後に spike だけ先に行う。
2. **A5 を今回に含めるか**。`tritium/cli` は react-gui の外だが、headless の前提で挙動不変なので
   含める案にした。headless の実装の PR に回してもよい。
3. **B3 で見つかる記録のずれの扱い**。推奨は、型付けの PR ではずれを明示的な cast で残し、
   一覧を報告してから 1 件ずつ修正の PR を出す。T2 の候補 3 が先にずれを見つけた場合も同じ。
4. **B3 を型付けで進めるか**。最初の試し (2-3 個の op) の結果で決める。費用が見合わなければ
   実行時の検査 1 件で代える (B3 の冒頭)。

## 7. 計測の再現

- 行数: `find src -name '*.ts' -o -name '*.tsx'` をテスト (`*.test.*`、`__test__/`) の有無で分けて `wc -l`。
- churn: `git log --since=2026-09-01 --name-only --pretty=format: -- src` を数える。
- ESLint: `npx eslint src -f json` を rule ごとに集計。
- テスト: `npx vitest run` の末尾の集計 (550 files / 4,297 tests / 102.46 s)。
- カバレッジ: `task coverage_tritium_react_gui` の `coverage/coverage-summary.json` を領域ごとに合算し、
  file ごとの変更回数 (churn) と突き合わせる。
- テストの題と assertion: `it('renders ...` などの題、`toHaveBeenCalled` と `expect(` の数を
  `*.test.ts(x)` で grep。
- テストの対象: テストの import (`vi.mock` したものを除く) を解決し、直接 import されている
  非テストの module と、推移的に読み込まれる module を数える。
- plugin の worker の依存: `grep -rhoE "from '@renderer/worker/server/[^']+'" src/plugins/*/worker | sort -u | wc -l`。
- ブラウザの global: `grep -rnE "\b(self\.|window\.|document\.|navigator\.|OffscreenCanvas|requestAnimationFrame)"`
  を `renderer/worker/server`・`plugins/*/worker` の非テストに当てる (コメントと `self` という名前の変数の
  誤検出を除く)。
