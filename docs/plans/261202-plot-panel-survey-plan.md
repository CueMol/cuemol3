# 解析 plot の表示: ChimeraX の調査と CueMol3 での出し方の案

CueMol3 で解析の plot (RMSD、B-factor、PAE など) をどこにどう出すかを検討した記録。実装はしていない。
着手するときは、ここから個別の実装 plan に切り出す。

関連:
- [261129-chx-feature-gap-survey-plan.md](261129-chx-feature-gap-survey-plan.md): ChimeraX との機能差の調査。
  「MD の解析プロット」を B に挙げている。
- [261112-chx-alphafold-pae-plan.md](261112-chx-alphafold-pae-plan.md): PAE の表示先になる。
- [md-trajectory-bottom-pane](../architecture/md-trajectory-bottom-pane.md): 下部パネルのタブの前例。

---

## 1. ChimeraX の出し方 (2026-11-30、`~/ext/ChimeraX` のソースで確認)

ipynb のようなセル形式ではなく、出力の場所が 3 つに分かれている。

- **Log パネル**: 打ったコマンドと結果が上から順に積まれる HTML の表示 (`log/src/tool.py` の `ChimeraXHtmlView`)。
  表、リンク、画像 (`log thumbnail`) も入る。追記だけの履歴で、セルを編集して再実行することはできない。
- **プロットは別のツール窓**: グラフは Log には出ず、ツールごとに独立したパネルが開いて matplotlib を Qt の
  canvas に描く (例: `interfaces/src/graph.py` の `Plot` クラス、`FigureCanvasQTAgg`)。点や node をクリックすると
  対応する原子や chain が選択される。PAE や MD のプロットが同じ形かは個別には確かめていない。
- **Shell ツール**: Jupyter の QtConsole (`RichJupyterWidget`) を中で動かす (`shell/src/tool.py`)。notebook では
  なく console。

解析の手順と結果を 1 つの文書として残す使い方には対応していない。

## 2. CueMol3 での案

### 2.1 方針

- plot を「データ + 描き方」の object として持ち、専用の表示領域に出す。
- Log には埋め込まない。Log には「plot を作った」という 1 行だけを出し、クリックで plot を開く (Log に画像を
  積むと 3D 表示と連動できない)。
- 解析ごとに専用の窓や UI は作らない。
- notebook 形式にはしない。手順と結果を文書に残す用途は、Python binding や `tritium_cli` を外部の Jupyter から
  使う形で足りる。

### 2.2 置き場所

plot の形で合う場所が違うので、1 か所に固定しない。下部パネルだけにすると、正方形の plot を大きく出した
ときに molview が横長に潰れる。

| plot の形 | 例 | 欲しい大きさ | 既定の場所 |
|---|---|---|---|
| 横長 | RMSD の時系列、残基ごとの B-factor | 高さ 150 から 200 px | 下部パネルのタブ |
| 正方形 | PAE、接触マップ、Ramachandran | 一辺 400 px 以上 | molview の横 |

1. **下部パネルのタブ**: 既にタブ式で (`shell/BottomPanel.tsx`)、plugin からタブを足せる。左に plot の一覧、
   右にグラフ。
2. **molview の横に並べる**: 中央の領域を左右に分け、右側に plot を置く。molview は正方形に近い形で残る。
   今の layout は Allotment の入れ子で、中央の列は「molview の領域 + 下部パネル」の縦分割
   (`shell/MainLayout.tsx`)。molview の領域の中に左右の分割を 1 段足す。
   - 右端には inspector があるので、幅の狭い窓では molview・plot・inspector が横に並んで窮屈になる。
     inspector を畳むか、3 を使う。
3. **別の窓に出す**: 一番大きく見たいときと 2 画面のとき。Rendering window が前例。
   - renderer の process が分かれるので、選択やフレームの同期を window 間で渡す経路が要る。Rendering window の
     同期の仕組みは未確認で、費用は見積もっていない。

plot の種類ごとに既定の場所を決め、ユーザーが plot のヘッダから移せるようにする。1 と 2 を先に作り、3 は
必要になってから足す。

### 2.3 3D 表示との連動

外部の matplotlib に CSV を渡すのとの違いで、作る価値の大半はここにある。どの置き場所でも同じ仕組みで動かす。

- **plot から 3D へ**: 点や範囲をクリック・ドラッグすると、対応する残基や原子を選択する。フレームの plot なら、
  そのフレームへ移動する。
- **3D から plot へ**: 今の選択と今のフレームを、plot 上に印で示す。
- そのために、データの各点に「何を指すか」(残基、原子の組、フレーム番号) を持たせる。

### 2.4 データの持ち方

- **解析と描画を分ける**: 解析の op は表 (列の集まり) を返し、plot は「どの列を x / y にするか」と種類だけを持つ。
- **種類は 4 つ**: 折れ線 (RMSD、RMSF、B-factor)、散布図 (Ramachandran)、heatmap (PAE、接触マップ)、ヒストグラム。
- **op にする**: `plot.create` / `plot.list` / `plot.export` のような op にして、ChX / PyM console と AI agent (MCP)
  から同じ経路で plot を作れるようにする (op の名前は仮)。
- **書き出し**: CSV と PNG / SVG。論文用の仕上げは外部のツールに任せる。
- **保存**: 最初は session 限りで、`.qsc` には保存しない。保存するなら、結果ではなく「作り方」(どの解析を
  どの選択にかけたか) を持つ。分子を編集した後も矛盾しないため。

### 2.5 描画のライブラリ

react-gui には今、グラフ用のライブラリが入っていない (level のヒストグラムは自前の `h3-kit/gradient/HistogramStrip.tsx`)。

| 候補 | 長所 | 短所 |
|---|---|---|
| uPlot | 小さくて速い canvas 描画。数万フレームの折れ線に向く | heatmap は自前の canvas で描く |
| ECharts | heatmap、範囲選択、画像の書き出しまで揃う | 大きい (Electron アプリなので容量の影響は小さい) |

調査時の推しは uPlot + 自前の heatmap。どちらも組み込んで比べてはいない。決め手は、dark / light の theme の
token に合わせやすいかと、クリック・範囲選択の event を取りやすいか。着手時に小さな試作で比べる。

### 2.6 最初の対象

1. **MD の RMSD / RMSF**: Trajectory タブと今のフレームを共有でき、連動の効果が一番分かりやすい。
2. **残基ごとの B-factor / pLDDT**: 既存の値を出すだけで、解析の実装が要らない。枠組みの試作に向く。
3. **AlphaFold の PAE**: 既存 plan の表示先。正方形の plot なので、2.2 の「molview の横」が要る。

## 3. 着手前に確かめること

- Rendering window が main window と状態をどう同期しているか (別窓の費用)。
- plugin から「molview の横」の領域に寄与する口を plugin API に足すか、core の機能にするか。
- uPlot と ECharts の試作での比較 (2.5)。
