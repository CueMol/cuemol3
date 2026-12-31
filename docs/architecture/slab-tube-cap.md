# slab の手前の面で切れた tube 系の蓋 (日本語)

tube 系の renderer (`tube`、`ribbon`、`cartoon`、`nucl`) が slab の手前の面 (投影の near 面) で切れたとき、切り口を
1 色の平らな面で塞ぐ。仕組みは表面の蓋 ([slab-surface-cap](slab-surface-cap.md)) と同じく、mesh を stencil に描いて
数え、near 面のすぐ奥に四角を塗る。違いは数え方で、tube 系は**巻き数** (表の面で +1、裏の面で -1) で数える。
UXP には無かった機能なので migration ADR ではなくここに置く。

POV-Ray の書き出しには蓋を付けない (対応する予定は無い)。関連:
[slab-atom-cap](slab-atom-cap.md) (球・棒の蓋)、[tube-gpu-mesh](tube-gpu-mesh.md)。

## 設定

| 置き場所 | プロパティ | 既定 | 意味 |
|---|---|---|---|
| scene | `clip_cap` (boolean) | `false` | 全部の蓋に共通の、全体のスイッチ (View pane の `Slab caps`) |
| `tube` / `ribbon` / `cartoon` (`nucl` は `tube` から継承) | `clip_cap_mode` (enum) | `solid` | `solid` (1 色) / `off` |
| 同上 | `clip_cap_color` (color) | 白 | 蓋の色 |

- **1 色だけ**: 表面や球・棒にある `surface` (renderer と同じ塗り方) は持たない。近くの頂点や残基の色を蓋の点ごとに
  引く方法を試したが、視点が動くたびに切り口の点ごとに探す費用 (大きな分子で 1 フレーム数 ms〜十数 ms) に見合う
  見た目の利点が少ないので、やめた。1 色なら、蓋に毎フレームかかるのは mesh を色無しで 1 回余分に描く分と四角 1 枚。
- C++ では `TubeGpuSupport` が設定と蓋のパスを持つ (`getClipCapMode` / `setClipCapMode`、`getClipCapColor` /
  `setClipCapColor`)。プロパティは `TubeRenderer.qif` / `RibbonRenderer.qif` / `Ribbon2Renderer.qif` に書く。
- **GUI**: inspector の共通の Basic settings に `Clip cap` (`Solid color` / `Off`) と `Clip cap color` (表面・原子の蓋と
  同じ行。`schema/shared/clipCap.ts` の `CLIP_CAP_ROWS`、置き場所は `schema/common.ts`)。選択肢は renderer の
  `clip_cap_mode` の enumdef にあるものだけが出るので、tube 系には `surface` の選択肢が出ない。Basic settings は
  `nucl` の `Show tube` で無効にならないので、塩基にも付く `nucl` の蓋もここで編集できる。

## 蓋を付けない場合

| 条件 | 理由 |
|---|---|
| scene の `clip_cap` が off、`clip_cap_mode = off` | |
| `start_captype` か `end_captype` が `none` | 端が開いていて、数えると偶奇が狂う |
| `segend_fade` が on | 透明で見えない端に蓋が出る |
| wireframe (polygon mode が fill 以外) | 立体ではない |
| shader が使えず display list に落ちたとき (画面) | GPU の mesh が無い |
| probe を焼くパス、輪郭線のための `display()` | 表面の蓋と同じ (`ClipCapPrim::isCapDraw`) |

## 描き方 (画面、WebGL)

`TubeGpuSupport::tubeGpuClipCap` を、host の `preRender()` の後、本体の mesh を描く前に呼ぶ (`tubeGpuDisplay` /
`tubeGpuDisplayPick`。`nucl` は `display()` を自分で持つので、そこから呼ぶ)。

1. **数える** (`ClipCapPrim::beginCount(pdc, true)`、`DisplayContext::CAP_COUNT_WINDING`): stencil を clear し、
   色と depth を止め、culling を止めて、GPU の mesh (`m_prim`) を描く。stencil の操作は表の面で `INCR_WRAP`、裏の面で
   `DECR_WRAP` (`stencilOpSeparate`、`glState.setClipCapPass` の mode 3)。near 面の点が立体の中なら巻き数が 0 で
   なくなる。
   - **重なった部品の和集合**: `cartoon` は helix・sheet・coil の要素ごとに閉じた部品で、互いに重なる。偶奇の数え方
     (表面の `INVERT`) では重なりが穴になるが、巻き数なら重なりも中として数える。
   - 鏡映の model の行列で表裏が全部入れ替わっても、巻き数が `+k` から `-k` (mod 256) になるだけで「0 でない」は
     変わらない。256 枚重なると wrap して数え間違えるが、実用上は起きない。
2. **塗る** (`paintSolid`): 表面の蓋と同じ。塗るパスの test は「0 でない」で、mask は `0xff` (表面の `INVERT` は
   0 と `0xff` を行き来するので、偶奇の判定はそのまま)。以前の mask `0x01` では、巻き数 2 の所が 0 と見なされた。
3. **本体**を描く。

数えるパスは culling を止めたままにする。tube 系は culling を使わず (WebGL の既定も off)、戻す必要は無い。

**pick**: pick のパスでも蓋を描く。蓋は名前 0 の occluder (`dsurface` と同じ) なので、蓋をクリックしても何も
選ばれず、切り口から見えている tube の裏側も選ばれない。

## mesh が閉じていて向きが揃っていること

巻き数で数えるには、mesh の部品がどれも閉じていて、三角形が外向きにそろっている必要がある。診断のテスト
(`test_tubegpumesh.cpp` の `DISABLED_ClosedOrientedMesh` と `NARendererGpuMeshTest.DISABLED_ClosedOrientedMesh`、
`printMeshReport`) で確かめた (必要なときに `--gtest_also_run_disabled_tests` で走らせる)。GPU の mesh を位置で
まとめ (1e-4 Å 以内の頂点を 1 点)、辺ごとの面の数と向き、つながった部品ごとの符号付き体積を数える。

- 1CRN の `tube` / `ribbon` / `cartoon` / helix を ribbon にした `cartoon` を、断面 4 種 (`elliptical` /
  `roundsquare` / `rectangle` / `fancy1`) と端 2 種 (`sphere` / `flat`) の全部の組み合わせで、tRNA (1EHZ) の `nucl` を
  base type 4 種で: 開いた辺は 0、向きが逆の対は 0、どの部品も体積が正 (外向き)。
- `ribbon` と helix を ribbon にした `cartoon` には 3 枚以上の面が付く辺がある (閉じた部品どうしが辺で接する)。
  どれも逆向きの面が対で釣り合っていて、巻き数は正しく決まる。
- 面積 0 の三角形 (`rectangle` / `fancy1` の角) は数えるのに影響しない。

### 環の板 (`nucl` の塩基、`ballstick` の ring)

`BallStickRenderer::drawRingImpl` の板は、上下の多角形の fan に加えて、辺ごとに外を向いた平らな四角 (板の厚みの
側面) を描き、閉じた薄い角柱にしている。`nucl` は内部の ballstick (`m_pBSRend`) でこの板を骨格と同じ mesh に描く
ので、板も骨格と一緒に数えられ、同じ色の蓋になる。`ballstick` の画面の板にも側面が付く (真横から見ると厚みが見える)。
テストの環境には環の topology が無く板が作られないので、板の閉じ具合は目視で確かめた。

`drawRingImpl` は板を蓋用にも記録する (`m_ringCaps`、`ballstick` の板の蓋、[slab-atom-cap](slab-atom-cap.md))。
`nucl` は mesh を作り始めるたびに `clearRingCaps()` で消す (消さないと作るたびに溜まる)。

## `nucl` の塩基の棒

塩基の棒・球 (`m_sphPrim` / `m_cylPrim`、impostor) は、`ballstick` の原子と同じ impostor の蓋
(`drawClipCap`、[slab-atom-cap](slab-atom-cap.md)) を付ける。色は tube と同じ `clip_cap_color` の 1 色、条件も
tube と同じ (`tubeGpuIsCapOn()`)。pick では棒の hit name を書く (棒の蓋をクリックすると、その塩基が選ばれる)。

## umbreon の蓋 (ray trace の画像)

書き出し (file の context) では GPU の mesh を使わない (無いことがあり、色も画面用)。tube 系は display list の経路で
三角形を DC に渡すので、その section の三角形をそのまま蓋の立体にする。

- cuemol2 側: `DisplayContext::setClipCapSection(code)` (既定は何もしない)。renderer は file の `display()` の初めに
  `TubeGpuSupport::tubeGpuExportCap` でこれを呼ぶ (`hasClipCapSolid()` で、`tubeGpuIsCapOn()` のとき。条件は画面と
  同じ)。`UmbreonDisplayContext` は section を閉じるとき、その section の三角形 (`RendIntData::m_mesh`、eye 座標) を
  `clipCapMesh` に写し、group の `ClipCapStyle` を `Solid` (色は生の色 `getCode()`)、`winding = true` にする。
- umbreon 側: `ClipCapStyle::winding` の group は、交点ごとに面の向き (`dot(Ng, rd)` の符号) で ±1 を足し、和が 0 で
  なければ中とする (画面の巻き数の数え方と同じ)。仕様は umbreon の `docs/api/libumbreon.md` の slab の蓋の節。
- `nucl`: 骨格と塩基の板は section の三角形として、塩基の棒は球・棒の蓋 (`setClipCapPrims(true, code)`、1 色) として
  渡す。

## テスト

- tritium `gfxManagerDrawState.test.ts`: 巻き数のパス (mode 3) が表の面で `INCR_WRAP`、裏の面で `DECR_WRAP` に
  し、塗るパスが mask `0xff` で「0 でない」を test すること。
- C++ `test_umbreon_export.cpp` の `UmbreonExport.ClipCapSectionCapsTheUnionOfItsTriangles`:
  `setClipCapSection` を付けた section の、重なった 2 つの立方体の三角形が、重なりも含めて 1 つの蓋になること
  (偶奇なら穴になる所)。umbreon 側は `tests/test_clip_planes.cpp` の巻き数のテスト。
- 上の診断 (`DISABLED_`) は必要なときだけ走らせる。
- 見た目は目視で確かめた (1CRN の `tube` / `ribbon` / `cartoon`、6ai6 の `cartoon`、tRNA の `nucl` (`detail1`)、
  蓋の pick)。umbreon の書き出しは、6ai6 の `cartoon` と tRNA の `nucl` を画面と比べて、蓋の形が一致することを
  確かめた。
