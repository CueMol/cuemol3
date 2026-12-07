# 原子の球・棒と tube 系にも slab の蓋 (cap) を付ける

Status: **一部が未実装**。slab の手前の面の蓋を、tube 系 (`tube`、`ribbon`、`cartoon`、`nucl`) にも付け、原子の球・結合の
棒の蓋を umbreon に書き出す。`cpk` / `ballstick` / `tracestick` の画面の蓋は実装済み
([slab-atom-cap](../architecture/slab-atom-cap.md))。

関連:
- [slab-surface-cap](../architecture/slab-surface-cap.md): 表面の蓋の今の仕様。以下で「数えるパス」「塗るパス」
  「scene の `clip_cap`」と書くのはそのページのもの。umbreon の蓋 (`Scene::clipCapMesh` / `groupClipCap`) もそこに書いてある。
- [slab-atom-cap](../architecture/slab-atom-cap.md): 球・棒の画面の蓋の今の仕様 (設定の語彙、depth の帯、pick)。
- [261206-slab-surface-cap-plan](261206-slab-surface-cap-plan.md): 表面の蓋の残り。
- [tube-gpu-mesh](../architecture/tube-gpu-mesh.md): tube 系の GPU mesh (`TubeMeshBuilder`)。
- レビュー: `docs/reviews/261207-atom-tube-clip-cap-plan-review.md` (10 件、全部この版に反映した)。

---

## 1. 今の状態 (調べたこと)

### 球・棒

- 画面の蓋は実装済み ([slab-atom-cap](../architecture/slab-atom-cap.md))。`nucl` (`NARenderer`) の塩基の棒も同じ
  impostor (`m_sphPrim` / `m_cylPrim`) だが、まだ蓋を付けていない。

### tube 系は三角形の mesh

- `TubeMeshBuilder` の mesh を `TrigGpuPrim` で描く。数えるパスには描ける。
- 端は `start_captype` / `end_captype` (`sphere` / `flat` / `none`、tube の既定は `sphere`、cartoon は `flat`)。`none`
  の端は開いている。
- 1 本の chain の中でも部品が重なる: 隣のセグメントの継ぎ目 (`makeDisconJct`)、helix・sheet と coil のつなぎ、
  端の半球と本体、`nucl` の塩基と骨格。きつく曲がった所では本体どうしも交わりうる。
  今の数え方 (`INVERT` で偶奇) は、重なった所を「外」と数えて穴にする。
- 三角形の向き (外向きに揃っているか) は**未確認**。tube 系は culling を使っていないので、揃っている保証がコードの上に無い。
- `nucl` の `detail1` / `detail2` の塩基の環の板は、骨格と同じ `TrigGpuPrim` に入る (`NARenderer.cpp`)。板は
  `BallStickRenderer::drawRingImpl` の、離れた 2 枚の開いた fan で、側面が無い (閉じていない)。
- tube 系は `atomsMoved` や `coloring.*` の変更で `invalidateDisplayCache()` を通らず、`TubeGpuSupport::updateMesh` が
  `UPD_GEOM` / `UPD_COLOR` で mesh を書き換える。
- 書き出し (file の context) では `TubeGpuSupport::tubeGpuPrepare` が false を返し、immediate の描画 (Direct) に落ちる。
  GPU の mesh は無いことがあり、あっても色は画面用 (CMS をかけた devcode)。
- tube 系は全部 GPU pick (`displayPick`) に参加している。
- stencil の塗るパスの test は `gl.stencilFunc(gl.NOTEQUAL, 0, 0x01)` (`glState.ts`)、下位 1 bit だけを見る。

### umbreon

- 球・棒は Embree の sphere / curve で、一次光線を `clipNear` から打つ。near 面で切れた球は、内側から裏面に
  当たって中が見える。
- 蓋は `Scene::clipCapMesh` (三角形) を偶奇で数える経路だけ。veil のパスでは `applyHideGroups` が隠す group の
  蓋を `Off` にする。

## 2. 方針

**球・棒と tube 系で、蓋の求め方を分ける。**

| | 球・棒 (`nucl` の塩基の棒、umbreon) | tube 系の mesh (`tube`、`ribbon`、`cartoon`、`nucl` の骨格) |
|---|---|---|
| 形 | 画面は実装済みの impostor の判定。umbreon は点を含む球・棒を探す | 今の数えるパスで数える。数え方を向き付き (nonzero winding) に変える |
| 重なり | 判定がそもそも和集合なので問題無い | 向き付きなら和集合になる。三角形の向きが揃っている必要がある |
| 色 | 原子の色 | 近くの mesh の頂点の色 (§4.3)。または 1 色 |
| umbreon | Embree の point query (§3) | `clipCapMesh` の数え方を向き付きにする |

### 設定

- `clip_cap_mode` の値は、表面・球・棒と同じ `surface` / `solid` / `off`。tube 系の `surface` は近くの頂点の色。
  既定は `surface`。`clip_cap_color` の既定は白。`clip_cap_grid` を持つ (§4.3)。
- inspector の `surface` の表示名は `Same as tube`。`nucl` は骨格と塩基の棒を 1 つの値で扱う。

### 対象

- `tube`、`ribbon`、`cartoon`、`nucl` (段階 3)。

## 3. 球・棒の蓋の umbreon

- `ClipCapStyle` に「この group の球・棒に蓋を付ける」を足す (`primCap`、mesh の `mode` とは別。`nucl` は両方を持つ)。
  色は `surface` なら球・棒の色、`solid` なら `color`。
- 判定: 一次光線ごとに、near 面の点 P で Embree の point query (半径 0) を、蓋を付ける球・棒だけの別の scene に
  打ち、callback で式の内側の判定をする。
- **優先の規則** (レビュー 7、WebGL の depth の帯と同じ結果にする):
  1. mesh の蓋 (表面・tube 系) が当たればそれ (今の規則: 複数なら group id の大きい方)。
  2. 次に球。複数なら生の power distance が最小のもの (group をまたいでも同じ)。
  3. 次に棒。同じく power distance が最小のもの。
  4. `ballstick` の環の板 (閉じた角柱の mesh として渡す)。画面と同じく、板の縁を原子・結合が覆う。
- veil (レビュー 7): `applyHideGroups` が隠す group の `primCap` も落とす (mesh の蓋と同じ)。point query の callback は、
  `primCap` が落ちた group の球・棒を飛ばす。
- 塗りと二次光線の扱いは、今の mesh の蓋と同じ (`shadeClipCap`、影・AO の光線は打たない、GI は閉じた式)。
- 本体: 蓋の pixel は蓋で覆われるので、near 面で切れた球の内側 (裏面) は見えなくなる。蓋が無い球は今どおり。
- cuemol2 側: `DisplayContext` に「これから描く球・棒に蓋を付ける」の印 (`setClipCapPrims(mode, color)` のような
  1 つの virtual) を足し、`UmbreonDisplayContext` が section の `groupClipCap` に書く。renderer は書き出しの
  `display()` で、球・棒を出す前にこれを呼ぶ。

## 4. tube 系の蓋

### 4.1 先に調べること

1. **三角形の向き**: tube、ribbon (断面の種類ごと)、cartoon (helix、helix の ribbon、sheet の矢印、coil、つなぎ)、
   nucl の骨格で、どの三角形も外を向いているか。`TubeSection::doTess` / `makeCap` / `makeFlatCap` /
   `makeSpherCap` / `makeDisconJct` と、cartoon の矢印を作る所を読み、診断のテスト (`DISABLED_`、
   `test_dsurf_detail_calib.cpp` の `ClosedMeshPerAlgorithm` と同じ形) で、辺ごとの向きの釣り合いを数える。
2. **閉じ具合**: 輪の頂点を共有しない所で、位置が bit 単位で同じか。端の cap と本体の境目。
3. **`nucl` の環の板** (レビュー 5): `drawRingImpl` の板は閉じていない。側面を足して閉じる (薄い角柱にする。断面は
   細い線になるだけ) か、数える mesh から外す (板を骨格と別の index の範囲に置く) かを決める。
4. 揃っていない所があれば、mesh を作る側で向きを直す (表示には影響しない: culling を使っていないため)。
   直せない部品は、蓋の対象から外す条件にする。

### 4.2 数え方を向き付きにする

- 数えるパスの stencil の操作を、表 `INCR_WRAP` / 裏 `DECR_WRAP` (`stencilOpSeparate`) にし、塗るパスの test を
  「0 でない」にする。`DisplayContext::setClipCapPass` に数え方の引数を足す (表面は今の `INVERT` のまま。MC の
  向きが不揃いなため)。
- 塗るパスの test の mask を `0x01` から `0xff` に変える (レビュー 9)。今の `0x01` では 2 枚重なった所 (`2`) が 0 と
  見なされて穴になる。`INVERT` は 0 と `0xff` を行き来するので、`0xff` でも偶奇の判定は変わらない。
- 鏡映の model の行列で表裏が全部入れ替わっても、和が `+k` から `-k (mod 256)` になるだけで「0 でない」の判定は
  変わらないので、入れ替えの処理は要らない (レビュー 9)。
- 8 bit で wrap するので、256 枚重なると数え間違える。実用上は起きない。
- 蓋を描かない条件: どちらかの端の `captype` が `none`、`segend_fade` が on (端が開くか、透明で見えない端に蓋が
  出るため)。
- **pick** (レビュー 8): pick のパスでは、`dsurface` と同じく蓋を「名前の無い面」(occluder、名前 0) として描く。
  描かないと、蓋をクリックしたとき、切り口から見えている tube の裏側が選ばれる。

### 4.3 蓋の色: 近くの頂点の色を、軽く引く

`surface` の蓋の色は、**near 面の上の点に一番近い、tube の mesh の頂点の色**にする。頂点の色には着色
(`coloring`、`smoothcolor`) が反映済みなので、断面の色が、切り口の縁の tube の色とつながる。

費用を抑えるため、次の 3 つで計算を減らす。
1. **頂点の空間格子は、mesh を作るときに 1 回だけ作る**: model 座標の一様な格子 (cell の幅 = 断面の太さ程度) に、
   頂点の番号を入れる (`gfx::NearestVertexGrid`、`dsurface` の `CapAtomGrid` と同じ形の小さな class を一般化する)。
   view の変化では作り直さない。`UPD_GEOM` (原子の移動) で作り直し、`UPD_COLOR` では作り直さない (色は引くときに
   頂点の番号から読む)。`invalidateDisplayCache` と `updateMesh` の両方から捨てる (レビュー 8)。
2. **色の格子は、切り口のある所にしか作らない**: `TubeMeshBuilder` の chunk (セグメント) ごとの AABB のうち、near 面と
   交わるものだけを取り、その近くだけに格子の点を置く (画面全体や分子の箱全体には置かない)。tube の切り口は細く
   小さいので、点の数は切り口の面積 / 間隔² に比例し、少ない。
3. **作り直すのは view (投影・回転・slab) が変わったときと、色が変わったときだけ** (表面の `surface` の蓋と同じ
   キャッシュ)。止まっている間は 0。

- 点ごとの探索は、格子の近くの cell だけを見る (O(1))。近くに頂点が無い点 (切り口の外) は、その cell が空なので
  すぐ終わる。
- 塗りは表面と同じ `ClipCapPrim::paintGrid` (格子の点の色を補間)。間隔は `clip_cap_grid` (tube 系の既定は 0.5 Å、
  tube の太さに合わせる)。chunk ごとに小さな格子を複数描けるよう、`paintGrid` を「格子の集まり」を受け取る形に
  広げる。
- `solid` は `clip_cap_color` の 1 色 (費用無し)。
- 時間を測る: 大きな分子 (数千残基) の cartoon で、回転中の 1 フレームあたりの格子の計算時間。

### 4.4 umbreon

- `clipCapMesh` の数え方に向き付きを足す: 交点ごとに `dot(Ng, rd)` の符号で ±1 し、0 でない group を蓋にする。
  `ClipCapStyle` に `winding` (偶奇か向き付きか) を持たせ、表面は偶奇のまま。
- cuemol2 側 (レビュー 8): 書き出しでは GPU の mesh を使わない (無いことがあり、色も画面用)。`UmbreonDisplayContext`
  の section の mesh (`RendIntData` に immediate で描かれた三角形、生の色) を、そのまま数える立体にする:
  renderer は `display()` の前に `pdc->setClipCapSection(mode, color, spacing)` (仮) を呼び、DC が section の三角形を
  `clipCapMesh` に写す。`surface` の色の格子も、DC がその section の頂点 (生の色) から同じ `gfx::NearestVertexGrid`
  で作る。
- `nucl` の環の板は §4.1 の 3 の決定に従う (閉じるなら、そのまま数えてよい)。

## 5. 段階

段階ごとに PR を分け、1 つマージしてから次に進む。umbreon の変更は umbreon の PR を先にマージしてから、
cuemol2 の PR で `UMBREON_GIT_REF` を動かす。

1. **球・棒の蓋、umbreon** (§3)。
2. **tube 系の調査** (§4.1): 向きと閉じ具合、`nucl` の環の板を調べて、直す所と対象から外す所を決める。結果を
   この plan に書く。
3. **tube 系の蓋、画面と umbreon** (§4.2〜§4.4)。`nucl` の塩基の棒の蓋 (球・棒の仕組み) もここで付ける。
   `nucl` の蓋の行は、`show_tube` で無効になる `NUCL_TUBE_SECTIONS` の外に置く (レビュー 4)。
4. **後で (要るものだけ)**: POV-Ray。

## 6. テスト (最小)

- umbreon: 重なった 2 つの球の蓋が、power distance で色を分けること (1 件)。重なった 2 つの閉じた立方体が、
  向き付きでは 1 つの蓋になること (1 件)。
- C++ (gtest): 書き出しで、球の蓋の印が umbreon の `groupClipCap` に渡ること (`test_umbreon_export.cpp` に 1 件)。
  `NearestVertexGrid` が全部の頂点を調べた場合と同じ頂点を返すこと (1 件)。tube 系の向きの診断は `DISABLED_`。
- tritium: inspector の蓋の行の snapshot の更新だけ。
- 画面の見た目はユーザーの目視で確かめる。

## 7. 決めたこと

2026-12-07:
- tube 系の蓋の色は、近くの mesh の頂点の色 (§4.3)。頂点の格子を 1 回だけ作り、切り口の近くだけで引くことで軽くする。
- `clip_cap_mode` の値は全部の renderer で `surface` / `solid` / `off` にそろえる (表示名は renderer ごと)。
- 表面・tube 系の蓋は、球・棒の蓋より手前 (depth の帯、[slab-atom-cap](../architecture/slab-atom-cap.md))。
