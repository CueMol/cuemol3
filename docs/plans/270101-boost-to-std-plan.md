# libcuemol2 の Boost を std に移す 実装プラン

作成日: 2027-01-01

---

## 1. 目的と前提

### 目的

1. **配布物 (tritium のパッケージ、pymod の wheel) から Boost の dylib / DLL を外す**
   (PR 3)
   - 将来 native plugin を app の外に置く形 (plan は未作成。土台は
     [`../architecture/native-plugin.md`](../architecture/native-plugin.md)) で、
     plugin や本体が Boost の shared library を実行時に解決する必要を無くす

`std` に同じ機能があるものだけを移す (CLAUDE.md の C++ Rules)。`std` に無いものは Boost のまま使う
(§5)。

### 前提

- libcuemol2 のコードは、コンパイル済みの Boost をもう使っていない (`boost::filesystem` は
  `std::filesystem` に移した。path と UTF-8 の変換の約束は
  [`../architecture/fs-path-utf8.md`](../architecture/fs-path-utf8.md))。残っているのは
  `find_package` の components と、配布物への複写
- PR は積まない。1 つ merge してから次を作る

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
   が残るので当てにならない): tritium のパッケージに Boost の shared library が
   無く、起動して scene の読み込みと書き出しができること。`otool -L` / `readelf -d` /
   `objdump -p` で libcuemol2 に Boost への依存が無いこと
   - pymod の wheel は CI の成果物にならない (runner の venv に入れて pytest を回すだけ)。
     CI の pytest が通ることと、手元で wheel を作って中の shared library が libcuemol2 だけで
     あることを見る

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

native plugin の作業 ([`../architecture/native-plugin.md`](../architecture/native-plugin.md)。残りは
[`270101-legacy-exporter-plugin-plan.md`](270101-legacy-exporter-plugin-plan.md)) と設計上の依存は
無いが、PR 3 は同じファイルに触る。

| ファイル | plugin plan | 本書 | 扱い |
|---|---|---|---|
| `src/CMakeLists.txt` | pybr の取り込みと rpath | `find_package` の components | 別の行。衝突しても機械的に直せる |
| `build_scripts/build_libcuemol2_posix/run.sh` | Python runtime の複写先 | Boost の複写を消す | 隣り合う行。後に merge する側が rebase する |
| `tritium/core/CMakeLists.txt`、`collect-cuemol2-runtime.sh` | plugin の複写と staging | Boost の複写を消す | 別の箇所 |

- 本書の PR 3 が済むと、`docs/architecture/native-plugin.md` §4 の「plugin は Boost の
  コンパイル済みの library にリンクしない」は本体にも成り立つ

---

## 7. 参照

- [`270101-legacy-exporter-plugin-plan.md`](270101-legacy-exporter-plugin-plan.md) -- legacy の exporter の native plugin 化
- `CLAUDE.md` の C++ Rules -- Boost から `std` への移行の方針
