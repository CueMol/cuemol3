# WebGPU の試作 (S) の記録

[計画](../plans/261227-webgpu-ready-gfx-refactoring-plan.md) の S。merge しない branch `spike/webgpu-s` で行う。
確かめたことを項目ごとに書き足していく。

> **この試作の構成は最終形ではない。** 試作は `ElecDisplayContext` (WebGL2 用) をそのまま使い、JS 側の peer だけを
> WebGPU に差し替えた。つまり「GL の形の呼び出しを JS で WebGPU に読み替える層」で、描画のたびに pipeline を
> 探し、bind group を作り直している (描画 1 回につき約 6 マイクロ秒)。動くことと、API に何が要るかを
> 短期間で確かめるための近道である。本実装は、libcuemol2 の API を WebGPU の考え方に合う形に変えたうえで
> (計画の R3 から R8)、`DisplayContext` の新しい subclass と WebGPU の形の peer として作る。

## 1. Electron 42 の worker の `OffscreenCanvas` に WebGPU で描けるか

`tritium/react-gui/e2e/spike/webgpuProbe.mjs`: build 済みのアプリを起動し、その window から blob の worker を
作って、adapter の取得、device の取得、`OffscreenCanvas` の `webgpu` context への描画、texture への描画と
読み戻しを行う。

| 環境 | 結果 |
|---|---|
| macOS arm64 (Apple M2、Electron 42.11.16 / Chromium 148.0.7778.280) | **描ける。** 追加の switch は不要 |
| macOS x64 | 未確認 |
| Windows | 未確認 |
| Linux | 未確認 |

macOS arm64 で分かったこと:

- worker の中に `navigator.gpu` がある。`OffscreenCanvas.getContext('webgpu')` が通り、描いた色を
  読み戻して一致した (0.2, 0.6, 0.9 -> 51, 153, 229)。
- adapter は Metal 3。adapter の取得 6.8 ms、device の取得 1.8 ms (初期化を待つ時間は小さい)。
- canvas の format は `bgra8unorm`。
- 使える feature に `clip-distances`、`float32-filterable`、`float32-blendable`、`depth32float-stencil8`、
  `dual-source-blending`、`timestamp-query`、`shader-f16`、`indirect-first-instance` がある。
- 上限: uniform buffer の binding は 65,536 byte、offset の境界は 256 byte、storage buffer の binding は
  約 4 GB、color の attachment は 8、compute の workgroup は 1024。
- 最初の読み戻しは 74 ms かかった (pipeline の compile を含む 1 回目の値。繰り返しの費用は 5 で測る)。

手元に Windows と Linux の機械が無いので、残りの 3 環境は確かめられていない。

## 2. C++ の描画の呼び出しのまま、WebGPU で 1 frame が描けるか

**描けた。** 三角形 (cartoon)、球の impostor、線、座標の texture、off-screen の target と全画面の pass 2 つまで
(下の「2 の続き」)。この節は最初の三角形だけの段階の記録。

![WebGPU で描いた cartoon](261227-webgpu-spike-trig.png)

やったこと:

- `gfx/spike/WebGpuSpikePeer.ts`: `GfxPeer` の 2 つ目の実装。同じ同期の呼び出しを受けて、canvas への
  render pass 1 つに変える。C++ の描画の code (renderer、`TrigGpuPrim`、`ShaderObject`) は 1 行も変えていない。
- `gfx/spike/wgsl.ts`: `gpu_trig` を WGSL に手で移した (clip 面、toon / metal、MRT の出力は省略)。
  uniform block は C++ が送っている layout (`MatricesBlock` 272 byte、`FogBlock` 80 byte、`DrawParams`) の
  ままで読めた。
- 切り替え: 環境変数 `CUEMOL_GFX=webgpu` -> page の query -> worker の名前。worker は最初の呼び出しを
  受ける前に device を取る。

絵: AO なし・AA なし・jitter なしの cartoon を、WebGL2 と同じ view で描いて比べた。channel の差が 8 を
超える画素は 0.57% (1,965 画素)。差は輪郭の 1 画素と、中心の十字 (線の program は移していない)。
前後関係と向きは合っている。

### 分かったこと (interface への要求)

1. **frame の終わりを知らせる呼び出しが要る。** WebGL2 は何もしなくても画面に出るが、WebGPU は記録した
   命令を submit しなければ出ない。「描画の呼び出しが終わったら microtask で submit する」は使えなかった:
   この worker では microtask が canvas の texture の期限より後に走り、`Destroyed texture ... used in a submit`
   になる (Electron の worker は Node と統合されていて、microtask の走る時点が browser の worker と違うと
   思われる。原因までは追っていない)。`GUIView` は frame の最後に `swapBuffers()` を呼んでいて、
   `ElecView` の実装が空だったので、そこから peer の `endFrame` を呼ぶようにして解決した。
   **R5 (pass の明示) の対象に「frame の始めと終わり」を入れる。**
2. **状態は描画の時点でまとめて要る。** `setBlendEnabled` などは記録するだけにして、描画のたびに
   「program + 頂点の layout + 形 + blend + depth + cull」を key に pipeline を引いた。この scene で pipeline は
   数個。R4 (状態を値にする) の `DrawState` は、この key の中身と同じでよい。
3. **uniform block は「上書き」ではなく「新しい領域」で受けられる。** `updateMatricesUBO` などのたびに
   ring の buffer に 256 byte 境界の領域を取り、描画はその時点の 3 つの offset を付ける。C++ は今も
   描画のたびに 3 つとも送り直しているので、何も変えずに正しい絵になった。review の指摘どおり、
   block を「pass 固定 / 描画ごと」に分ける必要は無い。重複の削減 (値が同じなら送らない) は C++ 側の仕事。
4. **pass の途中の clear は pass を切る。** `clear()` が来たら pass を終えて、clear つきの pass を始めた。
   この frame では先頭の 1 回だけなので問題にならなかったが、蓋の stencil の clear は R4・R5 の設計どおり
   独立した命令にしておく必要がある。
5. **depth の範囲は shader の 1 行で吸収できた。** C++ の射影行列は GL の規約 (-w..w) のままにして、
   頂点 shader の出口で `z = (z + w) / 2` とした。行列を backend ごとに変える方法と、どちらにするかは
   R8 で決める (impostor の `gl_FragDepth` の式を移すときに判断する)。
6. **上下は、canvas に直接描く分には変えなくてよい。** clip 空間は GL と同じ向き。変わるのは viewport の
   原点 (GL は左下、WebGPU は左上) で、`setViewport` を受ける側で直した。off-screen の texture を読む
   pass の上下は未確認 (全画面の pass で確かめる)。
7. **頂点の layout は「属性 1 つ = slot 1 つ」で両方の並びを受けられた。** interleave (stride 32) も
   block ごとの並びも、同じ GPU buffer を属性ごとの slot に offset 付きで結べばよい。
8. **device の取得は非同期でも、初期化の順は保てた。** worker が device を待つ間、届いた呼び出しを
   同じ promise の後ろに並べるだけで足りた (R7 の `bindCanvas` の待ち合わせの実例)。
9. **型定義が無い。** project の TypeScript (5.9) は WebGPU の型を知らない。本実装では `@webgpu/types` を入れる。
   試作の file は `@ts-nocheck` にしてある。
10. 用意していない program (線、edge、球) は `createShader` が false を返し、R1 で入れた経路のとおり
    `GpuPrim` が何も描かずに済んだ (落ちない)。

## 3. GLSL を WGSL に自動で変換できるか

**できる見込みが高い。** 48 個の shader のうち 42 個が、source を手で書き直さずに WGSL になった。
残る 6 個は原因が 1 種類で、source の小さな直しで済む。変換した `gpu_trig` は実際に描けて、絵も合った。

道具は `glslang` 16.7.0、`spirv-tools` 1.4.370、`naga-cli` 31.0.1 (Homebrew)。
script は `tritium/react-gui/e2e/spike/glslToWgsl.py`。対象は build が前処理した shader
(`share/data/shaders`。`#include` と variant は展開済み)。

### 経路ごとの結果

| 経路 | 通った数 |
|---|---|
| naga の GLSL の読み込みに直接渡す | 1 / 48 (精度の修飾子、`gl_VertexID` などが未対応) |
| glslang -> SPIR-V -> naga | 18 / 48 |
| 上に `spirv-opt --split-combined-image-sampler --resolve-binding-conflicts` を挟む | 26 / 48 |
| さらに、block に入っていない uniform を 1 つの block にまとめる (script で) | **42 / 48** (10,153 行のうち 7,748 行) |

42 個には GTAO (707 行)、球の impostor (`gl_FragDepth`)、SMAA の 3 pass、pick 用 (整数の出力)、
`mapmesh2` (`gl_VertexID`)、座標の texture を `texelFetch` で読む頂点 shader が入っている。

### 変換の前に script で入れた直し

1. `#version 450` を付ける (source は version の行を持たない)。
2. uniform block に `layout(set = 0, binding = N)` を付ける。**番号は block の名前で決める**
   (`MatricesBlock` = 0、`FogBlock` = 1、`DrawParamsBlock` = 2)。出現順で振ると、頂点と fragment で番号がずれる。
3. sampler に `layout(set = 1, binding = N)` を付ける。
4. `gl_DepthRange.near` / `.far` / `.diff` を 0 / 1 / 1 に置き換える。
5. `gl_VertexID` -> `gl_VertexIndex`、`gl_InstanceID` -> `gl_InstanceIndex`。
6. (頂点) `main` の最後に `gl_Position.z = (gl_Position.z + gl_Position.w) * 0.5;` を足す。
7. naga は `--keep-coordinate-space` で呼ぶ。既定では入力を Vulkan の座標とみなして **Y を反転する**
   (最初はこれで絵が上下逆になった)。

### 通らなかった 6 個

すべて cylinder の program (`cylinder_vertex` / `cylinder_frag` と、その pick・idx 版)。頂点から fragment へ
**行列を渡している**。WGSL は stage の間で行列を渡せないので、source を「vec3 を 3 本」に直す必要がある
(GLSL としても有効な書き方なので、desktop GL と WebGL2 にも同じ source が使える)。

### 変換した shader で描いた結果

`gpu_trig` (`trig_vert.glsl` 202 行 + `trig_frag.glsl` 418 行) を変換し、試作の peer で手書きの WGSL と
差し替えた (`CUEMOL_GFX=webgpu-gen`)。変換後は 178 + 483 行。

- WebGL2 との差は 0.57% (channel の差 8 超)、1.07% (差 2 超)。手書き版と同じ水準で、
  toon や metal を省いていない分、こちらが元の shader に忠実。
- fragment は MRT の 3 つの出力を持ったまま、target が 1 つの canvas に描けた (余った出力は無視される)。

### 本実装に向けて分かったこと

- **§0 の D は「GLSL 1 本から build 時に変換する」で進められる。** 手書きの二重管理は要らない。
- **R3 (uniform を block に) は変換の前提でもある。** block の外の uniform は Vulkan 向けの GLSL では
  許されず、16 個がそれで止まる。R3 を済ませれば、その 16 個は追加の作業なしで通る (script でまとめて確かめた)。
- sampler は変換の途中で「texture と sampler の 2 つ」に分かれ、binding の番号が 1 つずつずれる
  (`u_accTex` -> `u_accTex_image` = 0、`u_accTex_sampler` = 1)。R3 の「slot の表」は、この 2 つ組を前提に番号を振る。
- stage の間の変数 (varying) の location は、今回は頂点と fragment で宣言の順が同じだったので偶然合った。
  本実装では頂点と fragment を **1 つの program として link してから** 変換するか、location を明示する。
- 変換後の WGSL は読みやすくはない (機械的な名前になる) が、読むのは元の GLSL でよい。
- 変換の道具は build の依存に増える (`glslang`、`spirv-tools`、`naga`)。CI の 3 OS で揃うかは未確認。
  変換結果を repository に置く (build では変換しない) 手もある。
- 未確認: 変換した impostor・GTAO・SMAA が**正しく描くか** (変換が通ることと validation までを確かめた)。


## 2 の続き: impostor、線、座標の texture、全画面の pass

変換した shader (3 の経路) を program 単位で作る script (`e2e/spike/genWgsl.py`) を足し、peer を
「変換した WGSL だけで描く」形に書き直した。手書きの WGSL は捨てた。

| scene | 通る経路 | WebGL2 との差 (channel の差 8 超) |
|---|---|---|
| cartoon | 三角形 | 1.3% (中心の十字の色を含む) |
| cartoon + cpk + simple | 球の impostor (`gl_FragDepth`)、線 (instance)、**座標の texture** | 0.86% |
| cartoon + cpk、FXAA | scene を target に描く -> 合成の pass -> FXAA の pass -> canvas | 2.5% |

![球の impostor と線](261227-webgpu-spike-impostor.png)
![target と全画面の pass 2 つを通した絵](261227-webgpu-spike-fxaa.png)

球と cartoon の前後関係は合っている (fragment の depth が三角形の depth と同じ尺度になっている)。
残る差は、輪郭の 1 画素、中心の十字 (色の反転の blend を実装していない)、FXAA の縁。

### 分かったこと (続き)

11. **impostor の depth の式は、`gl_DepthRange` を 0 / 1 に置き換えるだけで合った。** C++ の射影行列を GL の
    規約のままにしておけば、式 `((far - near) * ndc + near + far) / 2` は 0..1 の depth を返す。review が
    心配した「0.5..1 にずれる」は、**射影行列のほうを 0..1 に変えた場合**に起きる。つまり R8 は
    「行列は GL の規約のまま、頂点 shader の出口で z を直す」を採れば、impostor の式を書き換えずに済む。
12. **off-screen の UV の上下は、偶数回の pass では打ち消し合って見えない。** `postproc_vert` の
    `v_uv = aVertex * 0.5 + 0.5` をそのまま使うと、全画面の pass 1 回ごとに絵が上下逆になる。合成と FXAA の
    2 回では元に戻るので、直しても直さなくても同じ絵になった (差の画素数まで同じ)。奇数回の構成
    (SMAA の 3 pass、jitter の積算など) では逆さになるはずで、review の指摘どおり R8 で `v_uv.y` を
    反転する (試作では変換のときに 1 行足した)。`gl_FragCoord` を使う shader (probe の bake) は未確認。
13. **WGSL は「分岐の中での texture の読み方」に制限がある。** 変換は通っても、Chromium の compiler が
    `textureSample` を分岐の中で使う shader を断った (FXAA と合成)。GLSL の `texture()` を `textureLod(..., 0.0)` に、
    `textureOffset()` を `textureLodOffset(..., 0.0, ...)` に変えれば通る。どちらも GLSL として有効なので、
    source を直せば 3 つの backend で同じものが使える。**naga の検査は通るのに実行時に断られる**ので、
    変換結果は Chromium の compiler でも確かめる必要がある。
14. **texture の unit という考え方は、削除と相性が悪い。** unit に「前の frame で結んだ target」が残り、
    その target が作り直されたあとも bind group に入って、**frame 全体が無効**になった (絵が真っ黒で、
    error は最初の 1 回しか出ない)。GL では使われない unit に何が残っていても害が無い。R3 の「slot の表」は、
    program が読む texture を描画のたびに全部渡す形にして、unit に残る状態を無くす。
15. **sampler の既定値。** GL では、設定していない sampler は unit 0 を読む。合わせないと何も映らない。
16. **座標の texture (RGB32F) は RGBA に広げて受けた。** 上げるたびに CPU で 3 -> 4 成分に詰め直す。
    1024 texel で 0.022 ms なので、24 万原子なら 1 回 5 ms 前後の見込み (測ってはいない)。trajectory の再生では
    毎 frame かかるので、R8 では C++ の側で最初から 4 成分で持つか、storage buffer にする。
17. **座標の texture を使わない経路は、実際には動かない。** `createFloatDataTexture` が false を返すと、
    `CPK2Renderer` は球を描かなかった (「texture 無しの fallback」は WebGL2 でも desktop GL でも通らない経路)。
    別の不具合として記録しておく。
18. **頂点 stage と fragment stage の texture は bind group を分けた** (頂点 = group 2、fragment = group 1)。
    stage ごとに番号を振ると衝突するため。32 bit float の texture は「補間しない」種類で宣言する必要があった
    (review 6-1 の「読み方の種類」の実例)。
19. depth の texture を pass で読むこと (AO の合成)、depth の copy、pick 用の整数の target、蓋の stencil、
    色の反転の blend は実装していない。AO、SMAA、jitter、veil の pass も通していない。

## 4. uniform の ring の費用

同じ scene (小さい renderer 約 47 個: cpk 23、simple 23、cartoon 1。FXAA、AO なし) を両方の backend で
回して、`FrameRenderPipeline` の報告する 1 frame の CPU の時間を比べた (`gfx_shots_tritium --timing-plain`、2 回ずつ)。

| backend | 1 frame の CPU (ms) | 内訳 |
|---|---|---|
| WebGL2 | 0.47、0.54 | scene 0.43-0.49 |
| WebGPU (試作) | 0.82、0.76 | scene 0.66-0.71 |

- 1 frame に約 50 回の描画、**uniform の領域は約 146 個** (描画 1 回につき 3 個: 行列、fog と light、描画の parameter)、
  pass は 3 つ、pipeline は全部で 7 個。
- 試作のほうが 1 frame あたり 0.3 ms ほど多い。描画 1 回につき約 6 マイクロ秒。試作は bind group を描画のたびに
  作り直し、debug 用の記録も挟んでいるので、上限の目安と見てよい。**ring そのものは問題にならない。**
- 減らす余地: 値が変わっていない block を送り直さない (C++ の R6)、bind group を使い回す。
- frame の間隔は両方とも display の更新 (16.7 ms) に張り付いていて、GPU の側の差は見えなかった。

## 5. pick の読み戻しを非同期にしたときの遅れ

view を回している間 (`--timing-plain` の scene)、6 frame ごとに target の 1 画素を buffer に写して
`mapAsync` し、返るまでの時間を測った (100 回)。

| | 時間 |
|---|---|
| 中央値 | 2.0 ms |
| 90% | 2.5 - 3.4 ms |
| 最大 | 78 ms (起動直後の 1 回) |

**次の frame が始まる前に返ってくる。** hover の表示が 1 frame 遅れることも無い水準で、R7 の
「頼む -> 受け取る」に分ける設計で問題ない。pick 用の整数の target そのものは試作していない
(読み戻しの経路の時間だけを測った)。

## 6. compute shader で isosurface を作る

`tritium/react-gui/e2e/spike/computeMcProbe.mjs`: アプリの Electron の worker の中で、合成した map
(N^3 の格子にガウス関数の山を 4 つ) の isosurface を compute shader の marching cubes で作る。表は library の
もの (`src/gfx/MarchingCubesTables.hpp`) をそのまま使った。同じ計算を JS でも行い、三角形の数を照合した。

| 格子 | cell | 三角形 | GPU (中央値) | GPU (1 回目) | 頂点の読み戻し | 参考: JS で数えるだけ |
|---|---|---|---|---|---|---|
| 64^3 | 25 万 | - | 1 ms 未満 | - | 0.3 MB / 0.5 ms | - |
| 128^3 | 205 万 | 22,728 | 0.9 ms | 2.9 ms | 1.0 MB / 0.9 ms | 55 ms |
| 192^3 | 697 万 | 51,112 | 2.2 ms | 4.2 ms | 2.3 MB / 0.9 ms | 435 ms |
| 256^3 | 1,658 万 | 91,048 | 2.5 ms | 6.4 ms | 4.2 MB / 1.0 ms | 370 ms |
| 320^3 | 3,246 万 | 142,224 | 4.4 ms | 30 ms | 6.5 MB / 1.6 ms | 753 ms |

- **三角形の数は全部の格子で CPU と一致した。**
- やり方: cell ごとに 1 回の呼び出しで、8 隅を読み、表から三角形の数を引き、**atomic な counter で出力の場所を
  確保**して頂点を書く (詰め直しの pass は要らない)。出力は頂点 buffer としてそのまま描画に使える形 (`vec4f`)。
- **CPU への読み戻しは安い** (6.5 MB で 1.6 ms)。file 出力・dust の除去・hit test のために mesh を CPU に
  持ってくる方式は、費用の面では成り立つ。ただし読み戻しは非同期なので、それらの処理も
  「頼む -> 受け取る」の形になる。
- 比較の JS は単一 thread で数えるだけなので、C++ (oneTBB で並列) との比ではない。GPU の時間は
  「submit してから counter の読み戻しが返るまで」で、cell の数に比べて山が少ない (三角形が少ない) 入力である。
  密な map、法線、頂点の共有 (welding)、cell より大きい出力の上限の扱いは未確認。
- `gpu_mapmesh` (頂点 shader で marching squares、空の instance も全部描く) の置き換えとして十分に見込みがある。

## まとめ: 計画への反映

| 項目 | 結論 |
|---|---|
| WebGPU は使えるか | macOS arm64 では使える。他の 3 環境は未確認 |
| C++ の描画の流れに載るか | **載る。** renderer と `GpuPrim` を変えずに、`GfxPeer` の 2 つ目の実装で描けた |
| §0 D: shader | **GLSL 1 本から build 時に変換する。** 48 個中 42 個が通り、残りは source の小さな直しで済む |
| §0 E: compute | **使える。** 入口を用意する価値がある。最初の対象は map の isosurface |
| uniform の ring | 問題にならない (描画 1 回あたり数マイクロ秒) |
| 非同期の pick | 問題にならない (約 2 ms) |

段ごとの変更:

- **R3**: 「slot の表」は、program が読む texture を描画のたびに全部渡す形にする (unit に状態を残さない、14)。
  texture と sampler の 2 つ組、stage ごとの group、読み方の種類 (18) を表に持つ。変換のための source の直しも
  ここに入れる: block の外の uniform を無くす (R3 の本題)、分岐の中の `texture()` を `textureLod()` に (13)、
  cylinder の行列の varying を vec3 に、varying に location を明示する。
- **R4**: 変更なし。pipeline の key は「program + 頂点の layout + 形 + blend + depth + cull + target の format」。
- **R5**: frame の始めと終わりを interface に入れる (1)。pass の途中の clear は pass を切る (4)。
- **R6**: 変更なし (block は分けない。重複の削減は任意)。
- **R7**: 変更なし。初期化の待ち合わせは「呼び出しを同じ promise の後ろに並べる」で足りた (8)。
- **R8**: 射影行列は GL の規約のままにし、頂点 shader の出口で z を直す (5、11)。全画面の pass の UV は反転する (12)。
  座標の texture は 4 成分で持つ (16)。
- 新しく要るもの: `@webgpu/types`、変換の道具 (`glslang`・`spirv-tools`・`naga`) を build に入れるか変換結果を
  repository に置くかの判断、変換結果を Chromium の compiler でも確かめる手順 (13)。
- 別の不具合: 座標の texture が作れないときの `CPK2Renderer` の fallback が描かない (17)。
