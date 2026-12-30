# headless の console の残り (`tritium_cli --headless`)

Status: **一部実装済み**。macOS のアプリの中と開発ツリーで動く部分 (engine の bundle、host、CLI の
`--headless`、バッチと対話) は [headless-cli.md](../architecture/headless-cli.md) に仕様がある。
ここには、まだ作っていないものだけを書く。

関連: [cuetty の Linux 持ち運び版](../architecture/cuetty-linux-portable.md) (配り方の前例)、
[X11 sysdep](../architecture/x11-sysdep-build.md) (Linux の libcuemol2 が GL sysdep なしで tritium を支える理由)、
[1 行でのインストール](261230-install-sh-plan.md)。

## 1. Linux の計算ノード向けの tarball

ディスプレイも GPU も root も無い計算ノードで `--headless` を使えるようにする。Electron 本体が
GTK / NSS などを動的に link しているので、アプリの Electron を Node として使う mac の方法は取れない。
Node 本体ごと、cuetty と同じく展開するだけで動く tarball にする。

- manylinux_2_28 で node binding 付きの libcuemol2 と addon をビルドする (今の持ち運び版は
  `CUEMOL2_CLI_ONLY=ON` で binding を作らない)。deplibs の manylinux 版に node-addon-api / cmake-js の
  前提が揃っているかは repo の外 (CueMol/build_scripts) なので、最初に確かめる。
- 配置 (入口と bundle の探し方は実装済みで、この配置を前提にしている):

  | | 場所 |
  |---|---|
  | 入口 `tritium_cli.mjs` | `lib/` |
  | `headless.cjs` | `lib/headless/` |
  | sysconfig | `share/sysconfig_cuemol3.xml` |
  | addon | `lib/node_modules/@cuemol/core/` (`bindings` と `file-uri-to-path` も `lib/node_modules/` に) |
  | Node 本体 | `lib/` |
  | wrapper `tritium_cli` | `bin/` (Node で `lib/tritium_cli.mjs` を起動する shell script) |

- wrapper は `exec` で Node に置き換わる (shell が残ると、Ctrl-C が shell と Node の両方に届く)。
- **addon から libcuemol2.so への経路**を決める: addon の rpath は `$ORIGIN/../lib`
  (`core/CMakeLists.txt`) なので、`lib/node_modules/@cuemol/core/build/Release/cuemol_internal.node` は
  `lib/node_modules/@cuemol/core/build/lib/` を探す。cuetty の tarball は共有ライブラリを最上位の `lib/` に
  置いている。`build/lib` を最上位の `lib/` への symlink にするか、tarball 用に rpath を変える
  (cuetty の tarball に同梱するか別にするかと一緒に決める)。
- CI: cuetty の `cuetty_portable_check` と同じ形 (素の rockylinux:8 と ubuntu:22.04 で展開して流す)。
  流すのは mac の build job と同じ確認 (`--headless <pdb> -c 'render ...; save_scene ...'`、画像と scene が
  でき、stdout が出力だけ)。full build でしか走らないので、PR は merge の前に `workflow_dispatch` で流す。
- 配布する Node で addon が load でき、Embree / OIDN が動くかを確かめる。
- tarball ができたら [install.sh](261230-install-sh-plan.md) に足す。

## 2. stdio の MCP (`tritium_cli mcp` の headless 版)

同じ host に stdio の MCP を載せる。今は `--headless` とサブコマンドの併用を usage error にしている。

- bare な出力名の行き先が MCP では `~/Desktop` になる (`catalog/outputFile.ts`)。計算ノードには Desktop が
  無いので、headless では cwd にする。
- `capture_view` は console には出ていないが MCP の tool にはある。描画できない engine では
  `exportScene` が断る (実装済み) ので、その文言が tool の利用者に届くことを確かめる。

## 3. 対話の細部

対話の prompt は動く。まだなのは次の 2 つ:

- タブを閉じたとき (`close_scene`) の scene の破棄。今の host は一覧から外すだけで、scene は
  プロセスが終わるまで残る。`svc.invoke('removeView', ...)` を呼べば、最後の view を閉じたときに
  `WorkerService.removeView` が scene を破棄する。
- 同期のコマンドでは spinner が出ない (最初の描画が 250 ms 後の timer で、その間 event loop が
  止まっている)。実行の前に動かない 1 行を出す。
- C++ の log (`PDBFileReader> ...` など) は stderr に出るので、対話では prompt の間に混ざる。`--verbose` の
  ときだけ出すようにするかを決める (C++ 側の log の出力先を切り替える口が要る)。

## 4. 未確認の点

- **macOS で、GUI にログインしていない ssh のセッションから動くか**。Node モードの Electron と addon が
  WindowServer や Metal / CoreGraphics の初期化に触らないか、umbreon がそのセッションで走るか。
- **mac の build job の確認 step** ("Check headless tritium_cli in the packaged app") は、最初の develop の
  full build で初めて実物に対して走る。手元では、入れてあるアプリの写しに bundle を差して同じコマンドが
  通ることを見た。
- **view を bind しないまま動かない op がどれだけあるか**。`load` / `render` / `save_scene` と PyMOL の
  `ray` / `png` は通る。カメラ系 (`zoom` / `turn` / `fit_slab`) は個別には見ていない。

## 5. 決めること

- GL キャプチャ (`export_scene` の png、`export_image`) が headless でも要るか。要るなら、Electron を
  仮想ディスプレイで動かす方式の併用か別の実装を検討する。
- 起動 script (rc、[user-dotfiles.md](../architecture/user-dotfiles.md)) を headless でも読むか。今は読まない。
