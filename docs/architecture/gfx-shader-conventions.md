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

以前は、全画面の pass が 83 個の uniform を名前で 1 つずつ設定していた。

## program は記述で持ち、texture は slot に置く

- program は `gfx::ShaderDesc` (`src/gfx/ShaderDesc.hpp`) で 1 回だけ記述する: cache の名前、頂点と fragment の
  source、**読む texture の一覧** (`SamplerSlot`: GLSL の sampler の名前、slot の番号、読み方の種類)。
  記述は、その program で描く primitive の `.cpp` に static な data として置く。
- `DisplayContext::loadShaderObject(desc)` が program を読み込み、**sampler を記述の slot に向ける**。
  OpenGL の backend では slot は texture unit の番号で、読み込みのたびに sampler の uniform を 1 回設定する。
  描画のたびに sampler を名前で設定することはしない (以前は pass ごとに毎回 `setUniform("u_colorTex", unit)` を
  呼んでいて、37 か所あった)。
- 読み方の種類は 4 つ: 補間して読む色の texture (`FILTERABLE`)、texel 単位で読む 32 bit float の data texture
  (`UNFILTERABLE`。原子の座標)、depth (`DEPTH`)、符号なし整数 (`UINT`。pick の buffer)。OpenGL では使わないが、
  binding の形を先に宣言する backend (WebGPU) はこれが無いと layout を作れない。
- **描画の手順の約束**: (1) program を有効にする (`enable()`)、(2) その program が読む texture を、記述の slot に
  置く (`rt->bindColorTex(idx, slot)`、`tex->bind(slot)`)、(3) 描く。texture を置くのは必ず `enable()` のあと。
  - OpenGL では texture unit は global な状態なので、順序が逆でも、前の pass の texture が残っていても動く。
  - texture を program に結ぶ backend は、`enable()` で slot を空にして、そのあと置かれたものだけを使える。
    WebGPU の試作では、unit に残っていた「作り直す前の target」が原因で frame 全体が無効になった。
  - この順序は `src/tests/qsys/test_frame_pipeline_trace.cpp` が全画面の pass について確かめている
    (texture を置く呼び出しが、その pass の program より前に来たら失敗する)。
- 原子の座標の texture の slot は `gfx::kCoordTexSlot` (0) で、それを読む program はすべて同じ slot を使う。
- 頂点の属性の layout は描画する data (`AbstDrawAttrs`) が持ち、uniform block は名前で決まるので、
  記述には入れていない。
- `ShaderObject::setUniform` / `setUniformF` / `setMatrix` (名前での設定) は interface に残っている。
  使っているのは `loadShaderObject(desc)` (sampler を slot に向ける) と `gpu_mapmesh` だけ。

## WGSL に変換できる source にしておく

変換の経路は glslang (GLSL -> SPIR-V) -> `spirv-opt` (sampler を texture と sampler に分ける) -> naga
(SPIR-V -> WGSL)。この経路を通すために、source は次を守る。どれも GLSL として有効な書き方で、
3 つの backend が同じ source を使える。

| 約束 | 理由 |
|---|---|
| sampler 以外の uniform を block の外に置かない | Vulkan 向けの GLSL では許されず、SPIR-V にできない |
| 頂点 stage から fragment stage へ行列を渡さない (vector に分けて渡す) | WGSL は stage の間で行列を渡せない。cylinder の 2x2 行列は `vec4` に 2 列を詰めて渡している |
| 全画面の pass は `texture()` ではなく `textureLod(..., 0.0)` で読む (`textureOffset` は `textureLodOffset`) | WGSL は、分岐の中での「暗黙の微分を使う読み方」を許さない。naga の検査は通っても Chromium の compiler が断る。全画面の pass が読む target には mipmap が無いので、結果は同じ |

`gl_VertexID` / `gl_InstanceID`、block と sampler の binding の番号は、変換の側で機械的に
置き換えるので、source では気にしなくてよい。`gl_DepthRange` は source で使わない (下の「座標の規約」)。

### 座標の規約

C++ の射影行列と GLSL の source は、**OpenGL の規約**で書く: clip 空間の depth は -w..w、window の depth は 0..1、
target と読み戻しは左下が原点。規約の違う backend (WebGPU は clip の depth が 0..1 で、target の 1 行目が上) は、
WGSL への変換と peer の側で合わせる。libcuemol2 に「backend に規約を聞いて分岐する」code は置かない。
変換で入れるものの一覧は [計画](../plans/261227-webgpu-ready-gfx-refactoring-plan.md) にある。

source の側で守ることは 2 つ。

- **`gl_DepthRange` を使わない。** window の depth の範囲は既定の 0..1 から変えていないので、impostor の shader
  (`sphere_body_frag.glsl`、`cylinder_body_frag.glsl`) は定数 `DEPTH_RANGE_NEAR` / `DEPTH_RANGE_FAR` で書いている。
  OpenGL 以外には `gl_DepthRange` が無い。
- **depth から何かを計算するときは、window の depth (0..1) から計算する。** clip 空間の z を直接使う式は、
  規約の違う backend でずれる。window の depth は、変換が頂点 shader の出口で `z` を直せば、どの backend でも同じ値になる。

座標の texture は 1 texel が float 4 つ (RGBA32F、x・y・z と未使用の 1 つ)。WebGPU に 3 成分の float の texture が
無いためで、3 つの backend で同じ形にしてある ([coord-texture-direct-update.md](coord-texture-direct-update.md))。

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
