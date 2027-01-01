# libcuemol2 の Boost を std に移す 実装プラン

作成日: 2027-01-01

---

## 1. 目的と前提

### 目的

1. **配布物 (tritium のパッケージ、pymod の wheel、UXP GUI) から Boost の dylib / DLL を外す**
   (PR 3)
   - native plugin を app の外に置く段階
     ([`260908-tritium-plugin-system-plan.md`](260908-tritium-plugin-system-plan.md) の §7) で、
     plugin や本体が Boost の shared library を実行時に解決する必要を無くす
2. **`std` に同じものがある header だけの Boost も `std` に移す** (PR 4-5)。配布物もビルドの
   要件も変わらない (§5 の Boost と CGAL が Boost の header を要るので、`find_package(Boost)` と
   include path は残る)。得るのはコードの依存が減ることだけ

`std` に同じ機能があるものだけを移す (CLAUDE.md の C++ Rules)。`std` に無いものは Boost のまま使う
(§5)。

### 前提

- libcuemol2 のコードは、コンパイル済みの Boost をもう使っていない (`boost::filesystem` は
  `std::filesystem` に移した。path と UTF-8 の変換の約束は
  [`../architecture/fs-path-utf8.md`](../architecture/fs-path-utf8.md))。残っているのは
  `find_package` の components と、配布物への複写
- PR は積まない。1 つ merge してから次を作る
- **PR 3 は、plugin plan のパッケージと CI の PR (Python 入りの版) が merge されてから出す。**
  同じファイル (`tritium/core/CMakeLists.txt`、`collect-cuemol2-runtime.sh`、
  `build_libcuemol2_posix/run.sh`、両方の workflow) に触るため。PR 4 はいつでもよい。PR 5 は
  plugin plan の PR が開いていないときに出す (§3.5)

---

## 2. 現状

### 2.1 コンパイル済みの Boost

`find_package` が求めている components は、`src/CMakeLists.txt` が `system`、`filesystem`、
`timer`、`tritium/core/CMakeLists.txt`、`pymod/CMakeLists.txt`、`cli/CMakeLists.txt` はそれに
`thread`、`chrono` など。どれも `Boost_USE_STATIC_LIBS OFF`。コードが使っているのは cuetty
(`cli/cli_main.cpp`) の `program_options` だけで、ほかは求めているだけ (`std` に無いので
`program_options` は Boost のまま。§5)。

配布物には 9 個の Boost の shared library が入っている (`atomic`、`chrono`、`date_time`、
`filesystem`、`iostreams`、`program_options`、`system`、`thread`、`timer`)。依存だからではなく、
`build_scripts/build_libcuemol2_posix/run.sh` などの `cp .../boost_$BOOST_VER/lib/lib*` が
deplibs の Boost を丸ごと写しているため。

### 2.2 `std` に同じものがある header だけの Boost

| Boost | 使っている所 | 移す先 |
|---|---|---|
| `boost::unordered_map` | 6 か所: `qsys/ViewInputConfig.hpp:37`、`importers/MmcifMolReader.hpp:184`、`molstr/QdfMolWriter.hpp:70,88`、`molstr/QdfMolReader.hpp:69`、`surface/BALL/common.h:53`。include は `src/common.h:105` と `qsys/ViewInputConfig.hpp:11`。key は `int`、`quint32`、pointer と BALL の独自型 (`std::hash` が要るのは BALL だけ) | `std::unordered_map` |
| `boost::math::isfinite` | 4 か所: `qsys/MomentumScroll.hpp:134`、`qsys/View.cpp:361,512`、`xtal/MapFFT.cpp:115`。`xtal/MmcifMapReader.cpp:10` は include だけ | `std::isfinite` |
| `boost::shared_ptr` | include だけ: `qsys/Canvas2DTextRender2.hpp:14`、UXP の `ThebesTextRender.hpp:27`、`NullTextRender.cpp:13` | include を消す |
| `boost::optional` | 1 か所: `modules/rendering/RendIntData.cpp:1341`。`#if 0` (`:1289` から) の中の、使われていない typedef | 行を消す |
| `BOOST_FOREACH` / `BOOST_REVERSE_FOREACH` | `src/` に 203 + 5 か所と UXP の `XPCObjWrapper.cpp:1241`、計 61 ファイル。include は `src/common.h:148` と `importers/PSEFileReader.cpp:41`。範囲はすべて左辺値の container で、iterator の pair や一時オブジェクトを渡す形は無い | range-for |

`common.h` は UXP からも include されるが、移す先はどれも C++11 なので C++17 なしの UXP の
ビルドでも通る。

---

## 3. 変更

### 3.3 PR 3: ビルドと配布から Boost の library を外す

複写元と複写先は同じ PR で消す (片方だけ消すと、空の glob やファイル名の列挙で CI が落ちる)。

1. `find_package(Boost ... COMPONENTS ...)` からコンパイル済みの library を外す
   (`src/CMakeLists.txt:29-31`、`tritium/core/CMakeLists.txt:32-33`、`pymod/CMakeLists.txt:20-21`)。
   header だけの利用が残るので `find_package(Boost REQUIRED)` と include は残す。
   `cli/CMakeLists.txt:18-19` は `program_options` だけにする
2. 配布物の複写から Boost を外す:
   - libcuemol2: `build_scripts/build_libcuemol2_posix/run.sh` の
     `cp $BASEDIR/boost_$BOOST_VER/lib/lib*`。囲んでいる `if ! $IS_WINDOWS; then ... fi` ごと消す
     (中が空になると bash の構文エラーになる)
   - tritium: `tritium/core/CMakeLists.txt:161-165` の `BOOST_DLLS` の glob、
     `build_scripts/build_tritium_core_posix/run_win.bat:59`
     (`tritium/packaging/collect-cuemol2-runtime.sh` に Boost 固有の処理は無い。`build/lib/` に
     あるものを全部 staging するだけなので、上流を絞れば止まる)
   - tritium の addon への複写は、`cuemol2/lib` (Windows は `cuemol2\bin`) を丸ごと写している。
     libcuemol2 だけを写す形に絞る: `tritium/core/CMakeLists.txt` の
     `cp '${LIBCUEMOL2_LIBDIR}'/*.dylib` は `libcuemol2*.dylib`、`cp -P ... /*.so*` は
     `libcuemol2*.so*`、`:156` の `${LIBCUEMOL2_BINDIR}/*.dll` の glob は `cuemol2.dll`
     - 下の 3 で cuetty が同じ dir に `program_options` を置くため。macOS の CI は cuetty を
       tritium core より先に作るので、絞らないと DMG に入る。Windows と Linux は CI の step の
       順でたまたま入らないだけ
     - その dir にある shared library で addon が要るのは libcuemol2 だけ (macOS は実物で確認。
       CGAL などは static か header だけ)。native plugin は `plugins/<name>/` にあり、
       `tritium/core/scripts/sync_native_plugins.sh` が別に写す
   - pymod: `build_scripts/build_pymod_posix/run.sh:46` の複写と、`pymod/CMakeLists.txt:97-110`
     の `install(FILES ...)` (ファイル名を列挙している)
   - Linux のパッケージ: `build_scripts/package_headless_linux.sh:51` の
     `cp -P "$PREFIX"/lib/libboost_*.so*` (`set -eux` の下なので、glob が空になると落ちる)
   - UXP GUI: `uxp_gui/cuemol2/installer/package-manifest.in` の
     `@BINPATH@/@DLL_PREFIX@boost*@DLL_SUFFIX@` (`MOZ_PKG_FATAL_WARNINGS = 1` なので、Boost が
     無くなった後に残すと packaging が落ちる)、`molwidget/Makefile.in:38` の
     `cp $(CUEMOL_DEPLIB_DIRS)/*-mt-x64-*.dll` (`install_dylibs.py` は実際の依存だけをたどるので、
     変更は要らない)
3. cuetty は `program_options` が残る (§5)。**shared のまま、`program_options` だけを複写する**:
   `build_scripts/build_cuetty_posix/run.sh:48`、`run_win.bat:66`、
   `build_scripts/package_cuetty_linux.sh:39` の glob を `program_options` に絞る
   - static にはしない。deplibs の Boost は shared だけで作られている (`link=shared`。手元の
     deplibs にも `.a` は無い) ので、static にするには別 repo での deplibs の作り直し
     (4 つの bundle) と `DEPLIBS_VERSION` の更新が先に要る
4. **merge の前に full build を回す。** feature branch の push は `BUILD_MODE=quick`
   (`build2.yml:39-44`) で、tritium のパッケージ、UXP のビルド、Linux の cuetty / headless の
   tarball が走らない。この PR が変える packaging のスクリプトは、そのままだと merge 後の develop
   で初めて実行される。`gh workflow run build2.yml --ref <branch>` と `build_linux.yml` の
   `workflow_dispatch` (full になる) を回す
5. 確認 (4 の full build の成果物で行う。手元の `tritium/core/build/lib/` には過去の `libboost_*`
   が残るので当てにならない): tritium のパッケージと UXP の配布物に Boost の shared library が
   無く、それぞれ起動して scene の読み込みと書き出しができること。`otool -L` / `readelf -d` /
   `objdump -p` で libcuemol2 に Boost への依存が無いこと
   - pymod の wheel は CI の成果物にならない (runner の venv に入れて pytest を回すだけ)。
     CI の pytest が通ることと、手元で wheel を作って中の shared library が libcuemol2 だけで
     あることを見る

### 3.4 PR 4: header だけの小さな置き換え

§2.2 の `BOOST_FOREACH` 以外 (計 15 か所ほど)。テストは足さない (既存のテストが通る経路)。

1. `boost::unordered_map` を `std::unordered_map` に移す
   - `src/common.h:102-106` の include と `HAVE_UNORDERED_MAP` の切り替え
     (`config_cmake.h.in:265`、未定義のまま) を分岐ごと消す。各ヘッダの
     `#ifdef HAVE_UNORDERED_MAP` の分岐も消す
   - `MmcifMolReader.hpp`、`QdfMolWriter.hpp`、`QdfMolReader.hpp` は `common.h` 経由の include に
     頼っているので、`#include <unordered_map>` を足す。`ViewInputConfig.hpp:11` は include を
     置き換える
   - BALL は `BALL_MAP_NAME` の 1 行では移せない (`BALL_HAS_BOOST_UNORDERED_MAP` が include と
     hash の特殊化の置き場所も切り替えている):
     - `BALL/common.h:51-53` を `BALL_HAS_UNORDERED_MAP` + `BALL_HAS_STD_UNORDERED_MAP` +
       `BALL_EXTEND_HASH_IN_STD_NS` + `BALL_MAP_NAME std::unordered_map<Key, T>` にする
     - `BALL/DATATYPE/hashMap.h:33-34` と `BALL/STRUCTURE/reducedSurface.h:75-78,114-116` の
       boost の分岐を消す (`SortedPosition2` / `SortedPosition3` の hash を `std` の側に置く)
     - `hashMap.h:49-145` の pair / `Triple` / `Quadruple` / `String` の hash の特殊化は消す。
       boost でないときだけ有効になる塊で、C++17 で削除された `std::unary_function` を継承して
       いる。これらを key にした `HashMap` は無い
2. `boost::math::isfinite` を `std::isfinite` に移す (引数は 4 か所とも `double`)
3. `boost/shared_ptr.hpp` の include を消す (3 か所。UXP の 2 ファイルを含む)
4. `RendIntData.cpp:1341` の `boost::optional` の typedef の行を消す

`common.h` と UXP のファイルに触る。UXP は full build でしか作られないので、merge の前に
`gh workflow run build2.yml --ref <branch>` で full build を回し、Windows の UXP が通ることを見る。

### 3.5 PR 5: `BOOST_FOREACH` を range-for に移す

1. `BOOST_FOREACH` を range-for に置き換える。`src/` の 203 か所と、UXP の
   `uxp_gui/cuemol2/components/molwidget/XPCObjWrapper.cpp:1241` (`common.h` 経由の include に
   頼っているので、漏らすと UXP のビルドが落ちる)。要素の宣言の型はそのまま使う
   (`BOOST_FOREACH (const T &x, c)` は `for (const T &x : c)`)
2. `BOOST_REVERSE_FOREACH` は `rbegin()` / `rend()` の loop に手で書き直す。実コードは 4 か所
   (`src/qsys/Scene.cpp:1971`、`src/qsys/style/StyleFile.cpp:492`、
   `src/modules/molanl/MolAnlManager.cpp:915,1145`。`std::list` の派生と `std::deque`)。
   `src/qsys/style/StyleSheet.cpp:47` はコメントの中
3. `src/common.h:148` と `src/modules/importers/PSEFileReader.cpp:41` の include を消す

- 61 ファイルに渡る機械的な変更で、plugin plan が動かす rendering 系のファイルとも重なる。
  **plugin plan の PR の合間 (開いている PR が無いとき) に、独立した PR 1 つで済ませる**
- テストは足さない。PR 4 と同じく、merge の前に full build を回して UXP が通ることを見る

---

## 4. 調査 (PR 3 の前)

libcuemol2、addon、UXP の component が、3 つの platform とも Boost の library にリンクして
いないこと (`otool -L` / `readelf -d` / `objdump -p`)。cuetty だけが `program_options` に
リンクしているはず。

---

## 5. Boost のまま使うもの (`std` に無い)

- **cuetty の `boost::program_options`**: cuetty だけが Boost のコンパイル済みの library を 1 つ
  持つ形になる。shared のまま cuetty の配布物にだけ同梱する (§3.3 の 3)
- **header だけ**: `circular_buffer` (`qlib/ChunkDelimFilter.hpp`、`qlib/Base64Stream.hpp`、
  `qsys/MouseEventHandler.hpp`)、`property_tree` (`qsys/MultiGradient.cpp`)、`zip_iterator` /
  `tuple` (`molstr/SelAroundImpl2.cpp`、`molstr/AtomPosMap2.cpp`、CGAL の定型)、`multi_array`
  (UXP の `ThebesTextRender`、`NullTextRender`)、BALL 由来の `math::quaternion` / `sinc` / `sinhc`

---

## 6. plugin plan との関係

[`260908-tritium-plugin-system-plan.md`](260908-tritium-plugin-system-plan.md) と設計上の依存は
無いが、PR 3 は同じファイルに触るので、plugin plan のパッケージと CI の PR の後に出す (§1)。

| ファイル | plugin plan | 本書 | 扱い |
|---|---|---|---|
| `src/CMakeLists.txt` | pybr の取り込みと rpath | `find_package` の components | 別の行。衝突しても機械的に直せる |
| `build_scripts/build_libcuemol2_posix/run.sh` | Python runtime の複写先 | Boost の複写を消す | 隣り合う行。後に merge する側が rebase する |
| `tritium/core/CMakeLists.txt`、`collect-cuemol2-runtime.sh` | plugin の複写と staging | Boost の複写を消す | 別の箇所 |
| `BOOST_FOREACH` のある 61 ファイル | rendering 系などを動かす | PR 5 が range-for に移す | plugin plan の PR が開いていないときに PR 5 を出し、すぐ merge する (§3.5) |
| UXP の `package-manifest.in`、`molwidget/Makefile.in` | §6.4 の 1 が plugin の複写を足す (今回の PR ではない) | PR 3 が Boost を外す | 別の行 |

- 本書の PR 3 が済むと、`docs/architecture/native-plugin.md` §4 の「plugin は Boost の
  コンパイル済みの library にリンクしない」は本体にも成り立つ

---

## 7. 参照

- [`260908-tritium-plugin-system-plan.md`](260908-tritium-plugin-system-plan.md) -- native plugin 化
- `CLAUDE.md` の C++ Rules -- Boost から `std` への移行の方針
