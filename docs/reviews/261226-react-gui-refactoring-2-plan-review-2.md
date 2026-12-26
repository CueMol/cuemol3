# Plan Review: `261226-react-gui-refactoring-2-plan.md` (updated)

対象: [261226-react-gui-refactoring-2-plan.md](../plans/261226-react-gui-refactoring-2-plan.md)
前回レビュー: [261226-react-gui-refactoring-2-plan-review.md](261226-react-gui-refactoring-2-plan-review.md)
日付: 2026-12-26

前回の 5 点 (T2 の fallback、B3 の試し、A2 の pin テストで全 service を登録、lint 解消の C2 への移動、
T2 の候補 3 と B3 の順序) はすべて反映されていて、反映後の内容にも問題は無い。

未指摘の問題は 1 つだけ。コードと CI の定義は読んだだけで、何も動かしていない。

---

## 1. T2 と A2 の pin テストで、react-gui の vitest が「ビルド済みの addon」に依存するようになる (A2, T2)

今の react-gui の vitest は source だけで走る前提になっている。計画はこの前提が変わることに触れていない。

- **CI の位置づけ**: `.github/workflows/build2.yml:244` は vitest を「Source-only checks (typecheck /
  eslint / vitest)」として扱っている。`build_scripts/check_tritium_react_gui/` は addon の場所を
  渡していない。
- **core の Jest との差**: core 側は `build_scripts/test_tritium_core_posix/run.sh` が
  `LD_LIBRARY_PATH=$INST_PATH/lib` を付けて走らせている。react-gui の `task test_tritium_react_gui`
  (`build_scripts/Taskfile.yml:435`) は `pnpm test` だけ。
- **ローカルへの影響**: addon をビルドしていない checkout (新しい worktree など) では、`npm test`
  全体が落ちるようになる。
- **A2 の pin テストも同じ**: `registerAllServices` で全 service を評価すると `@cuemol/core` が
  読まれる。`tritium/core/src/index.ts:21` は module の最上位で `bindings('cuemol_internal.node')` を
  呼ぶので、mock しなければ addon が要る。

計画に次の 3 つを書いておく。

1. **A2 の pin テストは `@cuemol/core` を mock する。** 目的は「module の評価で browser の global に
   触らない」の確認なので、既存の 84 ファイルと同じく mock で足りる。既定の `npm test` に残せる。
2. **T2 の結合テストは別の vitest project (別の script) にする。** 既定の `npm test` には入れないか、
   addon が無ければ skip する。`pool: 'forks'` の明示もこの project に置ける。
3. **CI と Taskfile の変更を T2 の作業に含める。** addon をビルドした後の leg で、core の Jest と
   同じ環境変数を付けて走らせる。`sysconfig.xml` の場所の渡し方も core の Jest に合わせる。

---

## 小さな訂正 (A1)

A1 の「Electron の ABI でビルドしたものを素の Node で読めるかは未確認」は、実際には確認済みである。
core の Jest が同じ addon を素の Node で読んでいる。未確認なのは、vitest の module 変換の下で
`bindings` が addon の場所を解決できるかどうかで、A1 の捨てテストが見るべき点はそちら。

## 指摘の無い追加箇所 (参考)

- B3 の試しと撤退条件 (型付けをやめて実行時の検査 1 件で代える)、§6 の判断 4
- T2 の候補 3 が記録のずれで落ちたときの扱い
- lint の warning 解消の C2 への移動 (`exhaustive-deps` を 1 件ずつ別 PR にする点を含む)
- 層をまたぐ契約のテストを T2 にまとめず、各 Phase の「pin するもの」に置く整理
