# 座標テクスチャによる direct update (原子系 renderer)

原子の座標が毎フレーム変わる表示 (morphing / MD trajectory の再生) で、ジオメトリを作り直さずに描く仕組み。
原子の座標を 2D の float テクスチャに置き、頂点シェーダが原子の index でそれを読む。VBO (index・半径・色・hit name)
は最初に 1 度作るだけで、`atomsMoved` ではテクスチャの中身を送り直すだけで済ませる。

目的は **CPU のジオメトリ計算を消すこと** で、転送量を減らすことではない。tritium の C++ と WebGL は同じ Worker
スレッドにあり、peer 呼び出しは同期の N-API 呼び出しでコピーも少ない。重かったのは、座標が変わるたびに
`AtomIterator` の走査・色の解決・バッファの再確保・全頂点の書き込みをやり直すことだった。今は座標の更新の CPU 作業が
O(原子数) の gather 1 回になる。

## 対象の renderer

| renderer | GPU prim | テクセルに載る原子 |
|---|---|---|
| `CPK2Renderer` (`cpk`) | `SphereIdxGpuPrim` | 選択された原子 |
| `BallStickRenderer` (`ballstick`) | `SphereIdxGpuPrim` + `CylinderIdxGpuPrim` | 選択された原子 |
| `SimpleRenderer` (`simple`) | `LineValIdxGpuPrim` | 選択された原子 |
| `SelectionRenderer` (`*selection`) | `LineIdxGpuPrim` | 選択された原子 |
| `TraceRenderer` (`trace`) | `LineIdxGpuPrim` | 主鎖の pivot atom |
| `TraceStickRenderer` (`tracestick`) | `SphereIdxGpuPrim` + `CylinderIdxGpuPrim` | 主鎖の pivot atom ([tracestick-renderer.md](tracestick-renderer.md)) |

tube 系 (tube / ribbon / cartoon / nucl) はこの仕組みを使わず、VBO を in-place で書き換える
([tube-gpu-mesh.md](tube-gpu-mesh.md))。チューブの頂点は原子座標から直接決まらない (スプライン係数を経る) ため。

## テクスチャ (`gfx::FloatDataTexture`)

- `sampler2D` + `texelFetch`。幅は 1024 テクセル固定で、高さは `ceil(原子数 / 1024)`。1 テクセル = 1 原子の xyz と未使用の 1 成分、
  フォーマットは RGBA32F (`CoordTexSupport::COORD_COMPS` = 4)、NEAREST / CLAMP_TO_EDGE。3 成分にしないのは、
  WebGPU に 3 成分の float の texture が無く、上げるたびに詰め直すことになるため (WebGL2 と desktop OpenGL も
  同じ形にそろえた)。原子 index `i` は `(i % 1024, i / 1024)` に折り返す
  (`src/sysdep/ogl_core/lib_atoms.glsl` の `getAtomPos3` / `getAtomPos`)。幅は `CoordTexSupport::TEX2D_WIDTH` と
  シェーダの `TEX2D_WIDTH` で一致させる。
- texture buffer object (TBO) は使わない。WebGL2 (GLES 3.0 相当) に TBO が無いので、native と WebGL2 を同じ一本道に
  している。抽象 `gfx::FloatDataTexture` (`src/gfx/FloatDataTexture.hpp`) の裏に隠してあるので、native だけ別の実装に
  差し替える余地は残る。
- 既存の `gfx::DataTexture` は immutable の R8/RG8 (SMAA 用) なので流用していない。
- 生成は `DisplayContext::createFloatDataTexture()`。基底の実装は `nullptr` を返し、そのバックエンドでは従来の
  経路に落ちる。実装は native が `sysdep::OcFloatDataTexture` (`glTexImage2D` / `glTexSubImage2D`)、tritium が
  `EcFloatDataTexture` (`tritium/core/cxx_src/`) + peer API `createFloatDataTexture` / `updateFloatDataTexture`
  (`gfx_manager.ts` -> `TextureStore.ts`)。
- `getStagingData()` / `updateFromStaging()`: バックエンドが自前のアップロード用メモリを持つなら、そこに直接書かせて
  コピーを 1 回省く。`EcFloatDataTexture` は `create()` で V8 の `ArrayBuffer` を確保して保持し、それを
  `updateFloatDataTexture` にそのまま渡す。native は持たない (`NULL`) ので呼び出し側の配列から `update()` する。
- WebGL 側は 1 つの名前に 2 枚のテクスチャを持ち (`COORD_TEX_RING = 2`)、更新のたびに次の面へ書いてそれを current に
  する。GPU が前フレームの面を読んでいる間に上書きしないため。`bindTexture` / `deleteTexture` は current の面を見る。

## シェーダとプリミティブ

シェーダはプリミティブ単位で、renderer ごとの統合シェーダは作らない。球と円柱は頂点レイアウトもフラグメントの
ray cast も別物で、統合すると分岐と union レイアウトが要るだけになる。複数のプリミティブを使う renderer は別々に
draw し、同じ 1 枚のテクスチャを各プリミティブに `setCoordTex(tex, unit)` で渡す。

- **球** `SphereIdxGpuPrim`: `SphereGpuPrim` と同じ 1 球 = 4 頂点 + 6 index の quad で、中心座標の代わりに
  テクスチャ index を持つ。シェーダは共通の `sphere2_body_vert.glsl` を `#define USE_COORD_TEX` 付きで include する
  薄いラッパ (`sphere2idx_vertex.glsl`)。`#include` とマクロはビルド時に C プリプロセッサで解決する (`src/glsl.cmake`)。
- **円柱** `CylinderIdxGpuPrim`: 1 円柱 = 4 頂点。各頂点に両端の index と、両端の結合上のパラメータ `ta` / `tb`
  (0 = idx1、1 = idx2、0.5 = 中点) を持ち、シェーダで `mix` する (`cylinder_body_vert.glsl` / `cylinder_idx_vertex.glsl`)。
  二色の結合は (0, 0.5) と (0.5, 1) の 2 本に分けるので、中点も原子に追従する。
- **線** `LineIdxGpuPrim`: `LineGpuPrim` と同じ真の instancing (1 線分 = 1 instance、`DRAW_TRIANGLES` で幅付き quad を
  画面空間で展開)。core profile / WebGL2 では太い `GL_LINES` が使えないため。端点は `vec4` に
  **xyz = model 空間の静的 offset、w = テクスチャ index** を詰め、シェーダは `getAtomPos3(w) + xyz` を端点にする
  (`linew2idx_vert.glsl`。幅 quad の展開は `linew_inc.glsl` を共有)。結合は offset 0、孤立原子の十字 (aster) は
  3 本とも同じ index に ±0.25 の軸方向 offset を付けるだけで、シェーダに特別扱いは無い。
- **価標付きの線** `LineValIdxGpuPrim` (`simple` 専用、`linevalidx_vert.glsl`): 端点を
  `mix(pos(idx1), pos(idx2), t) + offset + dir * dispScale` で表す。単結合・二色の半分・二重/三重結合の平行線・
  aster を 1 つのプリミティブで描く。
- 各プリミティブは pick 用のプログラムも持つ ([gpu-id-picking.md](gpu-id-picking.md))。

### 二重・三重結合の向き (`simple`)

平行線をずらす向き `dir` は頂点シェーダ (`calcDispDir`) が毎フレーム計算するので、原子が動いても追従する。

- 参照原子 (結合の外側の重原子) の index を `a_val.w` で渡し、その原子が結合軸から十分離れていれば
  (垂線の長さ > 0.15 x 参照原子までの距離、軸から約 8.6 度以上) 結合と参照原子が張る面内の垂線を使う。
- 参照原子が無い (`-1`)、テクスチャに無い (選択外)、ほぼ一直線 (三重結合、わずかに曲がったアルキン) のときは、
  結合に垂直で画面に平行な向きを使う。孤立した二重結合も常に画面に向かって開く。
- 平行線は軸対称に置く (二重結合は `m_dCvScl1` / `m_dCvScl2` = -0.05 / 0.05、三重結合は中心線 + ±`m_dCvScl1`) ので、
  垂線の符号は見た目に関係しない。合わせるのは面だけで、`getDblBondDir` の nv1/nv2 の選び方は再現していない。
- 参照原子は `MolBond::getDblBondRefAtom` が、id1 側、無ければ id2 側の順で水素以外の隣接原子を探す。末端側が id1 の
  二重結合 (C=O など) でも参照原子が取れる。

## renderer 側 (`molstr::CoordTexSupport`)

`src/modules/molstr/CoordTexSupport.{hpp,cpp}` を renderer の基底と並べて多重継承する mix-in。テクスチャ、
テクセルの並び、dirty flag を持つ。テクスチャは renderer ごとに 1 枚で、renderer をまたいでは共有しない
(1 分子に `cpk` と `ballstick` が付けば座標を 2 枚持つ)。`AnimMol` は `DisplayContext` を持たないので、GL の資源を
分子の側には置いていない。

- **並び**: `ctBegin()` の後、`ctAddAtom(aid)` がテクセル index を返す。同じ原子を 2 度足すと最初の index を返すので、
  結合や残基をたどりながら足してよい。AID -> index は `ctIndexOf()`、index -> AID は `ctAtomIDAt()`。結合・円柱・aster
  はこの対応で両端の index を引く (`cpk` は列挙順がそのまま index)。
- **構築** (`renderCoordTexImpl`): 並びを作り、`ctAlloc()` でテクスチャを作って現在の座標を入れ、プリミティブの
  VBO を埋めて `setCoordTex` する。初回の `display()` と invalidate 後だけ走る。
- **`objectChanged`**: `OBE_CHANGED` + `descr == "atomsMoved"` なら `ctMarkDirty()` + `Scene::setUpdateFlag()` +
  hit test cache の invalidate (cache を持つ renderer のみ) だけをして return する。基底 (`DispCacheRenderer`) の全 invalidate には落とさない。
  ここでは GL を呼ばない。
- **アップロードは `display()` で**: dirty なら描く直前に `ctUpdate()` を 1 回呼ぶ。`objectChanged` は 1 タスク内で
  何度も来ることがある (ドラッグ中の preview の `setProp` など) が、`display()` はフレームに 1 回なので、アップロードも
  フレームに 1 回にまとまる。`DisplayContext` が手元にあり、GL 呼び出しが常に rAF tick 内の描画直前になる
  (`tritium/CLAUDE.md` の "Worker-thread rAF vs message-handler tasks")。
- **座標の読み方** (`ctGather`): 分子が `AnimMol` なら、構築時に各原子の配列 index (`getCrdArrayInd`) を引いておき、
  毎フレーム `getAtomCrdArray()` から stride でコピーする。配列は frame の読み込みで再確保されるので、ポインタは毎回
  取り直す。分子の `xformMat` は配列に入っていないのでここで掛ける。`AnimMol` でない分子 (編集できる分子) は
  `MolAtom::getPos()` で 1 原子ずつ読む (`std::map` の lookup)。`AnimMol` の配列に載らない原子が 1 つでもあれば
  (MorphMol の altconf) 全原子を `getPos()` で読む。
- **トポロジの変化**: `ctUpdate()` は記録した AID で原子を引き直し、原子が消えていれば false を返す。renderer は
  `invalidateDisplayCache()` で作り直す。原子の入れ替えは検知しない (`atomsMoved` は座標だけの変化を意味する)。
- **何も描かない場合**: 選択が空のときは `ctNothingToDraw()` を立て、再構築を毎フレーム繰り返さない。
  `atomsMoved` でもこの状態を保つ (原子が動いても空の選択は空のまま)。`ctInvalidate()` (選択やトポロジの変化) で解除する。

## 従来経路へのフォールバック

- `pdc->isFile()` (POV-Ray などのファイル出力) は従来の display list 経路のまま。
- 座標テクスチャ用シェーダの `init()` に失敗するか、`createFloatDataTexture()` が `nullptr` / `create()` が失敗する
  と `ctDisable()` し、以後は従来の GpuPrim (`SphereGpuPrim` / `CylinderGpuPrim` / `LineGpuPrim`) か display list で描く。
- `SelectionRenderer` の `MODE_POINT` (点スプライト) は従来の display list 経路のまま。`MODE_STICK` だけが対象。
- `BallStickRenderer` は ring 表示 (`m_fRing`) と価標表示 (`m_nVBMode != VBMODE_OFF`) のときは従来経路。

## 既知の制限

- `CPK2Renderer::renderShaderImpl` (テクスチャが使えないときの経路) が `SphereGpuPrim` ではなく `SphereIdxGpuPrim` を
  埋めている。テクスチャが使えない環境では `m_sphGpuPrim` が作られず、何も描かれない。今の native / tritium は
  どちらも float テクスチャを持つので表には出ていない。
- `SelectionRenderer` の `MODE_POINT` 用の index 版プリミティブ (`PointIdxGpuPrim` のようなもの) は無い。
- 球と円柱は 1 個あたり 4 頂点にデータを複製している。線のような真の instancing (`vertexAttribDivisor`) にはしていない。
- 座標テクスチャは renderer ごとに持つので、1 分子に複数の対象 renderer が付くと同じ座標を renderer の数だけ送る。
