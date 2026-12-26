# 視点の fit (Focus と center view)

scene tree の Focus ボタン、object や renderer を開いたときの center view、ChX console の最初の `open` が、対象に視点を
合わせる (中心と zoom、slab) ときの規則。どれも同じ関数 (`services/sceneTree/sceneOps.ts` の `focusOnNode` /
`focusOnNodes`) を通る。

## 何に合わせるか

- **分子の object**: 表示中の renderer (`visible`) が描く原子に合わせる (`displayedSel`)。ChimeraX が表示中のもの
  (`drawing_bounds`) に合わせるのと同じ考え方で、表示していない部分 (隠した水など) に合わせても意味が薄いため。
  - 表示中の renderer の `sel` を `(a) or (b)` で結び、`makeSel` で作る。`dsurface` は `showsel` との積。
  - renderer の既定の選択は空の `SelCommand` で、`toString()` は空文字列だが全原子を選ぶ (`SelCommand.cpp`)。結ぶ前に
    空文字列は `*` にする (`() or (...)` という不正な式にしない)。
  - 表示中の renderer が 1 つも無いとき、または表示中の選択に原子が無いときは、全原子に合わせる
    (`MolCoord::fitView`)。「何も表示していない」と「選択が空文字列 (= 全原子)」は別。
- **renderer / renderer group**: その renderer の `sel` (`MolCoord::fitView2`)。group は分子全体。
- **地図の object**: 表示中の等値面の範囲 ([cryo-em-map-mode](cryo-em-map-mode.md) の「地図への fit」)。
- **複数の node** (`focusOnNodes`): 各 node の箱 (上と同じもの) の和に `View::fitToBox` で合わせる。node が 1 つなら
  `focusOnNode`。

## 大きさ

- 箱は各辺を 20% 広げる (`MolCoord::getFitBox`、地図も `mapFit.ts` で同じ値)。
- `View::fitToBox` (`src/qsys/View.cpp`): 箱の中心を view の中心にし、縦横比を見て zoom (表示の高さ) を決め、slab を
  箱の奥行きにする。
  - どの軸も最低 `FIT_MIN_EXTENT` (4 Å) に広げる (大きさの無い箱で 0 除算しないため)。
  - zoom の下限は `FIT_MIN_ZOOM` (15 Å)。原子 1 個や小さな ligand を開いたときに、それだけが画面いっぱいに写らない
    ように、周りの数残基が入る大きさにする。地図の `DensityMap::fitView` も同じ下限を使う。
- 箱の奥行きが distance の 2 倍を超えるときは、distance を奥行きの半分に広げてから slab を書く (下の
  「slab と distance」)。
- ChimeraX の fit (視錐台に箱の角を収め、窓の 5% の余白) との差は
  [console-chimerax-dialect](console-chimerax-dialect.md) の「open の視点」に書いた。

## slab と distance

slab は注視点を中心にした厚み、distance は注視点からカメラまでの距離。`distance - slab/2` が slab の手前の面で、
slab が distance の 2 倍を超えるとこの面はカメラの後ろに来る。

- **slab は distance で切り詰めない** (`View::setSlabDepth`)。上限は `Camera` の範囲 (10000) だけ。slab を書いても
  distance は動かない。以前は `distance * 2` (既定の distance 200 では 400) で切り詰めていたため、それより奥行きの
  ある構造 (電顕の巨大な複合体など) を slab に入れられず、View pane で 400 を超えて引くと離した瞬間に値が戻った。
- **手前の面はカメラの位置で止まる**。投影行列は `GUIView::computeProjMat` 1 か所で作り (near / far は
  `computeSlabPlanes`)、表示 (`setUpProjMat`)、ピック (`hitTestImpl`)、画面位置 (`projToScreen`) が共用する。以前は
  ピックと画面位置が near を止めておらず、`slab > distance * 2` の透視投影で表示とずれた。AO (`AoConstants`)、深度の
  可視化 (`OffScreenView`)、Umbreon の near (正のときだけ使う)、LuxRender の `hither` (0.1 で止める) も同じ扱い。
- **fit は必要なときだけ distance を広げる**。fit する箱の奥行き (または書く slab) が `distance * 2` を超えるときは、
  distance をその半分にする。縮めはしない (手で上げた Dist を fit が消さないため。distance が大きいままでも、平行
  投影では見た目は変わらず、透視投影の遠近感が弱くなるだけ)。fit の経路はすべて同じ規則を持つ:
  - `View::fitToBox` (Focus、Fit view)
  - `DensityMap::fitView` (地図)。今の slab が奥行きより広くても、distance の判定は先にする
  - console の fit (ChimeraX `view`、PyMOL `zoom` / `orient` / `reset`) と op の `set_view` の `fitSlab`。
    `framing.ts` の `fitDistanceForSlab` を、実際に書く slab で呼ぶ (PyMOL の `zoom` / `orient` は箱の奥行きではなく
    直径を slab に書く。ChimeraX の `view ... clip false` は slab を書かないので distance も動かさない)
- **カメラの補間は distance も動かす** (`MomentumScroll` の `setCameraAnim`、`anim` の `CamMotion`)。fit で広がった
  distance のカメラへ移るときに、slab だけが広がって手前が切れないため。
- PyMOL と ChimeraX も同じ考え方: クリップ範囲はカメラ距離で切り詰めず (描画の直前に安全な値へ直す)、fit のときに構造がカメラの前に収まる距離を選ぶ。
- 対象外: `ImgSceneExporter.cpp` は distance を 200 に固定して書き出す (この変更より前から)。

## center view (開いたとき)

- open ダイアログの center view、op の `centerView: true` (native console、MCP、`fetch_entry` など) は、新しい renderer に
  Focus と同じ fit (中心と zoom) をかける (`services/rend/setupRenderer.ts` の `fitViewsIfRequested`。scene の各 view に
  `focusOnNode`)。以前は中心だけを移していたので、分子の大きさによって写りが大きすぎたり小さすぎたりした。
  - renderer の selection と `molPostProc` などの初期設定が済んだ後に呼ぶ。chain などを指定して開いたとき、その部分に
    合う (作成後に Focus を押したときと同じ構図)。
  - renderer の作成の一部なので記録しない (`record: false`。[action-log](action-log.md))。
  - 地図は除く (視点は `applyMapCenterPolicy` が決める)。
- ChX の `open` は、ChimeraX に合わせて最初の model のときだけ合わせ、2 つ目以降は `centerView: false` で開く
  ([console-chimerax-dialect](console-chimerax-dialect.md))。

## テスト

- C++: `src/tests/qsys/test_view.cpp` (slab は distance で切り詰めない、奥行きのある箱の fit は distance を広げる、
  `setCameraAnim` は distance も補間する)、`src/tests/qsys/test_guiview.cpp` (投影行列の near、`projToScreen` が
  同じ行列を使う)、`src/tests/modules/anim/test_cammotion.cpp` (`CamMotion` の distance)。
- C++: `src/tests/modules/molstr/test_selscope_fitview.cpp` (原子 1 個の fit が `FIT_MIN_ZOOM`)、
  `src/tests/modules/xtal/test_maprenderer_region.cpp` (地図のデータの箱と、level 以上の格子点の箱)。
- TS: `renderer/__test__/sceneOpsService.test.ts` (表示中の renderer だけ、空の選択は全原子)、
  `renderer/__test__/setupRendererService.test.ts` (center view は selection の設定の後に各 view に fit)、
  `renderer/worker/server/services/view/framing.test.ts` (`fitDistanceForSlab`)、
  `plugins/pymol-console/worker/commands/viewCommands.test.ts` (`zoom` は書く slab で distance を決める)。
