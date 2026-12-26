# Plan Review: `261226-react-gui-refactoring-2-plan.md`

対象: [261226-react-gui-refactoring-2-plan.md](../plans/261226-react-gui-refactoring-2-plan.md)
日付: 2026-12-26

計画の骨子 (範囲の線引き、A1 -> T1 -> A2 -> T2 -> ... -> T3 の順序、T3 を T2 の後に置く理由) は妥当で、
変えるべき点は見当たらない。

以下は現行コードと突き合わせて、そのまま進めると手戻りか見積もりの狂いになる点のみをまとめたもの。
コードは読んだだけで、何も動かしていない。計画の行数・件数・カバレッジの数値は再計測していない。

---

## 1. T2 の fallback「core の Jest に置く」は代替になりにくい (§4 冒頭, T2)

- **問題**: `tritium/core` の Jest から react-gui の engine (service・catalog・dialect) を読むには、
  `@renderer` / `@plugins` の alias と transform の設定が要る。依存の向きも core -> react-gui と逆になる。
- **影響**: vitest の node environment で addon (`bindings('cuemol_internal.node')`、
  `tritium/core/src/index.ts:21`) を読めるかどうかは、T2 全体の置き場を決める。
- **提案**: A1 の中で確かめる。node environment で `getModule()` を呼び、scene を 1 つ作る捨てテスト
  1 本で足りる。読めない場合の対処は vitest 側 (`@cuemol/core` の external 化など) で探す、と書いておく。
- **補足**: headless の計画 §5 にあるとおり `EcTimerImpl` が `uv_default_loop()` を使うので、
  結合テストは `pool: 'forks'` の明示が必要。今の `tritium/react-gui/vitest.config.ts` は pool を
  指定していない (vitest 3 の既定は forks だが、既定に頼らない)。

## 2. B3 は「中 / 低」と見積もる前に、2-3 個の op で型が通るか試す (B3)

今のコードからは `OpArgsMap` をそのまま導けない。

- **op 名の literal が残らない**: `Op<P>` の `name` は `string`
  (`tritium/react-gui/src/renderer/worker/server/catalog/op.ts:175`) で、`MOL_OPS` などの配列は
  `AnyOp[]`。147 個の `defineOp` に名前の型引数を足す変更が前提になる。
- **省略された引数が全部 error になる**: `ArgsOf`
  (`tritium/react-gui/src/renderer/worker/server/catalog/params.ts:83`) は全 key 必須で、optional は
  `T | null`。一方、呼び出し側は optional を省略している。例は
  `tritium/react-gui/src/plugins/pymol-console/worker/commands/fileCommands.ts:196` の `fetch_url`
  (`gzip` なし) で、`invokeOp` (`catalog/opRuntime.ts:133`) も補わない。呼び出し用の型で nullable の
  key を省略可にしないと、compile error は「記録のずれの一覧」にならず、省略の一覧になる。
- **`runOp` は 3 つある**: console の `plugins/console/worker/runtime/opContext.ts:46` のほか、
  `plugins/pymol-console/worker/commands/helpers.ts:531` と
  `plugins/chimerax-console/worker/display.ts:104` に同名の wrapper がある。spread (`...rend`、
  `...common`) や定数名 (`ADD_TRAJ_BLOCK`) で渡す呼び出しもある。
- **型の循環の可能性**: `actions/serviceOps.ts` -> catalog の op の型 -> `run` が呼ぶ service ->
  `serviceOps.ts` と回る。`import type` で値の循環は避けられるが、推論の循環 (TS7022) が出ないかは
  試さないと分からない。

`merge_molecules` と plugin の op 1 つ (`mdtools`) で `tsc` を通す試しを B3 の最初の手順にし、
結果で規模を見直す。

## 3. A2 の pin テストは「全 service の登録」まで通す (A1, A2, H5)

- **問題**: A1 の「node で落ちたテストが、DOM に依っている worker のコードの一覧になる」は、テストが
  import する module にしか効かない。catalog の関数カバレッジは 31.7% なので、漏れが出る。
- **提案**: A2 で足す 1 件を「service を 1 つ呼ぶ」ではなく、「描画の host なしの engine に
  `registerAllServices` を通してから 1 つ呼ぶ」にする。core と plugin の worker の module が全部
  node で評価される (`import.meta.glob` は vitest でも解決される)。
- **効果**: headless の計画 §5 の未確認の点「module の評価時に browser の global に触るもの」が、
  件数を増やさずに閉じる。

## 4. A1 の lint 解消は C2 へ移す (A1, P6)

- `no-floating-promises` 44 件と `exhaustive-deps` 14 件の解消は、A1 の目的 (境界を守る) と関係がない。
- §3 の P6 では、採否を後で決める C2 の項目として挙がっていて、計画の中で食い違っている。
- `exhaustive-deps` の修正は effect の再実行条件を変えるので、「挙動不変を既定」にも合わない。

## 5. T2 の候補 3 (記録 -> qax -> 再生) は B3 と順序がぶつかる (T2, B3, §6 の判断 3)

- 順序では T2 が B3 より前だが、候補 3 は B3 が見つけるはずの記録のずれで落ちる可能性がある。
- 落ちたときの扱いを決めておく。§6 の判断 3 と同じ「一覧を報告してから修正の PR」にするか、
  候補 3 だけ B3 の型付けの後に回すか。
- T2 の「層をまたぐ契約」も A4 の結果 (dialect の一覧の出どころ) を参照しているので、T2 は A2 直後の
  1 枠には収まらない。

---

## コードと一致していた点 (参考)

- **H1**: `worker/server/WorkerService.ts` が `GfxManager` を値として import し (8 行目)、`initCueMol`
  の中で無条件に生成している (308 行目)。
- **H2**: `import.meta.glob` は `worker/server/services/index.ts` の 2 か所だけ。dialect
  (`plugins/*/worker/dialect.service.ts` の `registerDialect`) と `registerPluginOps`
  (`plugins/mdtools/worker/mdtools.service.ts`) は `*.service.ts` の評価の副作用で登録されている。
- **H3**: `plugins/console/renderer/runSubmission.ts` と `sceneRequest.ts` の import は計画の記述どおり。
- **H4**: `tritium/cli/src/tritium_cli.ts` の `post` は run / complete / info / lock の 4 種類。
- **描画系への参照**: `services/`・`catalog/`・`actions/`・plugin の worker で grep に当たるのは
  コメントだけ (`createNewSceneAndView.ts`、`exportImage.ts`、`createSceneView.ts`、`colorTargets.ts`)。
- **P2**: `recordOp` (`actions/serviceOps.ts:66`) と `runOp` の signature は計画の記述どおり。
