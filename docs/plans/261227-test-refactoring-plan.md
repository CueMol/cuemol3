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
| POV-Ray の書き出し (`rendering/PovDisplayContext.cpp` ほか) | legacy component を plugin に出す計画 ([260908-tritium-plugin-system-plan.md](260908-tritium-plugin-system-plan.md)) の進み方を見て決める |
| 隠線と輪郭線 (`rendering/RendIntData.cpp` の `calcSilhIntrsec`、`writeSilhLines`) | 可視の判定と、輪郭の交点。umbreon の suite を畳むとき (§3) に、そちらが持つ分を確かめてから |

---

## 2. 境界をつなぐ (C++ が出す JSON と、それを読む TS)

- hit test の JSON: gfx の計画の R7 (hit test と pick の非同期化) の後に、生成側の C++ テストと
  結合テストを 1 件ずつ。
- 重ね合わせの統計、空間群の名前、material の名前、gradient の node も C++ の JSON を TS が読むが、
  結合テストが無い。
- `opMatrix.ts` の `load_mtz` は `NOT_RUN` のまま (リポジトリに小さな `.mtz` が無い)。C++ の
  `test_sf_to_map.cpp` はメモリ上で MTZ を組み立てているので、同じ形の fixture を作れば足せる。

---

## 3. まだ畳んでいないもの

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
- 辞書の disulfide の link が一度も掛からない: `TopoDB::findLink` は `poly="true"` の無い link を
  飛ばし、`TopoBuilder` は chain の中で隣り合う残基しか見ない。`data/prot_top.xml` の
  `disulfide` / `CYS-MPR` / `MPR-CYS` は使われず、SG-SG の結合は file の record (SSBOND など)
  からだけできる。未実装の機能か、要らないデータかを決めてから。
- `RainbowColoring` の残基ごとの色 (`incr_mode=resid`) は色相の幅を残基数 N で割るので、最後の
  残基が `end_hue` に届かない (chain ごとのときは届く)。意図を確かめてから。

以下はソースを読んで見つけたもので、再現はしていない:

- `xtal/MapFFT.cpp` の `doFFT` は体積の代わりに `a*b*c` で割る。直交でない cell では密度の絶対値が
  ずれる (gamma = 120 度で約 13% 低い)。sigma 単位の contour には影響しない。
- `xtal/MTZ2MapReader.cpp` は DCELL の record だけを読み、`CELL` は無視する。DCELL の無い file では
  cell の値が、RESO の無い file では分解能の範囲が、未初期化のまま使われる。
- `xtal/MmcifMapReader.cpp` は `_symmetry.Int_Tables_number` が無いと例外になる。空間群の名前は
  読んでいるが、代わりに使っていない。

**テストの基盤**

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
