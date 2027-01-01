# UTF-8 の文字列と `std::filesystem::path`

libcuemol2 で `std::filesystem::path` を作るとき、文字列に戻すときの約束。

## 約束

- `LString` はどの platform でも UTF-8。`std::filesystem::path` との変換は、必ず
  `src/qlib/FsPath.hpp` の関数を通す:

  | 関数 | すること |
  |---|---|
  | `qlib::utf8ToPath(const LString&)` | UTF-8 の文字列から path を作る |
  | `qlib::pathToUTF8(const path&)` | path を UTF-8 の文字列にする (区切りは path が持つまま) |
  | `qlib::pathToGenericUTF8(const path&)` | 同じく。区切りはどの platform でも `/` |
  | `qlib::absolutePath(const path&, const path& base)` | 相対の path を `base` の下の絶対 path にする (下記) |

- **`std::filesystem::path(str.c_str())` と `path.string()` / `generic_string()` を直接書かない。**
  macOS / Linux では同じ結果になるので、手元のビルドとテストでは違いに気付けない
- `FsPath.hpp` は `<filesystem>` (C++17) を使う。UXP GUI が読む qlib のヘッダ (`qlib.hpp`、
  `Utils.hpp`、`LString.hpp` など) から include しない。UXP の Windows のビルドは libcuemol2 の
  ヘッダを C++17 なしでコンパイルする

## 理由

Windows の `std::filesystem::path` は、`char` の文字列を process の ANSI code page で変換する
(日本語環境なら CP932)。UTF-8 の `LString` をそのまま渡すと、非 ASCII を含む path が別の名前に
なる。code page は host によって違う: UXP GUI の exe は manifest で UTF-8 にしている
(`uxp_gui/cuemol2/app/cuemol2.exe.manifest`) が、cuetty には manifest が無く、Python (pymod) の
process は libcuemol2 の側から決められない。

`std::filesystem::path` には、変換を差し替える口 (`boost::filesystem::path` の `imbue` に当たる
もの) が無いので、変換を関数に集めた。libcuemol2 は以前 `boost::filesystem` を使い、起動時の
`imbue` で path を UTF-8 として扱わせていた。

## 実装

- Windows では `MultiByteToWideChar` / `WideCharToMultiByte` (`CP_UTF8`) で wide を経由する。
  code page に依存せず、BMP の外の文字 (surrogate pair) も通る。`qlib/LUnicode.hpp` の
  `UTF8toUCS16` / `UCS16toUTF8` は BMP の外で例外を投げるので使っていない
- `std::filesystem::u8path` (C++20 で deprecated) と `char8_t` の overload (C++20 から) には
  頼らない
- macOS / Linux では変換をしない (path の native の文字列が UTF-8)

## `absolutePath`

`std::filesystem::absolute(p)` は current directory に対してしか絶対化できず、Windows では結果を
正規化する (`..` を畳み、`/` を `\` に変える)。scene や書き出しの path は「ある file の
directory に対して」絶対化し、`..` を含む相対 path を文字列として保つ必要があるので、
`absolutePath(p, base)` を使う: `p` が絶対ならそのまま、そうでなければ `base / p`
(`base` が相対のときだけ `std::filesystem::absolute(base)` を通す)。正規化はしない。

## テスト

`src/tests/qlib/test_path_utils.cpp` の `Utf8PathNamesTheFileTheUtf8FileApiCreates`。日本語の名前の
ファイルを `qlib::fopen_utf8` (Windows では `_wfopen`) で作り、`utf8ToPath` で作った path の
`exists` が true になることを見る。**意味があるのは Windows の CI での実行**で、実ファイルへの
`exists` が要点 (文字列の往復だけなら、code page で化けたバイト列が元に戻るので、変換を
通さなくても通る)。
