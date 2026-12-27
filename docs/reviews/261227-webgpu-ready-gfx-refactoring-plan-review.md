# Plan Review: `261227-webgpu-ready-gfx-refactoring-plan.md`

対象: [261227-webgpu-ready-gfx-refactoring-plan.md](../plans/261227-webgpu-ready-gfx-refactoring-plan.md)
日付: 2026-12-27

全体の方針 (R0 で画像・手順比較の守りを先に作る、R1 直後に merge しない試作 S を挟んで R3 以降を確定する、
`DisplayContext` の形状入力側を触らず `GpuDevice` を分離する、command buffer 化しない) は妥当で、
大枠の段階構成を変える必要はない。

以下は現行コードと突き合わせて、計画のままだと実装時に詰まる点、または既存の絵・動作を壊す点のみをまとめたもの。

---

## 1. R6: 「射影・light は pass の間変わらない」という前提が実装と矛盾している (§1.3 M3, §3 R6)

- **問題**: R6 では `射影、fog、light` を「pass の間変わらないもの」として分離する計画だが、現行コードではどちらも
  **1 つの pass の途中で何度も書き換わる**。
  - **light / material (`FogBlock`)**: `src/qsys/Scene.cpp:694-696` および `945-947` が **renderer ごとに**
    `setLightIntensities` / `setLightMaterialExtra` を切り替えており、`src/sysdep/ogl_core/fog_inc.glsl:18-29` の
    `encodeMaterial()` もそれに依存している。1 pass 1 スロットの固定 UBO にすると、WebGPU では最後の renderer の
    material が pass 内の全 renderer に上書き適用されて絵が壊れる。
  - **射影行列 (`u_ProjectionMatrix`)**: 同一 pass 内で `ClipCapPrim::beginCount` / `endCount`
    (`src/gfx/ClipCapPrim.cpp:67-77, 242`)、`CenterMarkDrawObj` (`src/qsys/CenterMarkDrawObj.cpp:84-90`)、
    `GUIView::drawUiOverlays` の 3D→2D 切り替え (`src/qsys/GUIView.cpp:493-497`) が射影行列を差し替えている。
- **提案**: block を「pass 固定 / 描画ごと」に解体するのではなく、`MatricesBlock`・`FogBlock`・`DrawParamsBlock`
  いずれも「直前の値から変わったときだけ ring buffer に新 slice (256B align) を切って dynamic offset を進める」
  設計にする。GLSL 側の block 構造を変えずに M3 を解決できる。

---

## 2. R7: 画像書き出しは `ImgSceneExporter::write()` の内部だけでは非同期分割できない (§1.3 M5, §3 R7)

- **問題**: R7 では「`ImgSceneExporter::write()` の中の『描く -> 読む』の繰り返しを、tile ごとの『描いて読み戻しを
  頼む』と『受け取って encode する』に分ける」としているが、2 点食い違っている。
  - 現行の `src/modules/rendering/ImgSceneExporter.cpp:107-135` (および `231-243`) は tile 描画ではなく、
    `OffScreenView::drawScene()` で全体を一括描画したあと **`height = 1` で 1 行ずつ H 回 `readPixels` を呼んで
    `png_write_row` に流す**構造になっている。
  - `exporter.write()` は `tritium/react-gui/src/renderer/worker/server/services/scene/exportImage.ts:148-162`
    から同期 N-API (`.qif` の `SceneExporter::write()`) で呼ばれている。**C++ の `write()` が call stack に乗っている
    間は同一 worker thread の JS イベントループが回らないため、WebGPU の `GPUBuffer.mapAsync()` は完了できない**。
- **提案**:
  - 1 行ずつの `readPixels` をやめ、画像全体の一括 RGBA readback に変える。
  - 非同期の境界を C++ の `write()` 内ではなく TS 側 (`exportImage.ts`) に置き、「① C++ で `OffScreenView` に描画 →
    ② JS で非同期一括 readback (`await`) → ③ C++ で PNG encode (DPI `pHYs` 含む) ＆後始末」の 2 段に分ける
    (desktop GL の `ImgSceneExporter::write()` は ① + 同期 readback + ③ をそのまま続けて呼べば維持できる)。

---

## 3. R1・R2: `ShaderObjMgr` (scene 単位) と `GfxManager` (単一 canvas 共有) の寿命不一致 (§1.4, §3 R1, R2)

- **問題**:
  - C++ の `src/qsys/ShaderObjMgr.cpp:41-79` は `name@sceneID` ごとに `ShaderObject` を作り、scene 削除時
    (`SCE_SCENE_REMOVING`) に `delete` する。一方 TS の
    `tritium/react-gui/src/renderer/worker/server/gfx/ShaderStore.ts:34-47` は単一 canvas 上の 1 インスタンスを
    全 scene・全 view で共有し、`name` (`"gpu_trig"` 等) 単体で program と `_draw_params_ubo` を保持している。
  - そのため R1 で単純に `~EcShaderObject()` から `peer.deleteShader(name)` を呼ぶようにすると、**複数タブのうち 1 つの
    scene を閉じた瞬間に、残っている他タブの共有 shader まで消えて描画がクラッシュする**。
  - また 1 scene に複数 view がある場合、作成元の `ElecView` だけ先に閉じると `EcShaderObject` の参照先を view UID
    経由に変えても peer を引けなくなる。
- **提案**: tritium では GPU リソースの実体 (`GfxManager`) は view や scene ではなく単一 canvas に 1 つなので、
  R2 の `GpuDevice` を共有 peer 単位で持たせる形にする。R1 では `initDrawParamsUBO` の既存 buffer 再利用ガードだけを
  入れ、shader 削除は参照カウントにするか R2 の `GpuDevice` 集約と一緒に行う。

---

## 4. R4・R5: 切り口の蓋の stencil clear 分離と、default FB (swapchain) への depth 引き継ぎ (§3 R4, R5)

- **問題 1 (R4 で stencil clear を `DrawState` の列挙に含めると壊れる)**:
  現在の `setClipCapPass(1 | 3)` (`tritium/react-gui/src/renderer/worker/server/gfx/glState.ts:88-94`) は、
  pipeline の stencil 状態設定と同時に `gl.clear(STENCIL_BUFFER_BIT)` を実行している。これを R4 で `DrawState` の
  列挙値＋差分適用にすると、次の 2 経路を両立できない。
  1. `MapSurfRenderer::drawClipCap` (`src/modules/xtal/MapSurfRenderer.cpp:1494-1503`) のように 1 回の
     `beginCount`〜`endCount` 内で複数回 `drawElem` する経路 (毎 draw で clear すると 1 回目の count が消える)。
  2. `paintPlaneSolid` / `paintGrid` が範囲外で 1 度も draw せず早期 return する経路
     (`src/gfx/ClipCapPrim.cpp:127-130, 307-316`: 次の cap も `CAP_COUNT` になり差分 0 で clear が飛ばされ、
     前の stencil が残る)。
- **問題 2 (R5 の depth blit の置き換え範囲)**:
  - `compositeVeils` の `m_pAOSceneRT->blitDepthTo(m_pVeilRT)` (`src/qsys/FrameRenderPipeline.cpp:446`) は、
    各 veil pass が `m_pVeilRT` に depth を書き足す一方で元の `m_pAOSceneRT` の depth を次段に残す必要があるため、
    depth target の共有では表現できず **必ず depth copy (`copyTextureToTexture`)** になる。
  - `blitDepthToDefault()` (`src/qsys/FrameRenderPipeline.cpp:404, 756`) は、`FrameRenderPipeline` 終了後に
    `GUIView::drawScene` / `presentFrame` (`src/qsys/GUIView.cpp:513-533, 785-793`) が描く `drawUiOverlays` の
    depth test 用である。WebGPU の canvas swapchain には暗黙の depth buffer が存在せず、かつ途中で
    `drawHoverOverlay` が off-screen pass (`m_pPickRT` / `m_pHoverMaskRT`) に割り込んでから swapchain に戻る。
- **提案**:
  - R4 の時点で **stencil clear 命令だけは `DrawState` から分離**しておく (R5 で pass の `stencilLoadOp: 'clear'`
    等にそのまま移せる)。
  - R5 の対象に `FrameRenderPipeline` だけでなく **`GUIView` 後半 (swapchain への present・hover 重畳・UI overlay の
    pass 境界と swapchain pass 用 depth attachment の扱い)** を明記する。

---

## 5. R8 (および試作 S): M9 (depth `0..1` と上下反転) の影響範囲が計画の想定より広い (§1.3 M9, §3 S, R8)

- **問題**: R8 では「射影行列と読み戻しの行の順に 1 か所で反映する。`gl_DepthRange` を使う shader は block の値で
  置き換える」としているが、GL の NDC `z ∈ [-1, 1]` と FBO 左下原点を直書きしている箇所が他にもある。
  - **Impostor の `gl_FragDepth` 変換式**: `src/modules/molvis/sphere_body_frag.glsl:123-126` および
    `cylinder_body_frag.glsl:128-131` の `fd = (((far - near) * ndc_depth) + near + far) / 2.0` は
    `ndc_depth ∈ [-1, 1]` 前提の式。射影行列だけ `[0, 1]` にして `near = 0, far = 1` を入れても `fd ∈ [0.5, 1.0]` に
    ずれて `TrigGpuPrim` との前後関係が壊れる。
  - **切り口の蓋の near 平面計算**: `src/gfx/ClipCapPrim.cpp:47-61` の `countProjMat()` (near 平面 `z = -w` 前提の
    `z' = k(z + w) - w`) と `capPlanePoint()` (`z = -1.0 + ndcOffset` の逆射影) が `[-1, 1]` 前提 (`[0, 1]` では
    `z' = k * z`、`z = 0.0 + ...`)。
  - **全画面 post-process の UV 上下**: `src/sysdep/ogl_core/postproc_vert.glsl:11-12` の
    `v_uv = aVertex * 0.5 + 0.5` は「NDC `y = -1` (下) = texture `v = 0`」の GL 前提。WebGPU では
    NDC `y = +1` (上) が texture `v = 0` かつ `@builtin(position).y = 0.5` になるため、全 post-process pass の
    上下、`src/sysdep/ogl_core/gtao_frag.glsl:73-81` の `viewPos` の Y 符号と MRT normal Y の整合、
    `src/sysdep/ogl_core/probe_bake_frag.glsl:41-66` の `gl_FragCoord.xy` と tile `uv`、`GUIView::hitTestGpu` の
    `py` 計算まで連動する。
- **提案**: 試作 S の項目 2 (球 impostor + 三角形 + 全画面 pass 1 つ) の検証項目に depth `0..1` と off-screen UV
  規約の確認を含め、R8 の対象箇所に上記を明記しておく。

---

## 6. 手戻り・CI 破損を防ぐための補足 (3 点)

1. **R3 の texture slot 記述に sample 種別を持たせる (§3 R3)**:
   WebGPU の `GPUBindGroupLayout` は filterable float (`RGBA8` / `RGBA16F`)、unfilterable float
   (`FloatDataTexture` 32F + `texelFetch`、sampler 無し)、depth (`texture_depth_2d`)、uint (`m_pPickRT` の
   `RGBA32UI` + `texelFetch`、sampler 無し) を区別しないと作れない。R3 の slot 表に最初からこの種別と sampler 有無を
   入れておくと、WebGPU 実装時に R3 をやり直さずに済む。
2. **R7 の非同期化と未直列 Worker ディスパッチの競合 (§3 R7, §5)**:
   Worker の呼び出しは直列化されていない (`tritium/react-gui/src/renderer/worker/server/WorkerService.ts:213-216`)。
   - §5 R7 テストの「view が変わったら結果を捨てる」だけでは、`naviHover`
     (`tritium/react-gui/src/renderer/worker/server/services/navi/naviTool.ts:230-259`) の readback 待ち中に
     `naviHoverClear` (`pointerleave` / drag 開始) や後続の `naviHover` が先に走った場合、view (camera / scene)
     自体は不変のまま古い highlight が復活する。view ごとの request 世代番号で破棄する形が要る。
   - `bindCanvas` を Promise 化する際も、完了前に到着する `addView` / `activateView` / `resized` を待たせるガードが要る。
3. **R1 の `GLSLMapMeshRenderer2` 登録条件と、R2 以降の Windows UXP ヘッダ制約 (§0 C, §3 R1, R2)**:
   - R1 の Linux での `gpu_mapmesh` 有効化は、`src/modules/xtal/CMakeLists.txt:61-81` の `BUILD_OPENGL_SYSDEP`
     だけでなく、`src/modules/xtal/xtal.moddef:19-43` と `src/modules/xtal/xtal.cpp:21, 51` の `#ifdef USE_OPENGL`
     からも `GLSLMapMeshRenderer2` を外す必要がある (旧 `GLSLMapMeshRenderer` のみ残す)。
   - Windows の UXP は `GUIView.hpp` / `OcDisplayContext.hpp` / `DisplayContext.hpp` を **C++17 無し**で include
     するため、R2 以降で新設する `GpuDevice` 等は公開ヘッダ側では前方宣言に留め、その include 連鎖に C++17 構文を
     入れない制約を明記しておくと develop CI での失敗を防げる。
