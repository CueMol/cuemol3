# Plan Review: `261226-react-gui-refactoring-3-plan.md`

対象: [261226-react-gui-refactoring-3-plan.md](../plans/261226-react-gui-refactoring-3-plan.md)
日付: 2026-12-26

全体の方針 (2 PR 分割、単体テストを増やさず実 engine の結合テストで経路を pin する進め方、
G1・F1・F2・F3・H3 の分割単位と ESLint 境界との整合) は妥当で、構成を変える必要はない。

以下は現行コードと突き合わせて、着手時にそのまま詰まる点と、コストに対して効果がない作業のみをまとめたもの。

---

## 1. E1: `allOps()` の実数、非 LFS の前提データ、破壊的 op の隔離 (§1, §4 E1)

- **問題 1 (`allOps()` の件数)**: `worker/integration/startEngine.ts:43` は `SERVICE_MODULES` を全登録するため、
  `plugins/mdtools/worker/mdtools.service.ts:32` が `TRAJ_OPS` 5 個 (`load_trajectory`・`add_traj_block`・
  `list_traj_blocks`・`remove_traj_block`・`move_traj_block`) を `registerPluginOps` で追加する。
  `ops.itest.ts` 実行時の `allOps()` は `CORE_OPS` の 143 個ではなく **148 個**になり、E1.3 の網羅テストと
  完了条件「143 個」が食い違う。
- **問題 2 (非 LFS のサンプルファイル不足)**: リポジトリ内に非 LFS の `.ccp4` / `.mrc` / `.mtz` / `.psf` /
  `.prmtop` / `.face` は存在しない (`tests/test_data/` にある体積データは `ElePotMap` の
  `small_tabsep_opendx.dx` のみで、`DensityMap` ではない)。
- **問題 3 (4 種の固定 scene だけでは通らない op と共有 scene の破壊)**:
  - `MolSurfObj` (`cut_surface`・`recalc_surface`・`set_elepot_coloring`)、`MorphMol` (`list_morph_frames`・
    `remove_morph_frame`)、`Camera`、`PaintColoring`、`MultiGradColoring`、`atomintr` などを前提に取る op が
    約 15–20 個ある。
  - `delete_node`・`delete_atoms` や、対象 uid を置き換える `convert_to_morph`・`set_renderer_type` を共有
    scene 上でそのまま流すと、後続の行の前提が壊れる。
- **提案**:
  - E1 の網羅対象を `allOps()` の **148 個** (`mdtools` の 5 個を含む) に揃える。
  - 「地図 1 つ」の前提は、`engine.itest.ts:106-108` の `.cif.gz` と同様にテスト内で最小の合成 CCP4 バイナリを
    `e.tmp` に書き出して作る方針を明記する。`load_mtz` / `load_psf` / `load_amber` / `load_msms` /
    `load_trajectory` は最小 fixture を合成するか、除外理由に `fixture` を設けるかを先に決める。
  - `opMatrix` は「追加 → 参照 → 削除」の順で並べるか、破壊的 op / 特殊な派生状態を要する行に個別の
    `setup` (または独立 scene) を許す形にする。

## 2. E1.4 / G2.1 / F2.1: `startEngine.ts` が `SubmissionHost` / `WindowHost` を通っていない (§4 E1, G2, F2)

- **問題**: 現在の `worker/integration/startEngine.ts:53-60` の `e.console()` は
  `plugin.console.runCommand` を直接呼ぶだけで、`plugins/console/shared/runSubmission.ts:55` も
  `WINDOW_REQUEST_CHANNEL` の応答も持たない。そのままでは次の 3 つが意図どおりの結合テストにならない。
  - **F2.1**「`scene command` で submission が分かれ、残りは新しい scene に入る」: `runCommand` 単体は
    `{ sceneRequest, rest }` を返して止まるだけで、分割と再送ループは `runSubmission` + `SubmissionHost` 側の責務。
  - **G2.1** PyMOL / ChimeraX の scene `save` (`.qsc`) → 読み直し: dialect の `load x.qsc` / `open x.qsc` は
    `{ openScene }` を返すだけで scene を開かない (`SubmissionHost.openScene` を通すか、`openSceneFile`
    service を直接呼ぶ必要がある)。
  - **E1.4** `sceneTabOps.ts` 4 個: `WINDOW_REQUEST_CHANNEL` の push を `answerWindowRequest` →
    `deliverWindowReply` で返す配線が要る。
- **提案**: `startEngine.ts` に最小の in-memory `SceneTabs` + `SubmissionHost` (および
  `WINDOW_REQUEST_CHANNEL` への応答) を 1 か所足し、E1.4・G2.1・F2.1 の 3 つで共用する
  ([261211-headless-cli-plan.md](../plans/261211-headless-cli-plan.md) §3.4 の window 代役のリハーサルにもなる)。

## 3. E2.1: `{ ok: false, error: X }` 206 か所の `fail(X)` 置換は削る (§2 Q2, §4 E2)

- **問題**:
  - `worker/server/catalog/op.ts:41-43` の `OpOutcome` は `{ ok: false; error: string }` で `code` を持たず、
    `worker/shared/serviceResult.ts:13-14` (`normalizeServiceResult`) も
    `worker/server/catalog/toolOutput.ts:49-51` (`serializeToolOutput`) も console 側も `code` を落とす。
    「`OpOutcome` の形は変えない」まま `FailCode` を付けても、どの呼び出し元からも読まれない死んだ値になる。
  - `fail(X)` の返り値は `{ ok: false, error: X }` そのものなので、21 ファイル 206 か所を機械置換しても
    挙動・型検査・検知力は一切変わらず、diff と git blame だけが増える。
- **提案**: E2.1 の 206 か所の一括置換はやめ、E2.3 で service 呼び出しに寄せる op の結果変換を
  `normalizeServiceResult(res)` に畳むだけに絞る。

## 4. H1.1: `pendingUidRef` は drag ではなく Paste の状態 (§5 H1)

- **問題**:
  - `features/animation/AnimationPanel.tsx:437-462` (および `515-525`) の `pendingUidRef` は strip の drag
    とは無関係で、**Edit > Paste** 直後に timeline の refetch が追いつくまで選択解除 effect から保護するための ref。
    `stripDrag` / `useStripDrag` に移すと Paste の選択保持と責務が混ざる。
  - `features/inspector/anim/useAnimTimingDrag.ts` は drag 中も worker に preview 書き込みを送る hook であり、
    strip drag (drag 中はローカル計算のみ、release で 1 回 `setElementTime`、以後 refetch 一致または
    `HOLD_MAX_MS` timeout まで committed preview を保持) とは構造が異なる。
- **提案**: `pendingUidRef` は `AnimationPanel` に残す。切り出しは「座標 → snap / clamp → preview /
  `committedRel` を計算する純関数 `stripDrag.ts`」と「`dragPreview`・`holdTimerRef`・refetch 解除を持つ
  `useStripDrag.ts`」の 2 段に分ける。

## 5. H2: 単体テストの fake object との両立と、継承表のズレ防止 (§5 H2)

- **問題**:
  - `vitest.config.ts` には `vitest.integration.config.ts` の `renameObjectWrapper` と `@/` alias が無いため、
    `wrapperCast.ts` が `@cuemol/core/src/wrappers/*` を値として import せず `getClassName()` と継承表で判定する
    方針自体は正しい。
  - ただし既存の単体テスト (`services/molops/*Service.test.ts` など) の fake は `{ __mol: true }` や
    `{ __sel: true }` のように **`getClassName` を持たない素の object** が多数ある。`getClassName` が無い値まで
    「確かめられない」として warn / throw すると、step 1 で大量の warn、step 3 (throw 化) で既存単体テストの
    大量失敗が起きる。
  - また `Renderer` / `MolRenderer` は派生 class が約 20 個あり、手書きの継承表は漏れやすい。
- **提案**:
  - `typeof (v as { getClassName?: unknown })?.getClassName !== 'function'` の値 (= 実 C++ `BaseWrapper`
    ではない単体テストの fake) は検査せずそのまま返し、`getClassName()` を持つ object だけを継承表で検査する。
  - `wrapperCast.ts` の継承表が `tritium/core/src/wrappers/*.ts` の `extends` 関係と一致することをテスト 1 件で
    pin する。

---

## コードと一致していた点 (参考)

- **H3 (`lint:style`)**: `npm run lint:style` の出力は、計画に列挙された 10 ファイル 13 か所 (行番号を含む) と
  完全に一致している。
- **H2 の観測段階の妥当性**: `services/sceneTree/sceneOps.ts:212-215` で `DensityMap` / `ElePotMap` に対して
  `asMolCoord(client).fitView(view, false)` を呼んでいる実在の誤 cast があり、最初から throw にせず観測段階を
  挟む §5 H2 / §6 の判断は現行コードの実態と合っている。
- **G1 / F1 / F2 の分割境界**: `pymol-console/.../helpers.ts`、`chimerax-console/worker/display.ts`、
  `console/worker/dialects/native/index.ts`、`console/worker/runtime/runCommand.ts` の関数名と依存の向きは
  `eslint.config.mjs` の層規則 (`PLUGIN_WORKER_PATTERNS`・`CONSOLE_DIALECT_API_ONLY`・`DIALECT_WRITES_THROUGH_OPS`)
  に抵触しない。
