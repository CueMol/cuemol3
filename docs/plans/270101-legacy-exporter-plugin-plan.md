# legacy component (POV-Ray / Lux / MQO / WBP の書き出し) を native plugin にする 実装プラン

作成日: 2027-01-01 (native plugin 化の plan から、未実装の legacy component の部分を独立させた)

---

## 1. 目的と前提

### 目的

**legacy の scene exporter を libcuemol2 の本体から外し、native plugin にする。** 入れるか
どうかをパッケージの段階で選べるようにし、legacy を持たない版を作れるようにする。

| plugin に出すもの | 本体に残すもの |
|---|---|
| POV-Ray / LuxRender / LuxCore / MQO / WBP の scene exporter | PNG / Img / STL / umbreon の exporter |

STL は 3D プリンタ向けに使えるので本体に残す。

### 前提 (入っているもの)

- **native plugin を読む仕組み**: plugin の形と置き場所、入口と build id、読み込みの規則、
  `cuemol_add_plugin`、Windows での export の注意
  ([`../architecture/native-plugin.md`](../architecture/native-plugin.md))。最初の plugin は
  埋め込みの Python ([`../architecture/pybr-plugin.md`](../architecture/pybr-plugin.md))
- **パッケージ**: `collect-cuemol2-runtime.sh --with-plugin <name>` が、plugin のディレクトリを
  丸ごと staging する。`packaging/package.sh` は `CUEMOL_PLUGINS` で plugin を選ぶ
  (`pybr-plugin.md` §8)
- **自動更新**: 入っている plugin の名前の一覧から installer を選ぶ。いま installer を分けるのは
  `pybr` だけ ([`../architecture/auto-update.md`](../architecture/auto-update.md) §2)
- plugin の作者は内製のみ。plugin は本体と同じ repo、同じビルド、同じ tag で作る

---

## 2. 対象

| 書き出し | handler 名 | ファイル (`src/modules/rendering/`) |
|---|---|---|
| POV-Ray | `pov` | `PovSceneExporter.*`、`PovDisplayContext.*`、`PovSilBuilder.cpp` |
| LuxRender | `luxrend` | `LuxRendSceneExporter.*`、`LuxRendDisplayContext.*` |
| LuxCore | `luxcore` | `LuxCoreSceneExporter.*`、`LuxCoreDisplayContext.*` |
| MQO | `mqo` | `MqoSceneExporter.*`、`MqoDisplayContext.*` |
| WBP | `wbp` | `WbpSceneExporter.*` (`MqoDisplayContext` を使うので MQO と一緒に動かす) |

登録は `render.cpp:42-48` で、umbreon 以外は無条件。

---

## 3. 本体に残すもの / 制約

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
  いま plugin を複写しないので、その対応を最初に行う (§5 の 1)

---

## 4. tritium 側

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

---

## 5. やること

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
3. tritium の capability による非表示 (§4)
4. パッケージで `--with-plugin legacy` を使い、legacy plugin と POV-Ray 本体の同梱を連動させる。
   版の数と installer の名前、自動更新の選び方は、着手の前に §6 を決める
5. テスト: plugin が無い版で `getInfoJSON2()` に `pov` が出ないこと、ある版で出ること (C++ 1 件)。
   TS は capability で POV-Ray が消える経路を 1 件
   POV-Ray の書き出し (`rendering/PovDisplayContext.cpp` ほか) の中身には、今テストが無い。plugin に出す前に、
   書き出しの契約を最小限の gtest で固定する。隠線と輪郭線 (`rendering/RendIntData.cpp` の `calcSilhIntrsec` と
   `writeSilhLines`) も同じ。使うのは POV-Ray と LuxRender だけで、可視の判定と輪郭の交点にテストが無い

---

## 6. 着手の前に決めること: 版の数と installer

いまの配布は「plugin を app に同梱し、版ごとに installer を作る」形で、版は標準と Python 入りの
2 つ。legacy を版の差にすると、Python と legacy の組み合わせで installer が 4 種類になる。

- **legacy を版の差にするか**: 標準の版に legacy を常に入れる (版は増えない。plugin にする
  意味は、legacy を持たない版を将来作れることと、本体との分離だけになる) か、legacy の有無を
  版にするか
- **版にする場合**: installer の名前 (Python 入りの `-py` と同じく、名前の固定部分の中に印を
  入れる)、`updater/src/release.ts` の `assetPatternFor` が plugin の組み合わせから installer を
  選ぶ規則、CI が作る組み合わせ (4 つ全部か、使うものだけか)
- **別の形**: plugin を app の外に置き、installer を 1 種類にして plugin を別の archive で配る形
  なら、組み合わせは増えない。いまの設計はそこへ移れるようにしてある (plugin は自己完結の
  ディレクトリ、走査は探す場所の一覧を取る、build id の照合、updater の入力は plugin の名前の
  一覧)。この形の plan は作っていない。版の数が問題になったら、そのときに作る

---

## 7. やらないこと

- **配布サイズを減らすための分割**: libcuemol2 の C++ のコードは 12.8 MB しかなく
  (dylib 65 MB の内訳は OIDN の学習済み重み 44.4 MB + Embree 4.9 MB + `__text` 12.8 MB +
  `__LINKEDIT` 7.0 MB)、目的にしない。分割は版の差にする機能に限る
- **umbreon の plugin 化**: Electron の renderer の中で大きな確保 (GI + OIDN) が Chromium の
  PartitionAlloc の上限で crash する問題は、in-process である限り変わらない
- **C++ plugin の実行時の有効 / 無効の切り替え** (`native-plugin.md` §3)
- **plugin 向けの ABI の安定化**: plugin は本体と同じビルドのものだけを読む (`native-plugin.md` §4)

---

## 8. 参照

- [`../architecture/native-plugin.md`](../architecture/native-plugin.md) -- native plugin の仕組み
- [`../architecture/pybr-plugin.md`](../architecture/pybr-plugin.md) -- 最初の plugin (埋め込みの Python)、版とパッケージ
- [`../architecture/auto-update.md`](../architecture/auto-update.md) -- installer の選び方
- [`../architecture/scene-app-data.md`](../architecture/scene-app-data.md) -- レンダリング設定のシーンへの保存
- [`../migration/adr/ADR-0037-scene-export-capability-gate.md`](../migration/adr/ADR-0037-scene-export-capability-gate.md) -- 書き出しメニューの capability gate
