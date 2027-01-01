# libcuemol2 の native plugin

libcuemol2 の一部を別の shared library (native plugin) にして、起動時にあれば読む仕組み。
1 回のビルドから、機能の有無が違う版をパッケージの段階で作るための土台になる。最初の plugin は
埋め込みの Python で、版とパッケージもそこにある ([`pybr-plugin.md`](pybr-plugin.md))。次に
plugin にする予定のものは legacy の scene exporter
([`../plans/270101-legacy-exporter-plugin-plan.md`](../plans/270101-legacy-exporter-plugin-plan.md))。
JS/TS 側の内蔵 plugin は別の仕組みで、[`tritium_plugin/`](tritium_plugin/_index.md) にある。

本体が配る plugin は pybr の 1 つ (ほかにテスト用の plugin が 2 つある)。

## 1. plugin の形と置き場所

- plugin は 1 つにつき 1 ディレクトリ `<plugin dir>/<name>/`。中の shared library は
  `<name>.so` (macOS も `.so`。Windows は `<name>.dll`)
- その plugin だけが要るファイルは、全部そのディレクトリに入れる。plugin は自分のディレクトリの
  外のファイルを、本体のライブラリ以外は参照しない。ディレクトリを丸ごと複写すれば足せ、
  消せば外せる
- **plugin dir は libcuemol2 の shared library の隣の `plugins/`**。libcuemol2 が自分の
  置き場所 (`dladdr` / `GetModuleHandleExW`) から決めるので、tritium、cuetty、Python module、
  UXP GUI のどれから読まれても同じ規則で見つかり、host からの受け渡しは無い。ビルドツリーでも
  install 先でも同じ (`lib/plugins/<name>/`、Windows は `bin/plugins/<name>/`)

## 2. 入口

plugin は `extern "C"` の関数を 3 つ export する (`src/libcuemol2_api/plugin_api.hpp`)。

| 関数 | 役割 |
|---|---|
| `const char *cuemol_plugin_build_id()` | `CUEMOL_PLUGIN_BUILD_ID` を返す |
| `int cuemol_plugin_init(const char *confpath)` | class や stream handler を登録する。0 で成功 |
| `void cuemol_plugin_fini()` | init の取り消し |

**build id** は `STRPRODUCTVER "+" STRBUILD_ID` (版番号 + commit)。本体も plugin も、同じ
生成ヘッダ `<build>/src/version.hpp` から作る。plugin は `qlib::ClassRegistry` や `qsys` の C++ の
class を直接使うので、本体と同じビルドでないと動かない。本体は、自分と build id が違う plugin を
読まない。

- `version.hpp` の commit は手元の増分ビルドでは更新されない。手元では本体と plugin が同じ
  ヘッダを使うので常に一致し、照合は何も守らない。正しく効くのは CI と release (新規 checkout)

## 3. 読み込み

`cuemol2::init` が、組み込みの module の init の後に、plugin dir の plugin を読む
(`src/libcuemol2_api/loader.cpp`、実体は `plugin.cpp` の `cuemol2::loadPlugins`)。

- 読むのは起動時の 1 回だけ。実行時の有効 / 無効の切り替えは無い
- 探す場所は一覧で渡す。いまの一覧は plugin dir の 1 か所。無いディレクトリは飛ばす
- 各ディレクトリの中は名前の順に読む。同じ名前が 2 度出たら、先のものだけを読む
- `cuemol2::init(confpath, reg_view, use_pybr)` の `use_pybr` が false なら、`pybr` という名前の
  plugin を読まない。Python module (`pymod`) が false で呼ぶ: 既に動いている Python の中で、
  埋め込みの Python を初期化してはいけない
- 次のどれかに当たる plugin は、ログに理由を出して読まない。本体の起動は続く:
  開けない、入口が欠けている、build id が違う、init が 0 以外を返すか例外を投げる
- `cuemol2::fini` は、本体の module の fini より前に、読んだ順の逆で plugin の fini を呼ぶ
- **library は外さない** (`dlclose` / `FreeLibrary` を呼ばない)。plugin が自分で別の library を
  読んでいる場合 (埋め込みの Python の拡張 module など)、plugin だけ外すと参照が壊れる
- POSIX では `RTLD_NOW | RTLD_GLOBAL` で開く。plugin が読み込む code が、リンクせずに
  グローバルの scope のシンボルに頼る場合がある (Python の拡張 module と libpython)。
  Windows では `LOAD_WITH_ALTERED_SEARCH_PATH` で開き、plugin が依存する DLL を plugin の
  ディレクトリから先に探す

動的ロードの薄いラッパは `qlib::DynLib` (`src/qlib/DynLib.hpp`)。

### ヘッダの置き方 (Windows の UXP GUI)

UXP GUI の Windows のビルドだけは、C++17 なしで libcuemol2 のヘッダを include する。
`plugin.hpp` と `DynLib.hpp` は `<filesystem>` を使うので:

- 走査の宣言は `loader.hpp` に置かない (UXP が include している)。`plugin.hpp` に分けてある
- `DynLib.hpp` を、UXP が include する qlib のヘッダ (`qlib.hpp`、`ClassRegistry.hpp`、
  `LString.hpp` など) から include しない

## 4. plugin の作り方

`cuemol_add_plugin(<name> SOURCES ... [OUTPUT_DIR <dir>] [NO_INSTALL])`
(`src/cmake/plugin.cmake`) が、`MODULE` の library を §1 の形で作る。

- **リンクするのは `cuemol2` だけ**。libcuemol2 が static に取り込んだもの (module の static lib、
  vendored zlib / png / expat / pcre、oneTBB、OIDN) を再リンクしない。2 コピーになると ODR 違反と
  ヒープの不整合が起き、oneTBB は scheduler が 2 つになる
- **module の static lib (`qlib`、`qsys` など) の usage requirement を plugin に渡さない**。
  Windows ではそれらが `<MOD>_EXPORTS` を PUBLIC で持ち、`<MOD>_API` が dllimport にならない
  (`qlib.hpp` は `QLIB_EXPORTS` を `LINK_SHARED` より先に見る)。helper は、外部の header の依存
  (fmt / spdlog、oneTBB) の include と define だけを渡し、`src/` などの include は直接指定する。
  Windows では `LINK_SHARED` を定義する
- **visibility は本体と同じ** (hidden にしない)。hidden にすると header だけの多態 class の
  typeinfo が plugin 側で別コピーになり、境界をまたぐ `catch` / `dynamic_cast` が壊れ得る
- **macOS / Linux** は libcuemol2 が全シンボルを export しているので、リンクするだけで解決する。
  **Windows** は `<MOD>_API` の付いたシンボルしか `cuemol2.dll` から export されない。plugin が
  使うシンボルにマクロが付いているかは plugin ごとに確かめる。mcwrapgen が生成する wrapper の
  code が呼ぶ `qlib::FuncMap` (`getProp` / `setProp` / `invokeMethod`) は、そのために export して
  ある (`src/qlib/LWrapper.hpp`)
- **Boost**: plugin は Boost のコンパイル済みの library にリンクしない。`std` に同じ機能があれば
  それを使う。header だけの Boost は使ってよい
- **並列処理**: oneTBB を直接使わず `qlib::parallel_for` を使う
- **rpath**: install 先では plugin から libcuemol2 へ `@loader_path/../..` (Linux は `$ORIGIN/../..`)
- class を足す plugin は、既存の module と同じく `.qif` と moddef から mcwrapgen で wrapper と
  `<mod>_regClasses()` を作り、`cuemol_plugin_init` から呼ぶ

## 5. テスト

`src/tests/plugin/` (gtest `PluginTest`)。

- テスト用の plugin が 2 つ: `testplug` (class `TestPlugObj` を登録する) と `testplug_badid`
  (別のビルドの build id を返す)。`<build>/test_plugins/` に出し、install しない。本物の
  plugin dir とは別の場所なので、このテスト以外は読まない
- test 実行ファイル `test_plugin` は **`cuemol2` (shared) だけにリンクする**。ほかの test は
  module の static lib にリンクしているので、そこから plugin を読むと、plugin は libcuemol2 の
  中の別の (初期化されていない) qlib に登録しようとする
- 確かめること: 同じビルドの plugin が読まれて class が本体の `ClassRegistry` に入ること、
  別のビルドの plugin は読まれないこと、無いディレクトリで失敗しないこと、同じ名前を 2 度
  読まないこと、fini で class が消えること、skip の名前を読まないこと
