# libcuemol2 の native plugin 化と配布の版 (Python 先行) 実装プラン

作成日: 2026-09-08 / 書き直し: 2026-12-14 (目的を「1 回のビルドから複数の版を作る」に変更)

JS/TS 側の plugin の仕組み (react-gui のレジストリを実行時に開き、内蔵 plugin として載せる
部分) は実装済みで、仕様は [`../architecture/tritium_plugin/`](../architecture/tritium_plugin/_index.md)
にある。本書には未実装の項目だけを書く。

---

## 1. 目的と前提

### 目的

**1 回のビルドから、機能の有無が違う版をパッケージの段階で組み立てる。** 版ごとに
libcuemol2 と tritium を作り直して CI の時間を延ばすのをやめる。

版の差にする機能:

| 機能 | 中身 | 本体に残すもの |
|---|---|---|
| Python | 埋め込み CPython (`src/pybr/`、`PythonBridge`) と Python runtime | なし |
| legacy component | POV-Ray / LuxRender / LuxCore / MQO / WBP の scene exporter | PNG / Img / STL / umbreon の exporter |

STL は 3D プリンタ向けに使えるので本体に残す。

C++ のコードを本体から外し、別の shared library (以下 native plugin) にして、起動時に
あれば読む。版の違いは「plugin のファイルを入れるかどうか」だけになる。

### 進め方

| Phase | 内容 |
|---|---|
| **1** | native plugin の仕組み + `pybr` の plugin 化 + Python 入りの版のパッケージ (§3, §4) |
| 2 | legacy component の plugin 化 (§5) |
| 3 | JS/TS plugin の実行時ロード (§6。優先度は低い) |

いっぺんに進めず、Phase 1 で仕組みを 1 本の plugin で通してから Phase 2 に進む。Python を
先にする理由:
- いま `ENABLE_PYTHON_EMBED` で libcuemol2 そのものが別物になる (§4.1)。版の差として
  最もはっきりしている
- `PythonBridge` は singleton でシーンに保存されない。plugin が無い版でシーンが読めなくなる
  心配が無い (legacy は `PovRenderSettings` がシーンに入る。§5.2)
- tritium の TS からは使われていない (§4.1)。TS 側の変更がほぼ要らず、仕組みの検証に集中できる

### 決定済みの前提 (2026-09-01)

| 項目 | 決定 |
|---|---|
| plugin 作者 | 内製 / 共同研究者のみ。サードパーティ配布は考えない |
| 配布元 | CueMol3 開発元のみ |

このため、サンドボックス、署名検証、marketplace、公開 API の凍結、本体の外での plugin の
ビルドは要らない。plugin は本体と同じ repo、同じビルド、同じ tag で作る (§2.3)。

### CI の時間 (2026-12-14 の develop の run: build2 49216486472、Linux 49216486447)

| ジョブ | 全体 | libcuemol2 | tritium のパッケージ | 大きい項目 |
|---|---|---|---|---|
| macOS arm64 | 23m | 2m09s | DMG 55s | UXP GUI 8m43s、react-gui の検査 7m06s |
| macOS x64 | 39m | 3m55s | なし | UXP GUI 25m42s |
| Windows | 26m | 2m43s | NSIS 1m15s | UXP 15m17s |
| Ubuntu 22 | 13m | 1m50s | AppImage + deb 1m49s | react-gui の検査 6m43s |

libcuemol2 は sccache で 2-4 分だが、版ごとにジョブを分けると依存の取得、addon、テスト、
UXP までジョブ全体が増える。plugin 化後は、ビルド 1 回 + 版ごとのパッケージ (1-2 分) で済む。

---

## 2. 共通: native plugin の仕組み (Phase 1 で作る)

### 2.1 現状

- `src/`、`cli/`、`pymod/` に `dlopen` / `LoadLibrary` / `dlsym` / `GetProcAddress` は無い。
  qlib にも動的ロードの helper は無い
- `src/libcuemol2_api/loader.cpp:117-165` の `cuemol2::init` が `molstr::init()` から
  `importers::init()` までを静的に呼ぶ。`pybr::init` は `#ifdef ENABLE_PYTHON_EMBED` の中
- `data/sysconfig.xml:20-22` の `module.dir` は読むコードが無い
- 各 module の `<mod>_regClasses()` / `<mod>_unregClasses()` は mcwrapgen が moddef から
  生成している (`MCWRAPGEN_MODULE`)。plugin の入口からそのまま呼べる
- `ClassRegistry`、`StreamManager` (`registWriter` / `unregistReader`) は実行時の登録と解除を持つ

### 2.2 作るもの

1. **qlib に `DynLib`**: `dlopen` / `dlsym` / `dlclose` と `LoadLibraryW` / `GetProcAddress` /
   `FreeLibrary` の薄いラッパ
2. **plugin の入口** (`extern "C"`):
   - `const char *cuemol_plugin_build_id()`: 本体と同じビルドかの照合用 (版番号 + commit)。
     本体と違えば読まずにログを出す (§2.3 の ABI 制約)
   - `int cuemol_plugin_init(const char *confpath)`: `<mod>_regClasses()` と writer / reader の登録
   - `void cuemol_plugin_fini()`
3. **`loader.cpp` での走査**: 静的な module の init の直後に plugin dir の plugin を読む。
   `fini()` では本体の module の fini より前に、読んだ順の逆で fini を呼び `dlclose` する
   (いまの `pybr::fini()` が最初に呼ばれるのと同じ順)
4. **plugin dir**: libcuemol2 自身の置き場所 (`dladdr` / `GetModuleHandleExW`) からの相対
   `plugins/`。tritium、cuetty、Python module、gtest のどれから読まれても同じ規則で見つかり、
   main からの受け渡し (`apppath` IPC など) が要らない
5. **読むのは起動時の 1 回だけ**: 実行時の有効 / 無効の切り替えは C++ に持ち込まない。
   ADR-0037 (書き出しメニューの gate) の「使えるかは起動時に決まる」という前提を保つ
6. **`use_pybr` 引数**: `cuemol2::init(confpath, reg_view, use_pybr)` の意味を保ち、false なら
   pybr plugin だけ読まない
7. **CMake の helper** `cuemol_add_plugin(<name> ...)`: `add_library(<name> MODULE)`、
   `cuemol2` へのリンク、rpath、`lib/plugins/` (Windows は `bin/plugins/`) への install、
   `-fvisibility=hidden` (入口だけ export) をまとめる

### 2.3 plugin の作り方の規則

- **ABI は本体と同じビルドに縛られる**: plugin は `qlib::ClassRegistry`、`qsys`、Boost の C++
  シンボルに直接依存する。同じコンパイラ、同じ標準ライブラリ、同じ Boost でないと壊れる。
  plugin は本体と同じ CI の実行で作り、同じ tag で出す。本体の外でのビルド (ヘッダの install
  範囲の拡張、`cuemol2Config.cmake` の export) は要らない
- **TS の wrapper**: plugin の `.qif` は、既存の module と同じく `MCWRAPGEN_SCR_WRAPPERS` で
  本体の wrapper table に入る。plugin を入れない版でも table に class が残るだけで無害
  (前例: umbreon 無しのビルドでも `UmbreonSceneExporter` が残る)。同じビルドの table を
  全部の版で使うので、`createWrapper` (`tritium/core/src/cuemol.ts:89-95`) の未登録 class の
  throw に当たる経路は無く、fallback は入れない
- **リンク**: plugin は libcuemol2 にだけリンクし、libcuemol2 が static に取り込んだもの
  (vendored zlib / png / expat / pcre、oneTBB、OIDN) を再リンクしない。2 コピーになると ODR
  違反とヒープの不整合が起き、oneTBB は scheduler が 2 つになる (`src/cmake/tbb.cmake` の
  「in-process の利用者は libcuemol2 だけ」という前提が崩れる)
- **macOS / Linux**: `MB_HAVE_GCC_VIS_ATTR` がコメントアウト (`src/config_cmake.h.in:285-286`)
  で全シンボルが export されているので、libcuemol2 にリンクするだけで解決する。Embree だけは
  自身が hidden で見えない
- **Windows**: `QLIB_API` などの API マクロが付いたシンボルしか `cuemol2.dll` から export
  されない。plugin 側は `LINK_SHARED` を定義して dllimport にする (`src/qlib/qlib.hpp:15`)。
  plugin が使うシンボルにマクロが付いているかは plugin ごとに確かめる
- **並列処理**: plugin は oneTBB を直接使わず `qlib::parallel_for` を使う。Windows で要る
  ときは、`QLIB_API` 付きの非テンプレートの入口を 1 本 export する

---

## 3. Phase 1 の版とパッケージ

### 3.1 版

| 版 | 中身 |
|---|---|
| 標準 | 本体 (+ Phase 2 以降は legacy の有無) |
| Python 入り | 本体 + pybr plugin + Python runtime |

版の名前、release に載せる版の組み合わせ、成果物名 (例 `CueMol3_<ver>_mac_arm64_py`) は
実装前にユーザーと決める (§4.5)。

### 3.2 パッケージ

- `tritium/packaging/collect-cuemol2-runtime.sh` に版の指定 (例 `--with-python`) を足す。
  指定があるときだけ pybr plugin と Python runtime を staging し、無ければどちらも入れない
- いまの検査 (`collect-cuemol2-runtime.sh:110-117`: libcuemol2 が libpython にリンクして
  いたら停止) は、「libcuemol2 は libpython にリンクしない」の確認として残す。加えて、
  pybr plugin を入れるのに Python runtime が無ければ停止する
- macOS: Python runtime の `.dylib` / `.so` が `build/afterPack.js` の deep ad-hoc 署名に
  入ることを確かめる
- CI: 版ごとの違いはパッケージの step だけにする。ビルドの step (libcuemol2、addon、テスト、
  UXP) は 1 回。パッケージの step を版の数だけ並べる

---

## 4. Phase 1: `pybr` を plugin にする

### 4.1 現状

- **libcuemol2 そのものが変わる**:
  - `src/pybr/CMakeLists.txt` は `add_library(pybr STATIC)` で、`Python3::Python` (libpython)
    と `Boost::filesystem`、あれば `Python3::NumPy` にリンクする
  - `src/CMakeLists.txt:256-258` で `add_subdirectory(pybr)`、`:308-310` で libcuemol2 に
    取り込む。このため libcuemol2 が libpython に load 時の依存を持つ
  - `ENABLE_PYTHON_EMBED` は `src/config_cmake.h.in:107` の `#cmakedefine` で、
    `loader.cpp` (`:91`, `:147-151`, `:172`) と `cli/cli_main.cpp` (`:28`, `:421-431`) が見ている
- **有効になる条件**: `build_scripts/build_libcuemol2_posix/run.sh:71-91` が、Windows と
  CLI だけのビルドでは OFF、それ以外では `$EMBED_PYTHON_ROOT` があるときだけ ON にする。
  `build_scripts/Taskfile.yml:15-16` は `~/tmp/proj64_deplibs/python` があれば自動で渡す。
  CI は渡していないので常に OFF
- **Python runtime**: 手元の `~/tmp/proj64_deplibs/python` は Python 3.12.12 で、
  `--prefix=/install` の build 引数から python-build-standalone 系と見られる (入手元は未確認)。
  `run.sh:173-176` が install 先の `lib/python` に複写する
- **Python home の探し方** (`src/pybr/pybr.cpp:65-80`): sysconfig の dir から
  `../lib/python`、次に `python`。module の検索パスは `lib/python3.12` を決め打ちしている
- **パッケージ**: Python runtime の staging は未実装で、embed 版の libcuemol2 はパッケージで
  止める (`docs/architecture/tritium-packaging-renovation.md:152-177`)
- **使っている所**: tritium の TS からは `PythonBridge` を呼んでいない。使うのは cuetty の
  対話 shell (`cli/cli_main.cpp:421-431`、`pybr::PythonBridge::getInstance()` を直接呼ぶ) と
  UXP GUI だけ。`PythonBridge.qif` の API は `runFile` / `runFile2` / `runFile3` / `runString`
- **pybr の script**: `src/pybr/scripts/*.py` を `data/python/cuemol` に install する。
  `povrender.py` は POV-Ray の exporter を使う (Phase 2 で legacy が無い版では動かない)

### 4.2 変更

1. **pybr を plugin にする**: `cuemol_add_plugin(pybr ...)` にし、`cuemol2` と
   `Python3::Python` (+ NumPy) にリンクする。libcuemol2 からは pybr と libpython への依存が
   消える。`ENABLE_PYTHON_EMBED` は「pybr plugin を作る」という意味だけになり、
   `config_cmake.h.in` の define と `loader.cpp` の `#ifdef` を消す
2. **rpath**: plugin (`lib/plugins/`) から libcuemol2 と Boost へは `@loader_path/..`、
   libpython へは `@loader_path/../python/lib` (Linux は `$ORIGIN` 版)。libcuemol2 の
   `$ORIGIN/../lib/python/lib` (`src/CMakeLists.txt:332-335`) は消す
3. **cuetty の対話 shell**: `pybr::PythonBridge` を直接呼ばず、`ClassRegistry` から
   `PythonBridge` の singleton を名前で引いて呼ぶ。そのために `runInteractiveShell` を
   `PythonBridge.qif` に足す。class が無ければいまと同じ warning を出す。cuetty から
   `ENABLE_PYTHON_EMBED` の分岐が消える
4. **パッケージ** (§3.2): `--with-python` で pybr plugin と Python runtime を staging する。
   Python runtime の置き場所は、`findPythonHome` (sysconfig の dir からの相対) と plugin の
   rpath の両方を満たすように決める (§4.5)
5. **CI**: Python runtime を CI で取得する (§4.5)。macOS (arm64 / x64) と Linux の
   `build_posix` で pybr plugin を作り、パッケージの step で 2 つの版を作る。Windows は
   いまも Python が OFF なので Phase 1 では対象外 (仕組みの `DynLib` は Windows でも作る)
6. **手元のビルド**: `Taskfile.yml` の自動検出は「pybr plugin を作る」に変わる。
   `task run_tritium` はビルドツリーの plugin を読む

### 4.3 テスト

- C++ (gtest): plugin の読み込み 1 件。テスト専用の小さな plugin (ダミーの class を登録する)
  をビルドし、plugin dir にあれば init 後に class が登録されること、dir が無くても init が
  失敗しないこと、build id が違えば読まないことを確かめる
- pybr: CI に Python runtime が入ったら、pybr plugin を読んで `runString` が動くことを 1 件
- パッケージ: 標準の版の libcuemol2 と staging 結果に libpython への依存が無いことは、
  §3.2 の検査がパッケージのたびに確かめる

### 4.4 やること (順番)

1. `DynLib`、plugin の入口、`loader.cpp` の走査、テスト用 plugin と gtest
2. pybr の plugin 化 (CMake、rpath、`config_cmake.h.in`、`loader.cpp`、cuetty)
3. `collect-cuemol2-runtime.sh` の `--with-python` と Python runtime の staging
4. CI に Python runtime と 2 つの版のパッケージを足す

### 4.5 実装前に決めること

1. 版の名前、release に載せる版、成果物名
2. CI での Python runtime の入手元 (python-build-standalone の release を固定し、
   CueMol/build_scripts の third-party mirror に置く、など) と、Python の版 (いまは 3.12 決め打ち)
3. パッケージ内の Python runtime の置き場所 (`findPythonHome` を変えるかどうか)
4. tritium で Python 入りの版に何を出すか。いまは TS から `PythonBridge` を呼ぶ所が無いので、
   Phase 1 の Python 入りの版で増えるのは cuetty の対話 shell だけになる

---

## 5. Phase 2: legacy component を plugin にする

### 5.1 対象

| 書き出し | handler 名 | ファイル (`src/modules/rendering/`) |
|---|---|---|
| POV-Ray | `pov` | `PovSceneExporter.*`、`PovDisplayContext.*`、`PovSilBuilder.cpp` |
| LuxRender | `luxrend` | `LuxRendSceneExporter.*`、`LuxRendDisplayContext.*` |
| LuxCore | `luxcore` | `LuxCoreSceneExporter.*`、`LuxCoreDisplayContext.*` |
| MQO | `mqo` | `MqoSceneExporter.*`、`MqoDisplayContext.*` |
| WBP | `wbp` | `WbpSceneExporter.*` (`MqoDisplayContext` を使うので MQO と一緒に動かす) |

登録は `render.cpp:42-48` で、umbreon 以外は無条件。

### 5.2 本体に残すもの / 制約

- **共有の土台は本体に残す**: `FileDisplayContext` (`RENDER_API` あり)、`RendIntData`
  (`RENDER_API` あり)、`MeshData` と `GraphEdge` (header だけ)。STL と umbreon が使っている
- **`PovRenderSettings` は本体に残す**: class は `RenderSettings.hpp:26` / `RenderSettings.cpp`
  にあり、本体の `RenderSettings` が直接作って持っている (`RenderSettings.cpp:88`、
  `RenderSettings.qif:77` の `povray` property)。シーンの appdata に `<povray type="PovRenderSettings">`
  として保存される (`docs/architecture/scene-app-data.md`)。設定の値だけの class なので、
  本体に残せば legacy が無い版でもシーンの読み書きは変わらない
- **輪郭線とエッジの処理**: `RendIntData` の `calcSilEdgeLines` / `buildAABBTree` /
  `writeSilhLines` などを使うのは POV と LuxRender だけ。Phase 2 では本体に残す (動かしても
  サイズの得は小さい)
- **シーンの読み込み**: exporter はシーンに保存されないので、plugin が無い版でも読み込みに
  影響しない。なお、未知の object / renderer の type は読み込み全体を止める
  (`Scene::objectReadFrom`、`RendererFactory::create`)。plugin が renderer や object を足す
  ときはこれを直す必要があるが、Phase 2 の対象には無い
- **`data/default_style.xml:383-524`** の `<setting type="pov">` と POV の material 定義は残す
  (legacy が無い版では読まれないだけ)
- **Windows**: plugin の class は `FileDisplayContext` と `RendIntData` を継承 / 利用するので
  dllexport の土台はある。`PovDisplayContext.cpp` が使う `qsys::SceneManager` / `StyleMgr`、
  `libpng` (`PovDisplayContext.cpp:1149`。本体に static に入っている) が Windows の plugin から
  見えるかは実装時に確かめる。見えないものは本体側で export するか plugin 側の実装を変える
- **UXP GUI** も POV-Ray / Lux / WBP を使う (`uxp_gui/cuemol2/base/content/fileopen.js:834-897`、
  `povrender.js:203` ほか)。UXP のパッケージには legacy plugin を常に入れる

### 5.3 tritium 側

LuxRender / LuxCore / WBP は TS から参照されていない。MQO と POV-Ray は参照されていて、
legacy が無い版では次を隠す必要がある。いまの TS にはレンダリングの backend や書き出しを
plugin から足す仕組みが無く、どれも静的な一覧なので、**本体の TS のまま、起動時の
capability (`getAvailableSceneExporters` が返す handler 名) で隠す**。前例は umbreon の扱い
(`RenderWindowApp.tsx:112-114`、`catalog/ops/renderOps.ts:57`)。

| 場所 | いま |
|---|---|
| 書き出しメニュー (`menuTemplate.ts:189,191`) | ADR-0037 で隠れる (確かめるだけ) |
| コマンド (`useFileCommands.ts:135,137`) | 無条件に登録。メニューから隠れても実行はできる |
| render window の backend (`backends/index.ts`、`data/renderBackends.ts`) | POV-Ray は常に一覧にあり、既定値 (`DEFAULT_RENDER_BACKEND = "povray"`) かつ fallback (`sceneRenderSettings.ts:236-249`)。既定値と fallback を umbreon に変える必要があり、umbreon も無いビルドの扱いを決める |
| 設定画面の POV-Ray の行 (`settingsConfig.ts:189-200`) | 無条件 |
| op catalog の `export_scene` (`editOps.ts:646`) と PyMOL console の `save` (`saveCommands.ts:35-38`) | `pov` / `mqo` を常に受ける。`renderOps.ts` の umbreon と同じく capability で enum から外す |
| POV-Ray 本体 (`bundle_apps/povray`) | legacy が無い版では同梱しない |

### 5.4 やること

1. `cuemol_add_plugin(legacy ...)` に 5 つの exporter を移し、`render.cpp` / `render.moddef`
   から外す
2. tritium の capability による非表示 (§5.3)
3. パッケージに `--with-legacy` を足し、legacy plugin と POV-Ray 本体の同梱を連動させる
4. テスト: plugin が無い版で `getInfoJSON2()` に `pov` が出ないこと、ある版で出ること (C++ 1 件)。
   TS は capability で POV-Ray が消える経路を 1 件
   POV-Ray の書き出し (`rendering/PovDisplayContext.cpp` ほか) の中身には、今テストが無い。plugin に出す前に、
   書き出しの契約を最小限の gtest で固定する。隠線と輪郭線 (`rendering/RendIntData.cpp` の `calcSilhIntrsec` と
   `writeSilhLines`) も同じ。使うのは POV-Ray と LuxRender だけで、可視の判定と輪郭の交点にテストが無い

---

## 6. Phase 3: JS/TS plugin の実行時ロード (優先度は低い)

JS/TS の内蔵 plugin はビルド時に bundle に入っている。版の差を JS/TS 側にも持たせたくなった
とき、または共同研究者の plugin をアプリと別に配りたくなったときに着手する。

- **障害**: レジストリ (`CmdId`、`CommandMap`、`menuTemplate`、`VIEW_PANES`、worker service
  の `import.meta.glob`) がコンパイル時に閉じている。実行時に読んだ ESM に React を共有させる
  には react / react-dom の external 化と import map が要る。plugin が任意の React / CSS を
  持ち込むと form-kit の規約 (`docs/migration/ui-style-guide.md`) が崩れるので、UI は schema
  駆動 (`features/inspector/SchemaSection` の一般化) を既定にする
- **置き場所の制約**: macOS は `.app` の中に足すと署名の seal が壊れる、Windows は Program
  Files で書き込めない、Linux の AppImage は read-only。書けるのは `app.getPath('userData')`
  だけ。userData に置けるのは JS/TS の plugin に限る (native は署名と DLL 解決の都合で同梱のみ)
- **renderer からの読み込み**: dev は `http://localhost`、パッケージ版は `file://` なので、
  main に custom protocol (例 `cuemol-plugin://`) を 1 本登録して経路をそろえる
- **復旧路**: plugin を全部無効にして起動する safe mode を最初から入れる

---

## 7. やらないこと

- **配布サイズを減らすための分割**: libcuemol2 の C++ のコードは 12.8 MB しかなく
  (dylib 65 MB の内訳は OIDN の学習済み重み 44.4 MB + Embree 4.9 MB + `__text` 12.8 MB +
  `__LINKEDIT` 7.0 MB)、目的にしない。分割は版の差にする機能に限る
- **umbreon の plugin 化**: Electron の renderer の中で大きな確保 (GI + OIDN) が Chromium の
  PartitionAlloc の上限で crash する問題は、in-process である限り変わらない
- **C++ plugin の実行時の有効 / 無効の切り替え** (§2.2 の 5)
- **本体の外での plugin のビルド** (§2.3)
- **`createWrapper` の未登録 class の fallback** (§2.3)

---

## 8. 参照

- [`../architecture/tritium_plugin/`](../architecture/tritium_plugin/_index.md) -- JS/TS の内蔵 plugin の仕組み (実装済み)
- [`../architecture/tritium-packaging-renovation.md`](../architecture/tritium-packaging-renovation.md) -- パッケージの現状、embed Python の扱い (`:152-177`)
- [`../architecture/scene-app-data.md`](../architecture/scene-app-data.md) -- レンダリング設定のシーンへの保存
- [`../migration/adr/ADR-0037-scene-export-capability-gate.md`](../migration/adr/ADR-0037-scene-export-capability-gate.md) -- 書き出しメニューの capability gate
- 前例: napari (`npe2` のマニフェスト)、ChimeraX (`bundle_info.xml` + toolshed)、VSCode の拡張機構
