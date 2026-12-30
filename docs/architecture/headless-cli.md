# headless の console (`tritium_cli --headless`)

GUI の window を開かずに、console と同じコマンド (native / PyMOL / ChimeraX dialect) を流す。
`tritium_cli` 自身のプロセスの中で engine を動かすので、アプリも local API server も要らない。
用途は、script を流して scene を保存・レンダリングするバッチ。対話の prompt も同じ形で動く。

```sh
tritium_cli --headless 1crn.pdb -c 'render out.png, 1920, 1080; save_scene out.qsc'
tritium_cli --headless scene.qsc script.pml      # GUI で作った scene に script をかける
tritium_cli --headless --version
```

`--headless` が動くのは、macOS のアプリの中の `tritium_cli`、Linux の計算ノード向けの tarball (§8)、
開発ツリー。やらないと決めたこと、確かめていないことは §9。

関連: [local API server と `tritium_cli`](local-api-server.md) §5 (アプリに繋ぐほうの CLI)、
[react-gui のレイヤ](react-gui-layering.md) (engine が host に依らない規則)、
[op catalog と console](op-catalog.md)。

## 1. 構成

```
tritium_cli.mjs (cli/、esbuild)             headless.cjs (react-gui/out/headless/、vite)
  args / inputs / session / interactive       worker/headless/headlessTransport.ts
  headless.ts  --require-->                     worker/headless/engineHost.ts
     ConsoleTransport (console-kit) <----         WorkerService + 全 service (NULL_VIEW_HOST)
                                                  @cuemol/core (addon、external)
```

- **1 プロセス**。daemon も HTTP も立てない (接続情報ファイル `~/.cuemol/local-api.json` は NFS の
  `$HOME` で全ノード共有になり、ジョブ同士が衝突する)。状態はプロセス終了で消えるので、結果は
  `save_scene` / `render` / `write` で残す。
- CLI が話す相手は `ConsoleTransport` (`console-kit/src/transport.ts`)。アプリへの HTTP
  (`cli/src/httpTransport.ts`) と、headless の 2 つの実装がある。引数の解釈、file の振り分け、対話、
  出力の整形は共通。
- **engine は CLI の bundle に入っていない**。`tritium_cli.mjs` は薄いままで、`--headless` のときだけ
  `headless.cjs` を `createRequire` で読む (`cli/src/headless.ts`)。npm 版 (`@cuemol/tritium-cli`) には
  engine が無く、`--headless` は「アプリか Linux の tarball が要る」と出して止まる。
- **host は結合テストと同じもの**。`worker/headless/engineHost.ts` が `WorkerService` を起動し、
  window の代役 (memory 上の scene の一覧、`.qsc` を開く、`WINDOW_REQUEST_CHANNEL` への応答、
  `SubmissionHost`) を持つ。結合テストの `worker/integration/startEngine.ts` はこの上にテスト専用の入口を
  足しているだけなので、`*.itest.ts` が headless の host の回帰テストになる。

## 2. 配置の契約

入口 (`tritium_cli.mjs`) は自分の位置から bundle を探し (`cli/src/headless.ts` の `BUNDLE_DIRS`)、bundle は
自分の位置から sysconfig を探す (`headlessTransport.ts` の `findSysConfig`):

| | 入口 | `headless.cjs` | sysconfig | addon (`@cuemol/core`) |
|---|---|---|---|---|
| macOS のアプリ | `Contents/Resources/cli/` | `Contents/Resources/app/out/headless/` | `Contents/Resources/cuemol2/share/sysconfig_cuemol3.xml` | `Contents/Resources/app/node_modules/@cuemol/core/` |
| Linux の tarball | `lib/` | `lib/headless/` | `share/sysconfig_cuemol3.xml` | `lib/node_modules/@cuemol/core/` |
| 開発 | `tritium/cli/dist/` | `tritium/react-gui/out/headless/` | 渡さない (addon がビルド時のパスを使う) | workspace の `node_modules` |

- アプリでは、wrapper (`build/cliWrapper.js`) がアプリ自身の Electron を `ELECTRON_RUN_AS_NODE=1` で Node と
  して動かす。addon はアプリのものをそのまま読む (同じ Electron なので ABI が合う)。
- bundle を `app/out/` の下に置くのは、そこからの `require('@cuemol/core')` が通常の解決で
  `app/node_modules` に届くから (`Resources/cli/` からは届かない)。
- packaged か開発かは sysconfig の有無で分かれる: 候補の場所に file があれば `initCueMol(path)` に渡し、
  無ければ引数なし。引数なしだと addon はビルド時の絶対パスを使うので、packaged では必ず渡る。
- この配置は packaged のアプリにしか無いので、mac の build job が実物で確かめる
  (`build2.yml` の "Check headless tritium_cli in the packaged app": scene とレイトレースした画像ができること、
  stdout がコマンドの出力だけであること)。

## 3. bundle (`vite.headless.config.ts`)

electron-vite の設定は main / preload / renderer の 3 つしか持てないので、別の vite 設定で作る
(`react-gui/package.json` の `build` / `package:dir` と `packaging/package.sh` が続けて呼ぶ)。

- service の表は `import.meta.glob` (`services/serviceModules.ts`) なので、CLI の esbuild には載らない。
- **出力は CommonJS** (`headless.cjs`)。packaged の `@cuemol/core` は `src/index.cjs` しか持たない。
- **外に出すのは bare の `@cuemol/core` と Node の built-in だけ** (完全一致で指定)。worker が import する
  npm package と、`@cuemol/core/src/*` (生成 wrapper の TS source) は全て bundle に入れる。packaged の
  `node_modules` にはどちらも無い。間違えても開発環境では動き、packaged でだけ落ちる。
- agent / mcp plugin の service も載る (表を headless 用に分けていない。呼ばれないだけ)。
- この build は全 platform の packaging で走り、bundle はどのアプリにも入る。

## 4. 起動 (`headlessTransport.ts`、`cli/src/headless.ts`)

bundle を読むと `WorkerService` が import する `@cuemol/core` が評価され、addon と libcuemol2 が load
される。だから、その前に要ることは CLI の側でする:

- Linux x86_64 では `/proc/cpuinfo` で x86-64-v3 (avx2 / bmi2 / fma / movbe) を確かめる。足りなければ
  理由を出して止まる (addon を load すると、メッセージなしの illegal instruction になる)。
- `console.log` / `info` / `debug` を付け替える。既定は捨て、`--verbose` のとき stderr に出す。
  `console` はプロセス共通なので bundle の中にも効く。CLI 自身の出力は stream に直接書いている。

bundle の中の起動は、GUI (`renderer/createAndInitCueMol.ts`) と同じ順序にしてある。片方を変えたら
もう片方も揃える (順序を守るテストは無い):

1. `initCueMol(sysconfig)`
2. `loadDotToppar` (`~/.cuemol/toppar/*.xml`。[user-dotfiles.md](user-dotfiles.md))
3. `loadDotStyles` (`~/.cuemol/styles/*.xml`)
4. `loadUserStyle(undefined)`: 空の `user` style set を作る。GUI の user style
   (`userData/user_styles.xml`) は読まない。GUI の設定に script の結果が左右されないようにするためで、
   持ち運びたい style は dotfile に置く。
5. 入力装置の設定 (`setViewInputConfigStyle`) は呼ばない。

dotfile の一覧 (`listDotTopparFiles` / `listDotStyleFiles` / `listStartupScripts`) は main と共有するので
`shared/dotDir.ts` にある。

**起動 script (rc、`~/.cuemol/startup.*`) は、engine の起動の後、コマンドラインの入力の前に CLI が流す**
(`cli/src/session.ts` の `runStartupScripts`)。GUI で見ながら作った script を headless に流したとき、
rc の設定 (背景色など) が効かずに絵が変わる、ということが無いようにするため。`pymol -c` も `~/.pymolrc` を
読む。

- どの file をどの dialect で流すかは GUI と同じ関数が決める (`plugins/console/shared/startupScripts.ts` の
  `planStartupScripts`)。transport の `startupScripts()` がその結果を返し、CLI が 1 file ずつ `run` に
  `scriptPath` で渡す。cwd はその file のフォルダ。アプリへの HTTP の transport はこの method を持たない
  (アプリは起動時に自分で流している)。
- 失敗した file があっても次の file に進み、終了コードには入れない (GUI と同じ)。
- **rc の出力は全て stderr に `[startup] ` を付けて出す**。stdout はコマンドラインの入力の出力だけ、を保つ。
- 対象は起動時の scene (最初の `run` が作る tab)。その後に `.qsc` を渡すと別の tab で開くので、rc が
  scene に対して行った設定はその scene には掛からない (GUI で起動後に `.qsc` を開いたときと同じ)。
- `--no-rc` で流さない。別の機械でも同じ結果が要る batch 向け。`--headless --version` は流さない。

engine の timer と idle task は、GUI では描画の frame loop が回す。headless では 16 ms の `setInterval` が
addon の `performIdleTasks()` を呼ぶ (`unref()` してあり、プロセスを生かし続けない)。

## 5. window が無いことの扱い

- **view のサイズ**: canvas が無いので、host が作る view に `--size WxH` (既定 1280x720) を当てる
  (`engineHost.ts` の `viewSize`。`WorkerService.resized`)。zoom / fit と render の縦横比に効く。
- **描画が要る出力は断る**: 画像の exporter (png) は scene を off screen に描くので GPU が要り、host なしで
  呼ぶとプロセスが落ちる。`ViewHost.canDraw` (`NULL_VIEW_HOST` は false) を `ctx.svc.canDraw()` で読み、
  `exportScene` (`services/scene/exportImage.ts`) が 1 箇所で `unsupported` を返す。`export_scene` の png
  (PyMOL の `png`、ChimeraX の `save x.png`)、`export_image`、`capture_view` がここを通り、エラーは
  「`render` を使う」と言う。PyMOL の `png` と `export_image` は、この理由を自分のエラー文に付ける。
  その奥の C++ も落ちない: `GUIView::createOffScreenView` は display context を current にできなければ
  null を返し、`ImgSceneExporter::beginWrite` が例外を投げる (service の判定を通らずに exporter を
  呼んでも、プロセスは落ちない)。
- **レイトレースは通る**: `render` (`render_image`、umbreon) は view host に依らない。PyMOL の `ray` の後の
  `png` も同じ経路。label は出ない (umbreon は label を描かない。GUI の render でも同じ)。
- **`.qsc` と script の併用**: headless に限り、scene 1 つ + script 1 つを 1 回の起動で渡せる
  (`cli/src/inputs.ts`。scene を開く submission、次に script の submission)。script の中の
  `load x.qsc` は「その行に単独で」の規則で通らず、headless には scene を開いておく別の起動も無いため。
  アプリに繋ぐときの「script は単独で」の規則は変えていない。
- **`quit`**: その場では終了しない。host の `quit` は印を立てるだけで、transport の `quitRequested()` を
  CLI が run の後に見て、残りの submission を流さずに通常の経路 (出力を出し切ってから exit) で終わる。
  その場で `process.exit` すると、`quit` で終わる script の出力が 1 行も出ない。
- **scene を閉じる**: `close_scene` は、GUI がタブを閉じるときと同じ `WorkerService.removeView` を呼ぶ
  (`engineHost.ts` の `tabs.close`)。最後の view と一緒に scene が破棄されるので、scene を開いては閉じる
  長い session でも溜まらない。
- **spinner**: 重いコマンドの間は event loop が止まり、timer で描く spinner は 1 コマも出ない。
  headless では実行の前に最初の 1 コマを描いておく (`startSpinner` の `now`。`Session.blocking`)。
  render のような本当の非同期待ちの間は、そのまま回る。
- **dialect の一覧**: GUI は renderer の plugin manifest から作る。headless は worker の登録を
  `plugin.console.listDialects` で読むので、dialect plugin を足しても表を別に直す所が無い。
- **stdout はコマンドの出力だけ**。engine の log は stderr。
  - TS 側の log (`console.log` など) は既定で捨て、`--verbose` で出す (§4)。
  - **C++ の log (`PDBFileReader> ...` など) は、`--verbose` に関係なく常に stderr に出す**。何が起きたかの
    手がかりはここにしか無い (情報と警告の区別も無い) ので、対話の prompt に混ざっても止めない。
    バッチでは `2>/dev/null` や `2>log.txt` で分けられる。

## 6. Ctrl-C と 1 プロセスの制約

engine は main thread で動く (C++ の timer が process の既定の uv loop を使うので、worker thread に
入れられない)。service は同期の C++ 呼び出しなので、重いコマンドの間は event loop が止まる。

- **バッチ**: SIGINT の handler を置かない (`runOnce` の `catchSigint`)。handler があると event loop が
  戻るまで何も起きないので、OS の既定の動作に任せて、重いコマンドの最中でもすぐ終わらせる。
  render の途中で止めると、`os.tmpdir()` の作業ディレクトリは残る。
- **対話**: アプリに繋ぐときと同じ `rl.on('SIGINT')` -> abort -> `cancelRun`。効くのは本当の非同期待ちの
  間 (render、download) と、実行が終わった後。重い処理の最中の Ctrl-C は処理が終わるまで効かない。
  長い script はバッチで流す。
- コマンドの境界で止められるようにする案 (raw mode の切り替えと、engine 側の loop への切れ目) は
  採っていない (手を入れても 1 つの重いコマンドの最中は止められない)。

## 7. テスト

| 契約 | 場所 |
|---|---|
| host と window の代役 (既存の結合テスト全部がここを通る) | `worker/integration/*.itest.ts` |
| scene を閉じると engine からも無くなる | `engine.itest.ts` |
| 描画できない engine は画像の export を断り、file を書かない | `engine.itest.ts` |
| 画像の exporter を直接呼んでも、描けない view では例外になる (プロセスが落ちない) | `engine.itest.ts` |
| 一度も画面に出ていない view をレイトレースできる (umbreon の無いビルドでは skip) | `engine.itest.ts` |
| headless では scene 1 つの後に script を流せる。アプリ相手では usage error のまま | `cli/src/inputs.test.ts` |
| rc は file ごとのフォルダで流れ、1 つ失敗しても次に進み、stdout に何も出さない | `cli/src/session.test.ts` |
| packaged の配置で bundle・sysconfig・addon・レイトレーサが解決でき、stdout が出力だけ | mac の build job (§2)、Linux は `headless_portable_check` (§8) |

## 8. Linux の計算ノード向けの tarball

ディスプレイも GPU も root も無い計算ノードで使うための配布物。Electron 本体は GTK / NSS などを動的に
link しているので、アプリの Electron を Node として使う mac の方法は取れない。Node 本体ごと、展開する
だけで動く tarball にしてある。cuetty の持ち運び版 ([cuetty-linux-portable.md](cuetty-linux-portable.md)) と
は別のアセットで、build の job も別 (こちらの失敗で cuetty の配布が止まらないようにするため。cuetty は
完成した scene と動画フレームの分散レンダリング、こちらは script で scene を作る・変える用途)。

```
tritium_cli-<version>-linux-x64/
  bin/tritium_cli                         sh: lib/node lib/tritium_cli.mjs --headless
  lib/node                                build に使った Node.js
  lib/tritium_cli.mjs
  lib/headless/headless.cjs
  lib/node_modules/@cuemol/core/          package.json、src/index.cjs、build/Release/cuemol_internal.node
  lib/node_modules/@cuemol/core/build/lib -> ../../../..   (lib/ への symlink)
  lib/node_modules/{bindings,file-uri-to-path}/
  lib/libcuemol2.so*, libboost_*.so*
  share/sysconfig_cuemol3.xml, sysconfig.xml, data/, icc_profiles/
  README.md   (tritium/cli/HEADLESS.md)
```

- **wrapper は常に `--headless` を付ける**。計算ノードには繋ぐ相手のアプリが無い。`exec` で Node に
  置き換わる (shell が残ると、Ctrl-C が shell と Node の両方に届く)。
- **addon から libcuemol2.so へ**: addon の rpath は `$ORIGIN/../lib` (`core/CMakeLists.txt`。アプリの中の
  配置に合わせてある) なので、`build/lib` を最上位の `lib/` への symlink にして、ライブラリを 1 組だけ持つ。
- **build**: cuetty と同じ manylinux_2_28 の container と deplibs。libcuemol2 は `CUEMOL2_CLI_ONLY=ON` に
  `CUEMOL2_NODEJS_BINDINGS=ON` を重ねる (`build_libcuemol2_posix/run.sh`): node.js の binding と
  TypeScript の wrapper だけを足し、Python / XPCOM / テストは作らない。addon は N-API
  (`node-addon-api`) なので、deplibs に node 用の前提は要らない。engine の bundle と CLI も同じ job で
  作る (この libcuemol2 が生成した wrapper を含めるため)。
- 作るのは `build_scripts/package_headless_linux.sh`。動作環境は cuetty と同じ: glibc 2.28 以上、
  x86-64-v3 (CLI が addon を load する前に確かめる。§4)。
- **CI** (`build_linux.yml`。develop / tag / 手動実行のときだけ):
  - `headless_portable`: build して tarball を artifact にする。
  - `headless_portable_check`: 素の `rockylinux:8` と `ubuntu:22.04` で展開し、`LD_LIBRARY_PATH` なし、
    symlink 経由で `build_scripts/check_headless_portable.sh` を流す: 版が出る、load -> レイトレース ->
    保存が通り stdout が出力だけ、scene + PyMOL script、GL の画像 export が (落ちずに) 断られる。
  - `headless_portable_release`: tag のとき、tarball と `.sha256` を release に添付する。
  - manylinux の container に足りないもの (bison / flex / ninja / cmake) の導入は、cuetty の job と
    共通の `build_scripts/manylinux_prereqs.sh`。

## 9. やらないこと、確かめていないこと

- **GL の画像出力 (`export_scene` の png、`export_image`、`capture_view`) には対応しない**。GL の無い
  計算ノードが対象なので、絵は `render` (レイトレース) で作る (§5)。
- **stdio の MCP (`tritium_cli mcp` の headless 版) は無い**。`--headless` とサブコマンドの併用は usage
  error。要るようになったら plan を立てる。そのときは、bare な出力名の行き先 (MCP では `~/Desktop`。
  `catalog/outputFile.ts`) を headless では cwd にすることを含める。
- **macOS で、GUI にログインしていない ssh のセッションから動くかは確かめていない**。確かめたのは、
  画面にログイン済みの Mac の上だけ。Linux は container の中 (display なし) で CI が確かめている。
- カメラ系のコマンドは view を bind しないまま動く (PyMOL の `zoom` / `turn` / `orient` / `center` /
  `reset` / `move` / `clip` / `set_view` / `get_view` を手で確かめた)。
