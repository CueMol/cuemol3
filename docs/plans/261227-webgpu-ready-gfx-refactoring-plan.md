# 描画 backend を WebGPU に載せ替えられる形にする refactoring (計画)

作成: 2026-12-27 / 状態: **未着手 (計画)**。§0 の前提は確定済み。
[review](../reviews/261227-webgpu-ready-gfx-refactoring-plan-review.md) の 6 点を反映済み
(Linux の `gpu_mapmesh` の登録だけは対象から外した。§7)。
段ごとの検査 (画像の比較、frame の手順の記録、速度) は [gfx-picture-check.md](../architecture/gfx-picture-check.md)、
bridge の今の約束は [gfx-peer-bridge.md](../architecture/gfx-peer-bridge.md) にある。この plan が持つのは R2 以降。
**R2 以降の中身は、WebGPU の試作の結果 ([記録](../reviews/261227-webgpu-spike-notes.md)) で確定した。**
backend の分け方は「`DisplayContext` の subclass」のままとし、別の class (`GpuDevice`) は作らない (§2)。

tritium の 3D 表示を WebGL2 から WebGPU に移し、compute shader などを使えるようにする。その実装の
**前に**行う refactoring の計画である。対象は libcuemol2 の描画の抽象 (`src/gfx`、`src/qsys`)、
addon の bridge (`tritium/core/cxx_src` の `Ec*` / `Elec*`)、worker の WebGL2 層
(`tritium/react-gui/src/renderer/worker/server/gfx*`)、shader。

**この plan は WebGPU backend を作らない。** WebGL2 の表示を変えずに、interface を
「WebGPU でも実装できる形」に直すところまでを扱う。WebGPU backend の実装と compute の利用は、
この plan が済んでから別の plan にする (§8)。

## 0. 前提 (2026-12-27 に確定)

| | 前提 | 理由 | 採らなかった選択肢 |
|---|---|---|---|
| A | WebGPU は **Electron (Chromium) のもの**を worker の中で使う。C++ から JS の peer を呼ぶ今の形を保つ | 画面に出す canvas が Chromium のものである。同期の N-API 呼び出しのまま載せられる (WebGPU の描画の命令は同期で、非同期なのは初期化と読み戻しだけ) | Dawn / wgpu を addon に link して C++ から直接呼ぶ。canvas への表示に copy が要り、build も重くなる |
| B | **WebGL2 backend は残す** (WebGPU が使えない環境の fallback) | Chromium の WebGPU は OS と GPU で使えない場合がある。アプリの Electron 42 は Chromium 148 で、macOS と Windows は既定で有効。Linux は Chrome 144 から Intel (第 12 世代以降)、147-148 から NVIDIA (2024-05 以降の driver、Wayland) に広がった段階で、X11・AMD・古い driver・GPU の無い環境では使えない可能性がある。試作で確かめたのは macOS arm64 だけ (動く)。macOS x64・Windows・Linux は未確認 | WebGPU だけにする。使えない環境で 3D が出なくなる |
| C | UXP の **desktop OpenGL backend (`src/sysdep`) は動く状態を保つ** | `src/gfx` を共有していて、CI が macOS / Windows で build している | build が通るだけにして動作は保証しない (作業は減る) |
| D | shader は **GLSL 1 本を保ち、WGSL は build 時に変換して作る** | 試作で、前処理済みの 48 個のうち 42 個が source を手で書き直さずに変換できた (glslang -> SPIR-V -> `spirv-opt` で sampler を分ける -> naga)。変換した program で実際に描けて、絵も合った。残る 6 個 (cylinder) は source の小さな直しで済む | WGSL を別に手で書く (二重管理になる) |
| E | compute は **入口だけ**を interface に用意し、処理 (isosurface など) の移植はしない | 試作で、compute shader の marching cubes が 320^3 の格子を 4.4 ms で処理し、三角形の数も CPU と一致した。使えることは分かったが、処理の移植は backend の実装のあと | この plan で 1 つ移植する |

## 1. 現状 (2026-12-27、commit `cb0ed6a84` で調査)

### 1.1 描画の経路

```
Renderer::display(DisplayContext*)
  -> GpuPrim (Sphere / Cylinder / Line / Trig / Pix / PostProc / MapMesh)
       -> ShaderObject (enable、setupMat、setupFog、updateDrawParamsUBO)
       -> DisplayContext::drawElem -> VBORep (bind / update / setAttrib / draw / unbind)
            -> [tritium] Ec* が JS の peer (GfxManager) を名前で呼ぶ -> WebGL2
            -> [UXP]     Oc* が OpenGL を呼ぶ
```

- `src/gfx` と `src/qsys` に GL の型や呼び出しは無い。画面への描画はすべて `GpuPrim` を通る
  (即時モードの呼び出しは `DisplayList` に記録され、初回の描画で `LineGpuPrim` / `TrigGpuPrim` になる)。
- 登録されている renderer は 22 個: `GpuPrim` を直接使うもの 13、display list 経由 7、その他 2
  (label、対称の複製)。
- frame と pass の組み立て (AO、AA、jitter、group alpha、pick、hover、切り口の蓋) は**すべて C++** にある
  (`src/qsys/FrameRenderPipeline.cpp` 794 行、`src/gfx/PostProcGpuPrim.cpp` 747 行、`GUIView.cpp`)。
  TS は GL を実行するだけである。
- bridge は「GL の形をした 42 個の method を、C++ が 1 回ずつ同期で呼ぶ」作りである
  (一覧は `gfxManagerContract.test.ts` が pin している)。command buffer は無い。頂点 data は
  V8 の ArrayBuffer に C++ が直接書く (`allocBuffer`)。
- TS 側の WebGL2 層は約 2,070 行 (`gfx_manager.ts` と `gfx/` の Store 4 つ、`glState.ts`)。

### 1.2 `DisplayContext` は 2 つの役割を持っている

virtual method は 116 個 (うち pure 16)。中身は 2 種類である。

- **形を受け取る口** (即時モード、`drawMesh`、sphere / cylinder、display list、hit name)。
  file 出力 (POV-Ray、LuxRender、umbreon、STL、MQO)、CPU の hit test、`DisplayList` が実装する。
- **GPU への口** (shader、buffer、texture、render target、blend / depth / cull、`drawElem`、`allocBuffer`)。
  約 25 個で、実装するのは `ElecDisplayContext` と `OcDisplayContext` だけ。`GpuPrim` はこの口を呼んで描く。

**backend の違いは、今も `DisplayContext` の subclass で表している** (`OcDisplayContext` = OpenGL core profile、
`ElecDisplayContext` = Electron の WebGL2)。GPU への口には `DisplayContext` の側に既定の実装 (何もしない、
`nullptr` を返す) があるので、file 出力や hit test の context は、この口を足しても変えても影響を受けない。

### 1.3 WebGPU と合わないところ

GL の呼び出しは無いが、**GL の考え方**が interface に残っている。WebGPU に載せるときに詰まるのは次の 9 点。

| # | 今の形 | WebGPU での問題 | 場所 |
|---|---|---|---|
| M1 | blend / depth / cull / front face / stencil を、描画の前に別々の呼び出しで切り替える | 状態は pipeline を作る時点で決まる。後から変えられない | peer の `set*` 11 個、`glState.ts`、`TrigGpuPrim` の edge、`ClipCapPrim` |
| M2 | uniform を名前で 1 つずつ設定する。sampler の texture unit も名前で設定する | uniform は buffer、texture は bind group で渡す。名前での設定は無い | `PostProcGpuPrim.cpp` (111 行)、`MapMeshGpuPrim.cpp` (29 行、`"ivdel[0]"` など)、`*IdxGpuPrim` |
| M3 | 共有の uniform buffer (行列、fog と light、描画の parameter) を、描画のたびに上書きする。**3 つとも 1 つの pass の途中で変わる**: light と material は renderer ごと (`Scene.cpp:694-696, 945-947`)、射影行列は蓋の数え上げ (`ClipCapPrim.cpp:67-77, 242`)・`CenterMarkDrawObj.cpp:84-90`・UI の重ね描き (`GUIView.cpp:493-497`) で差し替わる | 1 つの pass の中では、buffer への書き込みが描画の間に挟まらない。値ごとの領域 (ring と offset) が要る | `ShaderObject::setupMat` / `setupFog`、`ShaderStore.ts:228-263` |
| M4 | render target は bind / unbind だけ。clear は途中で別に呼ぶ。depth は blit で写す | pass の始めに「何に描くか、clear するか、残すか」を決める。blit は無い | `RenderTarget.hpp`、`FboStore.ts`、`FrameRenderPipeline.cpp`、蓋の stencil の clear |
| M5 | GPU から同期で読み戻す | 読み戻しは非同期だけ。しかも **C++ が call stack に乗っている間は worker の event loop が回らない**ので、C++ の関数の中で待つことはできない | pick (`GUIView::hitTestGpu` -> `readColorUInt`)、画像の書き出し (`ImgSceneExporter::write()` が全体を描いたあと 1 行ずつ `readPixels` を呼ぶ。`exportImage.ts:148-162` から同期の N-API で呼ばれる) |
| M6 | 作成の成否を同期の bool で返す。初期化も同期 | shader と pipeline の error、adapter / device の取得は非同期 | `createShader` / `createFramebuffer` の戻り値、`m_jitterSupported` などの fallback、`bindCanvas` |
| M7 | shader は GLSL だけ。file の path を `GpuPrim::init()` が直接持つ | WGSL が要る。`gl_FragDepth`・`gl_DepthRange`・`gl_VertexID`・`texelFetch` に移植の注意がある | 72 file / 5,299 行、約 36 program |
| M8 | 座標の texture が RGB32F | WebGPU に RGB32F の texture は無い | `CoordTexSupport`、`TextureStore.ts` |
| M9 | clip 空間の depth の範囲 (-1..1) と framebuffer の上下 (左下が原点) が GL の前提 | depth は 0..1、上下が逆 | 射影行列と読み戻しの行の順のほか、式に直書きしている箇所がある (R8 に一覧) |

### 1.4 bridge に残っている傷

bridge の今の約束は [gfx-peer-bridge.md](../architecture/gfx-peer-bridge.md) にある。残っているのは次の 4 点で、
どれも R2 以降で直す。

- **shader の寿命の単位が C++ と TS で違う。** C++ の `ShaderObjMgr` は `name@sceneID` ごとに作って scene が
  消えるときに消す (`ShaderObjMgr.cpp:41-79`)。TS の `ShaderStore` は canvas に 1 つで、`name` だけで
  program を全 scene・全 view が共有する。だから C++ の destructor から単純に消すと、tab を 1 つ閉じたときに
  残りの tab の shader まで消える。今は消していない。
- `EcShaderObject` が `ElecView*` を生で持つ (作った view が先に閉じると宙に浮く可能性)。view の UID 経由に
  変えるだけでは、作った view が閉じたあと peer を引けない。
- context を失ったときの処理が無い (WebGPU では device の喪失として必ず扱う)。
- resource の id は C++ の pointer から作った文字列 (`buf_%p`)。

### 1.5 守り

絵と frame の手順と速度を比べる検査がある ([gfx-picture-check.md](../architecture/gfx-picture-check.md))。
以後の段は、これで前後を比べる。

## 2. 方針

1. **守りを使う。** 画像の比較、frame の手順の記録、速度の 3 つで、段ごとに前後を比べる。
2. **1 段ごとに WebGL2 と desktop GL の絵を変えない。** 各段は単独で merge でき、そこで止めても害が無い。
3. **libcuemol2 の GPU への口を、WebGPU の考え方に合う形に変える。** 状態を先に切り替える呼び出しをやめ、
   描画 1 回に必要なもの (pipeline の状態、uniform、texture) を描画と一緒に渡す。GL の backend は差分だけを
   適用すればよく、WebGPU の backend はそのまま pipeline と bind group にできる。
4. **backend は `DisplayContext` の subclass として作る。GL の形の呼び出しを WebGPU に読み替える層は作らない。**
   WebGPU backend (この plan のあと) は、addon に新しい subclass を作り、JS 側には WebGPU の形の peer
   (pipeline を作る、pass を始める、描く) を用意する。GL の形の `GfxPeer` は WebGL2 だけが使う。
   試作は `ElecDisplayContext` をそのまま使い JS 側だけを差し替えた「読み替えの層」で、動くことを確かめる
   ための近道だった。読み替えの費用は描画 1 回につき約 6 マイクロ秒で、内訳は下の 3 つ。どれも API が
   GL の形だから生じるもので、対応する段で API を変えれば無くなる。

   | 読み替えで毎回やっていること | 原因 | 無くす段 |
   |---|---|---|
   | 状態 (blend、depth、cull) を key にして pipeline を探す | 状態が別々の呼び出しで届く | R4 |
   | program が読む texture の bind group を作り直す | texture が unit に結ばれている | R3 |
   | uniform の領域を描画ごとに 3 つ取る | 同じ値でも毎回送り直している | R6 |
5. **GPU への口を別の class (`GpuDevice`) に分けることはしない。** 分けなくても他の context には波及せず
   (§1.2)、全部の `GpuPrim` と desktop GL の実装に手が入る費用に見合わない。
6. **形を受け取る口は変えない。** file 出力と CPU の hit test と renderer の `render()` には触らない。
7. **API の向かう先は試作で確かめた** ([記録](../reviews/261227-webgpu-spike-notes.md))。`GfxPeer` の 2 つ目の実装 (WebGPU) で、
   renderer と `GpuPrim` を変えずに cartoon・球の impostor・線・全画面の pass が描けた。以下の段は、そこで
   分かった要求に合わせてある。
8. bridge の呼び出しを command buffer にはしない (§7)。

## 3. 段階

PR は 1 段 = 1 本。積まずに、merge してから次に進む。

| 段 | 内容 | 主に触る場所 | 絵 |
|---|---|---|---|
| R2 | addon の中で resource の持ち主を canvas 単位にまとめる | `Ec*`、`Elec*`、`ShaderStore.ts` | 不変 |
| R3 | uniform を block に、texture を slot に。program を記述で持つ。変換できる source にする | `GpuPrim`、GLSL、`ShaderStore.ts` | 不変 |
| R4 | 描画の状態を値にする | `GpuPrim`、peer、`glState.ts` | 不変 |
| R5 | frame と pass を明示する | `FrameRenderPipeline`、`GUIView` の後半、`RenderTarget`、`FboStore.ts` | 不変 |
| R6 | uniform の block を「値が変わったときだけ、新しい領域として」送る | `ShaderObject`、`ShaderStore.ts` | 不変 |
| R7 | 読み戻しと初期化を「頼む」と「受け取る」に分ける | pick、画像の書き出し、`ViewHost` | 不変 |
| R8 | 座標の規約と texture の形式を backend から聞く | 射影行列、shader、`CoordTexSupport` | 不変 |

### R2: addon の中で resource の持ち主を canvas 単位にまとめる

addon (tritium 専用) の中だけの変更で、libcuemol2 と desktop GL には触らない。

- tritium では GPU の実体 (`GfxManager`) が canvas に 1 つで、全 view・全 scene が共有している。addon の側にも
  それに対応する持ち主を 1 つ置き (peer ごと)、buffer・texture・render target・shader はそこに属させる。
  `Ec*` の destructor は、view を探さずにそこへ返す。
- **shader を消せるようにする。** C++ の `ShaderObjMgr` は shader object を scene ごとに持ち、JS 側は名前だけで
  共有しているので (§1.4)、持ち主の側で program ごとに参照を数え、最後の shader object が消えたときに
  JS 側の program を消す。`EcShaderObject` が持つ生の `ElecView*` はこれで要らなくなる。
- resource の id を文字列 (`buf_%p`) から整数に変えることは、**しない** (無くても困らず、peer の全 method の
  引数が変わる)。

**header の制約 (R3 以降のすべての段で守る)**: Windows の UXP は `GUIView.hpp` / `OcDisplayContext.hpp` /
`DisplayContext.hpp` を C++17 なしで include する。これらの header と、そこから include される header に
C++17 の構文を入れない。新しい型は前方宣言にとどめる。

### R3: uniform を block に、texture を slot に

- `PostProcGpuPrim` (16 program) と `MapMeshGpuPrim` の名前での uniform の設定を、program ごとの
  uniform block (std140 の構造体) に変える。`SphereGpuPrim` などが既に使っている `DrawParams` と同じ形。
- sampler の unit を名前で設定するのをやめ、program が「slot 番号と中身」の表を持つ。
  slot には**読み方の種類**を最初から書く: 補間できる float (RGBA8、RGBA16F)、補間しない float
  (32F の data texture を `texelFetch` で読む。sampler 無し)、depth、符号なし整数 (pick の RGBA32UI。
  sampler 無し)。WebGPU の bind group の layout はこの区別が無いと作れない。
- program を**記述**で持つ: 論理名、source、頂点の属性の layout、block、texture の slot、
  variant (`PICK_MODE` など)。`GpuPrim::init()` が `.glsl` の path を直接持つのをやめる。
  この記述が、WebGPU で pipeline と bind group の layout を作る元になる。
- peer から `setUniformI` / `setUniformF` / `setMatrix` が消える。
- **texture は unit に結ばず、描画のたびに「この program が読む texture の全部」を渡す。** 試作では、
  unit に残っていた「作り直す前の target」が bind group に入り、frame 全体が無効になった (絵が黒くなり、
  error は 1 回しか出ない)。GL では使わない unit に何が残っていても害が無いので、今の code では表に出ない。
- slot の表が持つもの (試作で要ったもの): texture と sampler の 2 つ組 (変換すると 1 つの sampler が
  2 つの binding になる)、どの stage が読むか (頂点 stage と fragment stage で group を分ける)、読み方の種類。
- **WGSL に変換できる source にする** (どれも GLSL として有効で、3 つの backend が同じ source を使える):
  - block の外の uniform を無くす (この段の本題。残っていると 16 個の shader が変換で止まる)。
  - 分岐の中の `texture()` を `textureLod(..., 0.0)` に、`textureOffset()` を `textureLodOffset()` に
    (全画面の pass。WGSL は分岐の中での暗黙の微分を許さない)。
  - cylinder の program が stage の間で渡している行列を、vec3 を 3 本に。
  - stage の間の変数に location を明示する。
- 変換そのもの (script と build への組み込み) はこの段では入れない。**変換が通ることを確かめる検査だけ**を
  足す (試作の `glslToWgsl.py` を元に、全 shader が変換できることを見る。道具が無い環境では skip)。

### R4: 描画の状態を値にする

- `DrawState` (blend の種類、depth の test と write、cull、front face、stencil の動作) を値として作り、
  描画の呼び出しと一緒に渡す。`set*` の呼び出しをやめる。
- blend の種類は今ある 4 つ (通常、加算、veil、色の反転) を列挙にする。蓋の stencil は今の 4 段を列挙にする。
- **stencil の clear は `DrawState` に入れず、独立した命令にする。** 今の `setClipCapPass(1 | 3)` は
  状態の設定と同時に stencil を clear している (`glState.ts`)。これを差分の適用にすると、1 回の数え上げの中で
  複数回描く経路 (`MapSurfRenderer::drawClipCap`) では描くたびに clear されて数が消え、1 度も描かずに戻る経路
  (`ClipCapPrim.cpp:127-130, 307-316`) では差分が無く clear が飛ぶ。独立した命令にしておけば、R5 で
  pass の「stencil を clear して始める」にそのまま移せる。
- WebGL2 側は直前の状態との差分だけを適用する (GL の呼び出しの回数は増やさない)。
- `DrawState` は `GpuPrim` が作って持ち回れる値にする (描画のたびに組み立て直さない)。WebGPU の backend が
  「program + 頂点の layout + `DrawState` + target の形式」に対する pipeline を 1 回作って覚え、描画のたびに
  探し直さずに済むようにするため。
- 描画の形は list と strip だけにする (`LINE_LOOP`・`TRIANGLE_FAN`・`QUADS`・`POLYGON` を GPU への口の
  引数から外す。変換は `DisplayList` が既にしている)。

### R5: frame と pass を明示する

- **frame の始めと終わりを peer に伝える。** WebGL2 は何もしなくても画面に出るが、WebGPU は記録した命令を
  submit しないと出ず、描画の呼び出しの列からは frame の終わりが分からない (「microtask で submit する」は
  この worker では canvas の texture の期限に間に合わなかった)。`GUIView` が frame の最後に呼ぶ
  `swapBuffers()` を、`ElecView` から peer の `endFrame` につなぐ (WebGL2 では何もしない)。

- `beginPass({ 色の target、depth の target、それぞれ clear するか残すか、clear の値 })` と `endPass()` を
  `DisplayContext` の GPU への口に入れ、`RenderTarget::bind` / `unbind` と途中の `clear` を置き換える。
- `FrameRenderPipeline`、pick、hover、画像の書き出し、group alpha の合成を、pass の列として書き直す。
- **`GUIView` の後半も対象**である (`drawScene` / `presentFrame`、`GUIView.cpp:513-533, 785-793`):
  画面への出力、hover の重ね描き (途中で off-screen の pass に割り込んでから画面に戻る)、UI の重ね描き。
- depth の blit は 2 種類あり、扱いが違う。
  - `compositeVeils` の `m_pAOSceneRT->blitDepthTo(m_pVeilRT)` (`FrameRenderPipeline.cpp:446`): veil の
    pass が depth を書き足す一方で、元の depth を次に残す必要がある。target の共有では表せないので、
    **depth の copy** という命令にする。
  - `blitDepthToDefault()` (`FrameRenderPipeline.cpp:404, 756`): あとで描く UI の重ね描きの depth test の
    ため。WebGPU の canvas には暗黙の depth が無いので、「画面に描く pass が使う depth の target」を
    device が持ち、そこへ copy する (または scene の depth をそのまま使う) 形にする。
- 蓋は renderer ごとに stencil を clear している。pass を分けるか、clear を描画で行うかを、
  画像の比較と速度で決める。
- **この段がいちばん危ない。** frame の手順の記録の差分を全部読み、画像の比較を全 scene で通す。

### R6: uniform の block を「値が変わったときだけ、新しい領域として」送る

- `MatricesBlock`・`FogBlock`・`DrawParamsBlock` の 3 つとも、GLSL の block の構造は**変えない**。
  「pass の間変わらないもの」と「描画ごとのもの」には分けない (light と material は renderer ごと、
  射影行列は蓋・中心の印・UI で、どれも pass の途中で変わる。§1.3 M3)。
- GPU への口の約束を変える: block の更新は「今ある buffer を上書きする」ではなく、
  **「次の描画から使う値を渡す」**。描画は、その時点の 3 つの block の値を使う。
- 実装は backend に任せる。WebGPU は、値が直前と変わったときだけ ring の buffer に新しい領域
  (256 byte の境界) を切り、描画に offset を付ける。WebGL2 と desktop GL は今と同じ上書きでよい。
- C++ 側で直すのは 2 つ。「上書きしてから描く」の順序に頼っている箇所 (描いたあとに block を戻す、など) を
  無くすこと。**同じ値を送り直さないこと**: 今は描画のたびに 3 つとも送っていて、試作では約 50 回の描画で
  146 個の領域になった。`ShaderObject` が直前に送った中身と比べ、変わった block だけを送る
  (WebGL2 でも `bufferSubData` の回数が減る)。

### R7: 読み戻しと初期化を「頼む」と「受け取る」に分ける

- **pick。** `View::hitTest` (同期で文字列を返す) の下を、「pick 用の buffer を描いて読み戻しを頼む」と
  「読み戻した画素から原子を引く」に分ける。service (`naviTool`・`measure`・`bondEdit`) は結果を待つ形にする
  (service は元から Promise を返せる)。WebGL2 では頼んだ時点で結果が揃う。
  **古い結果を捨てる基準は view ごとの依頼の世代番号**にする。worker の呼び出しは直列ではないので
  (`WorkerService.ts`)、`naviHover` が読み戻しを待つ間に `naviHoverClear` や次の `naviHover` が
  先に走ることがある。camera や scene が変わったかどうかだけで判定すると、古い highlight が戻る。
- **画像の書き出し。** 今は `write()` が全体を描いたあと、1 行ずつ `readPixels` を呼んで PNG に流している。
  - 読み戻しを**画像全体の 1 回**にする。
  - 待つ境界は C++ の中ではなく **TS (`exportImage.ts`)** に置く: (1) C++ が `OffScreenView` に描く、
    (2) TS が読み戻しを待つ、(3) C++ が受け取った画素を encode する (DPI の `pHYs` を含む) と後始末。
    exporter の API を (1) と (3) の 2 つに分ける。
  - desktop GL の `write()` は、(1)、同期の読み戻し、(3) を続けて呼ぶ形で残す。
- **初期化。** `ViewHost.bindCanvas` を待てる形 (Promise) にする。終わる前に届いた `addView` /
  `activateView` / `resized` は、終わるまで待たせる。
- **能力。** 作成の失敗で fallback を選ぶ箇所 (`m_jitterSupported` など) を、最初に聞く `ViewCap` の
  項目に変える。compute の有無もここに置く (WebGL2 と desktop GL では無い)。
- device を失ったとき: 全 `GpuPrim` を invalidate して作り直す経路を 1 つ作る。WebGL2 の context の
  喪失も同じ経路で扱う。

### R8: 座標の規約と texture の形式

試作で方針が決まった。**C++ の射影行列は GL の規約 (depth -w..w) のままにし、backend ごとの違いは
shader の出口で吸収する。**

- 頂点 shader の出口で `z = (z + w) / 2` とする (WebGPU 向けの変換で足す 1 行。GLSL の source は変えない)。
  こうすると impostor の `gl_FragDepth` の式 (`sphere_body_frag.glsl`、`cylinder_body_frag.glsl`) は
  **書き換えなくてよい**: `gl_DepthRange` を 0 / 1 に置き換えるだけで 0..1 の depth になり、三角形との
  前後関係も合った。review が心配した「0.5..1 にずれる」は、射影行列のほうを 0..1 に変えた場合に起きる。
  蓋の near 平面の計算 (`ClipCapPrim.cpp` の `countProjMat()` と `capPlanePoint()`) も、行列が GL の規約の
  ままなので変えなくてよい見込み (試作では蓋を通していない。着手時に確かめる)。
- `gl_DepthRange` を使う shader は、block の値 (または定数) で置き換える。
- **全画面の pass の UV を反転する** (`postproc_vert.glsl` の `v_uv.y`)。target の 1 行目は、GL では下、
  WebGPU では上。反転しないと pass 1 回ごとに絵が上下逆になる。**偶数回では打ち消し合って見えない**ので
  (試作の合成 + FXAA は直しても直さなくても同じ絵だった)、奇数回の構成 (SMAA の 3 pass、jitter の積算) で
  確かめる。連動する箇所: `gtao_frag.glsl:73-81` の view 空間の位置の Y と法線の Y、
  `probe_bake_frag.glsl:41-66` の `gl_FragCoord` と tile の UV、`GUIView::hitTestGpu` の `py`、読み戻しの行の順。
- viewport の原点 (GL は左下、WebGPU は左上) は peer の側で直す。C++ は変えない。
- 着手時に `gl_FragCoord`・`gl_FragDepth`・`* 0.5 + 0.5`・`-1.0` を shader と `src/gfx`・`src/qsys` で探して、
  上のほかに規約を直書きしている箇所が無いかを一覧にする。
- **座標の texture は 4 成分 (RGBA32F) で持つ。** WebGPU に 3 成分の float の texture は無く、試作では
  上げるたびに CPU で詰め直した (1024 texel で 0.022 ms。24 万原子なら 1 回 5 ms 前後の見込みで、
  trajectory の再生では毎 frame かかる)。C++ の staging buffer を最初から 4 成分にし、WebGL2 でも同じ形にする。
  WebGL2 での upload の費用が増える分は `--timing` と trajectory の再生で測る。

## 4. 検証

- 各段: `task build_libcuemol2`、`task run_gtest`、`task build_tritium`、起動の確認、
  画像の比較 (`task gfx_shots_tritium`、全 case)、frame の手順の記録、速度の比較 (`--timing`)、`task test_tritium`。
- desktop GL (前提 C): macOS で UXP を build して起動し、画像の比較と同じ scene を目で見る (段ごと)。
  Windows は CI の build だけ。
- ユーザーの目視: R2、R5、R7 のあと (interface の層、pass、pick と書き出しが変わる段)。
- develop の `Build and release` は段ごとに結果を見る (Windows の UXP の build は手元で確かめられない)。

## 5. テスト (最小)

| 段 | 足すもの |
|---|---|
| R3 | program の記述と GLSL の block の大きさが合うこと 1 件 (std140 のずれは絵が黙って壊れる) |
| R4 | `DrawState` の差分の適用 1 件 (既存の `gfxManagerDrawState.test.ts` を置き換え) |
| R7 | pick の「頼む -> 受け取る」の間に、同じ view へ後の依頼 (hover の取り消しを含む) が来たら、前の結果を捨てること 1 件 |

絵そのものは単体テストにしない。画像の比較で見る。

## 6. 危険と、止める条件

| 危険 | 対応 |
|---|---|
| 絵が黙って変わる | 段ごとに画像の比較を全 case で通す。新しい経路に触る段では、その経路の case を先に足す |
| desktop GL が壊れても気付かない | 段ごとに UXP を起動して見る。負担が大きければ前提 C を見直す (ユーザーに相談) |
| 状態を値にして GL の呼び出しが増え、遅くなる | 差分の適用にする。`--timing` の total が 5% を超えて遅くなったら原因を調べ、説明がつくまで merge しない (実行ごとのぶれは約 2.5%) |
| pass の書き直しで AO・蓋・group alpha が崩れる | R5 を frame の種類ごとの commit に分け、1 つずつ画像を比べる |
| 変換は通るのに、Chromium の compiler が実行時に断る shader がある (試作で 2 個) | 変換の検査に、Chromium の compiler でも通すことを足す (backend の実装のとき) |
| Windows や Linux で WebGPU が使えない | 前提 B のとおり WebGL2 を残す。backend の実装の最初に 3 OS で確かめる |
| Windows の UXP の build が C++17 の構文で落ちる (手元では気付けない) | R2 の header の制約を守る。段ごとに develop の `Build and release` の結果を見る |
| 段が大きくなりすぎる | 各段の目安は diff 2,000 行。超えそうなら分ける |

## 7. 採らない案

| 案 | 採らない理由 |
|---|---|
| bridge を command buffer にする | 境界の費用は frame の主因ではない (`renderer-update-cost.md`)。WebGPU の呼び出しも同期でよい。debug が難しくなる |
| pass の組み立てを TS に移す | C++ にあるものを動かす益が無く、desktop GL と二重になる |
| Dawn / wgpu を addon に link する | 前提 A のとおり |
| WebGL2 を捨てて WebGPU だけにする | 前提 B のとおり |
| 即時モードの口 (`startLines` など) を消す | file 出力と CPU の hit test が使っている。GPU には `DisplayList` 経由でしか届かない |
| この plan で compute の処理を移植する | interface が固まる前に書くと書き直しになる |
| WebGPU backend を先に作り、合わないところをその場で直す | WebGL2 と desktop GL を同時に動かし続けられない。絵の差の原因が backend か interface か分からなくなる |
| Linux で `gpu_mapmesh` を登録する (review 前の案にあった) | `CMakeLists.txt` だけでなく `xtal.moddef` と `xtal.cpp` の `USE_OPENGL` も動かす必要があり、Linux の wrapper の構成が変わる。WebGPU への備えとは関係が無く、`gpu_mapmesh` 自体が compute で置き換える候補 (§8) |
| GPU への口を `DisplayContext` から別の class (`GpuDevice`) に分ける | §2 の 5。backend の違いは subclass で表せていて、分けても他の context への波及は元から無い |
| GL の形の peer のまま、JS 側で WebGPU に読み替える (試作の構成) | 描画のたびに pipeline を探し、bind group を作り直す層になる。API を変えれば要らない費用を払い続ける |
| three.js などの engine に載せ替える | impostor、座標の texture、蓋、pick などが独自で、engine の抽象と合わない |

## 8. この plan のあと (別の plan)

1. WebGPU backend の実装: addon に `DisplayContext` の新しい subclass を作り、TS 側に WebGPU の形の peer を
   用意する (GL の形の `GfxPeer` は使わない。§2 の 4)。試作の peer は読み替えの層なので、そのままは使わない
   (変換した WGSL、pass の扱い、ring、座標の texture の受け方は参考になる)。設定で切り替え、既定は WebGL2 のまま。
2. compute の利用。候補と順 (調査時点の見立て):
   - map の isosurface (marching cubes) と Gaussian filter。level や B-factor の drag のたびに 0.4 から 0.6 秒
     かかっている。`gpu_mapmesh` (頂点 shader で marching squares) は compute の詰め直しで置き換えられる。
   - tube / ribbon の mesh。trajectory の再生で毎 frame 作り直している。
   - AO (XeGTAO の compute 版)。
   - 分子表面 (距離場と marching cubes)。
   どれも、file 出力・dust の除去・hit test が CPU の mesh を読むので、CPU の経路は残す。
3. 関連する既存の plan: `261226-map-gaussian-filter-plan.md` (GPU の FFT は backend の判断待ち)、
   `261017-tube-gpu-mesh-plan.md`、`261017-tube-color-texture-plan.md`、`261211-headless-cli-plan.md`
   (engine は GPU なしで動くこと。この plan はそれを変えない)。

## 9. 未確認のこと

- WebGPU が macOS x64・Windows・Linux の Electron 42 で動くか (試作は macOS arm64 だけ)。
- 試作で通していない経路: AO (depth の texture を pass で読む)、SMAA、jitter、veil、pick 用の整数の target、
  depth の copy、蓋の stencil、色の反転の blend、cylinder。
- 変換の道具 (`glslang`・`spirv-tools`・`naga`) が CI の 3 OS で揃うか。揃わなければ変換結果を repository に置く。
- `renderer-update-cost.md` が触れている以前の WebGPU の試作の code の所在 (repository には見つからなかった)。
- WebP の書き出しの経路。

試作で見つかった、この plan の外の不具合: 座標の texture が作れないとき、`CPK2Renderer` の
「texture 無しの fallback」が球を描かない (WebGL2 でも desktop GL でも通らない経路)。
