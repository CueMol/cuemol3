# Plan Review: `261227-test-refactoring-plan.md`

対象: [261227-test-refactoring-plan.md](../plans/261227-test-refactoring-plan.md)
日付: 2026-12-27

層ごとの持ち分の整理 (§2.1)、「持ち主の層にテストを足してから上の層の重複を消す / 1 step = 1 PR」(§2.2)、
不具合の疑いの分離 (§6) と対象外の切り分け (§7) は妥当で、全体の構成を変える必要はない。

以下は現行コード・CMake・CI 設定・並行計画と突き合わせて、計画のままだと **CI 失敗・ビルド不可・契約の空白・並行作業との衝突** が起きる点のみをまとめたもの。

---

## 1. Phase 1: `"mmcif" || "mmcifmap"` を 1 値に絞ると Windows CI が落ちる (§3.1)

- **問題**: `src/tests/modules/importers/test_load_object_command_guess.cpp:228` および `:296` の
  `got == "mmcif" || got == "mmcifmap"` を「上限が効いたときの値 1 つに絞る」としているが、この `||` は
  壊れても落ちない assert ではなく、**C++ ABI による候補順のプラットフォーム差**を吸収するためのものである
  (上限が効かないケースや content-first で空文字になるケースは同ファイルの `:240`、`:252`、`:276`、`:288` が単一値で検査している)。
  - ext-first で sniff が上限に達して決着しなかった場合、`LoadObjectCommand::guessFileFormat` は拡張子が一致した最初の候補に fallback する。
  - 候補順は `StreamManager::m_rdrinfotab` (`src/qsys/StreamManager.hpp:55, 85, 134`) のイテレーション順、すなわち
    `typeid(T).name()` をキーとする `std::map` の辞書順で決まる。
  - Itanium ABI (macOS / Linux) では `"N4xtal14MmcifMapReaderE" < "N9importers14MmcifMolReaderE"` で `"mmcifmap"` が先になるが、
    MSVC ABI (Windows CI の `clang-cl`、`.github/workflows/build2.yml:565` で `ctest` 実行) では
    `"class importers::MmcifMolReader" < "class xtal::MmcifMapReader"` で `"mmcif"` が先になる。
  - macOS で通る片方の値に絞ると Windows CI の `Run gtest (Windows)` が失敗する。
- **提案**: この 2 か所の assert は `"mmcif" || "mmcifmap"` のまま残す (単一値で検査したい場合は、実登録の CIF reader ではなく ABI 名の順序が両 ABI で一致するテスト専用の dummy reader 2 つを使う)。

---

## 2. Phase 1: 「内容は変えない」ままでは移動できない C++ テストが 2 件ある (§3.1)

- **問題 1 (`importers/test_scene_load_errors.cpp` → `qsys`)**:
  - `src/tests/modules/importers/test_scene_load_errors.cpp:43-75` は `1crn_movie_test.qsc` (埋め込み分子を含む) を読み込み、
    正常系として `full.nErrors == 0 && full.nObjects == 1` も検証している。
  - `test_qsys` (`src/tests/CMakeLists.txt:135-143`、`src/tests/qsys/test_main.cpp:18-37`) は `qsys / gfx / qlib` しかリンク・初期化しておらず
    (`CUEMOL2_TEST_DATA_DIR` も未定義)、`MolCoord` や分子 reader が未登録なため、内容を変えずに移すと正常系側のロードが失敗する。
- **問題 2 (`surface` の 3 ファイルにある `symm` のテスト)**:
  - 現在 `src/tests/CMakeLists.txt` には `test_symm` 実行ターゲットが存在しない。
  - さらに 3 ファイルのうち `src/tests/modules/surface/test_elepot_symop_fixes.cpp` と
    `src/tests/modules/surface/test_reader_validation.cpp` は、`surface` のテストと `symm` のテスト (`SymOpDBFixes`、`PDBCryst1HandlerValidation`) が 1 ファイルに同居している。
- **提案**:
  - `test_scene_load_errors.cpp` を `test_qsys` に移す場合は、fixture を `1crn_movie_test.qsc` ではなく `qsys` 単独で読める object / dummy reader の `.qsc` に書き換える。
  - `symm` のテストは、上記 2 ファイルから `symm` 分を分割した上で `src/tests/CMakeLists.txt` に `test_symm` ターゲット (+ `test_main.cpp`) を新設するか、`symm` をリンク済みの `test_xtal` に集約するかを §4.1 #10 の `symm` 追加分と合わせて明記する。

---

## 3. §2.2「対応するテストを先に足してから消す」に対する依存漏れ (§3.4, §5.2, §9)

- **問題 1 (`withUndoTxn.commit.test.ts` の単純削除、§3.4)**:
  - 残す側の `tritium/react-gui/src/renderer/worker/server/services/withUndoTxn.test.ts:57-68` は `undoTxnResult` の commit / rollback と、
    `withUndoTxn` の **throw (rollback) 時**しか検査しておらず、`withUndoTxn` の正常系 (`commitUndoTxn` 呼び出しと戻り値の透過) は
    `withUndoTxn.commit.test.ts:17-22` にしか無い。
  - Phase 6 (§5.4) で各 service テストから commit / rollback の繰り返しを消して `withUndoTxn` のテストに任せる計画なので、このままファイルを消すと `withUndoTxn` 正常系の単体テストが抜ける。
- **問題 2 (Phase 4 の前提が「§4.2 のみ」になっている点、§5.2・§9)**:
  - Phase 4 (§5.2) で削除する Python の `tests/xtal_tests/test_cifmap_reader.py` (`mmcifmap` の実読み込み) に対応する C++ テストは、§4.2 ではなく **§4.1 #6** にある。
  - 同じく Phase 4 で 1 件に絞る Jest の `tritium/core/src/tests/qsys/SceneUndo.test.ts:19-61` が検査している実 `Scene::addObject` 上の txn commit / rollback / undo / redo も、C++ 側の `src/tests/qsys/test_undomanager.cpp` は mock `EditInfo` 単体の検査のみで、実 `Scene` に対する undo は **§4.1 #8** で追加される計画になっている。
- **提案**:
  - §3.4 で `withUndoTxn.commit.test.ts` を消す際、正常系 1 件を `withUndoTxn.test.ts` に統合する。
  - §5.2 / §9 の Phase 4 の前提に §4.1 #6・#8 を含める (または該当 2 ファイルの削除・縮小だけそれらの merge 後に回す)。

---

## 4. 並行する gfx refactoring との衝突範囲と `MapSurfPin` の扱い (§8, §9)

- **問題 1 (gfx 計画との境界、§8)**:
  - `worker/server/gfx*` の Vitest 2 本のうち、`tritium/react-gui/src/renderer/worker/server/gfxManagerContract.test.ts` は
    [261227-webgpu-ready-gfx-refactoring-plan.md](../plans/261227-webgpu-ready-gfx-refactoring-plan.md) (§1.1) が全段で bridge の pin として使う検査であり、
    `gfxManagerDrawState.test.ts` は R4 自身が置き換える対象 (同計画 §5) である。
  - また gfx 計画は R4 で終わらず、R5 (`GUIView`)・R6 (`ShaderObject`)・R7 (`View::hitTest` / pick service の非同期化、`GpuPrim` の invalidate)・R8 (`CoordTexSupport`) まで続くため、「R4 の区切り」の直後に `test_gpuprim.cpp`・`test_guiview.cpp` (§5.1) や hit test まわり (§5.3) を触ると R5〜R8 と衝突する。
- **問題 2 (`test_mapsurf_pin.cpp` の役割、§9)**:
  - `src/tests/CMakeLists.txt:322-329` で `test_xtal_mc_serial` が `test_xtal --gtest_filter=MapSurfPin.*` を `CUEMOL_TBB_THREADS=1` 付きで別プロセス実行しており、一時的な refactor 用 pin だけでなく「TBB 並列経路と直列経路の頂点出力順が一致し続けること」を常時 CI で保証するテストになっている。
- **提案**:
  - §8 の「本計画が触らないもの」に `gfxManagerContract.test.ts` と `gfxManagerDrawState.test.ts` (R4 側に任せる) を追加し、`test_gpuprim.cpp`・`test_guiview.cpp`・hit test 系の着手条件を R4 ではなく該当段 (R5〜R8) の完了後に合わせる。
  - §9 の `test_mapsurf_pin.cpp` は件数を半分程度に畳む場合でも、`MapSurfPin` の suite 名 (`--gtest_filter=MapSurfPin.*`) と並列 / 直列比較の代表ケースは残す前提を明記する。
