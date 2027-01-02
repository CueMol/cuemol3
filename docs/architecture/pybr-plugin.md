# pybr plugin (埋め込みの Python)

libcuemol2 に埋め込む CPython (`src/pybr/`、`PythonBridge`) は、libcuemol2 本体ではなく
[native plugin](native-plugin.md) として作る。libcuemol2 は libpython にリンクしない。Python の
有無は「`plugins/pybr/` があるかどうか」だけで決まる。

Python を「主」にして libcuemol2 を使う Python module (`pymod/`) とは別のもの (§6)。

## 1. ディレクトリの中身

plugin が要るものは、全部 plugin のディレクトリに入っている。

```
<libcuemol2 の隣>/plugins/pybr/
  pybr.so                  plugin (libpython と NumPy にリンク)
  python/                  Python runtime (python-build-standalone + NumPy)
  scripts/cuemol/          cuemol の Python package (python-api.md)
  scripts/cuemol/scripts/  同梱の解析スクリプト
  scripts/cuemol/wrappers/ mcwrapgen が生成した class ごとの wrapper
```

- plugin は自分の置き場所 (`dladdr`) から `python/` と `scripts/` を見つける。sysconfig の場所には
  よらない
- libpython は plugin の rpath (`@loader_path/python/lib`、Linux は `$ORIGIN/python/lib`) で
  `python/lib/` から読む

Windows は rpath が無いので、runtime の最上位の DLL (`python3XY.dll`、`python3.dll`、
`vcruntime140*.dll`) だけを `pybr.dll` の隣に置く。残りは同じ `python/` の下。

```
<cuemol2.dll の隣>\plugins\pybr\
  pybr.dll
  python3XY.dll ほか       runtime の最上位の *.dll
  python\                  Lib\ (標準ライブラリ)、DLLs\ (拡張 module) など
  scripts\cuemol\
```

- libcuemol2 は plugin を `LOAD_WITH_ALTERED_SEARCH_PATH` で開く (native-plugin.md §3) ので、
  `pybr.dll` の隣の DLL は追加の仕組み無しで見つかる。loader は plugin の中身を知らない。
  `python\` の下は DLL の検索先にならないので、DLL をそこに置いたままでは読めない
- delay load は使えない (pybr は `_Py_NoneStruct` などのデータを import する)
- 拡張 module (`.pyd`) が参照する `python3XY.dll` は、読み込み済みのものが名前で解決される

## 2. 初期化

`cuemol_plugin_init` -> `pybr::init` (`src/pybr/pybr.cpp`)。

- `PyConfig_InitIsolatedConfig` で始める (環境変数と利用者の site を見ない。signal handler を
  入れない)。`home` は `python/`、module の検索パスは次の 4 つだけ:
  `python/lib/pythonX.Y`、その `lib-dynload`、`site-packages`、`scripts/`。`X.Y` は
  `PY_MAJOR_VERSION` / `PY_MINOR_VERSION` から作る。Windows の runtime は配置が違い、
  `python\Lib`、`python\DLLs`、`python\Lib\site-packages`、`scripts\` になる
- home と検索パスは wide の文字列で Python に渡す (Windows では path の native の形で、
  narrow の code page を経由しない。日本語を含む install 先でも動く)
- CueMol の binding は、interpreter の内蔵 module `_cuemol_internal` として登録する
  (`PyImport_AppendInittab`)
- stdout / stderr は CueMol のログに流す
- **初期化に失敗しても process を終わらせない**。ログに理由を出して init が失敗を返し、本体は
  plugin 無しで起動を続ける (runtime が無い、壊れている、など)
- **class (`PythonBridge`) の登録は、interpreter の初期化が成功した後**。「`PythonBridge` の
  class がある」は「Python が使える」を意味する。host はこれで Python の有無を判断する
  (cuetty、UXP GUI の `hasClass("PythonBridge")`)
- fini は class の登録を外してから `Py_Finalize` を呼ぶ。plugin の library は外さない
  (native-plugin.md §3)

`cuemol2::init(confpath, reg_view, use_pybr)` の `use_pybr` が false なら、この plugin は読まれ
ない (native-plugin.md §3)。

## 3. `PythonBridge`

scriptable な singleton (`PythonBridge.qif`)。`runFile` / `runFile2` / `runFile3` / `runString` /
`callFunction` / `runInteractiveShell`。

- `callFunction(module, 関数, 引数)` は、文字列 1 つを渡して文字列を受け取る。Python の例外は `型: message` の例外に
  なる。tritium はこれだけを使う ([`python-api.md`](python-api.md) §6)
- `runString` は、Python の code が捕まえられない例外を出したら例外を投げる (traceback はログに
  出る)。呼び出し側は失敗を知ることができる
- `sys.argv` は `PySys_SetObject` で設定する
- `runFile` の path は UTF-8。Windows では wide に直して開く (narrow の `fopen` は ANSI code
  page で読むので、日本語を含む path の script が開けない)

TS の wrapper (`PythonBridge.ts`) は、plugin の有無にかかわらず本体の wrapper table に入る
(同じビルドの table を全部の版で使う)。table は `cuemol2` の POST_BUILD が作るので、
`cuemol2` から `pybr_generate_nodejs_wrappers` への依存を張ってある (`src/pybr/CMakeLists.txt`)。

## 4. `cuemol` package

同梱するのは **pymod と同じ package** (`pymod/python/cuemol/`)。複製は持たない。

- `internal.py` が、拡張 module (`cuemol_internal._cuemol_internal`、pymod) を試し、
  無ければ内蔵 module (`_cuemol_internal`、pybr) を使う。埋め込みと拡張 module の違いは
  ここだけ
- `__init__.py` の `initCueMol` の呼び出しは、埋め込みでは起きない (内蔵 module の
  `isInitialized()` は常に True)
- `wrappers/` には、libcuemol2 のビルドが生成した全 module の wrapper
  (`<build>/python/wrappers/`) を入れる。`pymod/python/cuemol/wrappers/` (pymod のビルドが
  残す、git に入らない複写) は使わない

## 5. ビルド

- CMake の option `ENABLE_PYTHON_EMBED` は「pybr plugin を作る」という意味。C++ の define は無い。
  `BUILD_PYTHON_BINDINGS` (Python の wrapper の生成) と NumPy が必須
- `build_scripts/build_libcuemol2_posix/run.sh` (手元の task、posix の CI) と
  `build_libcuemol2_win.bat` (Windows の CI) は、`EMBED_PYTHON_ROOT` が runtime のディレクトリを
  指していれば plugin を作る。`Taskfile.yml` は `<deplibs>/python` があれば自動で渡す。
  Windows では、無ければ Python の binding ごと OFF になる
- **runtime の取得**: `task download_embed_python` (`build_scripts/download_embed_python/run.sh`)。
  python-build-standalone の `install_only` の archive を upstream の GitHub release から取得して
  sha256 を照合し、`pip` で NumPy を入れて `<deplibs>/python` に置く。版と checksum は
  `build_scripts/deplibs.env` の `EMBED_PYTHON_*`
- CMake には runtime の artifact (実行ファイル、include、library、NumPy の include) を明示して渡す。
  FindPython は、その CMake の版が知っている Python の版しか探さないため
- install 先: `lib/plugins/pybr/` に plugin と `scripts/`。`run.sh` が runtime を
  `lib/plugins/pybr/python/` に複写し、埋め込みでは使わない部分を削る: `bin/` (launcher)、
  `include/`、`share/`、pip、Tcl/Tk と tkinter / idle、テスト、static の config。121 MB が
  80 MB になる。ビルドが使うのは `EMBED_PYTHON_ROOT` の側で、そちらには触らない。配布
  パッケージに入るのは、この削った複写
- **Windows の install**: runtime の複写と削減は CMake の install が行う (`src/pybr/CMakeLists.txt`。
  `run.sh` と bat の両方に効かせるため)。最上位の DLL を `bin\plugins\pybr\` に、残りを
  `bin\plugins\pybr\python\` に入れ、launcher、`include\`、`libs\`、`Scripts\`、`tcl\`、pip、
  tkinter / idle、テストを除く
- **ビルドツリー**も同じ形にする (install 前に走る ctest のため): `pybr` の POST_BUILD が、
  `scripts/cuemol/` に package と wrapper を複写し、`python` を runtime への link にする
  (`src/pybr/link_runtime.cmake`。posix は symlink、Windows は junction。Windows の symlink は
  権限が要る)。Windows では最上位の DLL も `pybr.dll` の隣に複写する
- **pybr 自身の class の export**: `PYBR_API` は `PYBR_EXPORTS` を定義したときだけ dllexport に
  なる。pybr の target が定義する
- **tritium の addon のビルドツリー**: `tritium/core/scripts/sync_native_plugins.sh` が、install 先の
  `lib/plugins/` を addon の `build/lib/plugins/` に写す。`python/` だけは symlink にする (大きい
  ため。開発用)。plugin の library は必ず複写にする (symlink だと `@loader_path` が install 先を
  指し、2 つ目の libcuemol2 が読まれ得る)
- **CI**: macOS (arm64 / x64)、Linux、Windows の job が runtime を取得して plugin を作り、
  テストを走らせる。Windows の gtest は DLL のある場所を PATH に集めるが、runtime の取得元と
  plugin のディレクトリは除く (PATH に `python3XY.dll` があると、plugin が自分のディレクトリから
  見つけられなくてもテストが通ってしまう)

## 6. host ごとの扱い

| host | pybr plugin |
|---|---|
| cuetty | あれば `--interactive` で対話 shell を起動する。`ClassRegistry` から `PythonBridge` を名前で引く。無ければ warning を出して続ける |
| tritium (addon) | あれば起動時に読む (手元のビルドツリー、Python 入りの版のパッケージ。§8)。`PythonBridge` から Python のコマンドを op にする ([`python-api.md`](python-api.md) §6) |
| Python module (`pymod`) | 読まない (`use_pybr=false`)。既に動いている Python の中で、埋め込みの Python を初期化してはいけない |
| UXP GUI | 読まない (bundle が plugin を複写しない)。CI と配布の UXP は Python 無し |

pymod と pybr は、C++ の binding のソース (`src/pybr/` の `wrapper.cpp`、`convert.cpp`、
`methodobj.cpp`、`wrapper_ndarray.cpp`) と `cuemol` package を共有する。pybr だけにあるのは、
interpreter を起動する `pybr.cpp` と `PythonBridge.cpp`。

## 7. テスト

`src/tests/plugin/test_plugin.cpp` の `PluginTest.PybrRunsPythonWithNumpyAndCuemol`
(plugin を作るビルドだけ)。`cuemol2::init` が読んだ pybr plugin で、`PythonBridge.runString` から:

- `import numpy` が動く (Linux では、plugin を `RTLD_GLOBAL` で開いていないと失敗する)
- `import cuemol.scripts` と `internal.getService("SceneManager")` が動く (package、スクリプト、生成された wrapper が
  同梱されている)
- Python の例外が、呼び出しの失敗として伝わる

## 8. 配布 (Python 入りの版)

tritium のパッケージは 2 つの版を作れる。違いは pybr plugin のディレクトリを入れるかどうか
だけで、libcuemol2 と app の code は同じビルドのもの。

| 版 | 作り方 | installer の名前 |
|---|---|---|
| 標準 | `task package_tritium` | `CueMol3-<ver>-macOS-arm64-Installer.dmg` など |
| Python 入り | `task package_tritium PLUGINS=pybr` (Windows は `CUEMOL_PLUGINS=pybr` を付けて `packaging/package.sh --win --x64`) | `CueMol3-<ver>-macOS-arm64-py-Installer.dmg`、`CueMol3-<ver>-Linux-x64-py.AppImage` / `.deb`、`CueMol3-<ver>-Windows-x64-py-Setup.exe` |

- `packaging/package.sh` が環境変数 `CUEMOL_PLUGINS` (空白区切りの plugin 名) を読み、
  `collect-cuemol2-runtime.sh --with-plugin <name>` に渡す
- **staging は plugin の中身を知らない**: 指定された `<prefix>/lib/plugins/<name>/` を、staging
  した libcuemol2 の隣 (`@cuemol/core/build/lib/plugins/<name>/`) に丸ごと複写するだけ。
  指定の無い plugin は、ビルドツリーにあっても入れない。plugin が無い、または最上位に
  symlink がある (開発用の mirror) ときは停止する
- plugin は install 先から取る (addon のビルドツリーは runtime を symlink にしている)
- `collect-cuemol2-runtime.sh` は、libcuemol2 が libpython にリンクしていたら停止する
  (plugin 化の前のビルドを package しないための確認)
- Windows の開発用の addon のビルドツリーには plugin を写していない (`tritium/core/CMakeLists.txt`
  の Windows の枝は `bin\*.dll` だけを写す)。Windows で Python が入るのは、install 先 (cuetty) と
  Python 入りの版のパッケージ
- **CI**: パッケージを作る job (`build2.yml` の macOS arm64 と Windows、`build_linux.yml` の Ubuntu。develop、
  tag、手動実行のとき) が、標準の版の後にもう 1 回パッケージして Python 入りの版を作る。
  ビルドは 1 回で、増えるのはパッケージの step だけ。標準の版の検査 (headless の
  `tritium_cli`、`install.sh`) が済んでから作る (unpack された app を置き換えるため)
  - 検査: パッケージした app の `tritium_cli --headless` を動かし、stderr に
    `Plugin> loaded pybr` が出ること。app 自身の実行ファイル (Node として動く Electron) の
    中で、plugin が自分のディレクトリの runtime を見つけて Python を起動できたことを見る。
    Linux では、`RTLD_GLOBAL` が Electron の中でも効くこと (起動時に NumPy を import する) の
    確認を兼ねる
  - Windows の検査は、PATH を system のディレクトリだけにして実行する (ほかの Python の DLL が
    代わりに読まれないようにする)
  - artifact は `CueMol3_<ver>_mac_arm64_py`、`CueMol3_<ver>_linux_x64_py`、
    `CueMol3_<ver>_win_x64_py`。release には、標準の
    版と同じ step が両方を載せる (macOS は artifact を全部載せ、Linux は `release/` の
    AppImage と deb を全部載せる)
  - installer が 1 件である前提の step (`install.sh` の検査、checksum、`build_scripts/install.sh`
    自身) は `*-macOS-arm64-Installer.dmg` を見るので、`-py-Installer.dmg` には当たらない
- 自動更新は、入っている plugin に合う installer を選ぶ ([`auto-update.md`](auto-update.md) §2)

### 実地で確かめていないこと (Windows)

- Python 入りの installer を実際に install すること、標準の版と Python 入りの版を上書き install
  したときに `plugins\pybr` が正しく入れ替わること、自動更新での受け渡し。確かめたのは、
  installer の作成と、unpack された app で Python が起動するところまで
