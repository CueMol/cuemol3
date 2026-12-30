# headless の console の残り (`tritium_cli --headless`)

Status: **一部実装済み**。engine の bundle、host、CLI の `--headless` (バッチと対話)、macOS のアプリへの
同梱、Linux の tarball は [headless-cli.md](../architecture/headless-cli.md) に仕様がある。
ここには、まだ作っていないものだけを書く。

関連: [cuetty の Linux 持ち運び版](../architecture/cuetty-linux-portable.md) (配り方の前例)、
[X11 sysdep](../architecture/x11-sysdep-build.md) (Linux の libcuemol2 が GL sysdep なしで tritium を支える理由)、
[1 行でのインストール](261230-install-sh-plan.md)。

## 1. stdio の MCP (`tritium_cli mcp` の headless 版)

同じ host に stdio の MCP を載せる。今は `--headless` とサブコマンドの併用を usage error にしている。

- bare な出力名の行き先が MCP では `~/Desktop` になる (`catalog/outputFile.ts`)。計算ノードには Desktop が
  無いので、headless では cwd にする。
- `capture_view` は console には出ていないが MCP の tool にはある。描画できない engine では
  `exportScene` が断る (実装済み) ので、その文言が tool の利用者に届くことを確かめる。

## 2. 未確認の点

- **macOS で、GUI にログインしていない ssh のセッションから動くか**。Node モードの Electron と addon が
  WindowServer や Metal / CoreGraphics の初期化に触らないか、umbreon がそのセッションで走るか。
- **view を bind しないまま動かない op がどれだけあるか**。`load` / `render` / `save_scene` と PyMOL の
  `ray` / `png` は通る。カメラ系 (`zoom` / `turn` / `fit_slab`) は個別には見ていない。

## 3. 決めること

- GL キャプチャ (`export_scene` の png、`export_image`) が headless でも要るか。要るなら、Electron を
  仮想ディスプレイで動かす方式の併用か別の実装を検討する。
- 起動 script (rc、[user-dotfiles.md](../architecture/user-dotfiles.md)) を headless でも読むか。今は読まない。
