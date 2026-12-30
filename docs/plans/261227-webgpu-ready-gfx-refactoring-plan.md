# 描画 backend を WebGPU に載せ替えられる形にする refactoring (残り)

作成: 2026-12-27。§0 の前提は確定済み。
[review](../reviews/261227-webgpu-ready-gfx-refactoring-plan-review.md) と WebGPU の試作の結果
([記録](../reviews/261227-webgpu-spike-notes.md)) を反映してある。

tritium の 3D 表示を WebGL2 から WebGPU に移し、compute shader などを使えるようにするために、libcuemol2 の
描画の抽象 (`src/gfx`、`src/qsys`)、addon の bridge (`tritium/core/cxx_src`)、worker の WebGL2 層、shader を
「WebGPU でも実装できる形」に直す。WebGL2 と desktop OpenGL の絵は変えない。**WebGPU backend 自体は、
この plan では作らない** (§3)。

interface の仕様は architecture にある。この file が持つのは、まだ手を付けていないことだけである。

| 仕様 | 場所 |
|---|---|
| 絵と frame の手順と速度の検査 | [gfx-picture-check.md](../architecture/gfx-picture-check.md) |
| bridge、uniform の block、初期化と能力、device の喪失 | [gfx-peer-bridge.md](../architecture/gfx-peer-bridge.md) |
| shader の parameter、program の記述、変換できる source、座標の規約 | [gfx-shader-conventions.md](../architecture/gfx-shader-conventions.md) |
| 描画の状態 | [gfx-draw-state.md](../architecture/gfx-draw-state.md) |
| frame と pass | [gfx-render-pass.md](../architecture/gfx-render-pass.md) |
| 読み戻し | [gfx-readback.md](../architecture/gfx-readback.md) |

## 0. 前提 (2026-12-27 に確定)

| | 前提 | 理由 | 採らなかった選択肢 |
|---|---|---|---|
| A | WebGPU は **Electron (Chromium) のもの**を worker の中で使う。C++ から JS の peer を呼ぶ今の形を保つ | 画面に出す canvas が Chromium のものである。同期の N-API 呼び出しのまま載せられる (WebGPU の描画の命令は同期で、非同期なのは初期化と読み戻しだけ) | Dawn / wgpu を addon に link して C++ から直接呼ぶ。canvas への表示に copy が要り、build も重くなる |
| B | **WebGL2 backend は残す** (WebGPU が使えない環境の fallback) | Chromium の WebGPU は OS と GPU で使えない場合がある。アプリの Electron 42 は Chromium 148 で、macOS と Windows は既定で有効。Linux は Chrome 144 から Intel (第 12 世代以降)、147-148 から NVIDIA (2024-05 以降の driver、Wayland) に広がった段階で、X11・AMD・古い driver・GPU の無い環境では使えない可能性がある。試作で確かめたのは macOS arm64 だけ (動く)。macOS x64・Windows・Linux は未確認 | WebGPU だけにする。使えない環境で 3D が出なくなる |
| C | UXP の **desktop OpenGL backend (`src/sysdep`) は動く状態を保つ** | `src/gfx` を共有していて、CI が macOS / Windows で build している | build が通るだけにして動作は保証しない (作業は減る) |
| D | shader は **GLSL 1 本を保ち、WGSL は build 時に変換して作る** | 試作で、前処理済みの 48 個のうち 42 個が source を手で書き直さずに変換できた (glslang -> SPIR-V -> `spirv-opt` で sampler を分ける -> naga)。変換した program で実際に描けて、絵も合った。残る 6 個 (cylinder) は source の小さな直しで済む | WGSL を別に手で書く (二重管理になる) |
| E | compute は **入口だけ**を interface に用意し、処理 (isosurface など) の移植はしない | 試作で、compute shader の marching cubes が 320^3 の格子を 4.4 ms で処理し、三角形の数も CPU と一致した。使えることは分かったが、処理の移植は backend の実装のあと | この plan で 1 つ移植する |

## 1. 残っていること: 座標の規約を WGSL への変換で吸収する

WebGPU は GL と 2 点で規約が違う: clip 空間の depth が 0..1 (GL は -w..w)、target の 1 行目が上 (GL は下)。
方針は試作で決まっている。**C++ の射影行列と GLSL の source は GL の規約のままにし、違いは WGSL への変換と
peer で吸収する。** GL の 2 つの backend は何も変わらない。

変換で入れるものは WebGPU でしか確かめられないので、backend の実装 (§3 の 1) と一緒に行う。

| 何を | どこで | 確かめ方 |
|---|---|---|
| 頂点 shader の出口で `z = (z + w) / 2` | WGSL への変換で 1 行足す | window の depth が GL と同じ値になるので、window の depth から計算している式 (下の「変えなくてよいもの」) がそのまま合うこと |
| 全画面の pass の UV の上下を反転する (`postproc_vert.glsl` の `v_uv.y`) | 変換のときの define | **奇数回の pass の構成で見る** (SMAA の 3 pass、jitter の積算)。偶数回では打ち消し合って、直しても直さなくても同じ絵になる (試作の合成 + FXAA がそうだった) |
| 上の反転に連動する箇所 | 同じ define | `gtao_frag.glsl` の `viewPos` (UV から view 空間の位置を戻す。反転した UV を使うと Y が逆になる) と法線の Y。`probe_bake_frag.glsl` が depth の atlas の tile を読む UV (tile の中の行の順が逆になる) |
| viewport の原点 (GL は左下) | peer | probe の depth の atlas (1 つの pass の中で tile ごとに viewport を変える) |
| 読み戻しの座標と行の順 | peer | `RenderTarget` の読み戻しは「左下が原点、下の行から」の約束 ([gfx-readback.md](../architecture/gfx-readback.md))。peer が合わせれば、pick の座標 (`GUIView::requestPickTexels`) と PNG の行の順は C++ を変えずに合う |

規約を直書きしている箇所を、shader (`gl_FragCoord`、`gl_FragDepth`、`* 0.5 + 0.5`、`* 2.0 - 1.0`) と
`src/gfx`・`src/qsys` で探した結果は次のとおり。上の表にあるもの以外は、変えなくてよい。

| 箇所 | 規約との関係 |
|---|---|
| `sphere_body_frag.glsl`、`cylinder_body_frag.glsl` の `gl_FragDepth` | window の depth (0..1) で書く。出口の `z` を直せば同じ値になる |
| `trigedge_frag.glsl`、`silh_frag.glsl` の `gl_FragDepth` | `gl_FragCoord.z` を書くだけ |
| `depthvis_frag.glsl` の `d * 2.0 - 1.0`、`gtao_frag.glsl` の `linearizeZ` | window の depth から視点の距離を戻す。window の depth が同じなら同じ |
| `gtao_frag.glsl` の `gl_FragCoord.xy` | noise の種だけ。上下が逆でも模様が変わるだけ |
| `probe_bake_frag.glsl`、`probe_fill_frag.glsl` の `gl_FragCoord.xy` | 自分の target の texel の番号として使い、読む側 (`gtao_frag.glsl` の `sampleProbeGrid`) も同じ番号で読む。行の向きには依らない |
| `linew_inc.glsl` の `* 0.5 + 0.5` | clip 空間と画素の間を往復するだけで、上下に対称 |
| `gtao_frag.glsl` の `N * 0.5 + 0.5` | 法線を色にする debug 表示 |
| 蓋の near 平面 (`ClipCapPrim.cpp` の `countProjMat`、`capPlanePoint`)、`CenterMarkDrawObj`、2D の重ね描きの行列 | GL の規約の行列のまま使う。試作では蓋を通していないので、backend で確かめる |
| CPU から上げる texture (label、SMAA の表、座標) | 1 行目が v = 0 なのは両方同じ |

## 2. 残っていること: `gpu_mapmesh` の lookup table

`gpu_mapmesh` (`MapMeshGpuPrim`) だけは、lookup table 2 つ (`ivdel`、`edgetab`) を block の外の uniform として
名前で設定したまま残している。値が固定なので shader の中の定数にできるが、この renderer は console から
作れず (新規作成の一覧から隠している)、画像の比較に載せられないので手を付けていない。確かめる手段を
用意してから直すか、compute での置き換え (§3 の 2) のときに消す。これが残る間、`ShaderObject` の名前での
uniform の設定 (`setUniform` ほか) は interface から消せない。

## 3. この plan のあと (別の plan)

1. WebGPU backend の実装: addon に `DisplayContext` の新しい subclass を作り、TS 側に WebGPU の形の peer を
   用意する (GL の形の呼び出しを WebGPU に読み替える層は作らない: 描画のたびに pipeline を探し bind group を
   作り直す費用を払い続けることになる。GL の形の `GfxPeer` は WebGL2 だけが使う。[gfx-peer-bridge.md](../architecture/gfx-peer-bridge.md))。試作の peer は読み替えの層なので、そのままは使わない
   (変換した WGSL、pass の扱い、ring、座標の texture の受け方は参考になる)。設定で切り替え、既定は WebGL2 のまま。
2. compute の利用。候補と順 (調査時点の見立て):
   - map の isosurface (marching cubes) と Gaussian filter。level や B-factor の drag のたびに 0.4 から 0.6 秒
     かかっている。`gpu_mapmesh` (頂点 shader で marching squares) は compute の詰め直しで置き換えられる。
   - tube / ribbon の mesh。trajectory の再生で毎 frame 作り直している。
   - AO (XeGTAO の compute 版)。
   - 分子表面 (距離場と marching cubes)。
   どれも、file 出力・dust の除去・hit test が CPU の mesh を読むので、CPU の経路は残す。
3. 関連する既存の plan: `261226-map-gaussian-filter-plan.md` (GPU の FFT は backend の判断待ち)、
   `261017-tube-gpu-mesh-plan.md`、`261017-tube-color-texture-plan.md`、[headless-cli.md](../architecture/headless-cli.md)
   (engine は GPU なしで動くこと。この plan はそれを変えない)。

## 4. 採らない案

| 案 | 採らない理由 |
|---|---|
| bridge を command buffer にする | 境界の費用は frame の主因ではない (`renderer-update-cost.md`)。WebGPU の呼び出しも同期でよい。debug が難しくなる |
| pass の組み立てを TS に移す | C++ にあるものを動かす益が無く、desktop GL と二重になる |
| Dawn / wgpu を addon に link する | 前提 A のとおり |
| WebGL2 を捨てて WebGPU だけにする | 前提 B のとおり |
| 即時モードの口 (`startLines` など) を消す | file 出力と CPU の hit test が使っている。GPU には `DisplayList` 経由でしか届かない |
| この plan で compute の処理を移植する | interface が固まる前に書くと書き直しになる |
| WebGPU backend を先に作り、合わないところをその場で直す | WebGL2 と desktop GL を同時に動かし続けられない。絵の差の原因が backend か interface か分からなくなる |
| Linux で `gpu_mapmesh` を登録する (review 前の案にあった) | `CMakeLists.txt` だけでなく `xtal.moddef` と `xtal.cpp` の `USE_OPENGL` も動かす必要があり、Linux の wrapper の構成が変わる。WebGPU への備えとは関係が無く、`gpu_mapmesh` 自体が compute で置き換える候補 (§3) |
| GPU への口を `DisplayContext` から別の class (`GpuDevice`) に分ける | backend の違いは subclass で表せていて、分けても他の context への波及は元から無い |
| GL の形の peer のまま、JS 側で WebGPU に読み替える (試作の構成) | 描画のたびに pipeline を探し、bind group を作り直す層になる。API を変えれば要らない費用を払い続ける |
| three.js などの engine に載せ替える | impostor、座標の texture、蓋、pick などが独自で、engine の抽象と合わない |

## 5. 未確認のこと

- WebGPU が macOS x64・Windows・Linux の Electron 42 で動くか (試作は macOS arm64 だけ)。
- 試作で通していない経路: AO (depth の texture を pass で読む)、SMAA、jitter、veil、pick 用の整数の target、
  depth の copy、蓋の stencil、色の反転の blend、cylinder。
- 変換の道具 (`glslang`・`spirv-tools`・`naga`) が CI の 3 OS で揃うか。揃わなければ変換結果を repository に置く。
- `renderer-update-cost.md` が触れている以前の WebGPU の試作の code の所在 (repository には見つからなかった)。
- WebP の書き出しの経路。
- 動画の frame を PNG の exporter で書き出す経路があれば、2 段の書き出し (`beginWrite` / `endWrite`) に載せること
  (今の render job は POV-Ray と umbreon だけで、PNG の exporter は `exportScene` からしか呼ばれない)。
- desktop OpenGL (UXP) での device の喪失。

試作で見つかった、この plan の外の不具合: 座標の texture が作れないとき、`CPK2Renderer` の
「texture 無しの fallback」が球を描かない (WebGL2 でも desktop GL でも通らない経路)。
