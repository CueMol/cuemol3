# Plan Review: `261225-renderer-clip-plane-plan.md`

対象: [261225-renderer-clip-plane-plan.md](../plans/261225-renderer-clip-plane-plan.md)
日付: 2026-12-25

全体の方針・段階分けは妥当。以下は現行コードと突き合わせて、そのまま進めると不具合や性能劣化になる点のみをまとめたもの。

---

## 1. GPU pick (`Scene::displayPick`) への面の受け渡しと、renderer 終了時のクリア漏れ (§1.2, §2)

- **GPU pick 経路の漏れ**: §1.2・§2 では `Scene::displayRendImpl` (`src/qsys/Scene.cpp:922-971`) で面を DC に渡すとしているが、GPU pick と hover highlight は `displayRendImpl` を通らず `Scene::displayPick` (`src/qsys/Scene.cpp:1002-1052`) の独自ループを通る。`displayPick` 側でも `xformMat` 適用後に `setClipPlanes` しないと、切られた部分が pick / hover され続け、pick パスの蓋も描かれない。
- **描画後のクリア**: `Scene::display` (`src/qsys/Scene.cpp:788-817`) は全 renderer の本体の後に `displayLabels` を描き、続けて `GUIView::drawUiOverlays` (`src/qsys/GUIView.cpp:473-497`) が `CenterMarkDrawObj` 等の UI overlay を同じ `MatricesBlock` UBO で描く。`displayRendImpl` / `displayPick` の末尾で DC の面を枚数 0 に戻さないと、最後に描いた renderer が面を持っていたときに **label (§1.2 で「切らない」としたもの) や center mark までその面で切られる**。

---

## 2. パスごとのシェーダー `discard` 切り替えと、透視投影での数える条件 (§1.2, §1.3)

1 つの renderer の `display()` 内で同じシェーダー (`trig_*` / `trig_pick_occl_*`、`sphere*` / `cylinder*`) を複数のパスで使うため、次の切り替えが要る。

- **slab の蓋の数えるパス**: §1.3 で「slab の蓋の数えるパスは今のまま (面の `discard` をかけない)」としているが、その時点では既に `MatricesBlock` にその renderer の `u_ClipPlanes` が入っている。slab 用の `ClipCapPrim::beginCount` で一時的に面の `discard` を無効化 (塗るパスで復帰) しないと、slab の数えるパスでも renderer の面で `discard` されて偶奇・巻き数が壊れる。
- **impostor の slab 蓋 vs 面の蓋**: `src/modules/molvis/sphere_body_frag.glsl:57-76` と `src/modules/molvis/cylinder_body_frag.glsl:64-88` は `if (u_capMode > 0.0)` で先頭から早期 `return` している。**slab の蓋**の分岐にも `clipByPlanes(v_ecpos.xyz)` を入れ、**renderer の面の蓋**の分岐では自分の面の `discard` を掛けない区別が必要 (入れないと、両方 on のとき slab 蓋の円が renderer の面で切った側にも出る)。
- **数えるパスの「視線の上で面より奥」の式 (§1.3, §4)**: 透視投影では eye 座標の視線方向が画素ごとに変わる (`v = eyePos`、正射影では `v = (0, 0, -1)`) ため、`plane.z` の符号だけではカメラ近くで傾いた面の表裏が画面内で反転する。`u_ProjectionMatrix[2][3]` で正射影 / 透視の `v` を選び、`(dot(plane.xyz, eyePos) + plane.w) * dot(plane.xyz, v) > 0.0` とすれば、表向き・裏向き・正射影・透視を 1 つの式で扱える。

---

## 3. 球・棒の蓋の重なり順: eye 座標 `1e-3 Å` では精度不足で Z-fighting する (§1.3, §7-1)

- §1.3 で「面の depth に、power distance に応じた小さなずらし (eye 座標で 1e-3 Å 程度まで) を足して順を付ける」としているが、`camDist = 200〜300 Å` では GLSL `highp float` (仮数 23 bit) の `ecpos.z` の **1 ULP が約 `3e-5 Å`**、`slab = 300〜500 Å` の `DEPTH24_STENCIL8` の **1 LSB も約 `2〜3e-5 Å`** ある。
- 球・棒・`ballstick` の環の板の層分けと `p / (4 - p)` を `1e-3 Å` 幅に収めると全体で 30 段程度しかなく、結合した 2 原子の境界 (根面) 付近では差が **0 ULP / 0 LSB に潰れて Z-fighting** する。
- eye 座標の Å ではなく、既存の `src/sysdep/ogl_core/clip_cap_inc.glsl:18-21` と同様に **window depth (`gl_FragDepth`、`[0, 1]`) に直接 `+1e-5` 単位の帯を足す** (例: 球 `[0, +2e-5)`、棒 `[+2e-5, +3e-5)`、環の板 `+3.5e-5`) 方が、`camDist` や `slab` の大きさに依らず `DEPTH24` の数百段階を安定して使える。また、球・棒は本体を先に描いてから蓋を描く ([slab-atom-cap.md](../architecture/slab-atom-cap.md)) ため、ずらしの符号は **奥側 (`+`)** にしないと、回転して面が裏を向いたときに手前の球面を蓋が突き抜ける。

---

## 4. `clip_cap_mode = surface` の格子キャッシュ: カメラ回転ごとの再計算と slab 蓋との競合 (§1.3, §2)

`ClipCapPrim` (`src/gfx/ClipCapPrim.hpp:145-153`) の既存の `paintGrid` をそのまま流用すると 2 つ問題が出る。

1. **slab 蓋とのキャッシュ競合**: 各表面 renderer は `ClipCapPrim m_clipCap` を 1 つだけ持ち、その中に `m_grid` が 1 面分キャッシュされている。`Slab caps` と renderer の面の蓋が両方 `surface` で有効なとき、同じ `ClipCapPrim` を使うと 1 フレーム内で互いの `m_grid` を壊し合い、静止中の jitter AA (最大 32 サンプル) でも毎回 2 回ずつ `capGridColors` が走る。面の蓋用のインスタンス (または格子キャッシュ) は分ける必要がある。
2. **回転中の不要な `capGridColors` 再計算**: slab 蓋は視点に付いているため回転のたびに断面が動くが、renderer の面は **model 座標に固定 (§1.1)** なので、カメラを回転・ズームしても分子上の断面の色は変わらない。既存の `ClipCapPrim::paintGrid` (`src/gfx/ClipCapPrim.cpp:156-160`) のように eye 座標で格子を作って `mv` 変化で無効化すると、回転中毎フレーム CPU で色探索 (`CapAtomGrid` / `AtomPosMap2` / map 補間) が走る。面の蓋の格子は **renderer の local 座標 (`xformMat` の内側) で面上に構築・キャッシュ**すれば、カメラ回転・AA jitter 中の再計算コストを 0 にできる。

---

## 5. 「model 座標」の定義 (`isosurf` の内部変換) と、`clip_planes` プロパティ／C++ API の連動 (§1.1)

- **座標系の定義**: §1.1 の「renderer の model 座標 (renderer が頂点を描く座標。`xformMat` を掛ける前)」は、分子系 renderer では同じだが、`MapSurfRenderer` (`isosurf`) や `MapMeshRenderer` では一致しない。`Scene` が `pRend->getXformMatrix()` を積んだ後、`MapSurfRenderer::setupXformMat` (`src/modules/xtal/MapSurfRenderer.cpp:256-307`) がさらに `pMap->xformMat * origin * orthMat * gridScale * (m_nStCol, ...)` を積み、頂点自体は動的に変わる **cell-grid 座標**で描かれる。面を持つ座標系は「頂点を描く座標」ではなく **「`pRend->getXformMatrix()` を掛ける直前の座標 (`setupXformMat` の外側)」** と明記しておく必要がある (これなら `Scene` で `xformMat` 後に eye 座標へ変換する設計、`MapSurfRenderer::drawClipCap` (`src/modules/xtal/MapSurfRenderer.cpp:1474-1505`) が `setupXformMat` の外で `paintGrid` を呼ぶ既存構造、`clip_renderer` の `xformMat.invert()` のすべてと整合する)。
- **C++ API と `.qsc` 保存 / undo / probe 焼き直し**: `qlib::LScrObjBase` の `.qsc` 保存 (`writeTo2`) は `isPropDefault("clip_planes")` が `true` のままだと書き出しを飛ばす。`addClipPlane` / `setClipPlane` / `clearClipPlanes` 等の C++ メソッドが内部 `std::vector` だけを書き換えると、`.qsc` に保存されず、`PropEditInfo` (undo) も `Scene::rendererChanged` (`src/qsys/Scene.cpp:1384-1396` の `notifyOccluderChanged()` + `setUpdateFlag()`) も発火しない。C++ メソッドの変更も `clip_planes` プロパティ更新 (`setPropDefault` + `propChanged`) を必ず通す設計にしておくべき (そうすれば `clip_planes` と `xformMat` の変更は既存の `Scene::rendererChanged` だけで自動的に Fast GI probe の焼き直し対象になる)。

---

## 6. CPU 当たり判定の実装箇所と `xformMat` (§1.2, §2)

- §1.2・§2 では `hitTestImpl` / `hitTestRect` / `hitTestPolygon` で候補点を面で落とすとしているが、`src/qsys/GUIView.cpp:904-1168` のこれら 3 関数はいずれも `Scene::processHit` → `HittestContext::callDisplayList` (`src/gfx/Hittest.cpp:268-312`) を共通の入口として候補を集めている (`hitTestPolygon` もまずここで候補を集めてから `getHitPositions` を呼ぶ)。
- 3 箇所に分散させるより、`Scene::processHit` (`src/qsys/Scene.cpp:996-1015`、現状 `pRend->getXformMatrix()` も積んでいない点に注意) で `HittestContext` に面を渡し、`HittestContext::callDisplayList` 1 箇所で判定する方が漏れがない。

---

## 7. 仕様記述の細かな不整合 (実装時にバグになりやすい 3 点)

- **蓋の法線の符号 (§1.1, §1.3, §1.5)**: §1.1 で面の法線 `n` は「残す側を向く」と定義されているため、断面 (蓋) の外向き法線は **`-n` (切る側を向く)**。`+n` を使うと拡散照明が裏返るだけでなく、Fast GI の probe 参照 (`src/sysdep/ogl_core/gtao_frag.glsl:676-678` の `pw + nw * u_probeBias`) が立体の**内側** 3 Å を引いてしまい断面が黒ずむ。
- **`clip_renderer` の面の式の符号 (§1.4)**: §1.4 の `(法線 = 視線の向き、点 = view の中心 + 法線 × slab/2、残すのは奥側)` は符号が逆。法線を視線の向き (カメラから奥 = `-Z`) に取るなら、手前の slab 面上の点は **`view の中心 - 法線 × slab/2`** (`tritium/react-gui/src/renderer/worker/server/services/molops/cutSurfByPlane.ts:94-105` は `+Z` 向きで `center + normal * (slab / 2)` を求めてから `normal` を `-1` 倍している。また `src/qsys/GUIView.cpp:131-134` の `slabnear < 0.1` クランプに合わせて `min(slab / 2, view.distance - 0.1)` にしておくとカメラ背後にならない)。
- **Fast GI bake 描画先の stencil (§1.3, §7-2) と umbreon の蓋 (§1.5)**:
  - `AmbientProbeVolume` の `m_pDepthAtlas` (`src/qsys/AmbientProbeVolume.cpp:194`) は `RT_DEPTH_TEX` で作られており、`FboStore.ts:209-216` 上すでに `DEPTH24_STENCIL8` (stencil あり) になっている。ただし 32 方向のタイルを `gl.viewport` のみ (`SCISSOR_TEST` 無し) で 1 枚のアトラスに並べており、`glState.ts:101` の `CAP_COUNT` はアトラス全体の `gl.clear(STENCIL_BUFFER_BIT)` を走らせるため、まずは `isOccluderPass()` で蓋を描かないまま目視確認し、描く場合のみ scissor を付けるのが安全。
  - `UmbreonDisplayContext::hasClipCapSolid()` (`src/modules/rendering/UmbreonDisplayContext.cpp:608-614`) は現状 `m_bUseClipZ` (scene の slab 切断) が on のときしか `true` を返さず、`ClipCapStyle` も `grid` を 1 面分しか持たない。renderer の面があるときは `m_bUseClipZ` が off でも蓋を受け取るようにし、slab 蓋と renderer 面の蓋が両方 `surface` のときは格子を面ごとに持てるようにする必要がある。
