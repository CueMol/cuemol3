# frame と pass (`gfx::PassDesc` / `gfx::RenderPass`)

GPU への描画は、すべて **pass** の中で行う。pass は「どこに描くか、始めに何を clear して何を残すか」を
1 つの値 (`PassDesc`) で持ち、始めと終わりがある。定義は `src/gfx/RenderPass.hpp`、口は
`DisplayContext::beginPass()` / `endPass()` / `copyDepth()`。

## なぜ pass にしたか

以前は `RenderTarget::bind()` / `unbind()` と、その間のどこでも呼べる `clear()`、framebuffer どうしの blit で
書いていた。WebGPU には「今の target」が無く、target と clear は pass の始めに決め、depth の copy は pass の外で
しか行えない。描画の途中の bind や clear からは pass を組み立てられないので、呼ぶ側を pass の列にした。
tritium では bind と clear が 1 回の呼び出しになり、bridge を越える回数も減った。

## 使い方

```cpp
{
    gfx::RenderPass pass(pdc, gfx::PassDesc(m_pAoRT).withClear(1.0f, 1.0f, 1.0f, 1.0f));
    m_pAOPostProc->drawGtao(pdc, ...);
}
```

- `PassDesc(target)`: 何も clear せず、前の内容を残す。`PassDesc()` は画面。
- `withClear(r, g, b, a)`: 色と depth を clear する。`withClearColor(...)`: 色だけ (depth は残す)。
- clear の値は 1 枚目の色のもの。法線と material の attachment、整数の target (pick) は、値に依らず 0 に
  なる (0 = 何も描かれていない)。
- `RenderPass` は scope で終わる。renderer が例外を投げても pass が開いたままにならない。

## 約束

- **描画は必ず pass の中**。pass は入れ子にしない (開いたまま次を始めると、log に出して前のものを終える)。
- **pass が読む target は、その pass の前に仕上げておく。** 途中で別の target に描きに行くことはできない。
- **`copyDepth(src, dst)` は pass の間で呼ぶ。** target から target へ (veil が背景の depth から始めるため)。
- viewport: pass の始めに target 全体になる。全画面の pass はこれを使う。scene の描画は shader ごとに
  `getViewport()` を設定する (probe の atlas のように、1 つの pass の中で区画を変えられる)。

## 1 frame の形

pipeline を通る frame (AO、AA、jitter、veil、mouse を乗せた原子の強調表示 (hover highlight) のどれかがある。既定はこれ):

1. `FrameRenderPipeline::render()`: scene、AO、合成、AA の途中、jitter の積算。**すべて off-screen**。
   画面に出す最後の段は描かずに、記録だけする。
2. `GUIView::drawPipelineFrame()`:
   1. hover highlight があれば、GPU pick の ID buffer (古いときだけ描き直す) と highlight の mask を off-screen で用意する (`prepareHoverMask`)
   2. **画面の pass は 1 つ**: 記録した最後の段 (`presentLast`)、hover highlight (`drawHoverOverlay`)、UI の重ね描き (`drawUiOverlays`)

画面の pass は、depth を clear して始める (`PassDesc().withClearDepth()`)。scene の depth は画面に写さない。

- UI の重ね描き (`View` の `DrawObj`: view の中心の印 `CenterMarkDrawObj`、選んだ原子に出る十字
  `DistPickDrawObj`、矩形と投げ縄の選択の枠 `RectSelDrawObj`) は、どれも常に手前に出すもので
  (`setNoDepth(true)`: 頂点 shader が z を depth の範囲の手前の端に置く)、depth は重ね描きどうしの間でしか使わない。
- 以前は scene の depth を frame ごとに画面へ copy していた。それで隠れる重ね描きは無いはずだったが、near 面に
  張り付いた geometry (slab の断面の蓋) だけは手前の端より前に来て、中心の印の一部を隠していた。copy をやめて
  これも直った。
- 距離や角度の表示 (`AtomIntrRenderer`) は重ね描きではなく scene の renderer で、scene の pass の中で分子に隠れる。
- scene に隠れる重ね描きを足すときは、画面の pass の前に scene の depth を画面へ写す命令が要る
  (`copyDepth` は target から target へだけ。WebGPU では画面用の depth の target に写す)。

hover highlight だけが変わった frame (`presentFrame`) は 2 と 3 だけを行う。通常の frame と同じ経路を通る。

pipeline を通らない frame は、画面の pass 1 つに scene と UI を描く。

veil は、背景の depth を veil の target に copy してから、色だけを clear する pass で描く。元の depth は
次の veil と画面のためにそのまま要るので、target の共有にはできない。

## frame の終わり

`GUIView` は frame の最後に `swapBuffers()` を呼ぶ。`ElecView` はこれを peer の `endFrame()` に伝える。
WebGL2 の canvas は何もしなくても画面に出るので `GfxManager.endFrame()` は空だが、命令を記録してから送る
backend (WebGPU) は、描画の列からは frame の終わりが分からない。

pick と画像の書き出しは frame の外で pass を実行し、結果を読み戻す ([gfx-readback.md](gfx-readback.md))。`endFrame()` は来ない。

## 断面の蓋の stencil の clear では pass を分けない

slab で切った断面を塞ぐ蓋 (`gfx::ClipCapPrim`) は、renderer ごとに数える前に stencil を 0 にする (`DisplayContext::clearStencil()`)。これは pass の途中の
clear で、WebGPU には無い。pass を分けると scene の target (色、法線、material、depth) を renderer ごとに
保存して読み直すことになるので、分けない。WebGPU backend は、この呼び出しを「stencil に 0 を書く全画面の
描画」として実装する。

## backend ごとの実装

- **WebGL2 (tritium)**: peer の `beginPass(name, clearColor, clearDepth, r, g, b, a)` と `copyDepth(src, dst)`。
  `beginPass` の名前の空文字列が canvas。pass の終わりは伝えない (次の pass が自分の target を bind するので、することが無い)。
- **desktop OpenGL (UXP)**: `OcRenderTarget::beginPass` / `endPass`。終わりに window の framebuffer へ戻す。
  画面の pass の viewport は `getViewport()`。
- **file 出力、hit test**: 既定の実装 (何もしない)。

## 確かめ方

- `test_frame_pipeline_trace.cpp`: pass の列、描画がすべて pass の中にあること、depth の copy が pass の外に
  あること。
- `fboStore.test.ts`: clear の対象 (法線は色で clear しない、残すと言ったものを clear しない)、depth の copy。
- 画像の比較 ([gfx-picture-check.md](gfx-picture-check.md))。
