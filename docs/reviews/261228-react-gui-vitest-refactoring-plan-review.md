# react-gui の Vitest の refactoring 計画のレビュー

作成日: 2026-12-28

対象: [261228-react-gui-vitest-refactoring-plan.md](../plans/261228-react-gui-vitest-refactoring-plan.md)
と、その根拠の監査の記録 ([261228-react-gui-vitest-audit/](261228-react-gui-vitest-audit/))。

レビューの範囲は 2 つ。計画の目的 (変更のたびに直すテストの量を減らす) に対して費用と効果が
合っているか、テストの量をさらに減らせるか。目的に直接関係しない指摘と、費用の割に効果が
小さい指摘は書いていない。

---

## 1. 結論

監査の判定は妥当で、残す側のテストを抜き取りで読んでも明らかな削り残しは見当たらなかった。
一方で、計画には「件数は減るが直す量は減らない作業」と「テストを増やす作業」が混ざっている。
これ以上減らす余地は、個々のテストの再監査ではなく、§3 の 3 つの方針の決定にある。

抜き取りで読んだのは `h3-kit/form/DragNumericField.test.tsx`、`features/coloring/colorPaneWire.test.tsx`、
`S/camera/cameraOpsService.test.ts`、`plugins/chimerax-console/worker/commands/` のテスト。
554 ファイル全部を読み直してはいない。

---

## 2. 計画への指摘

### 2.1 畳み込みは目的に効かない

- 約 880 件のうち 3 割 (約 265 件) は assert を残して `it.each` にまとめるだけで、変更時に直す
  行は減らない。行の削減が 16% に留まるのはこのため。
- 畳み込みだけのファイルには手を入れない。E (console 系 plugin) は 32 件中 29 件が畳み込み
  なので、丸ごと外す。
- 成果の指標は件数ではなく、行数と削除の件数にする。実質の削減は約 615 件 (17%)。

### 2.2 §3.3 は削減の計画の中でテストを約 40 件増やす

- 「C++ の JSON を TS が読むのに突き合わせが無いもの」は gtest と結合テストを 1 件ずつ足すので、
  実際は 40 件を超える。
- 削除の前提になるのは §3.2 だけ。§3.3 は
  [261227-test-refactoring-plan.md](../plans/261227-test-refactoring-plan.md) の未対応の一覧に
  移し、Phase 8 を消す。
- 残すなら「過去に壊れたとソースが書いているもの」の数件に絞る。

### 2.3 §3.1 の fixture の取り直しは、費用の割に削除が少ない

- `-> (nothing)` の 260 行は原因が未確認で、作業量が読めない。
- これを前提にする削除は `dsurfaceRendererSection.test.tsx` の 1 件と drawmode の gate 3 件だけ。
- この 4 件は残し、fixture の作業を別の項目に出す。Phase 4 の待ちが無くなる。
- §3.1 の残りの行 (`main/renderHistory.test.ts` の guard、題名の誤り、到達していない経路) は
  小さいので、そのままでよい。

### 2.4 §6-1 の `MENU_ACTION_MAP` 全体の `toEqual` は置かない

- §1.1 が削る「定数表を書き写す」型そのもの。
- channel 名は `shared/menuPipelineExhaustiveness.test.ts`、対象が実在の command であることは
  `commands/menuActionMap.pureCmdIds.test.ts` が持っている。
- `shell/menuDispatch` に理由のある 5 行 (`EditUndoFocused` / `EditRedoFocused` ほか) を残せば足りる。

### 2.5 監査から 2 ファイルが漏れている

- `renderer/styles/textContrast.test.ts` と `renderer/styles/styleTokens.test.ts` は、どの記録にも
  出てこない。
- §1 の表が 552 ファイルで、本文の 554 と合わないのはこのため。

---

## 3. さらに減らせるか

どれも方針の決定が要るので、計画の §6 に足す形になる。

### 3.1 worker の手書き guard (いちばん大きい余地)

- 題名が「不正な入力を拒否する」型のテストは、`renderer/worker/` の 1,295 件中およそ 200 件ある。
  題名の grep (`not found`、`ok:false`、`rejects`、`refuses`、`unknown` など) による粗い数で、
  名前の重複のような業務規則も含む。
- 計画が消すのは、共有 helper (`getSceneOrNull`) が持つ約 25 件だけ。
- 型のある呼び出し側が作れない入力への guard は、「テスト方針」の「型で保証されるもの」として
  消せる。残すのは、ユーザーが打つ値 (名前など) と、対象が途中で消える場合だけにする。

### 3.2 UI 側の「X が service Y を呼ぶ」テスト

- 監査は `"Redraw" button fires redrawMapCenter` を forwarding として消している。
- 一方で `selecting a coloring mode fires setRendererColoring with the coloringId` や
  `dropping a row above another fires movePaintEntry to that index` は残していて、線引きが
  揺れている。
- 「引数を TS が計算しているものだけ残す」(既定値、単位の換算、gate) に統一すると、pane の wire の
  テストをもう一段削れる。
- その前に、監査 A が未確認とした点を確かめる: これらの呼び出しの payload が `ServiceMap` で
  型検査されているか (テストは `cm as never` を渡している)。

### 3.3 h3-kit の操作感のテスト

- `DragNumericField` は 29 件、`timeFieldInteraction` は 35 件残る。
- Shift の減速率、Ctrl の粗い刻み、`pxPerStep` は目視で決めた値。これを「見た目」と同じ扱いに
  するなら、undo が依存する begin / update / end / cancel の配線と、回帰の固定だけを残せる。
- 契約とみなすなら現状のまま。

---

## 4. 件数より行数に効くもの

計画の §5 (helper の共通化) は約 3,000 行減り、mock の形が変わったときに直すファイルの数も減る。
畳み込みをやめて浮いた分は、inspector の約 20 ファイルと worker の約 40 ファイルの共通化に回す
方が目的に合う。
