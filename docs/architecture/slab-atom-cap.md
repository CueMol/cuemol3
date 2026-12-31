# slab の手前の面で切れた原子の球・結合の棒の蓋 (日本語)

原子の球と結合の棒を impostor で描く renderer (`cpk`、`ballstick`、`tracestick`) が、slab の手前の面 (投影の near 面)
で切れたとき、切り口を平らな面で塞ぐ。表面の蓋 ([slab-surface-cap](slab-surface-cap.md)) と同じ scene のスイッチ
(`clip_cap`) で付くが、形の求め方が違う: 球・棒の断面は式で分かるので、stencil で数えず、impostor の shader が
near 面の上の点ごとに「球・棒の内側か」を判定して塗る。UXP には無かった機能なので migration ADR ではなくここに置く。

tube 系の蓋は [slab-tube-cap](slab-tube-cap.md)。POV-Ray の書き出しには
蓋を付けない (対応する予定は無い)。

## 設定

| 置き場所 | プロパティ | 既定 | 意味 |
|---|---|---|---|
| scene | `clip_cap` (boolean) | `false` | 表面の蓋と共通の、全体のスイッチ |
| `cpk` / `ballstick` / `tracestick` | `clip_cap_mode` (enum) | `surface` | `surface` (原子の色) / `solid` (1 色) / `off` (この renderer だけ蓋を付けない) |
| `cpk` / `ballstick` / `tracestick` | `clip_cap_color` (color) | 白 | `solid` の蓋の色 |

- 値の語彙は表面の `clip_cap_mode` と同じ (`surface` は「renderer と同じ塗り方」)。球・棒には 1 つの「表面の色」が
  無いので、`clip_cap_color` の既定は白。格子 (`clip_cap_grid`) は無い。
- 既定は `surface`: 原子の色が見えるのが断面の図として自然で、球・棒では `solid` と費用が変わらない。
- C++ では 3 つの renderer が `molvis::AtomClipCap` (`src/modules/molvis/AtomClipCap.hpp`) を 1 つずつ持つ: 2 つの
  プロパティの値と、蓋を付けるかの判定 (`isOn`: scene のスイッチと mode、`isDraw`: それに加えて
  `ClipCapPrim::isCapDraw(pdc, true)`)、prim への描画の依頼。
- `anisou` は `BallStickRenderer` を継承するのでプロパティは持つが、`display()` を自分で持ち (display list の
  楕円体)、蓋は付かない。inspector の蓋の行も出さない (蓋の行を包む group を `not(typeIs('anisou'))` で
  落とす。行ごとの gate では、`clip_cap_mode` が `solid` のときに `Clip cap color` だけが出てしまう)。
- **GUI**:
  - View pane のスイッチの表記は `Slab caps` (表面の蓋と共通。Slab の行の下)。
  - inspector の共通の Basic settings に `Clip cap` (`Atom colors` / `Solid color` / `Off`) と `Clip cap color`
    (`Solid color` のときだけ)。表面・tube の蓋と同じ `schema/shared/clipCap.ts` の `CLIP_CAP_ROWS` で、3 つの
    renderer の型のときだけ、`surface` を先頭に `Atom colors` と表記する `Clip cap` の行に切り替わる。

## 蓋を付けない場合

| renderer | 条件 | 理由 |
|---|---|---|
| 共通 | scene の `clip_cap` が off、`clip_cap_mode = off` | |
| `cpk` / `ballstick` | `glrender_mode` が `vbo` / `glu`、または shader が使えない | display list の三角形の球で描く |
| `ballstick` | `valbond_mode` が `off` 以外 | display list で描く |
| 共通 | probe を焼くパス、輪郭線のための `display()` | 表面の蓋と同じ (`ClipCapPrim::isCapDraw`) |

書き出し (umbreon) も同じ条件で蓋を付ける (下の「umbreon の蓋」)。file の context は画面の蓋のパスを持たない。

## 描き方 (画面、WebGL)

renderer は本体 (球・棒の prim の `draw()`) を描いた後で、同じ prim の `drawClipCap(pdc, bSolid, rgb)` を呼ぶ。
`drawClipCap` は uniform の `u_capMode` (0 = 本体、1 = 蓋で原子の色、2 = 蓋で `u_edgecolor` の 1 色) を立てて、同じ
頂点の data を同じ program でもう 1 度描く (蓋の色は輪郭線の色の uniform を借りる。蓋のパスでは輪郭線を描かない)。
`SphereGpuPrim` / `SphereIdxGpuPrim` / `CylinderGpuPrim` / `CylinderIdxGpuPrim` の 4 つ全部にある。
stencil は使わず、数えるパスも無い。

- **蓋の面**: near 面のすぐ奥、NDC の z = -1 + 1e-4 の eye の z (`capPlaneZ`、`src/sysdep/ogl_core/clip_cap_inc.glsl`)。
  投影行列から shader の中で求めるので、正射影でも透視でも同じ式。表面の蓋の四角と同じ面。
- **vertex**: 四角を蓋の面の上に直接置く (本体の四角の z を置き換えるのではない)。
  - 球: 切り口の円の半径 `sqrt(r² - dz²)` で `c.xy ±` の四角。面に届かない球は四角を縮めて捨てる。
  - 棒: 軸のうち `|z - z_cap| <= r` の区間 `[t0, t1]` を求め、その両端の xy の AABB を `±r` 広げた四角。軸が視線に
    平行でも、透視でも壊れない (本体の四角の作り方は軸が視線に近いと壊れる)。
- **fragment**: 蓋の面の上の eye 座標 P で、球は `|P - c| < r`、棒は軸への射影 `t` が `[0, 1]` に入り、軸からの
  距離 < r かを判定し、外なら捨てる。内なら、色、視点を向いた法線 (0, 0, 1) の照明 (`flight2`、本体と同じ)、
  fog、法線と material (AO 用) を書く。
- **色**: `surface` は原子の色 (棒はその棒の色。両端の原子の色が違う結合は半分ずつの 2 本の棒なので、その側の原子の色)。`solid` は `clip_cap_color`。
- **重なった所**: power distance `p = |P - c|² - r²` (棒は「軸からの距離² - r²」、内側で `p < 0`) が一番小さいものが
  見える。`p / (C - p)` (C = 4 Å²) で `(-1, 0)` に写して depth の帯の中の位置にする (`capDepth`)。半径に依らない
  単調な写し方なので、半径の違う球でも大小が保たれ、2 球の境目は根面 (直線) になる。impostor は本体でも
  `gl_FragDepth` を書いているので、early-z を失う分の費用は増えない。
- **depth の帯** (window の depth):

  | 帯 | 描く物 |
  |---|---|
  | `5e-5` | 表面の蓋 (`ClipCapPrim::NDC_OFFSET`) |
  | `[6e-5, 8e-5)` | 球の蓋 (power distance の順) |
  | `[8e-5, 9e-5)` | 棒の蓋 (power distance の順) |
  | `9.5e-5` | `ballstick` の環の板の蓋 (`ClipCapPrim::NDC_OFFSET_BACK`) |

  - 表面の蓋が一番手前: 不透明な表面と原子を両方蓋にすると、表面の断面が見える (原子は表面の中にある)。原子の
    断面を見たいときは表面の蓋を off にするか、表面を透明にする。
  - 球は棒より手前 (結合の棒は原子の球の中に入り込んでいる)。
  - Fast GI の probe を外す条件は `rawDepth < 1e-4` (`gtao_frag.glsl`)。全部の帯がこの中に入る。
- **中心が near 面より手前の球**: 本体の四角は球の中心の z に置かれるので、中心が near 面より手前の球は本体ごと
  near clip で消え、蓋の円だけが出る。円は正しい断面なので、この状態を許容している。
- **pick**: 蓋も pick のパスで描き (`isCapDraw(pdc, true)`)、その球・棒の hit name を書く。蓋をクリックすると、
  その原子が選ばれる (棒は `t < 0.5` なら A 端、それ以外は B 端の原子)。表面の蓋 (名前 0 で奥を隠す) とは違い、
  見えている原子をそのまま選べるようにしている。
- **透明な renderer**: 表面の蓋と同じく、蓋も veil の描画先に描かれる。

renderer ごとの経路:
- `cpk`: 座標 texture の `SphereIdxGpuPrim`、または `SphereGpuPrim`。
- `ballstick`: `ring` が off なら座標 texture の `SphereIdxGpuPrim` / `CylinderIdxGpuPrim`、on なら
  `SphereGpuPrim` / `CylinderGpuPrim` (環の板は display list)。
- `tracestick`: `SphereIdxGpuPrim` / `CylinderIdxGpuPrim`。

## `ballstick` の環の板の蓋

`ring` が on のとき、環の板は display list (`drawRingImpl`、上下に離れた 2 枚の開いた fan) で描かれる。板の蓋は
表面の蓋と同じ stencil の仕組み (`gfx::ClipCapPrim`) で描く。

- `drawRingImpl` が、板を閉じた角柱 (上下の多角形。中心からの fan) として `m_ringCaps` に記録する (display list を
  作るたびに作り直す)。
- `display()` で display list を描いた後、near 面にかかる板 (model-view で eye の z の範囲が蓋の面をまたぐもの)
  だけを色ごとにまとめ、色ごとに 1 つの数える mesh (上下の fan と側面の四角) を作って、数えて
  (`beginCount` / `drawCount` / `endCount`)、その色で塗る (`paintSolid`)。毎フレーム作るが、near 面にかかる板は
  少ないので軽い。
- 色: `surface` は板の色 (`ringcolor`)、`solid` は `clip_cap_color`。lighting を on にして塗る (球・棒の蓋と同じ照明。
  `preRender` / `postRender` で囲む)。
- depth は球・棒の蓋より奥 (`NDC_OFFSET_BACK`)。板の縁は原子と結合の蓋が覆う (本体でも板の縁は棒に覆われる)。
- pick のパスでは描かない (板そのものも pick しない)。
- 隣り合う環 (Trp など) の板がわずかに重なる所は、偶奇の数え方で重なりが穴になる。重なりは細い筋で、目視では
  目立たなかった。

## umbreon の蓋 (ray trace の画像)

umbreon は球・棒を Embree の sphere / curve として受け取るので、断面も式で求める。cuemol2 は「この section の
球・棒に蓋を付ける」の印だけを渡し、形は渡さない (umbreon の `ClipCapStyle::prims`、仕様は umbreon の
`docs/api/libumbreon.md` の slab の蓋の節)。

cuemol2 側 (`gfx::DisplayContext` の virtual、既定は何もしない):
- `setClipCapPrims(bSolid, code)`: 今の section の球・棒が自分の断面に蓋をする。`bSolid` なら全部 `code` の 1 色
  (生の色)、でなければ球・棒それぞれの色。`UmbreonDisplayContext` が section の group の `ClipCapStyle::prims` /
  `primColor` に書く。
- `setClipCapMeshBehind()`: 今の section の立体の蓋 (`drawClipCapSolid`) を、球・棒の蓋より奥に置く
  (`ClipCapStyle::meshBehind`)。`ballstick` の環の板が使う。
- renderer は file の `display()` の初めに `AtomClipCap::exportCap` で印を付ける (`hasClipCapSolid()` で、scene の
  スイッチと mode が on のとき)。条件は画面と同じ: `cpk` / `ballstick` は `glrender_mode` が既定か shader、
  `ballstick` は `valbond_mode` が off。
- `ballstick` の環の板: 描き終えた後で、全部の板を閉じた角柱として `drawClipCapSolid` に渡す
  (`exportRingCaps`)。色は `solid` なら `clip_cap_color`、`surface` で板の色が全部同じならその色
  (`setClipCapColor`)、違えば格子 (間隔 0.2 Å、`setClipCapGrid`) の点ごとに一番近い板の中心の色。最後に
  `setClipCapMeshBehind()`。

umbreon 側:
- render の初めに、near 面にかかる、蓋を付ける球・棒だけを集め、near 面の上の 2D の一様な格子に入れる。一次光線
  ごとに、near 面の点 P の cell の球・棒を調べる (球は `|P - c| < r`、棒は両端が平らな閉じた円柱)。
- 重なり: 画面と同じ power distance の最小で決める。見える順も画面の depth の帯と同じ: 立体の蓋、球、棒、
  `meshBehind` の立体の蓋。
- 塗り: 球・棒の色 (または `primColor`) と球・棒の material で、表面の蓋と同じく視点を向いた平面として shade する
  (影・AO の光線は打たない、GI は閉じた式)。
- veil のパスで隠す group の球・棒の蓋も消す。輪郭線の素材の球・棒 (`fromEdgeMacro`)、線から作った棒、
  object-space の輪郭線には蓋は無い。

## テスト

- tritium `anisouRendererSection.test.tsx`: Basic settings に、`ballstick` では蓋の行 (`Clip cap` と `Clip cap color`)
  が出て、`anisou` ではどちらも出ないこと (`clip_cap_mode` を `solid` にして見る)。
- C++ `test_umbreon_export.cpp` の `UmbreonExport.ClipCapPrimsPaintTheCutOfTheSphere`: `setClipCapPrims` の印を
  付けた section の球の切り口が、蓋の色で塗られること。umbreon 側は `tests/test_clip_planes.cpp` の、重なった
  2 球が根面で分かれるテスト。
- 見た目は目視で確かめた (1CRN の `cpk` と `ballstick` の原子の色と 1 色、重なった原子の色の分かれ方、斜めに切れた
  棒、`ring` の板、`tracestick`、Fast GI あり)。umbreon の書き出しは、1CRN の `cpk` と `ballstick` (環の板あり) を画面と
  比べて、蓋の形と重なった原子の境目が一致することを確かめた。
