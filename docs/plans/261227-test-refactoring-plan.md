# テストの refactoring 計画 (層ごとの持ち分の整理と、密度の偏りの解消)

作成日: 2026-12-27 / 更新: 2026-12-27 (review
[1](../reviews/261227-test-refactoring-plan-review.md)、
[2](../reviews/261227-test-refactoring-plan-review-2.md) を反映)

libcuemol2 の C++ gtest、Python (pytest)、node addon の Jest、tritium/react-gui の Vitest と
結合テストを通して読んだ調査の結果から作った計画。調査ではコードを変更しておらず、テストも
実行していない。**件数はテスト名と本文の読み取りによる見積もり (ファイルあたり ±20% 程度) で、
カバレッジの計測値ではない。** 着手時に各ファイルを読み直して確定する。

---

## 1. 現状

| 層 | 場所 | 件数 | 調査の判定 |
|---|---|---|---|
| C++ gtest | `src/tests/` | 約 1,845 | 約 870 件が削減・統合の候補。古い「1 メソッド 1 テスト」型のファイルに集中 |
| node addon Jest | `tritium/core/src/tests/` | 556 | 約 470 件が C++ の挙動を binding 越しに再検査 |
| Python | `tests/` | 128 | 選択式の文法 12 ファイル (約 2,100 行) が過剰な列挙。binding 固有の分は妥当 |
| worker services (mock 上の Vitest) | `tritium/react-gui/src/renderer/worker/server/services/` | 約 1,170 | 約 7 割は TS 側のロジックで妥当。約 280 件が forwarding や guard の繰り返し |
| main / shared / preload / worker のその他 | `tritium/react-gui/src/` | 約 640 | 90〜100 件が候補。少数のファイルに集中 |
| 結合テスト (実エンジン) | `tritium/react-gui/src/renderer/worker/integration/` | 19 ケース | 狙いが適切。増やす側 |

問題は 3 種類ある。

1. **密なところ**: getter/setter、既定値、同じ経路の値違い、層をまたいだ同じ契約の再検査。
2. **疎なところ**: ファイル形式の round trip、undo 付きの編集、二次構造の割り当てなど、
   テスト方針で「書くもの」に当たるのにテストが無い契約。
3. **層の境界**: C++ が出す JSON を TS が手書きのサンプルで検査しており、生成側と読み取り側を
   突き合わせるテストが無い形式がある。

react-gui の UI 側 Vitest (`features`、`plugins`、`h3-kit`、`dialogs` など約 2,000 件) は
調査していない。本計画の対象外とする (§7)。

---

## 2. 方針

### 2.1 層ごとの持ち分

| 層 | 持つもの | 持たないもの |
|---|---|---|
| C++ gtest | エンジンの挙動すべて: 数値、文法、ファイル形式、undo の仕組み、JSON の生成側 | GL context が要る描画 |
| Jest / Python | binding の契約: 値の受け渡しの型ごとに 1 件、エラーの変換、callback、配列の zero-copy と寿命、その binding だけにあるコード | エンジンの挙動の再検査 |
| 結合テスト | service の引数と戻り値が実エンジンで通ること、txn の粒度、JSON の生成側と読み取り側の突き合わせ | エンジンの内部ロジックの値の検査 |
| mock 上の Vitest | TS が持つロジック: JSON の整形、状態遷移、undo txn のまとめ方、action log に残す操作名と引数 | 単純な forwarding、helper が持つ guard の繰り返し、型マップが保証する内容 |

### 2.2 進め方の規則

- **持ち主の層にテストを足してから、上の層の重複を消す。** 上の層にしか無い検査を先に
  消さない。上の層のテストを消す step ごとの前提は §5.2 に書く。
- **挙動は変えない。** テストだけを触る。調査で見つかった不具合の疑い (§6) は別の PR にする。
- **1 step = 1 PR。マージしてから次の PR を作る** (stacked PR にしない)。step は互いに独立に
  マージできる単位に切ってある。
- 削除する PR では、消すテストごとに「どのテストが同じ契約を持っているか」を PR の説明に書く。
  対応するテストを挙げられないものは消さない。
- 畳むときの手本は、規則 1 つにつき 1 行の表形式 (`src/tests/modules/molstr/test_sel_simplify.cpp`)
  と、契約ごとに理由を書いた形 (`src/tests/qsys/test_animmgr.cpp`、
  `src/tests/qlib/test_small_logic.cpp`、`src/tests/modules/rendering/test_render_settings.cpp`)。

### 2.3 見込み

| 層 | 現在 | 削減・統合 | 追加 | 後 |
|---|---|---|---|---|
| C++ gtest | 約 1,845 | 約 -870 | 約 +80 | 約 1,050 |
| Jest | 556 | 約 -460 | 約 +12 | 約 110 |
| Python | 128 | 約 -100 | 0 | 約 25 |
| worker services | 約 1,170 | 約 -280 | 約 +10 | 約 900 |
| main / shared / preload ほか | 約 640 | 約 -95 | 約 +2 | 約 550 |
| 結合テスト | 19 ケース | -3 | 約 +15 | 約 30 |

---

## 3. Phase 1: 価値の無いテストを消す (残り)

assert の無いテスト、失敗しえないテスト、収集されないファイル、ファイルごとの重複の削除は済んだ
(C++ 10 ファイルと `test_view.cpp` の 4 件、Jest 6 件、収集されない Python 2 ファイル、TS 3 ファイルと
`menuPipelineExhaustiveness` / `preload/electronApi` の畳み込み)。残りと、やらないと決めたものだけを書く。

**後の Phase に回したもの**:

- `src/tests/qsys/test_view.cpp` の `RotateViewChangesQuat` と `TranslateViewChangesCenter` は
  「何か変わった」ことしか見ていない。向きと量を固定する形への書き直しは、Phase 3 (§5.1) で
  このファイルを畳むときに行う。
- Python の assert の無いテスト (`tests/qsys_tests/test_new_renderer_command.py`、
  `tests/molstr_tests/test_sel_hier.py` の `test_equivalence`、`tests/molstr_tests/test_sel_around.py` の
  `test_cross_molecule_shorthand_equivalence`) は直さない。3 つとも Phase 4 (§5.2) で消すか 1 件に
  畳むファイルにある。

**触らないもの**:

- `src/tests/modules/importers/test_load_object_command_guess.cpp` の `"mmcif" || "mmcifmap"` は
  そのまま残す。上限に達して決着しないときは拡張子が合う最初の候補に fallback し、その順は
  `StreamManager::m_rdrinfotab` の key (`typeid(T).name()`) の辞書順で決まる。Itanium ABI
  (macOS / Linux) では `mmcifmap` が先、MSVC ABI (Windows の CI) では `mmcif` が先になるので、
  片方の値に絞ると Windows の gtest が落ちる。
- 置き場所が違うテスト (`xtal/test_atomposmap2.cpp`、`importers/test_scene_load_errors.cpp`、
  surface の 3 ファイルにある symm のテスト) は移さない。`test_scene_load_errors.cpp` は
  埋め込み分子つきの `1crn_movie_test.qsc` を読むので、分子 reader を持たない `test_qsys` には
  内容を変えずに移せない。symm のテストは surface のテストと同じファイルに同居していて、
  `test_symm` の target も無い。整理のためだけに fixture の書き換えや target の新設をする
  益は小さい。
- `src/main/quitState.test.ts` は消さない。window ごとの `confirmed` / `inFlight` が互いに
  漏れないことを見ているのはこのファイルだけで、`quitFunnel.test.ts` は window を 1 つしか
  使わない。
- `src/shared/menuPipelineExhaustiveness.test.ts` の、`MENU_ACTION_MAP` から導いた集合を snapshot と
  比べる 3 件は残す。どの channel を直接送るかという配送の経路の固定で、map を変えれば落ちる。
- `tritium/core/src/tests/qsys/NapiCallBackObj.test.ts` の「listener を外した後の gc で落ちない」は
  残す。assert は無いが、callback の寿命の扱いが壊れると process が落ちるので検知できる。
- `src/tests/modules/surface/test_dsurf_detail_calib.cpp` (全件 `DISABLED_` の計測用) はそのまま。
  tool として別の target に移す益は小さい。

---

## 4. Phase 2: C++ に持ち主のテストを足す

Phase 3 以降の削除の前提になる。領域ごとに 1 PR。件数は「新機能 1 つにつき数件」の基準に従う。

### 4.1 テストが無い契約 (優先度順)

番号は初版のまま (欠番は実装済み: PDB の write → read の round trip、1CRN の二次構造の割り当て、
`around` / `expand` / `byres` が選ぶ原子集合)。PDB の CRYST1 は symm の handler が書くので、
#10 の symm の項で扱う。

| # | 対象 | 足すテスト |
|---|---|---|
| 2 | 二次構造の割り当ての undo (`MolAnlManager::setProt2ndry` / `calcProt2ndry2`、`Prot2ndryEditInfo`) | undo / redo で前の割り当てに戻ること。#3 と同じ PR (molanl) で足す。1 件 |
| 3 | `MolAnlManager.cpp` の編集 | `changeChainName` / `shiftResIndex` / `renumResIndex` の undo と衝突時の例外。`makeBond` / `removeBond` が 1 undo step。`getNostdBondsJSON` の形。計 4 件 |
| 5 | 保存形式の round trip | 色文字列 (`toString` → `compile`)。`makeRelativePath` / `makeAbsolutePath` と `Scene::convSrcPaths` の表。`Base64Stream` / `XzStream` / `GzipStream` の codec。camera の表示フラグ。scene 全体の qsc round trip (いまは結合テストにしか無い)。計 8 件前後 |
| 6 | 読み込みが一度も走らない reader | MOL2。unit cell 付きの DCD。MTZ と構造因子 CIF から map (`MapFFT.cpp`。FFTW の有無による guard は着手時に確認)。XPLOR map。mmCIF の cell / 空間群、multi-model、原子なしの例外。mmcifmap (LFS でない小さな fixture)。計 10 件前後 |
| 7 | surface の平面カット (`CutByPlane2.cpp`) | 切った側の頂点だけが残ること。1 回のカットが 1 undo step。計 2 件 |
| 8 | 実 `Scene` 上の undo と event | `addObject` を txn で包んだときの commit / rollback / undo / redo (いまの `test_undomanager.cpp` は mock の `EditInfo` 単体の検査で、実 `Scene` での検査は Jest `SceneUndo.test.ts` にしか無い)。`addObject` / `destroyObject` とその undo が `SCE_OBJ_ADDED` / `SCE_OBJ_REMOVING` を出す。`ScrEventManager` の slot の filter と伝播の停止。計 4 件 |
| 9 | 複数 chunk のコンテナ (`ChunkFilterImpl2.hpp`、`LObjStream3.cpp`) | 区切りが読み取りブロックの境界をまたぐ 2 chunk。終端が無いときのエラー。計 2 件 |
| 10 | その他 | `DisplayList` の strip / fan / line strip と記録時の行列。`Matrix3D::diag` の既知の対称行列。trajectory のフレーム平均。`AtomIntrRenderer` の qsc round trip と `getValue`。contact map の同一分子の経路。symm の `genByExtent` と CRYST1 の round trip (`test_symm` は作らず、symm を link 済みの `test_xtal` に置く)。process の引数の分割 (下の注)。各 1〜2 件 |

POV-Ray の書き出しと `RendIntData.cpp` の幾何処理もテストが無いが、legacy component を
native plugin に出す計画 ([260908-tritium-plugin-system-plan.md](260908-tritium-plugin-system-plan.md))
と重なる。`RendIntData` (umbreon / STL と共用) の 3 件だけを先に足し、POV 固有の分は
その計画の進み方を見て決める。

process の引数の分割 (#10): 分割をする `PosixProcMgrImpl::parseCmdLine`
(`src/qlib/PosixProcImpl.hpp:139`) は公開 API でなく、`test_qlib` から直接は呼べない。Windows には
この関数が無く、文字列をそのまま `CreateProcess` に渡す。テストだけを触る規則 (§2.2) の下では、
`test_lprocmgr.cpp` と同じく `LProcMgr::queueTask` を通し、空白を含む引数と `\"` を含む引数が
1 つの引数として子 process に届くことを出力で確かめる (POSIX のみ、1 件)。入力の文字列は、
TS の `quoteProcArg` が出す形 (`"..."` で囲み、内側の `"` は `\"`) をそのまま使う (§5.4)。

topology の辞書 (`prot_top.xml`) をテスト環境で読むかどうかは判断が要る (§9)。

### 4.2 上の層から C++ に移すもの

| いまの置き場所 | 契約 | C++ 側の形 |
|---|---|---|
| Jest `qlib/Matrix.test.ts:342`、`:420`、`:487-537` | 非可換な積、(1,1,1) 軸 60 度の回転、`diag3` | `test_matrix4d.cpp` の単位行列だけのテストと置き換える |
| Jest `gfx/GradientColor.test.ts:139-212` | 2 色の間の補間 | gfx に 2 件 |
| Jest `gfx/compile-color.test.ts` | `compileColor` の結果の値、modifier | 色文字列の表 (受理 / 拒否と値) 1 つ。Python `test_color_syntax.py` の表もここに集める |
| Jest `qlib/Vector.test.ts:183-211` | `LScrVector4D` の文字列 parse / format | qlib に 1 件 |
| Python `tests/molstr_tests/test_sel_*.py` | 選択式の文法 (token の規則、省略形、優先順位、`dumpNodes()` の正規化、拒否) | 表形式 1 つ、40〜60 行。名前リストの文法は `alt` / `name` / `chain` / `elem` / `resn` で 1 回だけ |
| Python `tests/qsys_tests/test_color_proof.py` | CMYK 色校正の device code と gamut | qsys に 1 件 |
| Python `tests/molvis_tests/test_atomintr_chain.py` | 数字名の chain を含む aid の解決 | molvis に 1 件 |
| Python `tests/importers_tests/test_mmcifmol_reader.py` | 実ファイルでの原子数と bond 数 | importers に 1 件 |
| Python / Jest | `ProcessManager::setLogPath` | qlib に 1 件 |
| Jest `qsys/RendGroupList.test.ts`、`NameEscape.test.ts` | `getSceneDataJSON` の group の扱いと escape | qsys に、`getSceneDataJSON` と `get*RendListJSON` の key と順序のテストを足す。Jest 側は文字列の受け渡しの検査として残す |

---

## 5. Phase 3 以降: 畳む、消す、境界をつなぐ

### 5.1 Phase 3: C++ の密なファイルを畳む

領域ごとに 1 PR。Phase 2 と独立に進められる (C++ 内で完結する重複のため)。

| 領域 | 主な対象 (現在 → 目安) |
|---|---|
| qlib | `test_ldom2stream.cpp` 39 → 10、`test_rangeset.cpp` 25 → 9、`test_ldom2node.cpp` 20 → 7、`test_binstream.cpp` 15 → 5、`test_lscrtime.cpp` 17 → 6、`test_limited_in_stream.cpp` 15 → 7。`test_vector4d.cpp` / `test_matrix4d.cpp` / `test_lquat.cpp` は §4.2 の非自明な入力のテスト約 5 件に置き換える |
| gfx | `test_solid_color.cpp` 27 → 6。`test_gpuprim.cpp` 49 → 22 は gfx の refactoring の R7 の後 (§8) |
| qsys | `test_scene.cpp` 52 → 23、`test_streammanager.cpp` 48 → 15、`test_view.cpp` 47 → 23、`test_qdfstream.cpp` 23 → 6、`test_object.cpp`、`test_renderer.cpp`、`test_scenexmlwriter.cpp`、event 構造体の 5 ファイル、`test_screventmanager.cpp` (定数 12 件を表 1 つに)。`test_guiview.cpp` 27 → 13 は gfx の refactoring の R5 と R7 の後 (§8) |
| molstr / molvis | `test_selcommand.cpp` 44 → 10、`test_molatom.cpp` 42 → 9、`test_molresidue.cpp` 36 → 8、`test_molchain.cpp` 20 → 7、`test_cpk2renderer.cpp` 6 → 1 |
| importers | sniff の 14 ファイルを reader × 入力の表 1 ファイル (30〜40 行) に。`test_sdfmolreader.cpp` 33 → 8 (SDF の write → read の round trip を足す)。上限の拡大は qsys の 13 件に任せ、importers 側は実 reader での 1 件と command が上限を渡す 1 件に |
| xtal / surface / rendering | 表示領域の検査を `test_mapsurf_viewregion.cpp` に寄せ、mesh 固有の分だけ残す (`test_mapmesh_full.cpp` は 1 件に)。map 種別の判定を 1 層に。`test_mapsurf_pin.cpp` を畳む場合も、suite 名 `MapSurfPin` と並列 / 直列の比較の代表ケースは残す (§9)。`test_dsurf_color.cpp` 18 → 12、`test_umbreon_export.cpp` 45 → 35 と scene 構築の共通化 |

script の ABI になっている定数 (`IOH_CAT_*`、`SEM_*`、category の文字列) は消さず、表 1 つに畳む。

### 5.2 Phase 4: Jest と Python を binding の契約に絞る

Jest と Python で 1 PR ずつ。前提は §4.2 の全部と、§4.1 の次の 2 つ。

- §4.1 #6 の mmcifmap の実読み込み: Python `test_cifmap_reader.py` を消す前提。
- §4.1 #8 の実 `Scene` 上の undo: Jest `SceneUndo.test.ts` を 1 件に絞る前提。

この 2 つが先に入らない場合は、該当の 2 ファイルだけ後の PR に回す。

- **Jest**: 値クラスの 10 ファイル (RangeSet、Vector、Matrix、Quat、RegExpr、TimeValue、camera、
  Color、GradientColor、ProcessManager、MsgLog) を約 40 件に。`color-syntax.test.ts`、
  `MultiGradient.test.ts` (1 件を残す)、`SceneUndo.test.ts` (1 件を残す)、`bytearray/basic.test.ts`
  28 → 8。`bytearray/typedarray*.test.ts`、`lifetime.test.ts`、`NapiCallBackObj.test.ts`、
  `addon-exports.test.ts`、過去の不具合の 3 ファイルは残す。
- **Jest に足す** (約 12 件): エラーメッセージの中身、未知のメソッドと property、
  読み取り専用 property への書き込み、不正な enum 文字列、null 引数と null の戻り値、
  配列と dict の受け渡し、整数引数への小数、`createObj` / `getService` の未知の名前、
  例外を投げる callback。
- **Python**: `test_sel_*.py` (12 ファイル)、`test_proc_mgr.py`、`test_bytearray.py`、
  `test_color_syntax.py`、`test_sdf_reader.py`、`test_opendx_reader.py`、`test_cifmap_reader.py`、
  `test_mmcifmol_reader.py`、`test_color_proof.py`、`test_atomintr_chain.py` を削除。
  ndarray の 4 ファイルを 33 → 12 件に。command の 3 ファイルを CmdMgr の受け渡し 1 件に。
  `test_umbreon_render.py` は残す。

### 5.3 Phase 5: 境界をつなぐ

- **生成側の C++ テスト**: hit test の JSON の key (gfx の refactoring の R7 が hit test と
  pick を非同期にするので、その後。§8)、`getFrameInfoJSON`、`getChainsJSON` /
  `getResidsJSON` / `getAtomsJSON`、`getStyleNamesJSON` / `getColorDefsJSON` / `getStrDataDefsJSON`、
  MTZ の `getColumnInfoJSON`、`getPropsJSON` の `enumdef` / `isdefault`。形式ごとに 1 件。
- **結合テスト**: `ops.itest.ts` で「成功したか」しか見ていない一覧系の op のうち、上の形式を
  読むものについて、実データで件数と key を 1 回ずつ確かめる。`opMatrix.ts` の `NOT_RUN` の
  うち fixture が無いだけのもの (`load_mtz`、`load_psf`、`load_amber`、`load_msms`、
  `load_trajectory`) に小さな fixture を足す。計 15 ケース前後。
- **数値の写し**: `shared/inDevModif.test.ts:22` を、`gfxManagerContract.test.ts` と同じく
  C++ の header (`InDevEvent.hpp`) を読んで比べる形にする。
- **二重実装**: `anim/timeRefGraph.ts` は C++ の `AnimMgr::resolveRelTime` と同じ解決を TS で
  持つ。結合テスト 1 ケースの中で、2 回の実行に分けて突き合わせる。
  - 正常な連鎖 (list の順が逆のもの、重複した名前を含む): 解決した時刻が一致する。
  - 循環を含む入力: C++ は例外、TS は `ok: false` になる。
  - 1 つの入力に混ぜない理由: C++ は循環や未解決の参照が 1 つでもあると、全要素の時刻を
    解決前に戻してから例外を出す (`src/qsys/anim/AnimMgr.cpp:784-795`) ので、連鎖の側の時刻を
    取り出せない。
  - `timeRefGraph.test.ts` (20 件) から減らすのは、C++ と重なる正常な解決と、重複した名前を
    先頭に束縛する規則の 2〜3 件まで (`:35`、`:44`、`:90`)。要素ごとの失敗の分類
    (`missing` / `cycle` / `upstream`)、エラーの文言、`duplicateNames`、`checkTimeRef` /
    `checkName` / `describeResolveFailure` は TS だけが持つ仕様なので残す。
  - C++ が解決した時刻を service から読めるかは着手時に確かめる。読む経路が無く、新しい
    service を足さないと比べられない場合は、この項目は見送る。
- 結合テストから `engine.itest.ts:112` と `:315` の 2 ケースを減らす (同じファイルの `:258`、
  `:266-275` が通る)。

### 5.4 Phase 6: mock 上の Vitest を畳む

- helper の guard の繰り返しを消す: `molops/` の `changeChainName`、`changeResidueIndex`、
  `deleteMolAtoms` の 3 つは「選択失敗・manager 無し・分子無し・rollback」を `resolveMolTool`
  (`molops/molAnlTool.ts`) と `withUndoTxn` のテストに任せる。`resolveMolTool` を使うのは
  この 3 つだけである。
- `reassignProt2ndry` と `mergeMol` は `resolveMolTool` を使わず、自前の guard と rollback を
  持つ (`reassignProt2ndry` は `'assign'` のときだけ選択式を compile する。`mergeMol` は 2 分子の
  解決と同一分子の拒否、move で `copyAtoms` の後に `deleteAtoms` が失敗したら全体を rollback
  する分岐)。これらの guard と、`mergeMol` の move の途中失敗の rollback のテストは残す。
  `superposeMol` も同じ扱い。
- その代わりに、各 service が持つ wire 契約である `recordOp(...)` の操作名と引数を 1 件ずつ
  足す (約 10 件)。
- undo の assert: label は利用者に見える契約なので service ごとに 1 回残し、commit / rollback の
  繰り返しを消す。
- 同じ経路の値違いを畳む: `scene/proposeNewTabNames` と `proposeUniqName` 20 → 10、
  `scene/sceneBgColorService` 14 → 7、`rectSelect` と `lassoSelect` の共通部分、
  `select/getMolStructure` 17 → 10。
- `renderjob/backends/procArgs.test.ts` (4 件): C++ の splitter を正規表現で書き直した写しを
  消し、`quoteProcArg` の出力の文字列そのもの (空白を含む値は `"..."`、内側の `"` は `\"`) を
  固定する 1 件にする。同じ文字列を §4.1 #10 の C++ テストの入力に使い、生成側と解釈側が
  同じ形式を見ている状態にする。§4.1 #10 が入ってから。
- main / shared: `artifactNaming`、`fileDialogs`、`windowActions`、`renderHistory`、
  `inferContentFirst`、`fileExt`、`collapseSeparators`、`recentFilesLogic`、`menuStateApply`。

### 5.5 Phase 7: 再発を防ぐ

- `CLAUDE.md` の「テスト方針」に §2.1 の持ち分の表を足す。「エンジンの挙動は C++ に書き、
  binding と TS からは再検査しない」「C++ が出す JSON を読む service を足したら、生成側の
  C++ テストと結合テストの突き合わせを 1 件ずつ足す」を明記する。
- `task test_tritium_integration` を Windows の CI でも走らせるかを検討する
  (いまは macOS と Linux のみ)。

---

## 6. テストと別に扱うもの (不具合の疑い)

調査中に該当コードを読んで見つけたもの。実行しての確認はしていない。テストの refactoring とは
別の PR で、再現するテストを先に書いてから直す。

- `src/qsys/QdfStream.cpp:434-456`: `skipAllRecordsImpl` が列の定義を名前と型だけ読む。
  writer (`startData`) と `readRecordDef` は固定長文字列の列に長さの field を 1 つ余分に持つので、
  固定長文字列を含む block を skip すると stream の位置がずれるはず。
- `src/modules/molstr/PDBFileReader.cpp:823-869` (`readLink`): 行が 57 桁目に届かない LINK
  record は bond にならない。`readChar` は行末を越えると最後の文字を返すので、挿入コードに
  残基番号の末尾の数字が入り、原子が見つからない。行末の空白を落とした file で起きる。
  `readSSBond` は同じ箇所を `isAvailChar` で守っている。PDB の round trip のテストを書いていて
  見つけた (実行して確認済み。テストの fixture は 78 桁の行にしてある)。
- `src/gfx/Hittest.cpp:53-65`: `createNearest` の `mini` と `rend_id` が、`z < 1e10` の要素が
  無いと未初期化のまま使われる。
- `src/modules/importers/MmcifMolReader.cpp:115-117`: constructor と同じ既定値の代入が
  100 万原子超の分岐の中で繰り返されているという指摘 (未確認)。

---

## 7. 対象外

- react-gui の UI 側 Vitest (`features`、`plugins`、`h3-kit`、`dialogs`、`shell`、`state` など
  約 2,000 件)。`worker/` の外の 31 ファイルに `invokeService` の呼び出し引数を確かめる
  assert が 118 か所あることだけ分かっている。別の調査と計画にする。
- 描画経路の自動検査。実描画の picture check (`task gfx_shots_tritium`、`task gfx_shots_uxp`)
  は手動の開発用ツールで、CI に載せるかどうかは
  [261227-webgpu-ready-gfx-refactoring-plan.md](261227-webgpu-ready-gfx-refactoring-plan.md) の側で扱う。
- ビルドされていないコードの削除 (`src/modules/lwview`、`xtal/GLSLMapVolRenderer.cpp`、
  `xtal/MTZFileIO.cpp`、surface の約 3.3k 行、`qsys/EditInfo.cpp`、`qsys/TestRenderer.cpp`、
  `molstr/CnsParFile.cpp`)。テストではなくソースの整理なので別に扱う。
- `src/sysdep` と GLSL renderer の unit test (GL context が要る)。
- 外部由来のコード (`molanl` の `mmdb` / `ssmlib` / `minpack` / `usalign`、surface の `BALL` /
  `edtsurf`)。end-to-end のテストで足りている。

---

## 8. gfx の refactoring との調整

gfx の refactoring ([261227-webgpu-ready-gfx-refactoring-plan.md](261227-webgpu-ready-gfx-refactoring-plan.md))
が並行して進んでいる。

- **branch**: PR #897 (R3 の後半) が develop に merge された後の develop から切る。
- **場所と呼び出し方を変えないもの** (次の R4 がそのまま使う graphics の検査)。本計画は
  これらを移動、改名、統合、削除しない。変える必要が出たら、先に gfx 側に知らせる。
  - `src/tests/qsys/test_frame_pipeline_trace.cpp`、`src/tests/gfx/test_uniformblock.cpp`
  - `tritium/react-gui/e2e/gfxShots.mjs`、`gfxCases.mjs`
  - `build_scripts/gfx_shots_uxp.py`、`build_scripts/check_shader_wgsl.py`
  - task の `run_gtest` (`FILTER=` の指定)、`gfx_shots_tritium`、`gfx_shots_uxp`、`check_shader_wgsl`
- 上の 2 つの gtest は調査でも「そのままでよい」判定で、削減の対象に入っていない。
  `FILTER=` は suite 名で指定するので、この 2 ファイルの suite 名とテスト名も変えない。
- **gfx 側に任せる Vitest**: `worker/server/gfxManagerContract.test.ts` (gfx の計画が全段で
  bridge の pin として使う) と `worker/server/gfxManagerDrawState.test.ts` (R4 が置き換える) は
  本計画では触らない。調査で挙げた `gfxManagerDrawState.test.ts` の 11 → 5 は取り下げる。
- **gfx の計画の該当段が済んでから着手するもの**。gfx の計画は R4 で終わらず R8 まで続く
  ので、R4 の区切りではなく、それぞれが当たる段の完了を待つ。
  - `src/tests/qsys/test_guiview.cpp` (§5.1): R5 (`GUIView`) と R7 (`View::hitTest`) の後。
  - `src/tests/gfx/test_gpuprim.cpp` (§5.1): R7 (`GpuPrim` の invalidate) の後。
  - hit test の JSON の生成側のテスト (§5.3): R7 (hit test と pick service の非同期化) の後。
  - `src/tests/modules/molstr/test_coordtexsupport.cpp` は調査で「そのままでよい」判定で、本計画は
    触らない (R8 が `CoordTexSupport` を扱う)。
- `src/tests/gfx/test_solid_color.cpp` は色の値型のテストで、gfx の計画の対象に当たらないと
  見ているが、着手時に gfx 側の branch と突き合わせる。

---

## 9. 着手前に決めること

- **refactor 用の pin をどこまで畳むか**:
  - `src/tests/modules/xtal/test_mapsurf_pin.cpp` (11 件) は一時的な pin だけではない。
    `src/tests/CMakeLists.txt` の `test_xtal_mc_serial` が `test_xtal --gtest_filter=MapSurfPin.*` を
    `CUEMOL_TBB_THREADS=1` で別に走らせ、TBB の並列の経路と直列の経路で頂点の出力順が
    一致し続けることを CI で常に確かめている。畳む場合も suite 名 `MapSurfPin` と、並列 / 直列の
    比較になる代表ケースは残す。削れるのは golden が他のケースと同じもの (`FullRegion`、
    `FullRegionStep2`) 程度。
  - `src/tests/gfx/test_gpuprim.cpp:380-586` (buffer 確保の refactor 用) は §8 のとおり R7 の後。
- **テスト環境で topology の辞書を読むか**: いまは sysconfig が `prot_top.xml` を読まず、3 件を
  除く全テストが辞書なしで走る。アプリと同じ条件にすると fixture の手作業の link が不要に
  なるが、既存のテストの前提が変わる。
- **`test_umbreon` をローカルの既定ビルドで走らせるか**: `ENABLE_UMBREON` が既定 OFF のため
  45 件がローカルで走らない (CI では ON)。
- **Python の LFS の fixture**: CI は `lfs: false` で、該当の 2 件は skip される。§5.2 で
  2 件とも消す前提だが、LFS のデータ自体を残すかは別に決める。
- **Phase の順序**: Phase 1 と Phase 3 は他に依存しない (Phase 3 のうち gfx の計画の段を待つ
  ものは §8)。Phase 4 は §4.2 と §4.1 #6、#8、Phase 6 の一部は §4.1 #10 と Phase 5 に依存する。Phase 2 を先に進めるか、Phase 1 / 3 で件数を先に減らすかは
  どちらでもよい。
