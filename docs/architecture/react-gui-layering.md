# react-gui のレイヤと import 規則 (日本語)

`tritium/react-gui` は 3 つのプロセス/スレッド (Electron main / renderer /
Web Worker) にまたがる約 1,000 ファイルのコードベースで、どのモジュールが
どこで動くかは **import が越えてよい境界** でしか表現できない。この文書は
その境界を定義し、`eslint.config.mjs` の `no-restricted-imports` が何を
守っているかを説明する。

規則の実体は ESLint 側にある。**この文書と config が食い違ったら config が正**
であり、規則を変えるときは両方を同じ PR で直す。

---

## なぜ機械的に守るのか

境界違反は「動くが間違っている」形で入る。実際に出荷まで到達した 2 件:

- `Ccp4MapOptionsPane.tsx` (renderer UI) が `probeMapHeader.service.ts`
  (worker) を**実行時** import していた。worker bundle だけが `fs` / `os` を
  external に持つ設定なので、service 側がそれらに触れた瞬間に renderer
  bundle が壊れる。
- `coloring/applyColoring.ts` (worker) が `components/multigrad/`
  (renderer UI) を実行時 import していた。当時たまたま React を含まない
  モジュールだったので動いていただけで、React を 1 行足せば worker が落ちる。

どちらもレビューでは見落とされ、型検査も通る。だから ESLint で落とす。

---

## プロセス/スレッド境界

```
src/
  main/       Electron main process
  preload/    contextBridge
  shared/     main <-> renderer の契約 (どちらの実装も import しない)
  renderer/
    worker/
      server/   Web Worker で動く。C++ addon を呼ぶ唯一の場所
      shared/   両スレッドが load する wire DTO と純関数
      client/   renderer スレッド側の transport facade
    (それ以外)  renderer スレッドの UI
  plugins/    内蔵 plugin (1 plugin = 1 ディレクトリ)
    <id>/renderer/   renderer スレッド (UI と同じ規則)
    <id>/worker/     Web Worker (worker/server と同じ規則)
```

| from \ to | `shared/` | `worker/shared/` | `worker/server/` | `worker/client/` | UI | `main/` | `plugins/<id>/` |
|---|---|---|---|---|---|---|---|
| `main/`, `preload/` | OK | x | x | x | x | OK | x |
| `shared/` | OK | x | x | x | x | x | x |
| `worker/server/` | OK | OK | OK | x | x | x | x |
| `worker/shared/` | OK | OK | 型のみ | 型のみ | x | x | x |
| `worker/client/` | OK | OK | 型のみ | OK | x | x | x |
| UI (renderer) | OK | OK | **型のみ** | OK | OK | x | **x** |
| `plugins/<id>/renderer/` | OK | OK | 型のみ | OK | OK | x | 自分のみ |
| `plugins/<id>/worker/` | OK | OK | OK | x | x | x | 自分の worker のみ |

要点:

- **`worker/server` は React / Blueprint / UI を一切 import しない**。
  逆に UI から `worker/server/*` を**値**として import するのも禁止
  (`import type` は許可)。DTO が要るなら `worker/shared/` へ置く。
  service を呼びたいなら `cm.invokeService()` を使う。
- **`worker/server` と plugin の worker は host に依らない**。`window` / `document` / `navigator` /
  `self` / `postMessage` / `OffscreenCanvas` / `requestAnimationFrame` を ESLint
  (`HOST_GLOBALS`、`no-restricted-globals`) で禁じる。除外は host そのものである
  `worker_launcher.ts` と描画系 (`gfx_manager.ts`、`gfx/`、`textRender.ts`) だけ。
  engine (`WorkerService`、service、catalog) はその描画系を import できない
  (`NO_DRAWING_HOST`)。engine が描画に求めるものは `worker/server/types/ViewHost.ts` の interface で、
  `worker_launcher.ts` が `gfx/CanvasViewHost.ts` を注入する。host を渡さない engine は
  `NULL_VIEW_HOST` で動く (scene と view は作れるが描かない。C++ の timer は呼ぶ側が回す)。
  rAF のループと timer の pump は host の側にある。`engineWithoutHost.test.ts` が、全 service の
  登録と呼び出しが DOM の無い node で動くことを守る。
  renderer への push は注入済みの `ctx.svc.pushMessage(channel, ...)` を使う。
- **engine は bundler にも依らない**。`import.meta.glob` で service の module を集めるのは
  `services/serviceModules.ts` だけで、import してよいのは host の entry (`worker_launcher.ts`、headless の
  `worker/headless/engineHost.ts`) とテストだけ (ESLint)。`registerAllServices(svc, modules)` は表を引数で受け取るので、別の host は
  別の方法で作った表を渡せる。service 以外を足す module (dialect、plugin の op) は `register()` を
  export し、登録時に engine ごとに 1 回呼ばれる。
- **console の submission と window への応答も host に依らない**。`plugins/console/shared/runSubmission.ts` は
  アプリに求めるもの (worker の `runCommand`、scene の確保、scene タブ、`.qsc` を開く、`quit`) を
  `SubmissionHost` で受け取り、GUI の実装は `plugins/console/renderer/useSubmissionHost.ts` が渡す
  (panel と `tritium_cli` の endpoint で共有)。op が window に頼む scene タブの操作への答えは
  `worker/shared/answerWindowRequest.ts` が `SceneTabs` (`worker/shared/sceneTabOps.ts`) を受け取って
  組み立てる。`console/shared` が React・plugin host・ブラウザ global に触ると ESLint が error にする。
- **`worker/shared` は両スレッドが load する**ので `@cuemol/core`・React・
  `electron` を持てない。wire DTO と純関数だけ。
- **renderer は main を直接 import しない**。`window.electronAPI` 経由のみ。
- 相対 import で 3 階層以上 (`../../../`) 登るのは禁止。`@renderer/` /
  `@shared/` / `@main/` の alias を使う。
- `@/*` は `@cuemol/core` 自身の alias (core の `src/` を指す)。react-gui の
  コードでは使わない。
- **core は plugin の中身を import しない** (`NO_PLUGIN_INTERNALS`)。`@plugins/index`
  (レジストリ) だけが例外で、それを import するのは `plugin-host/PluginProvider.tsx`
  1 箇所。依存が伸びた plugin は外せなくなるので、これが「plugin を外せる」の実体。
  plugin から core へは `@renderer/plugin-host/api` を使う (詳細は
  [tritium_plugin/](tritium_plugin/_index.md))。

---

## `h3-kit/` — デザインシステム

`h3-kit/` は「pane を組み立てる部品」であり、**どの pane が使うかを知らずに
読み書きできる**ことが存在意義。したがって:

> **h3-kit はアプリケーションコードを import しない。**

禁止するのは `components/` `contexts/` `state/` `shell/` `commands/`
`dialogs/` `data/` `features/` `crash/` `App` `types` と `@main/` `electron`。

許可するのは React・アイコンライブラリ・Blueprint・他の h3-kit モジュール・
`worker/client` + `worker/shared`・`hooks/cuemol/`・`utils/` の純ヘルパ。

### 「CueMol 非依存」ではない

kit を 2 層として理解する:

| 層 | 中身 | 依存 |
|---|---|---|
| pure | `primitives/` `form/` `list/` `gradient/` | React + Blueprint + Phosphor のみ (`form/ColorField` だけが下の層の colour picker を使う) |
| CueMol 結合 | `colorpicker/` `MolSelList/` `selection/` `ObjectSelect` | 上記 + `worker/client` (scene の色表・選択のヒット数などを読む) |

下の層は「特定の pane を知らない再利用可能ウィジェット」なので kit に残す。
`MultiGradSection` のように renderer の coloring を書き換えるものは kit の外。

この 2 層は ESLint では区別していない (`form/ColorField` の 1 件が壁を
またぐため)。将来 colour picker を注入形にできれば pure 層に
`worker/**` 禁止を足せる。

### barrel 経由でのみ触る

kit の外から `@renderer/h3-kit/<sub>/<module>` と名指しするのは禁止。
`@renderer/h3-kit/form` などの sub-barrel か、ルートの `@renderer/h3-kit`
を使う。

理由: 内部のファイル配置は kit が自由に変えられるべきであり、名指しは
それを固定する。実際に同じウィジェットが `SliderField` と
`SliderNumericField` の 2 つの名前でカタログに載る事故が起きた。

例外は **kit 内部の相対 import** と **テスト**。内部ヘルパ (`numericMath` の
`quantize` など) の unit test は実装モジュールを名指ししてよい —
barrel は公開面であり、そこに無いものを試すのがその test の目的だから。

---

## `hooks/` の配置規則

`lib/` という置き場は作らない (「feature でも kit でも worker でもない残り」
という否定でしか定義できず、解体対象の `hooks/` と同じ catch-all になる)。

| 置き場 | 規則 |
|---|---|
| feature / component の直下 | **単一 component が所有する** hook。所有者と同居させる |
| `hooks/react/` | **React にしか依存しない**。CueMol・IPC・`@shared`・`@main`・feature の import は ESLint で error |
| `hooks/cuemol/` | `worker/client` への React binding (`useCueMol`, `useCueMolEventListener`, `useLiveFetch`, `useMolEditCommit`) |
| `state/` `shell/` `dialogs/` | アプリ状態 / chrome / ダイアログ機構。`hooks/` には置かない |
| `utils/` | hook でない汎用ヘルパで、誰も所有しないもの |

`hooks/` 直下に hook は無い (2026-12 に残りの 21 本を所有者へ移した)。新規追加も禁止で、所有者か上記グループを選ぶ。
`hooks/sceneTree/` と `hooks/sceneContextMenu/` は scene tree の操作で、複数の feature と `state/` が使う。

---

## flat config の落とし穴 (実際に踏んだ)

ESLint flat config は、**後のブロックが同じ rule の options を merge せず
上書きする**。`no-restricted-imports` を層ごとにブロックで積むと、最後に
マッチしたブロックだけが効く。

このため config では:

- `restrict(...)` ヘルパでパターンを合成し、**1 ファイルにつき
  `no-restricted-imports` のエントリは 1 つ**にする。
- 広いブロック (`src/renderer/**`) は、より狭いブロックを持つディレクトリ
  (`h3-kit/**`, `worker/**`, `hooks/react/**`) を `ignores` で除外する。
  除外を忘れると狭い方のルールが**無言で消える**。

新しい層ルールを足したら、**わざと違反を書いて error が出ることを確認する**
こと。上記の理由で「書いたのに効いていない」が起こりうる。

---

## テストの配置

テストは対象の隣に置く (`Foo.test.ts` を `Foo.ts` の隣に)。
`src/renderer/__test__/` に置くのは共有の helper と fixture だけで、テストを置くと ESLint が
error にする。

テストからは全レイヤに触れてよい (`no-restricted-imports` は off)。
逆に **production コードからテストヘルパを import するのは禁止**
(`__test__/**`, `testHarness*`, `worker/testing/**`)。

### 実行環境

`vitest.config.ts` は 2 つの project に分ける。

| project | environment | 対象 |
|---|---|---|
| `node` | node | `main/`、`shared/`、`renderer/worker/{server,shared,testing}/`、`plugins/<id>/{worker,shared}/` の `*.test.ts` |
| `dom` | jsdom | それ以外 |

worker のコードが DOM の global に依ると、`node` の側で落ちる。片方だけ走らせるには
`npx vitest run --project node`。

### テストを減らすとき

何を残すかは root `CLAUDE.md` の「テスト方針」による。2026-12 に全ファイルを監査して約 600 件を減らし
(記録は `../reviews/261228-react-gui-vitest-audit/`)、次の線引きを決めた。

- UI の「X が service Y を呼ぶ」テストは、引数を TS が計算するもの (既定値、単位の換算、gate、位置からの
  index、呼び出しの順序や txn のまとめ) だけ残す。値や id をそのまま渡すものは `ServiceMap` の型が見る。
- h3-kit の、目視で決めた値 (刻み、減速率、`pxPerStep`) は見た目と同じ扱いで、固定しない。undo が依存する
  begin / update / end / cancel の配線、clamp、parse と format の往復は残す。
- 共有の hook や helper の規則は、その持ち主のテストが 1 度だけ持つ (`useMolEditCommit`、
  `usePickClickHandler`、`sceneResolver` など)。使う側では繰り返さない。

消す前後には 2 つを確かめる。

1. **coverage の差分**: 通らなくなった statement と branch の一覧。理由を言えない行が出たら戻す。
   行を通ったかしか見ないので、assert が消えたことは分からない。

   ```sh
   npm run test:coverage && cp coverage/coverage-final.json /tmp/base.json   # 消す前
   npm run test:coverage                                                     # 消した後
   npm run coverage:diff /tmp/base.json coverage/coverage-final.json
   ```

2. **壊して確かめる**: 本体の該当行を一時的に壊し、残した側のテストが落ちることを見る。

### 実物の engine を通る結合テスト

上の 2 つの project は C++ を fake か mock に置き換えるので、property 名・enum の文字列 ID・wrapper の
引数の誤りは捕まえられない。それを見るのが `src/renderer/worker/integration/*.itest.ts` で、
view host の無い `WorkerService` を Node で起動し、native addon の上で service・op・dialect を走らせる。

- 走らせ方: `cd build_scripts && task test_tritium_integration` (中身は `npm run test:integration`、
  設定は `vitest.integration.config.ts`)。`task test_tritium` にも含まれる。
- **既定の `npm test` には入らない。** libcuemol2 と addon のビルドが要るため。CI では addon を
  ビルドした後の leg (macOS arm64 と Linux) で走る。
- 呼び出しは `startEngine()` の `call` (service) と `console` (dialect の文字列) を通す。renderer が送る
  message と同じ入口 (`WorkerService.invoke`) なので、登録名も一緒に確かめられる。
- 足すのは新しい種類の経路だけにする。値違いや失敗の入口は単体テストに書く。
- **window の代役**: engine は window に頼むことがある (scene command で submission が分かれる、`load x.qsc` で
  file を開く、scene タブの op が返事を待つ)。代役 (memory 上の scene の一覧、`WINDOW_REQUEST_CHANNEL` への
  `answerWindowRequest`、`SubmissionHost`) は `worker/headless/engineHost.ts` にあり、headless の
  `tritium_cli` と共有する ([headless-cli.md](headless-cli.md))。`startEngine.ts` はその上で
  `e.submit(dialect, text)` を `runSubmission` 経由にする。`e.console(dialect, scene, text)` は scene を指定して worker を 1 回呼ぶ入口。
- **全 op を 1 回ずつ通す** (`ops.itest.ts` と `opMatrix.ts`): `allOps()` の 150 個のうち 131 個を、行ごとの
  新しい scene で実行して `ok` を見る。op の引数が service に届き、C++ がそれを受けることだけを確かめる
  (単体テストは op の `run` をほとんど呼ばない)。**op を足したら `opMatrix.ts` の `ROWS` に 1 行足す。**
  engine だけでは実行できない op は `NOT_RUN` に理由 (`network` / `gl` / `external` / `fixture`) を書く。
  どちらにも無い op があるとテストが落ちる。地図はテストの中で最小の CCP4 を合成する
  (`writeCcp4`。repository の地図は Git LFS にあり、CI は取得しない)。
- `pool: 'forks'` は必須 (C++ の timer が process の既定の uv loop を使う)。設定にある plugin は、
  生成 wrapper の class 名 `Object` が vite の変換の `Object.defineProperty` を隠すのを避けるためのもの。

### 何をテストし、何をしないか

基準は CLAUDE.md の「テスト方針」。2026-12 に coloring・anim・rend・inspector・`DragNumericField`・
`animationPanel` のテストを 4,300 件から 4,006 件に整理したとき、次のように判断した。

- **「scene / renderer が見つからない」は service ごとに試さない**。同じ解決関数を通り、失敗に理由が
  付くことは `Result` の型が守る。書くのは、その service だけが持つ拒否 (壊す前に断る、undo の
  txn を開かない) のとき。
- **規則はその規則を持つ module で試す**。service の側には、規則を通ることを示す 1 件だけを置く
  (例: 時刻の参照の規則は `timeRefGraph.test.ts`)。
- **forwarding でも、worker 側で直接試すものが他に無い操作は 1 件残す**。
- **renderer の Properties ページは `rendererSectionParity.test.tsx` の snapshot で守る**。見出し、行、
  選択肢と表示名、単位、placeholder、無効化、操作したときの書き込みと値の型が入っている。
  `schema/*RendererSection.test.tsx` に書くのは、fixture が通らない条件と、値の換算だけにする。
  **snapshot を `-u` で更新するときは、差分が意図した変更だけであることを必ず読んで確かめる。**
- 消す前後でカバレッジの実行行を比べ、減った行が契約に当たらないことを見る。加えて実装を数か所
  壊し、残したテストが検知することを確かめる。

### カバレッジ

`cd build_scripts && task coverage_tritium_react_gui` (中身は `npm run test:coverage`、
`@vitest/coverage-v8`)。結果は `tritium/react-gui/coverage/` (git 管理外) に出る:
`index.html` と、file ごとの数字の `coverage-summary.json`。どのテストからも読み込まれない
file も 0% として数える。

**測る道具であって、合格条件ではない。** CI では走らせず、閾値も置かない。閾値は数字を
埋めるためのテストを増やし、CLAUDE.md の「テスト方針」(検知力で選ぶ最小集合) と逆に働く。
使うのは、テストを足す・畳む前後で、どの領域が薄いか・変更の多い層に当たっているかを
見るときである。`@vitest/coverage-v8` の版は vitest 本体と同じ版に固定する (peer の指定が
patch まで一致を求める)。
