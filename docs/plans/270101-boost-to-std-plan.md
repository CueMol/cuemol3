# libcuemol2 の Boost を std に移す 実装プラン

作成日: 2027-01-01

---

## 1. 目的と前提

### 目的

1. **libcuemol2 を Boost のコンパイル済みの library に依存させない。** 配布物 (tritium の
   パッケージ、pymod の wheel、UXP GUI) から Boost の dylib / DLL を外す (PR 1-3)
   - native plugin を app の外に置く段階
     ([`260908-tritium-plugin-system-plan.md`](260908-tritium-plugin-system-plan.md) の §7) で、
     plugin や本体が Boost の shared library を実行時に解決する必要を無くす
2. **`std` に同じものがある header だけの Boost も `std` に移す** (PR 4-5)。配布物もビルドの
   要件も変わらない (§5 の Boost と CGAL が Boost の header を要るので、`find_package(Boost)` と
   include path は残る)。得るのはコードの依存が減ることだけなので、1 の後に回す

`std` に同じ機能があるものだけを移す (CLAUDE.md の C++ Rules)。`std` に無いものは Boost のまま使う
(§5)。

### 前提

- plugin plan とは独立に進める (§6 に競合の整理)。ただし `src/pybr/` の `boost::filesystem` が
  残っている間は本書の PR 3 は出せない。pybr を plugin にする作業 (`feat/pybr-plugin`) が
  これを外す
- PR は積まない。1 つ merge してから次を作る

---

## 2. 現状

### 2.1 コンパイル済みの Boost

`find_package` が求めている components は、`src/CMakeLists.txt:29-31` が `system`、`filesystem`、
`timer`、`tritium/core/CMakeLists.txt:32-33`、`pymod/CMakeLists.txt:20-21`、
`cli/CMakeLists.txt:18-19` はそれに `thread`、`chrono` など。どれも `Boost_USE_STATIC_LIBS OFF` で
shared にリンクする。

実際にリンクしているのはその一部だけ (macOS のビルドを `otool -L` / `nm -u` で確認。Windows と
Linux は未確認、§4):

| バイナリ | リンクしている Boost |
|---|---|
| `libcuemol2.dylib` | `filesystem`、`atomic` (`atomic` は `libboost_filesystem` 自身の依存) |
| `cuetty` | `filesystem`、`program_options`、`atomic` |
| `cuemol_internal.node` (addon) | なし |

`libcuemol2.dylib` の未定義シンボルは `boost::filesystem` と `boost::system` だけ。

| Boost | 使っている所 | 扱い |
|---|---|---|
| `filesystem` | `src/` と `cli/` の 21 ファイル (§2.2) | `std::filesystem` |
| `system` | `boost::system::error_code` 4 か所 (`cli/cli_main.cpp:233,240,262`、`cli/render_scene.cpp:304`)。どれも filesystem の呼び出しの引数 | `std::error_code` |
| `timer` | `src/qsys/InOutHandler.cpp:18-21,119-135`。**CMake のビルドでは無効なコード** (下記) | 消す |
| `thread`、`chrono` | 使用なし (`find_package` が求めているだけ) | components から消す |
| `program_options` | cuetty (`cli/cli_main.cpp`) だけ | `std` に無い。Boost のまま (§5) |

- 配布物には 9 個の Boost の shared library が入っている (`atomic`、`chrono`、`date_time`、
  `filesystem`、`iostreams`、`program_options`、`system`、`thread`、`timer`)。依存だからではなく、
  `build_scripts/build_libcuemol2_posix/run.sh` などの `cp .../boost_$BOOST_VER/lib/lib*` が
  deplibs の Boost を丸ごと写しているため
- `boost::timer`: `InOutHandler.cpp` の塊は `#ifdef USE_BOOST_TIMER` の中にある。CMake が set
  するのは `HAVE_BOOST_TIMER` (`src/CMakeLists.txt:192-194`) で、`USE_BOOST_TIMER` を定義するのは
  CMake のビルドでは include されない `src/win32_config.h:75` だけ。いまは空の関数として
  コンパイルされていて、読み込み / 書き出しの時間のログは出ていない

### 2.2 `boost::filesystem` を使っているファイル (すべて `.cpp`)

```
cli/cli_main.cpp                         cli/render_scene.cpp
src/jsbr/Interp.cpp                      src/libcuemol2_api/binding.cpp (+)
src/libcuemol2_api/loader.cpp (+)        src/pybr/pybr.cpp (*)
src/qlib/ExpatInStream.cpp               src/qlib/qlib.cpp
src/qlib/Utils.cpp                       src/qsys/Scene.cpp
src/qsys/SceneExporter.cpp               src/qsys/SceneXMLReader.cpp
src/qsys/SceneXMLWriter.cpp              src/qsys/command/LoadObjectCommand.cpp
src/qsys/command/LoadSceneCommand.cpp
src/modules/rendering/{LuxCore,LuxRend,Mqo (+),Pov,Stl (+),Wbp (+)}SceneExporter.cpp
```

(*) `src/pybr/pybr.cpp` と `src/pybr/CMakeLists.txt` の `Boost::filesystem` は、pybr を native
plugin にする作業 (`feat/pybr-plugin`、plugin plan の PR 2) が外す。その merge の後なら、本書は
pybr に触らない。**pybr が `boost::filesystem` のまま残っている間は、本書の PR 3 は出せない**
(`ENABLE_PYTHON_EMBED=ON` の構成で configure が落ちる)。
(+) include か `namespace fs` の別名だけで、使用は無い。消すだけ。

- `boost::filesystem` はヘッダ (`.hpp` / `.h`) には出ていない。Windows の UXP だけは C++17 なしで
  libcuemol2 のヘッダを include するが、`<filesystem>` はヘッダに出ないので当たらない。**移行後も
  `<filesystem>` を既存のヘッダに出さない** (helper のヘッダを除く。§3.1)
- `#if (BOOST_FILESYSTEM_VERSION==2)` の分岐が 17 か所ある。`file_string()`、1 引数の
  `fs::complete`、`is_complete()` はこの死んだ分岐かコメントの中にしか無い
- 生きているコードで `std` に同じ形が無いもの:
  - 2 引数の `fs::absolute(p, base)`: `src/qlib/Utils.cpp:100`、`src/qsys/SceneExporter.cpp:87`、
    `src/modules/rendering/PovSceneExporter.cpp:78`
  - `fs::complete(inpath, base_path)`: `src/jsbr/Interp.cpp:279`
  - `fs::system_complete`: `cli/cli_main.cpp:415`
  - `imbue` (`src/qlib/qlib.cpp:46-50`、§2.3)
- 本体で既に `std::filesystem` を使っているのは `src/qsys/Scene.cpp` (`boost::filesystem` も
  使っている)。native plugin の loader (`feat/native-plugin-loader` の `a1f1144e3`) が入ると
  `src/qlib/DynLib.hpp` / `.cpp` と `src/libcuemol2_api/plugin.cpp` が加わる (§6)
- macOS の deployment target は 10.15 (`.github/workflows/build2.yml:84`) で、
  `std::filesystem` が使える最低線

### 2.3 path の文字コード (この移行の主な危険)

- `src/qlib/qlib.cpp:46-50` が、起動時に `boost::filesystem::path` に UTF-8 の変換を設定している
  (`utf8_codecvt_facet` を `imbue`)。`fs::path(const char*)` と `path.string()` は、どの OS でも
  UTF-8 として扱われる。`LString` は UTF-8 なので、これで Windows でも日本語の path が通る
- `std::filesystem::path` に `imbue` は無い。Windows では `path(const char*)` と `string()` が
  process の ANSI code page (日本語環境なら CP932) で変換される。**そのまま置き換えると、
  Windows で日本語などの非 ASCII を含む path が壊れる。** macOS / Linux では起きないので、
  手元のビルドとテストでは気付けない
- process の code page は host によって違う:
  - UXP GUI: exe の manifest が `activeCodePage` を UTF-8 にしている
    (`uxp_gui/cuemol2/app/cuemol2.exe.manifest:12`)
  - tritium (Electron)、cuetty、Python (pymod): 未確認 (§4 の調査)
- ファイルを開く所は filesystem を通らない: `src/qlib/LUnicode.cpp:193` が UTF-8 を wide に
  変換して `_wfopen` を呼ぶ。filesystem を使うのは path の連結、親ディレクトリ、絶対化、
  `exists` など。壊れるのは「開く」ではなく「path を組み立てる / 調べる」の側

### 2.4 `std` に同じものがある header だけの Boost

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

### 3.1 PR 1: path の helper と、いまの挙動を固定するテスト

1. **調査** (§4) を先に済ませ、結果を本書に書く
2. **qlib に helper を 2 つ足す**。新しいヘッダに置き、既存の qlib のヘッダからは include しない。
   `qlib/Utils.hpp` には宣言しない (UXP が
   `uxp_gui/cuemol2/components/molwidget/ThebesTextRender.cpp:20` で直接 include している):
   - UTF-8 の `LString` から `std::filesystem::path` を作る
   - `std::filesystem::path` を UTF-8 の `LString` に戻す
   - Windows では wide (`std::wstring`) を経由し、process の code page に依存しない。
     `std::filesystem::u8path` は C++20 で deprecated、`char8_t` の overload は C++20 からなので、
     どちらにも頼らず `LUnicode.cpp` の UTF-8 と wide の変換を使う
3. **gtest 1 件** (既にある `src/tests/qlib/test_path_utils.cpp` に足す。このファイルは
   `makeRelativePath` / `makeAbsolutePath` の往復を固定していて、PR 2 の `Utils.cpp` の書き換えも
   検知する): `qlib::fopen_utf8` (`_wfopen` の経路) で
   日本語名のファイルを作り、helper で作った path の `exists` が true になること、連結と
   親ディレクトリを経て helper で戻した文字列が元の UTF-8 と一致すること
   - Windows の CI で走ることが要点 (macOS / Linux では元から通る。Windows の CI は gtest を
     走らせている: `.github/workflows/build2.yml:526-536`)
   - **実ファイルへの `exists` が必須の assert。** 文字列の往復、連結、絶対化だけの検査は、
     runner の code page (CP1252 の見込み) では UTF-8 のバイト列が 1 バイトずつ化けて元に戻る
     ので、helper を通さなくても通る
   - 日本語の path は UTF-8 のバイト列の escape (`"\xe6\x97\xa5..."`) で書く (MSVC のビルドに
     `/utf-8` は無い。`src/tests/qsys/test_streammanager.cpp` と同じ書き方)
4. `src/qsys/Scene.cpp:73-83` を helper に通す。`absolute(confdir.c_str(), ec)` と
   `absolute(aPath.c_str(), ec)` が `char*` から直接 path を作り、`generic_string()` で戻して
   いるので、§2.3 の問題を既に持っている

### 3.2 PR 2: `boost::filesystem` を移し、`boost::timer` を消す

1. `#if (BOOST_FILESYSTEM_VERSION==2)` の分岐 (17 か所) を先に消す
2. §2.2 のファイルを `std::filesystem` に移す。(+) の 5 ファイルは include と別名を消すだけ。
   `src/pybr/pybr.cpp` は、`feat/pybr-plugin` がまだ merge されていなければここで移す
   (その場合、develop の CI は `ENABLE_PYTHON_EMBED` を ON にしないので、手元で
   `EMBED_PYTHON_ROOT` を付けてビルドして確かめる。`feat/pybr-plugin` の後は CI が
   `EMBED_PYTHON_ROOT` を設定し、pybr もビルドされる)
   - **path を作る所と文字列に戻す所は必ず helper を通す。** `fs::path(str.c_str())` と
     `.string()` を直接書かない。PR の review ではこの 2 つの残りを grep で確かめる
   - 2 引数の `fs::absolute(p, base)` (3 か所) と `fs::complete(inpath, base_path)`
     (`Interp.cpp:279`) は、相対のときだけ `base / p` にする。`fs::system_complete`
     (`cli_main.cpp:415`) は `std::filesystem::absolute`
   - `boost::system::error_code` (4 か所) は `std::error_code`。例外を catch している所は
     `std::filesystem::filesystem_error` に直す
3. `src/qlib/qlib.cpp:17-21,46-50` の `imbue` と include を消す
4. `src/qsys/InOutHandler.cpp` の `#ifdef USE_BOOST_TIMER` の塊と include を消す。
   `src/config_cmake.h.in:87`、`src/win32_config.h:75`、`src/CMakeLists.txt:192-194` の
   `USE_BOOST_TIMER` / `HAVE_BOOST_TIMER` も消す。いま出ていないログなので、`std::chrono` での
   書き直しはしない
5. 各 CMakeLists の `Boost::filesystem` へのリンクを外す (`src/` に 20 か所ほどと
   `cli/CMakeLists.txt:26`)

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

§2.4 の `BOOST_FOREACH` 以外 (計 15 か所ほど)。テストは足さない (既存のテストが通る経路)。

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

## 4. 最初の調査 (PR 1 の前)

1. tritium (Electron の renderer / worker)、cuetty、Python の各 process で、Windows の ANSI code
   page が何になるか。Electron の exe の manifest に `activeCodePage` があるか。UTF-8 でない host が
   1 つでもあれば、helper は必須 (UTF-8 の host だけなら helper 無しでも動くが、helper は入れる。
   code page に依存する挙動を残さない)
2. Windows と Linux でも、libcuemol2、addon、UXP の component がリンクしている Boost が
   §2.1 の macOS の結果と同じか (`objdump -p` / `readelf -d`)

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

[`260908-tritium-plugin-system-plan.md`](260908-tritium-plugin-system-plan.md) と並行して進めて
よい。設計上の依存は無く、同じファイルに触る所が少しあるだけ。

| ファイル | plugin plan | 本書 | 扱い |
|---|---|---|---|
| `src/pybr/pybr.cpp`、`src/pybr/CMakeLists.txt` | PR 2 (`feat/pybr-plugin`) が `std::filesystem` に移し、`Boost::filesystem` のリンクを外す | その merge の後なら触らない | **本書の PR 3 は、これが済んでから出す。** 本書の PR 2 が先になったら、そこで移す。 pybr は Windows では作らないので §2.3 の問題に当たらない。本書の helper が先に入っていれば使う |
| `src/qlib/DynLib.hpp` / `.cpp` | loader (実装済み、`a1f1144e3`) が持つ。`DynLib::toUTF8(const std::filesystem::path&)` は本書の helper の片方と同じもの | PR 1 が helper を足す | path と UTF-8 の変換は本書の helper のヘッダ 1 か所に置く。本書の PR 1 が `DynLib::toUTF8` を helper に寄せる (呼び出しは `src/libcuemol2_api/plugin.cpp:63,152`) |
| `src/libcuemol2_api/loader.cpp` | plugin の走査は `plugin.cpp` にあり、ここには無い | PR 2 が `boost::filesystem` の include を消す | 競合しない |
| `src/CMakeLists.txt` | pybr の取り込みと rpath | `find_package` と `Boost::filesystem` のリンク | 別の行。衝突しても機械的に直せる |
| `build_scripts/build_libcuemol2_posix/run.sh` | Python runtime の複写先 | Boost の複写を消す | 隣り合う行。後に merge する側が rebase する |
| `tritium/core/CMakeLists.txt`、`collect-cuemol2-runtime.sh` | plugin の複写と staging | Boost の複写を消す | 別の箇所 |
| `src/modules/rendering/{Pov,LuxRend,LuxCore,Mqo,Wbp}SceneExporter.cpp` | §6 (legacy) が plugin に移す (今回の PR ではない) | PR 2 が `boost::filesystem` を移す | 本書の PR 2 を legacy の移動より先に済ませる。逆の順になったら、移動後のファイルで移す |
| `BOOST_FOREACH` のある 61 ファイル | rendering 系などを動かす | PR 5 が range-for に移す | plugin plan の PR が開いていないときに PR 5 を出し、すぐ merge する (§3.5) |
| UXP の `package-manifest.in`、`molwidget/Makefile.in` | §6.4 の 1 が plugin の複写を足す (今回の PR ではない) | PR 3 が Boost を外す | 別の行 |

- 本書の PR 3 が済むと、`docs/architecture/native-plugin.md` §4 の「plugin は Boost の
  コンパイル済みの library にリンクしない」は本体にも成り立つ

---

## 7. 参照

- [`260908-tritium-plugin-system-plan.md`](260908-tritium-plugin-system-plan.md) -- native plugin 化
- `CLAUDE.md` の C++ Rules -- Boost から `std` への移行の方針
