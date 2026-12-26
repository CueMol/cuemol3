# headless 環境で console を使う (`tritium_cli --headless`)

Status: **未実装 (調査済み、着手前)**。2026-12-11 にコードを読んで作った計画で、動かして確かめた
ものは、下の「未確認の点」に書いた engine の起動だけ。残りの「未確認の点」を最初の spike で確かめてから先へ進む。

GUI の window を開かずに、GUI の console と同じコマンド (native / PyMOL / ChimeraX dialect) を
使えるようにする。worker の service 群を Node で直接動かす「headless host」を作る。対象は 2 つで、
需要は macOS のほうが大きい:

- **macOS**: CueMol3 を入れた Mac で、window を出さずに script を流す・ssh 越しに使う。GUI 版も
  入っていない Mac には `install.sh` (§3.7) でアプリごと入れる。
- **Linux の計算ノード (HPC)**: ディスプレイも GPU も root も無い。cuetty の持ち運び版と同じく tarball で配る。

関連: [local API server と `tritium_cli`](../architecture/local-api-server.md) §5、
[op catalog と console](../architecture/op-catalog.md)、
[cuetty の Linux 持ち運び版](../architecture/cuetty-linux-portable.md) (配り方の前例)、
[X11 sysdep](../architecture/x11-sysdep-build.md) (Linux の libcuemol2 が GL sysdep なしで tritium を支える理由)。
host が注入する口 (描画、window、submission) と境界の規則は
[react-gui のレイヤ](../architecture/react-gui-layering.md) の「プロセス/スレッド境界」にある。

## 1. 今の構造と、headless で動かない理由

- `tritium_cli` は HTTP の thin client。実行は main (`main/localApi/`) -> renderer (console plugin の
  Root、`useConsoleEndpoint`) -> Web Worker (`plugin.console.runCommand`) と中継される。window が
  無いと endpoint が開かない。
- コマンドの実体 (console の runtime、dialect、op catalog) は worker 側にあり、Node の `fs` / `path` を
  直接使う。ブラウザ専用 API に触るのは描画系 (`gfx_manager.ts`、`gfx/`、`textRender.ts`) にほぼ限られる。
- view は GL なしで作れる: `createNewSceneAndView` に `bindView: false` がある。`tritium/core` の Jest も
  Node 上で view を作っている。
- window への依存は薄い: `plugins/console/shared/runSubmission.ts` は必要なものを
  `SubmissionHost` (`runCommand`、`ensureActiveScene`、`tabs`、`openScene`、`quit`) で受け取り、window に触らない。

## 2. 方式

| 方式 | 内容 | 判断 |
|---|---|---|
| A. Electron を仮想ディスプレイで動かす (`xvfb-run` など) | コード変更ほぼなし。GL キャプチャも動く見込み | 採らない。計算ノードに Xvfb と GTK / NSS 等の共有ライブラリが要る。deb は root が要り、AppImage は CLI 非対応。未検証 |
| **B. Node の headless host** | Electron なしで worker の service 群を Node で動かす | **採る**。cuetty の持ち運び版と同じ配り方ができる。GL 依存の機能は使えない |
| C. cuetty (C++) に console を載せる | | 採らない。console は TS 実装なので作り直しになる |

## 3. 設計

### 3.1 プロセスモデル: 1 プロセス完結

- `tritium_cli --headless` (名前は仮) が、同じプロセス内で engine を起動して実行する。`-c`、script
  ファイル、stdin、対話は今の CLI と同じ引数にする。
- daemon + HTTP にはしない。接続情報ファイル `~/.cuemol/local-api.json` は NFS の `$HOME` で全ノード
  共有になり、ジョブ同士が衝突する。token・port・編集ロックも要らなくなる。
- 状態はプロセス終了で消える。結果は `save_scene` / `render` / `write` で残す。

### 3.2 CLI の送り先を差し替える (server-client にしない)

`tritium_cli` が話す相手は `ConsoleTransport` (`cli/src/transport.ts`) で、今の実装は app への HTTP
(`cli/src/httpTransport.ts`) の 1 つ。headless ではもう 1 つの実装として、プロセス内の host を直接
呼び出すものを足す。HTTP server も socket も立てない。

- 使い回すもの: 引数の解釈 (`args.ts`)、ファイル引数の振り分け (`inputs.ts`)、dialect の表の扱い
  (`dialects.ts`)、対話 (readline、履歴、補完のメニュー、spinner)、出力の整形 (`markdownAnsi.ts`)。
- headless では要らないもの: app の探索と起動 (`appLocator.ts`、`ensureApp`)、接続情報ファイル、
  token、`CONSOLE_PROTOCOL` の版の照合 (client と engine が同じ bundle)、編集ロック (`together` は
  そのまま `run` を渡すだけでよい。client が自分 1 つなので排他が要らない)。
- Ctrl-C は、HTTP の切断の代わりに host の `cancelRun` を直接呼ぶ。
- npm 版の bundle (`dist/tritium_cli.mjs`) に headless host と addon を入れるかは
  §3.6 の配布で決める (入れないなら、headless は別の entry にして CLI の部品を共有する)。

### 3.3 headless worker host

- 起動の形は結合テストの `worker/integration/startEngine.ts` と同じ: message を受ける callback を渡して
  `WorkerService` を作り、`registerAllServices(svc, modules)` に service の表を渡し、`initCueMol()` を呼ぶ。
  呼び出しは `svc.invoke(name, id, args)`、返事は callback に届く。
- view host は渡さない。`NULL_VIEW_HOST` (`worker/server/types/ViewHost.ts`) で動き、scene と view は
  作れるが描かない。`bindCanvas` は呼ばない。
- worker からの push (event、log、progress) も callback に届くので、log と progress を stderr に出す。
- `performIdleTasks()` は GUI では描画の host の rAF ループ (`gfx/ViewLoopController.ts`) が回している。
  Node では headless host が timer で回す (アニメーション、非同期タスク)。
- service の表は引数なので、engine の側は変えなくてよい。GUI の表 (`services/serviceModules.ts`) は
  `import.meta.glob` (vite 専用) で作るため、今の CLI の esbuild bundle (`cli/scripts/build.mjs`) には
  そのまま載らない。headless 用の bundle を vite の Node 向け build で作るか、表を生成する。

### 3.4 window の代役 (Node 実装)

- scene タブに当たる一覧とアクティブ scene の管理 (`list_scenes` / `create_scene` / `switch_scene` /
  `close_scene`)。plugin API の `SceneTabs` と同じ形にする。
- `ensureActiveScene` (scene が無ければ `bindView: false` で作る)、`.qsc` を開く経路 (`loadScene`)、
  `WINDOW_REQUEST_CHANNEL` の応答 (`catalog/windowHost.ts`)、`quit` (プロセス終了。保存確認は出さない)。
- `runSubmission.ts` と `sceneRequest.ts` (`plugins/console/shared/`) は GUI と共有する。Node の
  `SubmissionHost` を渡す。`WINDOW_REQUEST_CHANNEL` の応答は `worker/shared/answerWindowRequest.ts` に Node の
  `SceneTabs` を渡す。
- dialect の一覧は今 renderer の plugin manifest (`contributes.extensions['console.dialect']`) から来る。
  headless では全 dialect 有効の静的な一覧にする (worker は登録された dialect を全部持っている)。
- 起動 script (`~/.cuemol/` の dotfile、[user-dotfiles.md](../architecture/user-dotfiles.md)) を GUI と
  同じに読むかは実装時に決める。

### 3.5 GL に依存する機能

- GL が要る op は、全 op の結合テストの除外の一覧 (`worker/integration/opMatrix.ts` の `NOT_RUN` で理由が
  `gl` のもの) にある: 今は `capture_view` と `export_image`。view host の無い engine で他の 131 個は通る。
- `export_image` / `capture_view` / picking 系は「headless では使えない。`render` を使う」と明示の
  エラーにする。黙って空の画像を書かない。
- view のサイズは canvas が無いので、`--size 1280x720` のような仮想サイズを view に与える
  (zoom / fit の縦横比に効く)。
- label は `textRender.ts` が OffscreenCanvas 2D で描くので当面対象外 (cuetty と同じ制限)。

### 3.6 配布

**macOS: アプリの中で動かす (別の配布物を作らない)**

- アプリには `tritium_cli` がすでに入っていて、アプリ自身の Electron を `ELECTRON_RUN_AS_NODE=1` で
  Node として動かしている (`build/cliWrapper.js`、[local-api-server.md](../architecture/local-api-server.md) §5.3)。
  `--headless` もこの wrapper から入り、同じプロセス内で headless host を動かす。
- headless host の JS bundle をアプリの resources に足すだけにする。addon (`cuemol_internal.node`) は
  アプリのものをそのまま読む (同じ Electron なので ABI が合う。`asar: false` なので普通のファイルとして
  読める)。manylinux のビルドや Node の同梱は macOS には要らない。
- Node モードの Electron は WindowServer に繋がないので、ssh 越し (GUI にログインしていない状態) でも
  動く見込み (§5 で確かめる)。
- macOS のアプリは arm64 だけ (`electron-builder.yml` の `mac.target`)。Intel Mac は対象外のまま。

**Linux: tarball**

Electron 本体が GTK / NSS などを動的に link しているので、計算ノードではアプリの Electron を Node として
使えない。Node 本体ごと配る:

- manylinux_2_28 で node binding 付きの libcuemol2 をビルドする (今の持ち運び版は
  `CUEMOL2_CLI_ONLY=ON` で binding を作らない)。
- `cuemol_internal.node` + JS bundle + Node 本体を tarball にし、cuetty と同じく展開するだけで動く
  形にする。cuetty の tarball に同梱するか別にするかは packaging の段階で決める。

### 3.7 1 行でのインストール (`install.sh`)

`curl -fsSL https://cuemol.org/install.sh | bash` で、何も入っていない Mac と Linux の計算ノードに
root なしで入れられるようにする。1 つのスクリプトが `uname -s` で分かれる。headless CLI に先立って
作り始められる (macOS は今の GUI アプリ、Linux は今の cuetty の tarball を入れる。headless は後から
乗るだけ)。

**URL**: `cuemol.org` は Xserver (nginx の後ろの Apache) で、全てのパスを
`https://cuemol.github.io/cuemol3_docs/` (トップページ) へ 301 で飛ばしている。パスを引き継がない
ので、今 `/install.sh` を取ると 200 でトップページの HTML が返り、`curl -f` でも止まらずに bash へ
流れる。`.htaccess` の全体転送の**前**に、既存の規則と同じ module で次を 1 行足す (302: 行き先を
キャッシュに固定させない)。サイト側の作業はこの 1 回だけで、リリースごとには触らない。

```apache
RewriteRule ^install\.sh$ https://github.com/CueMol/cuemol3/releases/latest/download/install.sh [R=302,L]
```

**共通**:

- 版を決める: `CUEMOL_VERSION` があればそれ、なければ
  `https://github.com/CueMol/cuemol3/releases/latest` の転送先の tag から取る (REST API を使わない。
  計算ノードは同じ NAT の後ろに並び、API の未認証の回数制限 60 回/時に当たりやすいため)。
- 落としたアセットは、同じリリースの `<asset>.sha256` と照合する (アセットごとに付ける。macOS と
  Linux のアセットは別の workflow が添付するので、1 つの `SHA256SUMS` にまとめられない)。
- `bash` の stdin がスクリプト自体なので、対話の入力を読まない (確認を求めない)。全体を関数に入れて
  末尾で呼ぶ (途中で接続が切れても、途中までの行が実行されない)。
- `tritium_cli` のリンクは `${CUEMOL_BIN_DIR:-$HOME/.local/bin}` に張る。PATH に無ければ足し方を
  表示するだけで、rc ファイルは書き換えない。

**macOS** (GUI 版をそのまま入れる):

1. arm64 でなければ止める (Rosetta の下の shell でも `sysctl -n hw.optional.arm64` で本体を見る)。
2. `CueMol3-<version>-macOS-arm64-Installer.dmg` を落とし、`hdiutil attach -nobrowse` で mount して
   `CueMol3.app` を `ditto` で置き、detach する。置き先は `CUEMOL_APP_DIR` があればそこ、なければ `/Applications` が書ければそこ (admin の
   利用者は sudo なしで書ける)、書けなければ `~/Applications`。どちらも `appLocator.ts` が探す場所。
3. 既に入っていれば置き換える (更新)。動いている CueMol3 があれば、置き換えずに「終了してから
   やり直す」と出して止める。以後の更新はアプリの updater に任せる。
4. `CueMol3.app/Contents/Resources/cli/tritium_cli` へのリンクを張る (wrapper は symlink を辿って
   アプリを探す)。
5. Gatekeeper: アプリは ad-hoc 署名だけで公証していない。curl で落としたファイルには quarantine 属性が
   付かないので、確認なしで起動できる。ブラウザで dmg を落とした場合と挙動が違うことを README に書く
   (公証は別の課題で、この計画では扱わない)。

**Linux**:

1. 環境を調べ、合わなければ理由を出して止める: Linux x86_64、glibc 2.28 以上 (`ldd --version`)、
   x86-64-v3 (`/proc/cpuinfo` の avx2 / bmi2 / fma / movbe)。
2. `<name>-<version>-linux-x64.tar.gz` を落として照合し、
   `${CUEMOL_INSTALL_DIR:-$HOME/.local/share/cuemol}/<version>/` に展開する。展開は一時ディレクトリで
   済ませてから rename する (途中で止まった版を完成品と見なさない)。
3. `cuetty` (と `tritium_cli`) のリンクを張る。
4. 再実行は更新になる (リンクを新しい版へ張り替える)。古い版は消さず、消し方を表示する。
   uninstall は「2 つのディレクトリを消す」と README に書くだけにする。

**保守**:

- 本体は `build_scripts/install.sh` の 1 ファイル。版の数字を持たず、リリースのたびの編集は要らない。
  直すのは、アセット名・中の配置・動作環境の下限 (glibc、CPU、macOS の arch) を変えたときと、
  配る実行ファイルが増えたとき (headless の tarball) だけ。
- 契約は 3 つ: dmg の名前 `CueMol3-<version>-macOS-arm64-Installer.dmg` (`mac.artifactName`) と
  その中の `CueMol3.app/Contents/Resources/cli/tritium_cli`、Linux の
  `<name>-<version>-linux-x64.tar.gz` とその最上位の `<name>-<version>-linux-x64/bin/`。これを変える PR は
  `install.sh` も同時に直す (`src/main/artifactNaming.test.ts` が dmg の名前を pin しているので、そこに
  `install.sh` を見る 1 件を足すと、名前だけ変えて忘れることを防げる)。
  配るのは latest のリリースに添付した `install.sh` なので、スクリプトとアセットの版は常に揃う。
- リリース: `install.sh` はビルドに依らないので、tag のときにビルドを待たない小さなジョブ (checkout
  して添付するだけ) が添付する。各アセットの `.sha256` は、そのアセットを添付するジョブが一緒に付ける。
  ビルドの落ちた OS のアセットが無い版では、スクリプトは 404 を「この版には <OS> 版が無い。
  `CUEMOL_VERSION` で前の版を指定する」と説明して止まる。
- CI (Linux): `cuetty_portable_check` (素の rockylinux:8 と ubuntu:22.04) で、`CUEMOL_INSTALL_FROM=<tarball>`
  (ネットワークを使わず手元の tarball を入れる、テスト用の入口) で入れ、リンク経由で今の確認 script
  を流す。tag を待たずに PR で `install.sh` の変更を確かめられる。`shellcheck` も同じジョブで回す。
- CI (macOS): mac の build ジョブで、作った dmg を `CUEMOL_INSTALL_FROM=<dmg>` と一時的な
  `CUEMOL_APP_DIR` で入れ、リンク経由で `tritium_cli --version` を流す (mount、置き場所、リンクの確認)。
- tag 後の確認: release skill の公開後の確認に
  `curl -fsSL https://cuemol.org/install.sh | bash` を 1 回流す手順を足す (転送と latest の添付を
  実物で見る唯一の機会)。

## 4. 進め方

1. **spike**: Node 単体で `WorkerService` 起動 -> `load` -> `save_scene` -> `render` が通るかを確かめる
   (下の未確認の点を潰す)。だめな所が大きければ、この計画を書き直す。macOS のアプリの Electron を
   `ELECTRON_RUN_AS_NODE=1` で使って先に確かめる (需要が大きく、addon をビルドし直さずに済む)。
2. host と window の代役を実装し、`-c` と script を通す。
3. 対話 (readline) と Tab 補完を載せる。バッチ用途だけなら後回しにできる。
4. Linux の packaging と CI (cuetty の `cuetty_portable_check` と同じ形: 素の rockylinux:8 と
   ubuntu:22.04 で展開して script を流す)。
   macOS はアプリの resources に headless host の bundle を足すだけ。`install.sh` (§3.7) は headless の
   tarball を足すだけにする。`install.sh` 自体は今の GUI アプリと cuetty の tarball で先に作れる
   (1-3 と独立。先にやるなら別 PR)。
5. 同じ host に stdio の MCP を載せる (`tritium_cli mcp` の headless 版)。

## 5. 未確認の点

- **umbreon の `render_image` が Node で完走するか**。`UmbreonBackend` は in-process の経路
  (`beginInProcess`) を持つが、render window (`render.html`) や main への依存が残っていないかは
  読めていない。最大の不確定要素。
- **addon がアプリの Electron の Node モードと、配布する Node で動くか**。開発環境の Node では、結合テスト
  (`task test_tritium_integration`) が view host の無い engine を addon の上で動かしている。`EcTimerImpl` が
  `uv_default_loop()` を直接使うので、host は main thread で動かす (worker_threads に入れない)。
- **view を bind しないまま動かない op がどれだけあるか**。カメラ系 (`zoom` / `turn` / `fit_slab`) と、
  `__current` カメラの同期 (`syncCurrentCam`) を確かめる。
- **macOS で、GUI にログインしていない ssh のセッションから動くか**。Node モードの Electron と
  addon が WindowServer や Metal / CoreGraphics の初期化に触らないか、umbreon (Embree / OIDN) が
  そのセッションで走るか。

## 6. 決めること

- 用途はバッチ (script を流して保存・レンダリング) が主か、計算ノード上での対話も要るか。
- GL キャプチャ (`export_image`) が headless でも要るか。要るなら方式 A の併用か別の実装を検討する。
- テスト: 最小集合にする。候補は「headless host で 1 submission が GUI と同じ `entries` を返す」
  「GL 依存の op が明示のエラーを返す」「scene コマンドで submission が分かれても残りが新しい scene に入る」。
