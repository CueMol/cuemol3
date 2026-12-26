# Plan Review: `umbreon/docs/plans/clip-group-plane.md`

対象: `/Users/user1/proj64/umbreon/docs/plans/clip-group-plane.md`
日付: 2026-12-25

全体の方針（geometry filter で一次・二次光線を一括で切り、面の蓋を main scene の user geometry として入れて影・AO・GI・veil を既存の経路に乗せる設計、および段階分け）は妥当で、面を持たない scene の byte 単位の一致も守りやすい構成になっている。

以下は現行コードと突き合わせて、そのまま進めるとクラッシュまたは明確な描画破綻になる点のみをまとめたもの。

---

## 1. `BuiltScene*` を `rtcSetGeometryUserData` に渡すと寿命・ムーブで dangling pointer になる (§2.2, §2.3)

- **ムーブによる破綻**: `buildEmbreeScene` (`umbreon/src/umbreon/render/scene_build.cpp:128-176`) はローカル変数 `BuiltScene out` を値返しし、`EmbreeRenderer::render` (`umbreon/src/umbreon/render/embree_renderer.cpp:1508-1514`) で事前宣言済みの `built = buildEmbreeScene(...)` にムーブ代入している。`buildEmbreeScene` 内で `&out` を `rtcSetGeometryUserData` に渡して commit すると、関数から戻った時点で dangling pointer になる。また現状 `buildClipCapScene` (`embree_renderer.cpp:1525`) は `buildEmbreeScene` の後に呼ばれているため、`PlaneCap` が参照する `capScene` や蓋用の表は main scene の commit / trace より前に構築しておく必要がある。
- **`render()` 終了後の Use-After-Free**: `EmbreeRenderer` は `render()` が返った後も `scene_` を保持し、`applyStrokeEdges` (`umbreon/src/umbreon/render/pipeline.cpp:298-303`) から fold probe (`renderer.occluded(...)`) が `scene_` に対して光線を打つ。このとき `EmbreeRenderer::render()` 内のローカル変数 `BuiltScene built` は既に破棄されているため、§2.2 の `OccludedFilter` と §2.3 の `PlaneCap` の `occluded` callback が死んだ `BuiltScene*` を読んでクラッシュする。
- **対処**: `BuiltScene` を `EmbreeRenderer` のメンバ（または `unique_ptr`）として固定アドレスで保持し、`releaseEmbree()` まで生存させる。あわせて `Mesh::groupForTri` は現状 `BuiltScene` ではなく `Scene::mesh` にあるため、filter から引けるよう `triGroupId` への参照/コピーと `baseTriCount` も `BuiltScene` 側に持たせる必要がある。

---

## 2. `GeomKind::PlaneCap` 追加時に `shadeHit` 以外の `GeomKind` 分岐が範囲外参照で落ちる (§2.3, §2.7)

`PlaneCap` を main scene に入れると、以下の箇所にも hit が返る。現状どれも `Mesh` でなければ `Sphere` / `CylinderCapped` / **残りはすべて `Cylinder` (`b.cylColor[primID]` 等)** として添字アクセスする分岐になっているため、`PlaneCap` 分岐を足さないと空または短い `cyl*` 配列を範囲外参照してクラッシュする。

- **`pt1EvalVertex`** (`umbreon/src/umbreon/integrator/pt1/pt1_gather.hpp:123-158`): GI の gather 光線および `pt2` の反射光線が切り口の蓋に当たったときに呼ばれる（§2.3 の「GI の色のにじみは蓋の色になる」は `shadeHit` ではなくここを通る）。
- **`tracePt1GBuffer`** (`umbreon/src/umbreon/integrator/pt1/pt1_gbuffer.hpp:126-173`): §2.7 で「蓋は形なので当たる」とされている reduced GI (`gatherDiv > 1`、supersample 時の既定) と coarse AO がここを通る。
- **`probeGBuffer`** (`umbreon/src/umbreon/shading/transparency.hpp:512-586`): adaptive AA + stroke edge 時の G-buffer probe。
- **`surfaceGroupOf`** (`umbreon/src/umbreon/shading/transparency.hpp:318-327`): `default: return 0;` になっているため、`Outline` モードの object-space 輪郭線 (`outlineEdgeHidden`) が `group != 0` の自分の蓋の後ろ判定に失敗する。
- **`giIntegrator == 0` (irradiance cache) 時の `ambLight`**: §2.7 で irradiance cache 側は未対応（`embree_renderer.cpp:1246` の `kind != GeomKind::Mesh` で skip）とする場合、cache 側は環境光の既定値にもフォールバックせず単に何も足さない。`shadeHit` の `PlaneCap` 分岐で `Mesh` と同じく `if (c.opt.gi)` で `ambLight = 0` にすると `giIntegrator == 0` のとき環境光も GI も 0 になって真っ黒になるため、CSG プリミティブ分岐 (`umbreon/src/umbreon/shading/hit_shader.hpp:520-530`) と同じく `c.opt.gi && c.opt.giIntegrator >= 1` でゲートする必要がある。

---

## 3. 面の蓋に既存の `clipCut = 1` をそのまま立てると、蓋の手前にある別物体の輪郭線まで消える (§2.4, §2.5)

`classifyPair` (`umbreon/src/umbreon/edges/screen/screen_edge_classify.cpp:318-323`) の `clip->cut` による veto は、隣接 2 pixel の**どちらかに** `clipCut` が立っていれば（1 出力 pixel 膨張後）、前後関係や group を見ずに無条件で `return 0` する。

- slab の蓋 (`clipNear`) は常に最前面なので問題にならないが、傾いた面や奥にある `PlaneCap` では「蓋で塞いだポケットの手前に、切っていないリガンドや手前のヘリックスがある」という典型ケースで、手前の物体の背景側 pixel が `PlaneCap` (`clipCut = 1`) になるため、**手前の物体のシルエット／境界線が蓋と重なる区間だけすべて消える**。
- **対処**: 面の蓋による veto は「蓋 pixel が手前側（または `蓋 | 背景`）のとき」および「深さが連続している切り口の縁（蓋と自分の本体の接触線で crease が出るのを抑えるケース）」に限定し、蓋より明確に手前にある pixel が owner になる輪郭線は消さないようにする。

---

## 4. slab の蓋を group の面で落とす位置 (§2.4)

§2.4 に「`clipCapFind` の結果を、その group の面で落とす」とあるが、`clipCapGroups` (`umbreon/src/umbreon/shading/clip_cap.hpp:97-103`) は最大 group ID の 1 つだけ、`clipCapPrimAt` (`clip_cap.hpp:130-154`) は power distance 最小の 1 つだけを返す。

- 2 つの group が near 面上で重なっていて、勝った側の group だけが自分の `GroupClipPlane` で切られている場合、`clipCapFind` の**後**で落とすと、下にある切られていない別 group の slab 蓋まで消える（CueMol の画面では切られた側の描画だけが `discard` され、もう一方の slab 蓋は残る）。
- `clipCapGroups` の集計後ループと `clipCapPrimAt` の候補ループの**中**でその group の面を見て除外すれば、同じ実装量で画面と一致する。

---

## 5. `cuemol2` 側の export 条件と、`clipCapMesh` 二重追加による偶奇反転 (§2.1, §4 段階 5)

- **`scene->isClipCap()` への依存**: `cuemol2` の各 renderer の蓋 export 判定（`src/modules/surface/DirectSurfRenderer.cpp:719`、`MolSurfRenderer.cpp:660`、`src/modules/xtal/MapSurfRenderer.cpp:1460-1466` の `isClipCapSolid()`、`src/modules/molvis/TubeGpuSupport.cpp:245-249`、`src/modules/molvis/AtomClipCap.hpp:77-81`、`NARenderer.cpp:649`）は、`pdc->hasClipCapSolid()` だけでなく `pScene->isClipCap()`（scene 全体の `Slab caps` スイッチ）が true であることを要求している。面の蓋は `Slab caps` が off でも出す仕様なので、renderer 側の export 条件も `isPlaneCapOn` 相当を通す必要がある。
- **`clipCapMesh` の二重追加**: §2.1 で `clipCapMesh` を slab の蓋と面の蓋で共有する設計になっているため、段階 5 で同じ renderer に対して slab の蓋と面の蓋の両方が有効なとき、`drawClipCapSolid` / `setClipCapSection` が同じ group の三角形を `clipCapMesh` に **2 回追加してしまうと、偶奇 (`cnt ^= 1`) が常に偶数 (0) に潰れて両方の蓋が消える**。立体 (`clipCapMesh` への追加) は 1 section につき 1 回だけにし、塗り方 (`groupClipCap[group]` と `groupClipPlanes` 側の `cap`) だけをそれぞれ設定する。

---

## 6. `PlaneCap` 実装時の細かい確認点 2 つ (§2.3)

- **`primID` の振り直され方**: Embree は `RTCGeometry` ごとに `primID` が `0` から始まるため、「蓋を持つ面ごとに user geometry を 1 つ足す」と `primID` は常に `0` になる。`primID = 面の番号` として扱うなら、蓋を持つ面すべてを `rtcSetGeometryUserPrimitiveCount(g, 枚数)` の **1 つの user geometry** にまとめる方が単純。
- **裏側からの hit の法線**: 透明表面や部分表示 (`showsel`) の保持側から視点を回して蓋を見た場合や、二次光線が保持側から蓋に当たった場合 (`dot(-normal, rd) > 0`)、法線を `-normal` 固定にすると `dot(N, V) < 0` や二次光線 origin の押し出し向きの反転が起きる。他の `GeomKind` と同様、`shadeHit` / `pt1EvalVertex` 等では `faceForward(-normal, rd)` を通すのが安全。
