# react-gui リファクタリング第 2 期 (提案と計画)

`tritium/react-gui` の 2 回目の大規模リファクタリングの提案。第 1 期 (2026-08) の記録は
[../architecture/react-gui-refactoring.md](../architecture/react-gui-refactoring.md)、
import 規則は [../architecture/react-gui-layering.md](../architecture/react-gui-layering.md)。

状態: **採否待ち**。残りは C (採否を別に決める) と D。済んだ項目の結果は
react-gui-refactoring.md の「第 2 期」、規則は react-gui-layering.md にある。

## 0. 方針

**headless CLI を後から載せられる形にする。headless 化そのものは、このリファクタリングでは
やらない。** [headless CLI の計画](261211-headless-cli-plan.md) は、worker の service 群を
Electron なしの Node で動かす host を作る。今回は、その host を後で**足すだけで済む形**に
コードを整えるところまでで止める。

目標の構造は次の 1 文:

> **worker の engine (service・op catalog・console の runtime・dialect) は、Web Worker と Node の
> どちらの host からも同じように起動でき、GL と window への依存は host が注入する。**

範囲の線引き:

- **やる**: host に依らない engine の切り出し、host が注入する口 (描画、window、submission) の
  定義、その境界を ESLint とテストの実行環境で守ること。どれも GUI の挙動は変えない。
- **やらない (headless の計画の側)**: Node の host そのもの、window の代役の Node 実装、
  `--headless` の引数、GL 依存の op が返すエラーの文言、packaging、`install.sh`、spike。

残っているのは、採否を別に決める C (dialect の共通部品、renderer の UI の残り) と、文書 (D)。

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

## 3. headless とは独立に見つかった問題

### P4. dialect plugin 2 つが、同じ種類の補助を別々に持つ

`pymol-console` と `chimerax-console` は互いを import しない (ESLint で強制、意図した設計)。
その結果、同じ種類のものが両方にある: 視点の行列と quaternion の変換 (`viewMatrix.ts` と
`camera.ts`)、object / renderer の名前解決 (`commands/helpers.ts` 627 行と `models.ts` /
`names.ts` / `display.ts`)、dialect が所有する renderer の名前付け、表示状態の読み取り。
**重複の実量は未調査**で、関数名の対応を見ただけである。

### P6. renderer 側の小さな残り

- `hooks/` 直下に 21 本 (規則は「直下への新規追加は禁止」)。18 本は consumer が 1 以下。
- 450 行を超える `.tsx` が 17 本 (`AnimElementInspector` 804、`GetPdbDialog` 709 ほか)。
- ESLint の warning 67 件 (`no-floating-promises` 44、`exhaustive-deps` 14)。
- worker と plugin の非テストに `as unknown as` が 414 件。上位は C++ wrapper の downcast。

## 4. 提案する Phase

C (dialect の共通部品、renderer の残り) は採否を決めてから着手する。
カバレッジは `@vitest/coverage-v8` で測る (導入済み。CI に入れず、閾値も置かない。
[react-gui-layering.md](../architecture/react-gui-layering.md) の「テストの配置」)。

進め方は第 1 期と同じ。

- **挙動不変を既定**とし、挙動を変えるもの (見つけたバグの修正) は別 PR に分ける。
- **1 項目 = 1 PR で、済んだらすぐ merge してから次に進む** (PR を積まない)。
- 構造を変える前に、触る境界の観測契約を pin するテストを境界ごとに 1 件だけ先に書く。
- 各 PR で `task build_tritium` と起動確認 (`shader program created OK` まで) を行う。
  描画の経路を触る項目は、ユーザーの目視 (描画、resize、タブの切り替え、アニメーションの再生) を通す。

| Phase | 内容 | headless との関係 | 規模 | 危険 |
|---|---|---|---|---|
| C1 | dialect の共通部品 (P4) | 無し | 中-大 | 中 |
| C2 | renderer の残り (P6) | 無し | 中 | 中 |
| D | architecture への書き起こし、この plan の削除 | - | 小 | - |

### C1: dialect の共通部品

- 最初に棚卸しをする: 2 つの dialect の補助を、同じ計算をしているもの / 似ているが語彙が違う
  もの / 片方にしか要らないもの、に分ける。この結果で範囲を決め直す。
- 同じ計算をしているものだけを移す。CueMol の状態を読むものは `worker/server/plugin-api/scene`、console の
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

- [headless の計画](261211-headless-cli-plan.md) の §1・§3.3・§3.4 を、切り出した後の module 名と
  interface に合わせて書き直す (「切り出す」と書いてある項目が「済んでいる」になる)。
- この plan から済んだ項目を消し、全部済んだらファイルと `_index.md` の行を消す。

## 5. 採らない案

| 案 | 採らない理由 |
|---|---|
| worker の engine を別 package (`@cuemol/engine`) に出す | 境界は ESLint と実行環境で守れる。package にすると plugin の worker と `worker/shared` も動かすことになり、移動だけで全ファイルに触る。headless が実際に載った後で要るなら検討する |
| GUI も headless と同じ host 抽象 (in-process) にして Web Worker をやめる | 描画と入力の経路の作り直しで、第 1 期に測った transport の最適化を捨てる。headless に要るのは engine が host を選ばないことだけ |
| GUI も op を通す (`invokeService` 293 か所を `invokeOp` にして `recordOp` を無くす) | GUI の service は dialog の初期値や drag の途中の値など op にならないものを多く持つ。型でつないだ (`OpArgsMap`) だけで「変えたら気付く」は得られる |
| service の DTO と op の params を 1 つの定義から生成する | `op-catalog.md` が共通化しないと決めている。名前を揃えるだけでも wire の変更になる |
| dialect 2 つを 1 つの plugin にまとめる | 「外せる plugin」の単位が崩れる |
| `dialogs/` を feature へ分配する、Provider を glob で自動登録する | Provider は 34 本で計 800 行、追加の手間は 1 行。しかも glob は bundler に依らない登録 (`serviceModules.ts`) と逆向き |
| テストの件数やカバレッジの目標値を置く、CI でカバレッジの閾値を強制する | 「消しやすいものを消す」「数字を埋めるテストを足す」方向に働く。基準は検知力 |
| fake (`worker/testing/fakes.ts`) を実物に置き換えて全テストを実 engine で走らせる | 遅くなり、失敗の原因が遠くなる。実物を通すのは少数の結合テストに限り、単体は fake のままにする |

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
