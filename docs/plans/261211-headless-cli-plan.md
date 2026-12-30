# headless の console の残り (`tritium_cli --headless`)

Status: **一部実装済み**。engine の bundle、host、CLI の `--headless` (バッチと対話)、macOS のアプリへの
同梱、Linux の tarball は [headless-cli.md](../architecture/headless-cli.md) に仕様がある。
ここには、まだ作っていないものだけを書く。

関連: [cuetty の Linux 持ち運び版](../architecture/cuetty-linux-portable.md) (配り方の前例)、
[X11 sysdep](../architecture/x11-sysdep-build.md) (Linux の libcuemol2 が GL sysdep なしで tritium を支える理由)、
[1 行でのインストール](261230-install-sh-plan.md)。

## 1. install.sh で Linux の `tritium_cli` も入れる

Linux の tarball (`tritium_cli-<version>-linux-x64.tar.gz`) は release に添付される。
[install.sh](../architecture/install-sh.md) は今、Linux では cuetty だけを入れる。`tritium_cli` も
入れられるようにする: 両方を既定で入れるか (合わせて約 150 MB の download)、選べるようにするかを決める。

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
- **view を bind しないまま動かない op がどれだけあるか**。`load` / `render` / `save_scene` と PyMOL の
  `ray` / `png` は通る。カメラ系 (`zoom` / `turn` / `fit_slab`) は個別には見ていない。

## 5. 決めること

- GL キャプチャ (`export_scene` の png、`export_image`) が headless でも要るか。要るなら、Electron を
  仮想ディスプレイで動かす方式の併用か別の実装を検討する。
- 起動 script (rc、[user-dotfiles.md](../architecture/user-dotfiles.md)) を headless でも読むか。今は読まない。
