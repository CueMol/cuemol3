# Boost の使い方と配布

libcuemol2、tritium の addon、pymod、UXP の component は、Boost のコンパイル済みの library に
リンクしない。Boost は header だけを使う。コンパイル済みの library を使うのは cuetty の
`program_options` だけで、配布物に入る Boost の shared library もそれ 1 つである。

## 約束

- `std` に同じ機能があるものは `std` を使う (`CLAUDE.md` の C++ Rules)。`boost::filesystem`、
  `boost::unordered_map`、`boost::math::isfinite`、`BOOST_FOREACH` などは `std` に移した
- `std` に無いものは Boost のまま使う。いま使っているもの:
  - **header だけ**: `circular_buffer` (`qlib/ChunkDelimFilter.hpp`、`qlib/Base64Stream.hpp`、
    `qsys/MouseEventHandler.hpp`)、`property_tree` (`qsys/MultiGradient.cpp`)、`zip_iterator` /
    `tuple` (`molstr/SelAroundImpl2.cpp`、`molstr/AtomPosMap2.cpp`、CGAL の定型)、`multi_array`
    (UXP の `ThebesTextRender`、`NullTextRender`)、BALL 由来の `math::quaternion` / `sinc` /
    `sinhc`。CGAL も Boost の header を要る
  - **コンパイル済み**: cuetty (`cli/cli_main.cpp`) の `program_options`
- libcuemol2 と、それを load するもの (addon、pymod、UXP の component、native plugin) に、
  コンパイル済みの Boost への依存を足さない。足すと、その library をすべての配布物に入れ直す
  ことになる

## ビルド

- `src/`、`tritium/core/`、`pymod/` の `CMakeLists.txt` は `find_package(Boost REQUIRED)` で
  include path だけを得る (components なし)。Boost の header を使う target は `Boost::boost` に
  リンクする
- `cli/CMakeLists.txt` だけが `COMPONENTS program_options` を求め、`Boost::program_options` に
  リンクする。deplibs の Boost は shared だけなので (`link=shared`)、static にはしていない

## 配布

- libcuemol2 の install prefix (`cuemol2/lib`、Windows は `cuemol2\bin`) に Boost を写すのは
  cuetty のビルド (`build_scripts/build_cuetty_posix/run.sh`、`run_win.bat`) だけで、写すのは
  `program_options` だけ。Linux の cuetty の tarball (`package_cuetty_linux.sh`) も同じ
- その dir は cuetty の Boost と共用なので、ほかの配布物は libcuemol2 を名前で写す
  (dir を丸ごと写さない): tritium の addon (`tritium/core/CMakeLists.txt` の `copy_dylibs`)、
  pymod (`pymod/CMakeLists.txt` の `install(FILES ...)`)、UXP (`molwidget/Makefile.in`)、
  Linux の headless の tarball (`package_headless_linux.sh`)
- packaging のスクリプトは feature branch の push (`BUILD_MODE=quick`) では走らない。これらを
  変えたら、merge の前に `gh workflow run build2.yml --ref <branch>` と `build_linux.yml` の
  `workflow_dispatch` で full build を回す

## 関連

- [`fs-path-utf8.md`](fs-path-utf8.md) -- `boost::filesystem` から移すときに要った、UTF-8 の
  文字列と `std::filesystem::path` の変換の約束
- [`native-plugin.md`](native-plugin.md) -- plugin が Boost のコンパイル済みの library に
  リンクしない約束
