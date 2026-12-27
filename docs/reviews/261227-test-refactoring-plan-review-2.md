# Plan Review: `261227-test-refactoring-plan.md` (updated)

対象: [261227-test-refactoring-plan.md](../plans/261227-test-refactoring-plan.md)
前回レビュー: [261227-test-refactoring-plan-review.md](261227-test-refactoring-plan-review.md)
日付: 2026-12-27

前回の 4 点 (`"mmcif" || "mmcifmap"` の ABI 順による維持、移動の取りやめと `symm` の `test_xtal` 配置、
`withUndoTxn.commit.test.ts` の正常系 1 件の統合と Phase 4 の前提追加、gfx R5〜R8 および `MapSurfPin` との調整)
はすべて適切に反映されている。

残りの項目についても実装コードと突き合わせたところ、§2.2 の規則 (テストだけを触る / 対応するテストが無い契約を消さない)
や C++ 側の実装と食い違って着手時に詰まる箇所が追加で 3 点見つかった。

---

## 1. Phase 2 / Phase 6: `parseCmdLine` は非公開・POSIX 専用のため直接単体テストできない (§4.1 #10, §5.4)

- **問題**:
  - `PosixProcMgrImpl::parseCmdLine` (`src/qlib/PosixProcImpl.hpp:138-173`) は `qlib` の公開 API ではなく、
    `src/qlib/LProcMgr.cpp:21-39` 内のローカルクラス `ProcInThread` と `<spawn.h>` に依存しているため、
    `test_qlib` から直接 `#include` して呼ぶことができない。また Windows (`src/qlib/WinProcImpl.hpp:78`) には
    `parseCmdLine` 自体が無く、`CreateProcess` に文字列をそのまま渡している。
  - §2.2「挙動は変えない。テストだけを触る」を守る場合、§4.1 #10 は `parseCmdLine` の直接呼び出しではなく、
    `src/tests/qlib/test_lprocmgr.cpp` と同様に `LProcMgr::queueTask` を通した end-to-end で検査する形になる。
  - あわせて §5.4 で `tritium/react-gui/src/renderer/worker/server/services/renderjob/backends/procArgs.test.ts` から
    C++ splitter の写しを消して 1 件に絞る際、TS の `procArgs.ts` (`quoteProcArg`) が出すエスケープ形式
    (空白と内部 `"` の `\"` エスケープ) と C++ 側テストの入力形式が揃っていないと、生成側と解釈側の契約が切れる。
- **提案**:
  - §4.1 #10 は `LProcMgr::queueTask` 経由で空白および `\"` を含む引用符つき引数を検査する形にする
    (または結合テストで `quoteProcArg` の出力を実 `ProcessManager` に渡す)。
  - §5.4 の `procArgs.test.ts` に残す 1 件は、その C++ 側が受ける形式 (`"..."` と内部 `\"` エスケープ) を固定する。

---

## 2. Phase 5: `AnimMgr::resolveRelTime` は循環を含むと全要素を巻き戻すため 1 入力では比較できず、TS 側の 6 件削減も過大 (§5.3)

- **問題 1 (「連鎖と循環を含む 1 つの入力」では連鎖側の時刻を比較できない)**:
  - C++ の `AnimMgr::resolveRelTime` (`src/qsys/anim/AnimMgr.cpp:784-795`) は、要素中に 1 つでも循環参照や未解決参照が
    あると `catch` 節で **全要素の `absStart` / `absEnd` と `isTimeResolved` を解決前の値に巻き戻してから例外を再送出**する。
  - そのため 1 つの入力に連鎖と循環を混ぜると、C++ 側からは解決済み時刻を取り出せない。
- **問題 2 (TS 側で「C++ と同じ仕様」として削れる件数は 6 件もない)**:
  - `tritium/react-gui/src/renderer/worker/server/services/anim/timeRefGraph.test.ts:33-99` のうち `buildTimeRefGraph` の
    テストは計 7 件しかなく、そのうち 4 件は C++ には無い **TS 固有のノード単位の失敗分類 (`missing` / `cycle` / `upstream`)・
    UI 表示用のエラー文言・`duplicateNames`** を検査している (残りの 13 件もすべて TS 固有の事前検証関数
    `checkTimeRef` / `checkName` / `describeResolveFailure`)。
  - 約 6 件削ると TS 固有のタイムライン診断仕様のテストが消える。
- **提案**:
  - 結合テスト 1 ケースの中で、「正常な連鎖 (逆順・重複名を含む) の解決時刻の一致」と「循環を含む入力での C++ 例外 /
    TS `ok: false` の一致」の 2 実行に分けて突き合わせる。
  - `timeRefGraph.test.ts` から削るのは C++ と重複する正常解決・重複名先頭束縛の 2〜3 件にとどめ、ノード単位の失敗分類と
    エラー文言のテストは残す。

---

## 3. Phase 6: `molops/` の `reassignProt2ndry` と `mergeMol` は `resolveMolTool` を使っていない (§5.4)

- **問題**:
  - §5.4 では `changeChainName`、`changeResidueIndex`、`deleteMolAtoms`、`reassignProt2ndry`、`mergeMol` の 5 つについて
    「選択失敗・manager 無し・分子無し・rollback」を `resolveMolTool` と `withUndoTxn` のテストに任せるとしている。
  - しかし `tritium/react-gui/src/renderer/worker/server/services/molops/molAnlTool.ts:11-15` の `@remarks` に明記されて
    いるとおり、`resolveMolTool` を使っているのは前半 3 つの単一分子 service のみである。
  - `reassignProt2ndry.ts:50-96` (`'assign'` モード時のみ選択式を compile) と `mergeMol.ts:42-93` (`fromMol` / `toMol` の
    2 分子解決・同一分子拒否、および move 時に `copyAtoms` 成功後 `deleteAtoms` が `false` を返したら `throw` して
    `copyAtoms` ごと rollback させる独自分岐) は自前で guard・rollback 分岐を持っているため、§2.2 の規則の下では
    `resolveMolTool` / `withUndoTxn` を根拠にこれらを消せない。
- **提案**:
  - `resolveMolTool` への委譲で guard を消す対象は `changeChainName`・`changeResidueIndex`・`deleteMolAtoms` の 3 つとし、
    `reassignProt2ndry` と `mergeMol` の独自 guard および `mergeMol` の move 部分失敗時の rollback テストは残す。
