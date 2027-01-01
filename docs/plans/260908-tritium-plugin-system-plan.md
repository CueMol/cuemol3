# libcuemol2 の native plugin 化と配布の版 (pybr から) 実装プラン

作成日: 2026-09-08 / 書き直し: 2026-12-14 (目的を「1 回のビルドから複数の版を作る」に変更) /
更新: 2027-01-01 (pybr の plugin 化を PR 単位の手順にし、未決の項目を決定。将来 plugin を
app の外に置く形 (§7) に移れるように、plugin を自己完結のディレクトリにした)

JS/TS 側の plugin の仕組み (react-gui のレジストリを実行時に開き、内蔵 plugin として載せる
部分) は実装済みで、仕様は [`../architecture/tritium_plugin/`](../architecture/tritium_plugin/_index.md)
にある。libcuemol2 が native plugin を読む仕組みも実装済みで、仕様は
[`../architecture/native-plugin.md`](../architecture/native-plugin.md) にある。本書には未実装の項目だけを書く。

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

native plugin を読む仕組みと、最初の plugin である pybr (埋め込みの Python) は入っている
([`native-plugin.md`](../architecture/native-plugin.md)、
[`pybr-plugin.md`](../architecture/pybr-plugin.md))。pybr plugin は手元と CI でビルドされ、
cuetty の対話 shell が plugin 経由で動く。残っているのは次のとおり。

| 順 | 内容 | 節 |
|---|---|---|
| PR 3 | パッケージ: `--with-plugin pybr` (pybr plugin のディレクトリの staging)、updater の asset の選択 | §4.2 |
| PR 4 | CI: Python 入りの版のパッケージを足す | §4.3 |
| 後続 | legacy component の plugin 化 | §6 |
| 後続 | plugin を app の外に置き、更新で入れ直す | §7 |
| 後続 | JS/TS plugin の実行時ロード | §8 |

PR は 1 つ merge してから次を作る (積み上げない)。PR の番号は、仕組みを入れた PR を 1、pybr の
plugin 化を 2 とした通し番号。

いまは plugin を app に同梱し、版ごとの installer を作る。将来は §7 の形 (installer は 1 種類、
plugin は別の archive で、後から足せる) に移ることを想定していて、設計はそこへ作り直しなしで
移れるようにしてある (`native-plugin.md` §1 の自己完結のディレクトリ、探す場所の一覧、
build id の照合、「入っている plugin」で更新の asset を選ぶ updater)。

### 決定済みの前提

| 項目 | 決定 | 日付 |
|---|---|---|
| plugin 作者 | 内製 / 共同研究者のみ。サードパーティ配布は考えない | 2026-09-01 |
| 配布元 | CueMol3 開発元のみ | 2026-09-01 |
| 版の名前 | 標準の版はいまの成果物名のまま。Python 入りの版は名前に `py` を入れる (CI の artifact は末尾に `_py`、installer は §4.2)。release には両方載せる | 2027-01-01 |
| Python runtime | python-build-standalone の Python 3.15 と、版を固定した NumPy (`pybr-plugin.md` §5。版は `build_scripts/deplibs.env`)。archive は upstream の GitHub release から取得して sha256 を照合する (mirror には置いていない) | 2027-01-01 |
| Python runtime と pybr の script の置き場所 | pybr plugin のディレクトリの中 (`plugins/pybr/python/`、`plugins/pybr/scripts/`。`pybr-plugin.md` §1)。plugin が要るものは全部そのディレクトリに入れる | 2027-01-01 |
| 将来の形 | plugin を app の外 (`userData`) に置き、updater が本体の更新と一緒に入れ直す (§7)。今回はやらないが、今回の設計はそこへ移れる形にする | 2027-01-01 |
| tritium の UI | 何も足さない。tritium のパッケージに cuetty は入らないので、Python 入りの版で増えるのは起動時の Python の初期化と、`import cuemol` ができる状態 (pybr の script の同梱) まで。将来 TS から `PythonBridge` を使う機能の土台にする。その機能は別の plan にする | 2027-01-01 |
| 自動更新 | インストール済みの app に pybr plugin のファイルがあれば Python 入りの installer で、無ければ標準の installer で更新する (§4.2)。版の種類を設定や metadata に持たせない | 2027-01-01 |

plugin の作者と配布元が内部に限られるので、サンドボックス、署名検証、marketplace、公開 API の
凍結、本体の外での plugin のビルドは要らない。plugin は本体と同じ repo、同じビルド、同じ tag で
作る (`native-plugin.md` §4)。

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

## 2. native plugin の仕組み

仕組み (plugin の形と置き場所、入口と build id、読み込みの規則、`cuemol_add_plugin`、テスト) の
仕様は [`../architecture/native-plugin.md`](../architecture/native-plugin.md) にある。以下の節は
それを前提にする。

---

## 3. pybr plugin

pybr plugin (ディレクトリの中身、初期化、`cuemol` package、ビルド、host ごとの扱い、テスト) の
仕様は [`../architecture/pybr-plugin.md`](../architecture/pybr-plugin.md) にある。

---

## 4. PR 3, 4: 版とパッケージ

### 4.1 版

| 版 | 成果物名 | 中身 |
|---|---|---|
| 標準 | いまのまま | 本体 (legacy の plugin 化後は legacy の有無も。§6) |
| Python 入り | `py` 入り (§4.2) | 本体 + pybr plugin のディレクトリ (plugin、Python runtime、script) |

### 4.2 PR 3: パッケージ

- `tritium/packaging/collect-cuemol2-runtime.sh` に `--with-plugin <name>` (繰り返し可) を足す。
  指定した plugin のディレクトリ (prefix の `lib/plugins/<name>/`) を丸ごと
  `build/lib/plugins/<name>/` に staging する。指定の無い plugin は入れない (addon の
  ビルドツリーや prefix にあっても捨てる)。Python 入りの版は `--with-plugin pybr`。plugin が
  自己完結 (`native-plugin.md` §1) なので、staging は plugin の種類を知らない複写だけで済む
- いまの検査 (`:110-125`: libcuemol2 が libpython にリンクしていたら停止) は、「libcuemol2 は
  libpython にリンクしない」の確認として残す。加えて、指定した plugin のディレクトリが無ければ
  停止する。`stage_native_lib` の libpython の除外は要らなくなるので消す
- Python runtime は必要な部分だけ入れる (`include/`、`share/`、tcl/tk、`test/` などを除く)。
  除く範囲は実装時に大きさを見て決める。削るのは `run.sh` が prefix の
  `lib/plugins/pybr/python` に複写する時点で、staging は丸ごとの複写のままにする (staging に
  pybr 専用の除外を持たせない。ビルドが参照するのは `EMBED_PYTHON_ROOT` の側なので、prefix の
  複写を削ってもビルドには影響しない)
- macOS: plugin と Python runtime の `.dylib` / `.so` が `build/afterPack.js` の deep ad-hoc 署名に
  入ることを確かめる
- 成果物名: installer の名前は `tritium/react-gui/electron-builder.yml` の `artifactName`
  (`CueMol3-<ver>-macOS-arm64-Installer.dmg` の形。`artifactNaming.test.ts` が固定) で決まり、
  updater は release の asset をこの名前の正規表現の最初の一致で選ぶ
  (`tritium/updater/src/release.ts:23-27,86` の `ASSET_PATTERNS`)。Python 入りの版の名前は、
  標準の版の正規表現に一致しない形にする。正規表現は配布済みの版の updater に入っていて
  変えられず、`.*` は前置きの語を吸うので、固定部分の側を変える:
  `CueMol3-<ver>-macOS-arm64-py-Installer.dmg`、`CueMol3-<ver>-Linux-x64-py.AppImage`
  (deb も同じ位置に `-py`)。この形なら、installer が 1 件である前提の既存の step
  (`build2.yml:310` の `*-macOS-arm64-Installer.dmg` の glob、`build_scripts/install.sh:118`) も
  そのまま動く。標準の正規表現に一致しないことを `artifactNaming.test.ts` で固定する。
  CI の artifact 名には `_py` を付ける
- 自動更新 (§1 の決定): updater は installer で app 全体を置き換える
  (`docs/architecture/auto-update.md` §4, §5) ので、plugin だけを更新することはしない。
  代わりに、main が起動時に**入っている plugin の名前の一覧**
  (`@cuemol/core/build/lib/plugins/` の下のディレクトリ名) を調べ、updater に渡す。updater は
  一覧から installer の asset を選ぶ (今回は `pybr` があれば Python 入り、無ければ標準)。
  app 全体を同じビルドで置き換えるので、本体と plugin の build id は常に一致する。
  - updater が動くのは macOS arm64 と Windows x64 だけ
    (`tritium/react-gui/src/main/updater/index.ts:216-220`)。pybr plugin は Windows に無いので、
    asset の選択が実際に効くのは macOS だけ。Linux は名前の区別だけで足りる
  - updater の入力を「Python の有無」の真偽値ではなく plugin の名前の一覧にしておく。将来
    (§7) は同じ一覧から plugin ごとの archive を選ぶので、一覧を作る側と渡す経路はそのまま使える
  - `findUpdate` (`release.ts`) は「platform と plugin の一覧」から asset を選ぶ
  - release に Python 入りの asset がまだ無い (または digest が無い) ときは、標準の asset に
    落とさず「更新なし」にする (いまの「installer がまだ無い」と同じ扱い。`release.ts:86-87`)。
    落とすと更新で Python が消える
  - テスト (Vitest、`release.test.ts` に 1 件): Python 入りと標準の asset が両方ある release
    から、plugin の一覧に応じた asset を選ぶこと。Python 入りの asset が無ければ null になること
- `build_scripts/Taskfile.yml` の `package_tritium` から版を選べるようにする
- 確認: Python 入りの版のパッケージを起動し、ログに Python の初期化の成功が出ること。
  Linux のパッケージでは `import numpy` も 1 回通す (gtest は test 実行ファイルの中でしか
  確かめないので、Electron の中での `RTLD_GLOBAL` の効き方をここで見る)。
  runtime を削った結果 (上の項目) はここで確かめる

### 4.3 PR 4: CI

- ビルドの step (libcuemol2、addon、テスト、UXP) は 1 回のまま (Python runtime の取得と
  pybr plugin のビルドは既に入っている)。パッケージの step を版の数だけ並べ、2 つの版を
  artifact / release に載せる。対象は tritium のパッケージを作っているジョブ (macOS arm64 と
  Linux。macOS x64 はパッケージを作っていない)
- 標準の版の staging 結果に libpython と pybr plugin が無いことは、§4.2 の検査がパッケージの
  たびに確かめる

---

## 5. pybr の後の作業

PR 3 と 4 は、それぞれの PR で、入れた分の仕様 (版とパッケージ) を `docs/architecture/` に
書き起こし、本書からその節を消す。全部済んだ後の残りは §6-§8。

---

## 6. 後続: legacy component を plugin にする

### 6.1 対象

| 書き出し | handler 名 | ファイル (`src/modules/rendering/`) |
|---|---|---|
| POV-Ray | `pov` | `PovSceneExporter.*`、`PovDisplayContext.*`、`PovSilBuilder.cpp` |
| LuxRender | `luxrend` | `LuxRendSceneExporter.*`、`LuxRendDisplayContext.*` |
| LuxCore | `luxcore` | `LuxCoreSceneExporter.*`、`LuxCoreDisplayContext.*` |
| MQO | `mqo` | `MqoSceneExporter.*`、`MqoDisplayContext.*` |
| WBP | `wbp` | `WbpSceneExporter.*` (`MqoDisplayContext` を使うので MQO と一緒に動かす) |

登録は `render.cpp:42-48` で、umbreon 以外は無条件。

### 6.2 本体に残すもの / 制約

- **共有の土台は本体に残す**: `FileDisplayContext` (`RENDER_API` あり)、`RendIntData`
  (`RENDER_API` あり)、`MeshData` と `GraphEdge` (header だけ)。STL と umbreon が使っている
- **`PovRenderSettings` は本体に残す**: class は `RenderSettings.hpp:26` / `RenderSettings.cpp`
  にあり、本体の `RenderSettings` が直接作って持っている (`RenderSettings.cpp:88`、
  `RenderSettings.qif:77` の `povray` property)。シーンの appdata に `<povray type="PovRenderSettings">`
  として保存される (`docs/architecture/scene-app-data.md`)。設定の値だけの class なので、
  本体に残せば legacy が無い版でもシーンの読み書きは変わらない
- **輪郭線とエッジの処理**: `RendIntData` の `calcSilEdgeLines` / `buildAABBTree` /
  `writeSilhLines` などを使うのは POV と LuxRender だけ。本体に残す (動かしても
  サイズの得は小さい)
- **シーンの読み込み**: exporter はシーンに保存されないので、plugin が無い版でも読み込みに
  影響しない。なお、未知の object / renderer の type は読み込み全体を止める
  (`Scene::objectReadFrom`、`RendererFactory::create`)。plugin が renderer や object を足す
  ときはこれを直す必要があるが、ここの対象には無い
- **`data/default_style.xml:383-524`** の `<setting type="pov">` と POV の material 定義は残す
  (legacy が無い版では読まれないだけ)
- **Windows**: plugin の class は `FileDisplayContext` と `RendIntData` を継承 / 利用するので
  dllexport の土台はある。`PovDisplayContext.cpp` が使う `qsys::SceneManager` / `StyleMgr`、
  `libpng` (`PovDisplayContext.cpp:1149`。本体に static に入っている) が Windows の plugin から
  見えるかは実装時に確かめる。見えないものは本体側で export するか plugin 側の実装を変える
- **UXP GUI** も POV-Ray / Lux / WBP を使う (`uxp_gui/cuemol2/base/content/fileopen.js:834-897`、
  `povrender.js:203` ほか)。UXP のパッケージには legacy plugin を常に入れる。UXP の bundle は
  いま plugin を複写しないので、その対応を最初に行う (§6.4 の 1)

### 6.3 tritium 側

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

### 6.4 やること

1. **UXP GUI の bundle に plugin を複写する** (exporter を動かす前に行う)。UXP は libcuemol2 を
   自分の bundle に複写して使うが、いまの複写は plugin を拾わない。exporter を plugin に
   出した時点で UXP から POV-Ray / Lux / WBP の書き出しが消えるので、先にここを通す
   - 前提 (確認済み): UXP は `cuemol2::init` / `fini` を呼び
     (`uxp_gui/cuemol2/components/molwidget/XPCCueMol.cpp:134,174`)、shared の `cuemol2` だけに
     リンクしている (`molwidget/moz.build:27-36`)。走査、plugin dir の規則、plugin のリンクは
     UXP でもそのまま成り立つ。足りないのは plugin のファイルを運ぶ所だけ
   - macOS: `install_dylibs.py` (`molwidget/Makefile.in:16`) は libcuemol2 とその依存の dylib
     だけを `$(DIST)/bin` に複写する。plugin は依存ではないので拾われない。さらに `$(DIST)/bin`
     は最終位置ではない: `uxp_gui/cuemol2/app/Makefile.in:100-104` が中身を `Contents/Resources`
     に運び、`Contents/MacOS` に運ぶのは `MacOS-files-copy.in` に載せたもの (直下の dylib)
     だけ。実際に読まれる libcuemol2 は `Contents/MacOS/libcuemol2.dylib` なので、plugin は
     **`Contents/MacOS/plugins/<name>/`** に置く。prefix の `lib/plugins/<name>/` を
     `$(DIST)/bin/plugins/` に複写し、`MacOS-files-copy.in` に `plugins` を足す (または
     `Makefile.in` で直接複写する)
   - Windows: `molwidget/Makefile.in:39` は `cp $(CUEMOL_DIR)/bin/*.dll` で、`bin/plugins/` を
     拾わない。`$(DIST)/bin/plugins/<name>/` (exe と `cuemol2.dll` の隣) への複写を足す
   - 配布物: `./mach package` は `uxp_gui/cuemol2/installer/package-manifest.in` に載せたもの
     だけを入れる (cuemol の分は `:155-168` に個別に書いてある)。`@BINPATH@/plugins/*` を足す
     (macOS と Windows の両方に効く)
   - 確認はテスト用 plugin (`native-plugin.md` §5) か、既にある plugin で行う: plugin の class が登録されること。
     macOS と Windows の両方で、`dist/` の app ではなく `mach package` の後の配布物 (dmg と
     Windows の installer) で確かめる
   - pybr を UXP に入れる場合は、同じ複写で `plugins/pybr/` を入れる。そのときは
     `Makefile.in:15-24` の `data/python` と `Contents/Resources/python` の複写が要らなくなる
     (いまは Python 入りの UXP を使っていないので、pybr は入れない)
2. `cuemol_add_plugin(legacy ...)` に 5 つの exporter を移し、`render.cpp` / `render.moddef`
   から外す。UXP のパッケージには 1 の複写で legacy plugin を常に入れる
3. tritium の capability による非表示 (§6.3)
4. パッケージで `--with-plugin legacy` を使い、legacy plugin と POV-Ray 本体の同梱を連動させる。
   app に同梱する方式のままだと installer は Python と legacy の組み合わせで 4 種類になるので、
   ここに着手する前に §7 の形に移るかを決める
5. テスト: plugin が無い版で `getInfoJSON2()` に `pov` が出ないこと、ある版で出ること (C++ 1 件)。
   TS は capability で POV-Ray が消える経路を 1 件
   POV-Ray の書き出し (`rendering/PovDisplayContext.cpp` ほか) の中身には、今テストが無い。plugin に出す前に、
   書き出しの契約を最小限の gtest で固定する。隠線と輪郭線 (`rendering/RendIntData.cpp` の `calcSilhIntrsec` と
   `writeSilhLines`) も同じ。使うのは POV-Ray と LuxRender だけで、可視の判定と輪郭の交点にテストが無い

---

## 7. 後続: plugin を app の外に置き、更新で入れ直す

### 7.1 ねらい

- **installer を 1 種類にする**: app に同梱する方式では、版の差にする機能が増えるたびに
  installer の組み合わせが倍になる (Python と legacy で 4 種類)。plugin を別の archive に
  すれば、installer は 1 種類で、archive が機能の数だけ増える
- **後から足せる**: 標準の版を入れた後で pybr plugin だけを入れられる。その後の更新では
  pybr も一緒に更新される

方式は、Unreal Engine (plugin の BuildId を本体と照合) や ChimeraX (版ごとのディレクトリ) と
同じ「本体と完全に同じビルドの plugin だけを読む」を保ち、その弱点 (本体を上げると利用者が
plugin を入れ直す) を updater が埋める。plugin 向けの ABI を安定させて対応範囲を宣言する方式
(Blender、JetBrains、VS Code) は取らない (§9)。

### 7.2 形

- **release の asset**: 本体の installer のほかに、plugin ごと、platform ごとの archive
  (例 `CueMol3-<ver>-macOS-arm64-plugin-pybr.tar.zst`)。中身は plugin のディレクトリ
  (`native-plugin.md` §1) そのもの。本体と同じ CI の実行で作り、同じ tag に載せる
- **置き場所**: `<userData>/plugins/<build id>/<name>/`。build id ごとに分けるので、本体と
  合わない plugin は場所の時点で読まれない (入口の build id の照合も残す)
- **探す場所**: `native-plugin.md` §3 の一覧に `<userData>/plugins/<build id>/` を足す。libcuemol2 は
  `userData` を知らないので、main から worker への経路で渡す (環境変数か `cuemol2::init` の引数)
- **更新**: updater は、いまの build id のディレクトリにある plugin の名前の一覧 (§4.2 と同じ
  入力) から、新しい版の同じ plugin の archive を本体の installer と一緒に取得する。digest を
  確かめて新しい build id のディレクトリに展開してから、本体を置き換える。plugin の archive が
  release にまだ無ければ、本体も更新しない
- **ロールバックと掃除**: 古い build id のディレクトリは、新しい版の起動確認
  (`docs/architecture/auto-update.md` §6) が済んでから消す。ロールバックで古い本体に戻っても
  その版の plugin が残っている
- **後入れ**: メニューか Settings から「いまの build id の archive を取得して展開する」。更新と
  同じ取得、検証、展開の部品を使う。app の中には書かないので、macOS の署名の seal、Windows の
  Program Files、Linux の AppImage が read-only であることのどれにも当たらない

### 7.3 決めること / 確かめること

- **plugin から本体のライブラリの解決**: app の外からは本体への rpath (`native-plugin.md` §4) が使えない。
  Linux は同じ SONAME の読み込み済みのライブラリが再利用される。macOS は、読み込み済みの
  libcuemol2 が install name の一致で再利用されるかを確かめ、されなければ plugin を
  本体にリンクせず `-undefined dynamic_lookup` で作る (Python の拡張 module と同じ方式。
  リンク時の未定義シンボルの検出は失う)
- **cuetty と Python module**: `userData` を持たないので、app の外の plugin は tritium だけが
  読む。cuetty の配布物には plugin を同梱する (`native-plugin.md` §1 の場所は残す)
- **同梱との併用**: app に同梱した plugin と app の外の plugin の両方があるときは、同梱を優先
  する (一覧の順)。移行の間、Python 入りの installer で入れた利用者がそのまま動く
- **Python 入りの installer をやめる時期**: やめるなら、その版への更新で同梱の pybr を
  app の外の archive に置き換える手順が 1 回要る
- **macOS の署名**: いまは ad-hoc 署名で hardened runtime を使っていない。notarize して
  library validation を有効にすると、署名の違う plugin は読めなくなる
- **UI**: plugin の後入れ、入っている plugin の表示、取り外し

### 7.4 今回の設計で先に済ませてあること

| 今回 (§2-§4) | §7 での使い方 |
|---|---|
| plugin は自己完結のディレクトリ (`native-plugin.md` §1) | そのまま archive の中身になる |
| 走査は探す場所の一覧を取る (`native-plugin.md` §3) | 一覧に `userData` の下を足す |
| build id の照合 (`native-plugin.md` §2) | ディレクトリ名と入口の両方で使う |
| Python home、script、libpython は plugin の場所からの相対 (`pybr-plugin.md` §1) | 置き場所が変わっても変更なし |
| updater の入力は plugin の名前の一覧 (§4.2) | installer の代わりに plugin の archive を選ぶ |
| `--with-plugin <name>` の staging (§4.2) | 同じ複写で archive を作る |

---

## 8. 後続: JS/TS plugin の実行時ロード (優先度は低い)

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

## 9. やらないこと

- **配布サイズを減らすための分割**: libcuemol2 の C++ のコードは 12.8 MB しかなく
  (dylib 65 MB の内訳は OIDN の学習済み重み 44.4 MB + Embree 4.9 MB + `__text` 12.8 MB +
  `__LINKEDIT` 7.0 MB)、目的にしない。分割は版の差にする機能に限る
- **umbreon の plugin 化**: Electron の renderer の中で大きな確保 (GI + OIDN) が Chromium の
  PartitionAlloc の上限で crash する問題は、in-process である限り変わらない
- **C++ plugin の実行時の有効 / 無効の切り替え** (`native-plugin.md` §3)
- **本体の外での plugin のビルド**: plugin は本体と同じ repo、同じビルドで作る (ヘッダの install
  範囲の拡張、`cuemol2Config.cmake` の export は要らない)
- **`createWrapper` の未登録 class の fallback**: plugin の class の TS の wrapper は、plugin の有無に
  かかわらず本体の wrapper table に入る (`pybr-plugin.md` §3)。未登録 class の throw に当たる経路は無い
- **plugin 向けの ABI の安定化と対応範囲の宣言**: plugin は本体と同じビルドのものだけを読む
  (`native-plugin.md` §4)。本体と plugin を別の版で組み合わせる仕組みは、§7 に移っても作らない
- **Windows の pybr plugin**: Windows のビルドは Python を OFF にしている
- **tritium の UI から Python を使う機能** (§1 の決定)

---

## 10. 参照

- [`../architecture/tritium_plugin/`](../architecture/tritium_plugin/_index.md) -- JS/TS の内蔵 plugin の仕組み (実装済み)
- [`../architecture/tritium-packaging-renovation.md`](../architecture/tritium-packaging-renovation.md) -- パッケージの現状、embed Python の扱い (`:152-177`)
- [`../architecture/scene-app-data.md`](../architecture/scene-app-data.md) -- レンダリング設定のシーンへの保存
- [`../migration/adr/ADR-0037-scene-export-capability-gate.md`](../migration/adr/ADR-0037-scene-export-capability-gate.md) -- 書き出しメニューの capability gate
- 前例: napari (`npe2` のマニフェスト)、ChimeraX (`bundle_info.xml` + toolshed)、VSCode の拡張機構
