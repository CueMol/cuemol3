# renderer ごとの clipping plane の残り

Status: **一部が未実装**。renderer に固定した面で切ること、表面・tube 系・球・棒の蓋、op (`clip_renderer` /
`remove_clip_plane`)、GUI (Tools > `Cut by slab plane...`) は実装済みで、仕様は [renderer-clip-plane](../architecture/renderer-clip-plane.md)。
この plan は、そこに無い残りだけを持つ。

関連:
- [261108-clip-planes-and-caps-plan.md](261108-clip-planes-and-caps-plan.md): scene の front / back、カメラの near / far の
  面と ChX の `clip`。シェーダーの `discard`、pick、蓋の描き方は、実装済みの基盤 (`DisplayContext::setClipPlanes`、
  `ClipCapPrim` の面の蓋) を使う (§4)。
- [261206-slab-surface-cap-plan.md](261206-slab-surface-cap-plan.md): slab の蓋の残り。

---

## 1. `ballstick` の環の板の蓋

環の板 (`BallStickRenderer::drawRingCaps`、stencil) は、slab の蓋だけを描く。面の蓋も付ける: 板が面に届くかの
判定を面までの距離に変え、`m_ringCapPrim` とは別の `ClipCapPrim` で `beginPlaneCount` / `paintPlaneSolid` を呼ぶ。
球・棒の蓋の奥に置く (window depth の帯 `+3.5e-5`。今の `paintPlaneSolid` は面の depth そのままなので、
ずらしを渡せるようにする)。`nucl` の板は骨格の mesh と一緒に数えられるので、既に蓋が付く。

## 2. 外部レンダラー

- **umbreon**: 画面と同じく、面で切り取った部分は**どの光線に対しても無いもの**として扱う (決定済み)。蓋は普通の面
  として shade され、手前に残った物の影・AO・GI が蓋に掛かる。slab (`clipNear` / `clipFar`) の扱い (一次光線だけを
  切る、蓋の点からは二次光線を打たない) は変えない。
  - umbreon の側に足すもの (今あるのは scene 全体の、視線に垂直な `clipNear` / `clipFar` だけ):
    - **group ごとの面** (eye 座標)。一次光線、透明の walk、影・AO・GI の光線の全部で、その group の交点のうち
      面の切る側にあるものを飛ばす (Embree の filter か、交点ごとの判定)。今の「t の範囲を全体で詰める」形は
      使えない (面を持たない group は切らないため)。
    - **蓋の形**: 今の数え方 (`clipCapMesh` の交点を group ごとに数える、偶奇 / 巻き数) を、「`clipNear` より奥」から
      「光線と面の交点より奥」に広げる。球・棒の式の蓋も同じく面に広げる。
    - **蓋の shade**: 面の位置と法線 `-n` を持つ普通の交点として shade する (二次光線を打つ)。
    - **面の蓋の塗り方は、slab の蓋とは別に持つ**。今の `ClipCapStyle` は group に 1 つで、格子も 1 面分。slab の蓋と
      面の蓋が同じ group で両方 `surface` のとき、格子が 2 つ要る。
    - **二次光線から見た蓋**: 影・AO・GI の光線が切り口を通って中へ入ると、殻の内側に当たる (蓋は geometry として
      無い)。遮蔽としての結果は同じだが、GI の色のにじみは殻の内側の色になる。二次光線でも蓋を数えるかは、
      絵を見て決める。
  - cuemol2 側は、`DisplayContext::setClipPlanes` を `UmbreonDisplayContext` が受け取って group の面にする。
    `hasClipCapSolid()` は今、slab で切っているときしか true を返さないので、renderer が面を持つときも蓋を
    受け取るようにする (renderer は、slab の蓋と面の蓋のどちらを渡しているかを DC に伝える)。面の蓋の格子は、
    画面と同じ local 座標の格子を渡す。
  - 入るまでは、面を持つ renderer があると render のダイアログで「umbreon は面を無視する」と伝える。
- **POV-Ray**: 球・棒は `clipped_by { plane }`、mesh は `RendIntData::calcMeshClip` を任意の面に広げる。蓋は
  261206 の plan の POV-Ray の節と同じ (優先度は低い)。

## 3. 確かめること、決めること

- **目視で未確認**: ダイアログから切る一連の操作 (renderer group、scene tree の選択からの初期値)、`isosurf` / `molsurf` の蓋、GPU pick と hover (切った部分が選ばれないこと、蓋の pick)、
  `xformMat` を持つ renderer、Fast GI を on にしたときの蓋 (手前の物の影が落ちること)、透視投影での蓋、
  `ballstick` / `tracestick` / `nucl` の蓋、輪郭線付きの renderer、透明な renderer。
- 球・棒の蓋の window depth の帯の幅が、透視や大きな slab で足りるか。
- Fast GI の probe を焼くパスで面の蓋も描くか。今は描かず、切った立体は口の開いた殻として焼かれる (蓋の縁の
  近くの、殻の外側の面が少し明るくなり得る)。描くなら、焼く描画先 (`AmbientProbeVolume` の depth の atlas) は
  tile を `viewport` だけで 1 枚に並べているので、数えるパスの stencil の clear が atlas 全体に掛からないように
  tile ごとの scissor が要る。
- デスクトップの native (`OcView`、UXP) は蓋のパスを持たない (`hasClipCapPass()` が false)。`discard` は同じ GLSL で
  効くはずだが、確認していない。

## 4. 261108 の plan の扱い

261108 の plan を残りだけに書き直す: scene の front / back とカメラの near / far の面の置き場所、renderer ごとの
`clip_by_planes`、ChX の `clip`、View pane の UI。面の配列を renderer の面と scene の面から詰めて
`DisplayContext::setClipPlanes` に渡せば、`discard`・pick・蓋はそのまま使える (シェーダーの配列は 4 枚分ある)。
蓋を面ごとに繰り返すこと、蓋がほかの面で切られることが、そのときの追加になる。

## 5. 範囲外

- 面を GUI で動かす (ドラッグ、数値の編集)、面の表示 (枠)。inspector の行、context menu、scene tree の印。
- 1 つの renderer に 2 枚以上の面 (値の書式とシェーダーの配列は対応済み)。
- 形を書き出す形式 (STL、MQO) の蓋。断面だけを残す表示 (cut by plane の `Section only`)。
- `Scene::processHit` が renderer の `xformMat` を積んでいないこと (CPU の当たり判定が `xformMat` を持つ renderer で
  ずれる、既存の問題)。面の判定には影響しない。
