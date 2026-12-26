# react-gui リファクタリング第 3 期 (提案と計画)

`tritium/react-gui` の 3 回目のリファクタリングの提案。第 1 期・第 2 期の記録は
[../architecture/react-gui-refactoring.md](../architecture/react-gui-refactoring.md)、
import 規則とテストの基準は [../architecture/react-gui-layering.md](../architecture/react-gui-layering.md)。

状態: **未着手**。範囲 (op catalog と console、PyMOL / ChimeraX dialect、画面側の残り) と
進め方 (§5) は 2026-12-26 に決めた。

## 0. 方針

第 2 期は engine を host から切り離した。第 3 期の対象は、その engine の中で
**いちばん変更が多いのに、いちばんテストが当たっていない層**である。

> **op は「引数を検査して service を呼ぶ」だけにし、op・console・dialect の経路は
> 実物の engine を通る少数の結合テストで守る。**

- 挙動不変を既定とする。挙動を変えるもの (見つけたバグの修正) は commit を分ける。
- テストは増やさない方向で考える。足すのは表を回す結合テストで、件数ではなく経路を増やす。
- 構造を変える前に、触る境界の観測契約を pin するテストを境界ごとに 1 件だけ先に書く。

## 1. 現状 (2026-12-26 の実測、第 2 期の merge 前の branch)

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

## 2. 見つかった問題

### Q1. op の本体 (`run`) を、単体テストがほとんど呼んでいない

op は 23 file に約 150 個。`ops/*.ts` の関数の 6 割以上が一度も実行されない。op の定義 (名前、
引数、説明) は読み込み時に評価されるので文のカバレッジは出るが、`run` は呼ばれていない。
実物の engine を通る結合テストは 13 件で、op を直接通すのは数個である。
dialect の command は op を 234 か所で呼ぶので、op の引数と service の引数の対応が
ずれても、気付くのは実際に使ったときになる。

### Q2. op の `run` に、service に置くべき処理が混ざっている

`run` には 2 種類ある。service をそのまま呼ぶもの (`normalizeServiceResult(...)` が 74 か所) と、
`run` の中で判断をするもの (例: `reset_prop` は既定値の有無を調べて対象を絞る)。後者は GUI の
service とは別の実装になり、同じ操作が GUI と console で違う結果になりうる。
失敗は `{ ok: false, error: '...' }` の literal が 206 か所で、service の `fail()` / `FailCode` と
揃っていない。

### Q3. console の runtime が 1 file に集まっている

`runCommand.ts` (761 行) は、作業 directory、script file、`.qax` の再生、undo の txn の区切り、
scene 無しでの実行、遅延実行を 1 つに持つ。`native/index.ts` (463 行) は、help の文章と
補完の候補 (scene 名、色、property の path) の両方を持ち、補完の側がテストされていない。

### Q4. console の renderer 側の経路がテストされていない

`useConsoleEndpoint` (`tritium_cli` からの要求を受ける) と `useConsoleRunner` は文の 1 割しか
通っていない。第 2 期で `SubmissionHost` を切り出したので、host を fake にすれば DOM 無しで
試せるが、まだ書いていない。`ConsolePanel.tsx` (620 行) は補完・履歴検索・キー操作の
callback が互いを参照していて、表示部品として切り出せる所が無い。

### Q5. dialect の「何でも置き場」

`pymol-console/worker/commands/helpers.ts` (633 行、変更 19 回) と
`chimerax-console/worker/display.ts` (497 行、変更 21 回) は、名前解決、表示状態の読み書き、
選択式の集合演算、色の塗りを 1 file に持つ。どの command の変更でもここに触ることになる。
両 dialect の `fileCommands.ts` (load / save / fetch) は関数の 4-5 割しか通っていない。
dialect 間の重複は第 2 期に調べて、視点の回転だけだった (共通化済み)。**統合はしない。**

### Q6. 画面側の残り

- `AnimationPanel.tsx` (671 行): strip の drag と「落とした span を保持する」状態が component の
  中にある。hook に出すと依存が 10 個を超える。
- wrapper の型変換 (`helpers/wrapperCast.ts`) は型だけで、実行時に class を確かめていない。
- `lint:style` が 13 件の error を報告する (生の値を token にしていない CSS)。第 2 期で気付いた。

## 3. 提案する Phase

| Phase | 内容 | 規模 | 危険 | 目視 |
|---|---|---|---|---|
| E1 | 全 op を実物の engine で 1 回ずつ通す結合テスト | 中 | 低 | 不要 |
| E2 | op の `run` を「検査して service を呼ぶ」に揃える | 大 | 中 | 一部 |
| F1 | `native/index.ts` を help と補完に分ける | 小 | 低 | 補完 |
| F2 | `runCommand.ts` を経路ごとに分ける | 中 | 中 | console |
| F3 | console の renderer: 経路のテスト、入力の状態の切り出し、`ConsolePanel` の分割 | 中 | 中 | **要** |
| G1 | dialect の `helpers.ts` / `display.ts` を主題ごとに分ける | 中 | 低 | 不要 |
| G2 | dialect の file 系 command を結合テストで通す | 小 | 低 | 不要 |
| H1 | `AnimationPanel` の drag を純関数の状態遷移にして分ける | 中 | 中 | **要** |
| H2 | wrapper の型変換に実行時の確認を入れる | 小 | 中 | 一部 |
| H3 | `lint:style` の 13 件を 0 にする | 小 | 低 | dark / light |

順序は E1 -> E2 -> G2 -> G1 -> F1 -> F2 (ここまで PR 1 本目)、F3 -> H1 -> H3 -> H2 (2 本目)。E1 を最初に置くのは、
E2 以降の変更をそのテストが守るため。

### E1: 全 op を 1 回ずつ通す

- `worker/integration/` に、op の一覧を回す結合テストを 1 本足す。op ごとに「最小の引数」と
  「前提の scene」(空 / 分子 1 つ / 地図 1 つ) を表に持ち、`ok` が返ることだけを見る。
  件数は op の数ではなく **1 件** (表の行を足すだけで新しい op が入る)。
- 表に無い op があったら落とす。op を足した人が表に 1 行足すことになる。
- 通せない op (window が要る、network が要る、GL が要る) は、理由を付けて表で除外する。
  この除外の一覧は headless の計画 (GL 依存の op の洗い出し) にそのまま使える。
- pin するもの: op の名前と引数が service に届くこと。値の正しさは見ない (単体テストの役目)。

### E2: op の `run` を揃える

- 最初に棚卸し: 約 150 個の `run` を「service をそのまま呼ぶ」「引数を変換して呼ぶ」
  「`run` の中で判断する」に分ける。3 つ目だけが対象で、数はここで初めて分かる。
- `run` の中の判断を service 側へ移す。GUI が同じ操作に別の service を使っている場合は、
  **どちらの挙動を正とするか**を op ごとに決める (挙動が変わるものは commit を分け、一覧にして確認を取る)。
- 失敗の literal 206 か所を `fail()` と `FailCode` に揃える。文言は変えない。
- `editOps.ts` (op 22 個) は group ごとの file に分ける。

### F1 / F2: console の runtime

- F1: `native/index.ts` から補完の候補 (`candidates` / `expand` と、その下の読み取り) を別 file に出し、
  fake の scene で試す。help の生成は残す。
- F2: `runCommand.ts` を、script file、`.qax` の再生、txn の区切り (`runLines` / `runOutsideTxn` /
  `runDeferred`)、入口 (`runCommand` / `runText`) に分ける。先に「1 submission = 1 undo txn、
  scene command で分かれる」を結合テストで pin する。

### F3: console の renderer

- `useConsoleEndpoint` と `useConsoleRunner` を、fake の `SubmissionHost` で通すテストを 1 件ずつ。
- `ConsolePanel` の入力の状態 (本文、caret、補完 menu、履歴検索) を reducer にまとめる。
  キー操作は「状態と key から次の状態と副作用」を返す純関数にし、その関数を試す。
  これができた後で、表示を component に分ける。
- 目視: 補完、履歴検索、複数行、IME、dialect の切り替え。

### G1 / G2: dialect

- G2 を先に: 各 dialect の `load` / `save` / `fetch` (network は除く) を結合テストで 1 経路ずつ。
- G1: `helpers.ts` を、名前解決 / 表示状態 (`readShown` / `writeShown` / side chain helper) / 色 に、
  `display.ts` を、target の解決 / 選択式の集合演算 (`union` / `minus` / `intersect`) / 塗り に分ける。
  移動だけで、関数の中身は変えない。

### H1-H3: 画面側

- H1: strip の drag を「pointer の event 列から preview と commit を返す」純関数にする
  (`useAnimTimingDrag` と同じ形)。既存の `animationPanel.test.tsx` の drag の件がそのまま通ることを確かめる。
- H2: `asMolCoord()` などに `getClassName()` の確認を入れる。今は通っている誤った cast が throw に
  なりうるので、1 class ずつ commit を分け、E1 の結合テストと実アプリで確かめる。
- H3: 13 件を token に置き換える。dark / light の両方を `inspect-ui` で見る。

## 4. 採らない案

| 案 | 採らない理由 |
|---|---|
| op ごとに単体テストを書く | 約 150 件増える。`run` は service の呼び出しなので、fake で試すと forwarding の確認になる |
| 2 つの dialect の補助を共通の library にする | 第 2 期の棚卸しで、同じ計算は視点の回転だけだった。語彙が違うものの統合は挙動の変更になる |
| GUI も op を通す | 第 2 期で採らないと決めた (dialog の初期値や drag の途中の値は op にならない) |
| カバレッジの目標値を置く | 数字を埋めるテストを増やす。基準は検知力 |

## 5. 決まっていること (2026-12-26)

- **PR は 2 本**。1 本目は worker 側 (E1・E2・G2・G1・F1・F2)、2 本目は目視が要る画面側
  (F3・H1・H2・H3)。1 本目を merge してから 2 本目を作る (PR を積まない)。
- **E2 で GUI と console の結果が違う op を見つけたら、その場では直さない**。一覧
  (op、GUI の挙動、console の挙動、どちらに揃える案か) にして確認を取ってから直す。
- **H2 (型変換の実行時の確認) は最後に、1 class ずつ行う**。E1 の結合テストか実アプリで操作が
  止まった class は、確認を入れずに元へ戻し、誤った cast の場所を報告する。

## 6. 計測の再現

- 行数と変更: `git log --since=2026-09-01 --name-only --pretty=format: -- src` を file ごとに数える。
- カバレッジ: `task coverage_tritium_react_gui` の `coverage/coverage-final.json` を file ごとに集計。
- op の数: `grep -c "defineOp(" src/renderer/worker/server/catalog/ops/*.ts`。
- `run` の種類: `grep -c normalizeServiceResult`、`grep -c "ok: false, error"` を `catalog/ops/` に当てる。
