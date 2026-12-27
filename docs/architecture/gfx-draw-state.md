# 描画の状態 (`gfx::RenderState`)

blend、depth、culling、蓋の stencil の段といった「描画の固定機能の状態」を、libcuemol2 は 1 つの値として
backend に渡す。値の定義は `src/gfx/RenderState.hpp`、渡す口は `DisplayContext::setRenderState()`。

型の名前が `DrawState` でなく `RenderState` なのは、Windows の `winuser.h` が `DrawState` を macro として
定義している (`DrawStateA` / `DrawStateW`) ため。`windows.h` を先に読む file だけ型の名前が変わり、
Windows で link が通らなくなる。

## なぜ値にしたか

以前は `DisplayContext` に 9 つの呼び出し (`setBlendEnabled`、`setBlendModeAdd`、`setDepthTestEnabled`、
`setCullFace`、`setClipCapPass` など) があり、1 つずつ切り替えていた。

- WebGPU では、状態は pipeline の一部で、「program + 頂点の layout + 状態 + target の形式」の組に対して
  pipeline を 1 つ作る。状態が別々の呼び出しでばらばらに届くと、描画の時点で組み立て直すことになる。
  値になっていれば、そのまま pipeline を探す key の一部にできる。
- tritium では、呼び出し 1 つが bridge を 1 回越えていた。値にすると、状態を 2 つ 3 つ変える箇所でも 1 回で済む。

## 値の中身

| field | 意味 |
|---|---|
| `blend` | blend するか |
| `blendMode` | `BLEND_OVER` (通常)、`BLEND_ADD` (jitter の積算)、`BLEND_VEIL` (半透明の合成、label)、`BLEND_INVERT` (中心の印) |
| `depthTest` | depth の test をするか |
| `depthWrite` | depth を書くか (label は書かない) |
| `cull` | 裏面を捨てるか |
| `frontCCW` | 表の向き (輪郭の描画で反転する) |
| `stencil` | 蓋の段: `STENCIL_OFF`、`STENCIL_COUNT` (数える)、`STENCIL_COUNT_WINDING` (向きつきで数える)、`STENCIL_PAINT` (数が 0 でない所に描く) |

- `blend` と `blendMode` を分けているのは OpenGL と同じで、blend を切っている間も mode は残る。pick の pass は
  blend を切ったまま描くが (整数の target は blend できない)、その中で label が mode を変えて戻す。
  1 つの列挙にまとめると、mode を変えたときに blend が入ってしまう。
- 蓋を数える段では色を書かない。これは `stencil` から決まるので、field にはしていない。
- 既定の値 (`RenderState()`) は、context の最初の状態: blend あり (通常)、depth の test と書き込みあり、
  culling なし、表は反時計回り、stencil なし。

## 使い方

今の値を取り、変える field だけ置き換えて、渡す。

```cpp
pdc->setRenderState(pdc->getRenderState().withDepthTest(false).withBlend(false));
// ... draw ...
pdc->setRenderState(pdc->getRenderState().withBlend(true).withDepthTest(true));
```

- 値は context が持ち、次に `setRenderState()` するまで続く。描画の呼び出しごとに引数で渡す形にはしていない。
  renderer の `display()` は、pass が決めた状態 (scene の pass なら blend と depth あり) の中で呼ばれ、
  必要な field だけを変えて戻すので、「今の値」が context に無いと書けないため。
- backend には、`setRenderState()` のたびに値の全体が `applyRenderState()` で届く。
- 状態を変える口はこれだけ。ほかに GL の状態を直接変える code は無い (worker の TypeScript にも無い)。
  増やすと、下の「差分の適用」がずれる。

## stencil の clear は別の命令

蓋は、数える前に毎回 stencil を 0 にする (`ClipCapPrim::beginCount`)。以前は「数える状態にする」呼び出しの中で
clear していたが、状態を値にすると次の 2 つが起きるので、`DisplayContext::clearStencil()` として分けた。

- 同じ状態をもう 1 度渡しても何も起きないので、clear が飛ぶ。
- 逆に、状態の設定のたびに clear すると、1 回の数え上げの中で複数回描く経路で数が消える。

## backend ごとの適用

- **WebGL2 (tritium)**: 値は 9 bit の数 1 つ (`RenderState::pack()`) で peer に届く (`setRenderState(bits)`)。
  `gfx/glState.ts` の `RenderStateTracker` が、GL の context がいまどの状態かを覚えていて、**違う field の分だけ**
  GL を呼ぶ。同じ状態を渡しても GL の呼び出しは 0。
- **desktop OpenGL (UXP)**: 毎回、値の全体を適用する (`OcDisplayContext::applyRenderState`)。呼び出しが軽く、
  前の状態に依らない。この backend は最初から culling が入っているので (`OcView::setup`)、最初の値だけ
  `initRenderState()` で合わせている。蓋の stencil の段は実装していない (`hasClipCapPass()` が false)。
- **WebGPU (将来)**: 値を覚えておき、描画のときに pipeline の key に使う。

bit の並び (bit 0 blend、1-2 blendMode、3 depthTest、4 depthWrite、5 cull、6 frontCCW、7-8 stencil) は
C++ と TypeScript の間の約束で、`src/tests/gfx/test_drawstate.cpp` と `gfxManagerDrawState.test.ts` が
両側から確かめている。

## 描画の形

GPU に渡す描画の形は、点と、線・三角形の list と strip だけ (`AbstDrawElem::DRAW_*`)。loop、fan、四角形、
多角形は WebGPU に無く、`DisplayList` が compile のときに list に直しているので、backend には届かない。
以前は定数と desktop 側の対応だけが残っていたが、消した。

## 確かめ方

- `gfxManagerDrawState.test.ts`: bit の読み方、field ごとの GL の呼び出し、差分だけが GL に届くこと、
  stencil の clear が状態と別であること。
- `test_frame_pipeline_trace.cpp`: frame の中で状態がどの順で変わるか。
- 画像の比較 ([gfx-picture-check.md](gfx-picture-check.md)): 蓋 (`slab_caps`)、半透明 (`veils`)、label、輪郭が
  状態の間違いを拾う。
