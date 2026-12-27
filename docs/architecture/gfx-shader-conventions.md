# shader の書き方の約束 (parameter の渡し方、WGSL に変換できる source)

GPU の shader は GLSL で 1 回だけ書き、desktop の OpenGL (core profile)、Electron の WebGL2 が同じ source を使う。
WebGPU の backend は、同じ source から変換した WGSL を使う予定である
([計画](../plans/261227-webgpu-ready-gfx-refactoring-plan.md))。このページは、そのために source と C++ の側で
守っている約束を書く。

## parameter は uniform block で渡す

- **sampler 以外の uniform は、必ず uniform block の中に置く。** 「名前で 1 つずつ設定する uniform」
  (`ShaderObject::setUniform` / `setUniformF` / `setMatrix`) は OpenGL にしか無く、WebGPU には
  「buffer の中身を渡す」しか無い。
- block は 3 種類で、binding の番号は名前で決まる。

  | block | binding | 中身 | C++ |
  |---|---|---|---|
  | `MatricesBlock` | 0 | model-view、射影、法線の行列、clip 面 | `ShaderObject::MatricesBlock` |
  | `FogBlock` | 1 | fog と light | `ShaderObject::FogBlock` |
  | `DrawParamsBlock` | 2 | その program だけの parameter | program ごと |

- `DrawParamsBlock` の C++ の側は 2 通りある。
  - **`GpuPrim` (球、棒、線、三角形)**: C++ の構造体をそのまま送る (`SphereGpuPrim::DrawParams` など)。
  - **全画面の pass (`PostProcGpuPrim` の 15 program)**: `gfx::UniformBlock` に名前で値を入れてから送る。
    member の一覧は `PostProcGpuPrim.cpp` の先頭に、shader の block と同じ順・同じ型で宣言してある。
- `gfx::UniformBlock` (`src/gfx/UniformBlock.hpp`) は、宣言から std140 の offset を計算し、
  `setF` / `setI` / `setM` で名前を指定して書き込む。pass は描画の直前に
  `updateDrawParamsUBO(blk.data(), blk.size())` で 1 回で送る。
- **宣言と shader がずれると、error にならずに絵が壊れる。** そこで `src/tests/gfx/test_uniformblock.cpp` が、
  全画面の pass の宣言を shader の source の `DrawParamsBlock` と member ごとに照合する
  (名前、型、順序)。shader の block を変えたら、C++ の宣言も同じ順で直す。
- sampler (どの texture を読むか) は、まだ名前で設定している (`setUniform("u_colorTex", unit)`)。
  これを「program が読む texture を描画と一緒に渡す」形に変えるのは計画の R3 の残り。

以前は、全画面の pass が 83 個の uniform を名前で 1 つずつ設定していた。

## WGSL に変換できる source にしておく

変換の経路は glslang (GLSL -> SPIR-V) -> `spirv-opt` (sampler を texture と sampler に分ける) -> naga
(SPIR-V -> WGSL)。この経路を通すために、source は次を守る。どれも GLSL として有効な書き方で、
3 つの backend が同じ source を使える。

| 約束 | 理由 |
|---|---|
| sampler 以外の uniform を block の外に置かない | Vulkan 向けの GLSL では許されず、SPIR-V にできない |
| 頂点 stage から fragment stage へ行列を渡さない (vector に分けて渡す) | WGSL は stage の間で行列を渡せない。cylinder の 2x2 行列は `vec4` に 2 列を詰めて渡している |
| 全画面の pass は `texture()` ではなく `textureLod(..., 0.0)` で読む (`textureOffset` は `textureLodOffset`) | WGSL は、分岐の中での「暗黙の微分を使う読み方」を許さない。naga の検査は通っても Chromium の compiler が断る。全画面の pass が読む target には mipmap が無いので、結果は同じ |

`gl_DepthRange`、`gl_VertexID` / `gl_InstanceID`、block と sampler の binding の番号は、変換の側で機械的に
置き換えるので、source では気にしなくてよい。

### 変換できることの検査

```sh
cd build_scripts && task check_shader_wgsl
```

libcuemol2 の build が前処理した shader (`share/data/shaders`) を全部、上の経路に通す
(`build_scripts/check_shader_wgsl.py`)。通らない shader があると失敗する。道具
(`glslang`、`spirv-tools`、`naga-cli`。Homebrew にある) が無い環境では、その旨を出して成功で終わる。
CI では回していない。

今は 49 個のうち 47 個が通る。通らない 2 個は理由つきで script の `KNOWN` に載せてある:
`mapmesh2_vert.glsl` (lookup table 2 つが block の外の uniform。`gpu_mapmesh` は新規作成の一覧から隠している
renderer) と `mapmesh_vertex.glsl` (登録されていない古い `GLSLMapMeshRenderer` 用)。

検査が見るのは「変換できて、naga の検査を通る」ことまでで、変換した shader が正しく描くことではない。
試作 ([記録](../reviews/261227-webgpu-spike-notes.md)) では、三角形・球の impostor・線・合成・FXAA の program を
変換したもので描き、WebGL2 の絵と合うことを確かめた。
