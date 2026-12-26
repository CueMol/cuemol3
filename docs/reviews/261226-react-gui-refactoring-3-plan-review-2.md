# Plan Review: `261226-react-gui-refactoring-3-plan.md` (updated)

対象: [261226-react-gui-refactoring-3-plan.md](../plans/261226-react-gui-refactoring-3-plan.md)
前回レビュー: [261226-react-gui-refactoring-3-plan-review.md](261226-react-gui-refactoring-3-plan-review.md)
日付: 2026-12-26

前回の 5 点 (`allOps()` 148 個と前提データ・scene 隔離、`startEngine.ts` への `SubmissionHost` /
`WindowHost` 代役の追加、206 か所の `fail()` 一括置換の撤回、`pendingUidRef` を残した
`stripDrag.ts` + `useStripDrag.ts` の 2 段構成、単体テスト fake の素通しと `wrappers/*.ts` との
継承表一致テスト) はすべて反映されており、反映後の記述にも新たな問題はない。

追加の修正要求は無く、このまま着手できる状態である。

---

## 更新箇所の確認 (参考)

- **E0 (`startEngine.ts` の window 代役)**:
  - `src/renderer/worker/integration/**` は `eslint.config.mjs:511-526` で `no-restricted-imports` の
    対象外のため、`startEngine.ts` から `plugins/console/shared/runSubmission` と
    `worker/shared/answerWindowRequest` を直接 import して組める。
  - `WorkerService.pushMessage` (`worker/server/WorkerService.ts:173-175`) が送る
    `[WINDOW_REQUEST_CHANNEL, { reqId, kind, args }]` を受けて `answerWindowRequest` を呼び、
    `windowReply` service に返す配線も既存の実装と噛み合っている。
  - 既存の `e.console()` を残して `e.submit()` を足す形なので、既存の結合テスト 13 件を壊さずに
    E1.7 (scene タブ 4 個)・G2.1 (`.qsc` 読み直し)・F2.1 (`scene command` による submission 分割) を
    実物の engine で通せる。
- **E1 (`opMatrix` の前提と除外)**:
  - 合成 CCP4 (`e.tmp` への書き出し) で `load_ccp4` と地図系 op を通し、作成コストが見合わない
    `load_mtz`・`load_psf`・`load_amber`・`load_msms`・`load_trajectory` を除外理由 `fixture` で
    管理する線引きが明確になっている (§4 E1.3–4, §6)。
  - 共有 scene と、破壊的 / uid 置換 op 用の個別 scene、行ごとの `setup` の使い分けで、148 個全体の
    前提衝突が解消されている。
- **E2 / H1 / H2**:
  - E2 は 206 か所の機械置換をやめ、service 呼び出しへ寄せる箇所の `normalizeServiceResult(res)` への
    集約に絞られている。
  - H1 は `pendingUidRef` (Paste 直後の選択保護) を `AnimationPanel` に残し、純関数 `stripDrag.ts` と
    状態保持 hook `useStripDrag.ts` の責務が既存の挙動と一致している。
  - H2.3 の `tritium/core/src/wrappers/*.ts` を文字列として読んで `extends` と照合する pin テストは、
    `@cuemol/core` を値として import せずに `vitest.config.ts` の `node` project でそのまま実行できる。
