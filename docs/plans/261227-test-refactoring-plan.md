# テストの refactoring 計画 (残り)

作成日: 2026-12-27 / 更新: 2026-12-27

libcuemol2 の C++ gtest、Python、node addon の Jest、tritium/react-gui の Vitest と結合テストに
ついて、層ごとの持ち分を決め、重複を畳み、テストの無い契約を足す作業。持ち分の規則は
`CLAUDE.md` の「テスト方針」に書いた (本書の主な部分は済んだので、ここには残りだけを置く)。
経緯は [review 1](../reviews/261227-test-refactoring-plan-review.md)、
[review 2](../reviews/261227-test-refactoring-plan-review-2.md) と git の履歴にある。

進め方の規則は変わらない:

- 持ち主の層にテストを足してから、上の層の重複を消す。同じ契約を持つテストを名指しできない
  削除はしない。
- テストを書いていて不具合を見つけたら、誤った挙動を固定しない。小さく直せるものは再現する
  テストと一緒に直し、そうでないものは §5 に書く。
- gfx の refactoring ([261227-webgpu-ready-gfx-refactoring-plan.md](261227-webgpu-ready-gfx-refactoring-plan.md))
  が使う検査は、場所と呼び出し方を変えない (§4)。

---

## 1. C++ に足す契約 (テストが無い)

| 対象 | 足すテスト |
|---|---|
| 構造因子から map を作る経路 (`xtal/MapFFT.cpp`、`MTZ2MapReader.cpp`、`MmcifMapReader.cpp`、`CifParser.cpp`) | 数個の P1 の反射を持つ小さな MTZ (メモリ上) から、解析的に分かる余弦波の map。P1 でない空間群で対称性が map に出ること。`guessFFTColumns` / `getColumnInfoJSON` の列の選択。構造因子 CIF から同じ map (LFS でない小さな fixture)。FFTW の有無による guard は着手時に確認 |
| 複数 chunk のコンテナ (`qlib/ChunkFilterImpl2.hpp`、`LObjStream3.cpp`) | 区切りが読み取りブロックの境界をまたぐ 2 chunk。終端が無いときのエラー |
| disulfide と末端の patch (`molstr/ResiPatch.cpp`) | 辞書の patch が掛かること。1 件 |
| `DisplayList` の primitive の組み立て (`gfx/DisplayList.cpp`) | strip / fan / line strip の三角形と線分の数と向き。記録時の行列の適用 |
| trajectory のフレーム平均 (`mdtools/Trajectory.cpp` の `fillCrdArray`) | 平均の窓が両端で切り詰められること |
| `AtomIntrRenderer` (`molvis/AtomIntrRenderer.cpp`) | 距離・角度・二面角の qsc round trip と `getValue` |
| contact map の同一分子の経路 (`molanl/ContactMap.cpp` の `doit`) | 2 つの選択、`hbond` で炭素の対が落ちること、`nMax` |
| symm (`SymOpDB::findMatesJSON`、`SymmRenderer::genByExtent`、CRYST1 の読み書き) | 小さな cell での操作の集合、CRYST1 の round trip。`test_symm` は作らず `test_xtal` に置く |
| exporter 共通の幾何 (`rendering/RendIntData.cpp`) | 球の分割が閉じた mesh になること、slab をまたぐ三角形の clip、立方体の稜線の数 |
| POV-Ray の書き出し (`rendering/PovDisplayContext.cpp` ほか) | legacy component を plugin に出す計画 ([260908-tritium-plugin-system-plan.md](260908-tritium-plugin-system-plan.md)) の進み方を見て決める |
| STL の書き出し (`rendering/StlDisplayContext.cpp`) | header、面の数、単位法線 |

**Jest に残したエンジンの規則** (C++ に同じ検査が無いので、畳んで Jest に残してある。C++ に
足せば Jest から約 60 件を消せる。各テストに「C++ に無い」旨のコメントがある):
`RangeSet` (2 要素をまたぐ append、空の `negate`)、`LScrVector4D` (`isZero` の許容誤差、
`scale` / `divide`、w を含む `sqlen` / `dot`)、`LScrMatrix4D` (`setRow` / `setCol` / `setTranslate`、
`toString`、`addAt`)、`LScrQuat` (積の順序、`equals`、`normalizeSelf`)、`RegExpr` (範囲外の
substring)、`LScrTime` (不正な文字列、ミリ秒未満の精度)、`MsgLog` (redirect の切り替え)、
camera の enum の文字列 ID、`MultiGradient` の JSON の `r` / `g` / `b`、`Color` の setter の
mask、`GradientColor` の切り捨て、色の modifier (`mod_h` / `mod_s` / `mod_b`、named でない色への
modifier、`$molcol`)、`ByteArray` の型ごとの要素の読み書き。

---

## 2. 境界をつなぐ (C++ が出す JSON と、それを読む TS)

worker の service のテストはエンジンを読み込まず、C++ が出す JSON を手書きの例で検査している。
生成側の C++ テストも、実エンジンでの突き合わせも無い形式が残っている。consumer は不正な入力を
空の list として扱うものが多く、key がずれても全テストが通る。

- **生成側の C++ テスト** (形式ごとに 1 件): `MorphMol::getFrameInfoJSON`、`getChainsJSON` /
  `getResidsJSON` / `getAtomsJSON`、`StyleMgr::getStyleNamesJSON` / `getColorDefsJSON` /
  `getStrDataDefsJSON`、MTZ の `getColumnInfoJSON`、`getPropsJSON` の `enumdef` / `isdefault`、
  `Scene::getSceneDataJSON` と `Object::get*RendListJSON` の key と順序 (いまは Jest の
  `NameEscape.test.ts` / `RendGroupList.test.ts` が一部を見ている)。hit test の JSON は、
  gfx の計画の R7 (hit test と pick の非同期化) の後。
- **結合テスト** (`tritium/react-gui/src/renderer/worker/integration/`): `ops.itest.ts` が「成功
  したか」しか見ていない一覧系の op のうち、上の形式を読むものについて、実データで件数と key を
  1 回ずつ確かめる。`opMatrix.ts` の `NOT_RUN` のうち fixture が無いだけのもの (`load_mtz`、
  `load_psf`、`load_amber`、`load_msms`、`load_trajectory`) に小さな fixture を足す。MOL2 の
  読み込みも 1 行足す (reader の不具合に気づけなかったのは、どの層にも読み込みが無かったため)。
- **数値の写し**: `shared/inDevModif.test.ts` は TS の写しを TS の値と比べている。
  `gfxManagerContract.test.ts` と同じく、C++ の header (`InDevEvent.hpp`) を読んで比べる形にする。
- **二重実装**: `anim/timeRefGraph.ts` は C++ の `AnimMgr::resolveRelTime` と同じ解決を TS で持つ。
  結合テスト 1 ケースの中で 2 回に分けて突き合わせる (正常な連鎖の時刻の一致、循環での失敗の
  一致)。C++ は循環が 1 つでもあると全要素の時刻を巻き戻すので、1 つの入力には混ぜられない。
  `timeRefGraph.test.ts` から減らせるのは C++ と重なる 2〜3 件まで。C++ が解決した時刻を読む
  service が無く、新しく足さないと比べられないなら見送る。
- **`recordOp` (action log に残す操作名と引数) が未固定の service**: `anim/detail.ts`、
  `anim/genericProps.ts`、`apbs/run.ts`、`coloring/applyColoring.ts`、`coloring/elepotWriter.ts`、
  `coloring/paintClipboard.ts`、`coloring/paintCrud.ts` (`add_paint` 以外)、`helpers/atomintr.ts`、
  `morph/morphMol.ts`、`navi/*`、`rend/*` (atomIntrEdit、createRendererGroup、
  generateRendererSurfObj、rendererStyle、setRendererSelection)、`renderSettings`、
  `sceneTree/bulkSceneNodeOps.ts`、`sceneTree/reorderSceneNode.ts`、`select/focusMolSelection.ts`、
  `select/saveSelDef.ts`、`select/selectObjectMol.ts`、`style/*`。service ごとに 1 件。

---

## 3. まだ畳んでいないもの

- `src/tests/qsys/test_guiview.cpp` (27 件、前半の「scene 無しで空を返す」10 件など):
  gfx の計画の R5 と R7 の後。
- `src/tests/gfx/test_gpuprim.cpp` (49 件、mock context 上の init / alloc / draw と accessor):
  gfx の計画の R7 の後。
- `src/tests/modules/rendering/test_umbreon_export.cpp` (45 件、同じ経路の繰り返しと smoke が
  約 10 件、scene の組み立てのコピーが約 1,000 行): `ENABLE_UMBREON` が既定 OFF で、ローカルの
  既定のビルドでは走らない。ON でビルドして畳む。
- Python の ndarray 変換の 4 ファイル (33 件 → 12 件程度): 同じ参照カウントの経路の繰り返しが
  ある。ローカルで pytest を回して (`task build_pytest`) から畳む。
- react-gui の UI 側の Vitest (`features`、`plugins`、`h3-kit`、`dialogs`、`shell`、`state` など
  約 2,000 件) は調べていない。`worker/` の外の 31 ファイルに `invokeService` の呼び出し引数を
  確かめる assert が 118 か所あることだけ分かっている。別の調査と計画にする。

---

## 4. gfx の refactoring との調整

- 場所と呼び出し方を変えないもの: `src/tests/qsys/test_frame_pipeline_trace.cpp`、
  `src/tests/gfx/test_uniformblock.cpp`、`tritium/react-gui/e2e/gfxShots.mjs`、`gfxCases.mjs`、
  `build_scripts/gfx_shots_uxp.py`、`build_scripts/check_shader_wgsl.py`、task の `run_gtest`
  (`FILTER=` の指定)、`gfx_shots_tritium`、`gfx_shots_uxp`、`check_shader_wgsl`。
- gfx 側に任せる Vitest: `worker/server/gfxManagerContract.test.ts`、
  `worker/server/gfxManagerDrawState.test.ts`。
- `src/tests/modules/xtal/test_mapsurf_pin.cpp`: `test_xtal_mc_serial` (`src/tests/CMakeLists.txt`)
  が `--gtest_filter=MapSurfPin.*` を `CUEMOL_TBB_THREADS=1` で別に走らせ、並列と直列の経路の
  出力の一致を常に確かめている。suite 名とテスト名は変えない。
- `src/tests/modules/importers/test_load_object_command_guess.cpp` の `"mmcif" || "mmcifmap"` は
  片方の値に絞らない (候補の順が Itanium ABI と MSVC ABI で入れ替わる)。

---

## 5. テストを書いていて見つかり、直していないもの

再現するテストを先に書いてから、別の PR で直す。

**node addon の binding (`tritium/core/cxx_src/wrapper.cpp`)**

- 2^31 以上の整数が黙って 2147483647 に丸められる。`ByteArray` の UINT32 に 4294967295 を
  書くと 2147483647 が読める。色の code も符号なしの形 (`0xC8FF8040`) で渡すと壊れ、符号つきの
  形でしか往復しない。
- 配列の引数の中に TS の wrapper をそのまま入れると、エラーにならず黙って落ちる (単独の引数
  なら例外になる)。
- 未知の property の `getProp` / `setProp` と、読み取り専用 property への書き込みは、例外の
  メッセージが空 (本文は stdout にしか出ない)。
- 整数に NaN を渡すと 0 になる。`resetProp` は未知の名前でも黙って成功する。`hasPropDefault` は
  Vector の未知の名前に true を返す。
- dict の未知の key は黙って受け入れられる。`'2.5'` のような文字列が数値として通る。
- エラーメッセージにソースの絶対パスが入る (`is not founnd` の綴りもそのまま)。

**libcuemol2**

- `View::setRotQuat` (`src/qsys/View.cpp`): ゼロや非有限の四元数を渡すと `LQuat()` に
  落とすが、これは単位四元数ではなくゼロ四元数。既存のテスト `RotQuatFallbackOnZeroQuat` が
  この挙動を固定している。意図を確かめてから。
- `View::getForwardVector`: 回転なしで (0, 0, +1) を返す。camera が -z を見るなら符号が逆。
  script の property `forward_vec` なので、意図を確かめてから。
- `LScrTime` の文字列: 小数部がゼロ詰めされないミリ秒の整数 (1 秒 50 ミリ秒が `"1.50"`、
  `"1.5"` は 1 秒 5 ミリ秒)。読み書きは一致しているので往復は壊れない。
- `MmcifMolReader.cpp` の 100 万原子超の分岐で、`m_bLoadMultiModel` と `m_bAutoTopoGen` に
  既定値を代入し直している (読み込みの後なので効果は無いが、意図が分からない)。
- `SDFMolWriter` は title を固定の文字列で書くので、残基名と原子名は SDF の書き出し → 読み込みで
  保たれない。
- `MOL2MolReader.qif` に `load_as_chain` の property が無く、app から切り替えられない。

**テストの基盤**

- `test_qsys` のバイナリを直接通しで走らせると、`MouseEventHandler` の 2 件が落ちる
  (`ViewAnimTimerTest` / `ViewCameraAnimTest` / `AnimMgrRestoreTest` の後に限る。共有の
  `MockTimerImpl` が残って時計が止まるためと見ている)。ctest は 1 件ずつ別のプロセスで走らせる
  ので通る。
- `test_trajio.cpp` の一時 file が消されない (lazy な reader が後で開き直すので、テストごとの
  寿命で消す必要がある)。

---

## 6. ソースの整理 (テストではないが、調査で分かったもの)

ビルドされていないコード: `src/modules/lwview` (丸ごと)、`xtal/GLSLMapVolRenderer.cpp`、
`xtal/MTZFileIO.cpp`、surface の `RSCompBuilder.cpp` / `RSComponent.cpp` / `SESArc.cpp` /
`SESTgBuilder.cpp` / `TgConcSphere.cpp` / `TgSphere.cpp` / `TgTorus.cpp` / `MS2TestRenderer.cpp`、
`qsys/EditInfo.cpp`、`qsys/TestRenderer.cpp`。`molstr/CnsParFile.cpp` は XML の toppar が
読めないときだけ通る旧経路。`src/qlib` の旧い手書きのテスト基盤 (`TestClass.hpp`、
`test_main.cpp`、`run_test.sh`) も使われていない。削除は別の作業にする。
