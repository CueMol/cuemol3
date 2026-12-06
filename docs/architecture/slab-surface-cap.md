# slab の手前の面で切れた表面の蓋 (clip cap) (日本語)

表面 (`dsurface`) と地図の等値面 (`isosurf`) が、view の slab の手前の面 (投影の near 面) で切れたとき、切り口を
平らな面で塞いで、中身の詰まった立体の断面に見せる。蓋の形は、表面を stencil に描いて pixel ごとに数えて決める
(mesh を切らない、切り口を三角形に分けない)。UXP には無かった機能なので migration ADR ではなくここに置く。

未実装の部分 (`molsurf`、表面と同じ塗り方の蓋、開いた mesh の手当て、透明・pick、GUI、umbreon) は
[plan](../plans/261206-slab-surface-cap-plan.md)。関連: [map-surface-dust](map-surface-dust.md)、
[direct-surface-renderer](direct-surface-renderer.md)、[gtao-screen-space-ao](gtao-screen-space-ao.md)、
[fastgi-ambient-occlusion](fastgi-ambient-occlusion.md)。

## 設定

蓋を付けるかどうかは scene に 1 つ、どう塗るかは renderer ごとに持つ。

| 置き場所 | プロパティ | 既定 | 意味 |
|---|---|---|---|
| scene | `clip_cap` (boolean) | `false` | 蓋を付けるかどうかの、全体のスイッチ |
| `isosurf` / `dsurface` | `clip_cap_mode` (enum) | `solid` | `solid` (1 色) / `off` (この表面だけ蓋を付けない)。scene のスイッチが on のときだけ効く |
| `isosurf` / `dsurface` | `clip_cap_color` (color) | (表面の色) | 蓋の色。既定のままなら表面の色に従う: `isosurf` は `color`、`dsurface` は `defaultcolor` |

- 既定値は `.qsc` に書かれないので、この機能より前の `.qsc` は scene のスイッチが off のまま読まれ、見た目は
  変わらない。renderer の既定が `solid` でも、スイッチが off なら蓋は付かない。
- 「表面の色に従う」は、`clip_cap_color` が既定のまま (`isPropDefault`) かどうかで決める。色を書けばその色になる。
- style は「蓋を付けるか」ではなく「どう塗るか」を持てる (`clip_cap_mode`、`clip_cap_color` を style に書く)。
  既存の style は変えていない。
- scene のスイッチが on の間は、frame pipeline を必ず通す (`Scene::requiresFramePipeline`)。stencil があるのは
  pipeline の描画先 (`DEPTH24_STENCIL8`) だけで、既定の framebuffer には無いため。
- GUI はまだ無い。console から `set clip_cap, true`、`set <obj>/<rend>.clip_cap_mode, off` のように書く。

## 描き方 (renderer 1 つ分、`gfx::ClipCapPrim`)

蓋を付ける renderer ごとに、scene pass の中で次の順に描く。

1. **数える**: まず stencil を clear する (この renderer の分だけの小さな費用。前の renderer の bit が残っていても
   持ち越さない)。次に、color と depth の書き込みを止め、depth test と culling も止めて、表面の mesh を stencil に
   だけ描く。stencil の操作は `INVERT` (1 bit を反転)。near 面より手前の部分は GL が切るので、pixel の bit は
   「near 面から奥にある表面の枚数の偶奇」になる。奇数なら、その pixel の near 面の点は立体の内側。
   - `INVERT` は面の向き (巻き) を見ないので、MC の向きが不揃いな三角形でも数え間違えない。
     (表と裏で `INCR` / `DECR` にする方法は、重なった殻を「和集合」として扱えるが、巻きが揃っている必要がある。
     閉じた殻が互いに重なる入力で困ったら切り替える。)
   - **far 面で切られると偶奇が狂う** (立体が far より奥まで続くと、内側なのに偶数になる)。このパスだけ、far を
     遠ざけた投影行列を使う (`ClipCapPrim::countProjMat`): clip 座標の z を `z' = k (z + w) - w` (k = 1e-3) に
     置き換える。`z = -w` (near 面) は動かず、far で切れるのは元の far よりはるか奥になる。x / y / w の行は
     変えないので、写り方は同じ。正射影でも透視でも同じ式でよい。
2. **塗る**: near 面のすぐ奥 (NDC の z = -1 + 小さな値) に画面全体の四角を描く。stencil test は「bit が立って
   いる」だけで、stencil には書かない。
   - bit を塗るパスで 0 に戻して clear を省く方法は採らない。depth test で落ちた pixel (先に描いた別の蓋と
     重なる所) に bit が残り、次の renderer の偶奇を狂わせる (画面全体でない形を塗るようになれば、その外に
     はみ出した端の pixel にも残る)。
     renderer ごとに clear すれば、どの残り方も効かない。
   - 色は蓋の色 (下の「設定」)。法線は視点を向いた平面として照明し、depth・法線・material も書く (AO が平らな面として
     扱える)。near 面では fog は 0。
   - depth test は通常どおり。先に描かれた物 (立体の中の原子など) は蓋が上書きし、後から描く物は depth test で
     落ちる。
3. **本体**: 表面を通常どおり描く (蓋の奥の部分は depth test で落ちる)。

余分な費用は、stencil の clear、mesh を色無しで 1 回描く分、四角 1 枚。表面が near 面と交わっているかは
見ておらず、蓋が有効な renderer は毎フレーム 1 と 2 を行う (交わらなければ、どの pixel も偶数で何も塗られない)。

1 と 2 を**走らせない経路**:
- **probe を焼くパス** (`pdc->isOccluderPass()`): Fast GI の `AmbientProbeVolume::update` は 64 方向から
  `Scene::display` を呼ぶ。ここで蓋を描くと、probe の depth に蓋が写る。
- **輪郭線のための `display()`** (`pdc->isEdgeSection()`): `Scene::displayRendImpl` は、輪郭線付きの renderer の
  `display()` を 2 回呼ぶ。1 回目が `startEdgeSection()` / `endEdgeSection()` に囲まれた輪郭線用で、2 回目が本体。
  `DisplayContext` の `startEdgeSection()` / `endEdgeSection()` が flag を上げ下げし、
  `isEdgeSection()` の間は蓋を描かない (`isOccluderPass()` と同じ形)。renderer の側で「同じフレームの 2 回目」を
  数える方法は採らない: `DisplayContext` にフレームの番号は無く、jitter の蓄積・pick・書き出しの複数 sample・
  複数の view から、同じ renderer の `display()` が 1 フレームに何度も呼ばれる。

**Fast GI (probe) と蓋**: Fast GI は、切る前の scene から焼いた world 座標の probe を、pixel の world 座標で引いて
AO と key light の影に掛ける (`gtao_frag.glsl`)。蓋の点は立体の内側なので、そのままだと切り取られた手前の殻に
囲まれた暗い値を引き、蓋の中央が暗くなる (試作で確認した)。`gtao_frag.glsl` は、**near 面のすぐ奥の depth の pixel
(`rawDepth < 6e-5`) では probe を引かない**。蓋は NDC の z = -1 + 1e-4 (`ClipCapPrim::NDC_OFFSET`、depth 5e-5) に
描くので、この条件で蓋だけが外れる。screen-space の AO はそのまま掛かる (平らな面なので何も起きない)。
法線を無効値にして AO ごと外す方法は、composite の tone curve も抜けて表面と明るさがずれるので採らない。

実装の場所:
- `gfx::ClipCapPrim` (`src/gfx/ClipCapPrim.{hpp,cpp}`): `beginCount()` / `endCount()` の間に renderer が自分の
  mesh を描き、`paintSolid()` が四角を塗る。四角は既存の `TrigGpuPrim` で、eye 座標の 4 頂点を毎回書き直す
  (投影は zoom・slab・AA の jitter で動く)。数えるパスも表面の通常のシェーダーで描く (color mask で色を止める)。
  位置だけの最小のシェーダーにはしていない。
- `DisplayContext::setClipCapPass(CAP_COUNT / CAP_PAINT / CAP_NONE)`: 3 つのパスの GL の状態を 1 回の呼び出しで
  切り替える。WebGL では peer の `setClipCapPass` -> `glState.setClipCapPass`。stencil の clear は `CAP_COUNT` の
  中で行う。蓋のパスを持つ context は `hasClipCapPass()` で分かる (今は WebGL の `ElecDisplayContext` だけ)。
  持たない context (デスクトップの native、file、テスト用の mock) では、renderer は蓋を描かない。
- `DisplayContext::isEdgeSection()`: `startEdgeSection()` / `endEdgeSection()` の間 true。
- renderer の側 (`MapSurfRenderer::drawClipCap`、`DirectSurfRenderer::drawClipCap`): `preRender` の後、本体の
  `m_trigGpuPrim.draw()` の前に呼ぶ。数えるパスは culling を止めたままにするので、その後で renderer の `cullface` を
  設定し直す。

## 蓋が付かない場合

数える mesh が閉じていないと、穴を通る視線の pixel で偶奇が狂い、筋や染みになる。今は、閉じていると言えない
場合は蓋を描かない (plan の「閉じた mesh を渡す手当て」が入るまで)。

| renderer | 蓋を描かない条件 | 理由 |
|---|---|---|
| 共通 | scene の `clip_cap` が off、`clip_cap_mode = off`、fill 以外の drawmode、透明 (alpha < 1) | 透明は veil のパスで描くので未対応 |
| `isosurf` | 範囲の境界に蓋が無い (box 表示で `cap_mode = auto`、または `cap_mode = off`) | 箱の面で mesh が開く |
| `isosurf` | `bndry_*` の zone が有効 | zone の切り口が開く |
| `isosurf` | level が負 | 箱の蓋は level より大きい側を塞ぐ。負の level の等値面が囲むのは小さい側で、数えると蓋が反転する |
| `dsurface` | `showsel` が三角形を隠している (`m_bGpuMeshWhole` が false) | 隠した三角形の分だけ mesh が開く |
| `molsurf` | 常に | 未対応 |

既知の残り: `isosurf` の full 表示でも、境界の鞍型セル (`bdr_tris[5]` / `[10]`) は三角形を出さないので、そこに
小さな穴が残る。穴を通る視線の pixel に筋が出うる (plan で直す)。

## 作り方の比較 (この方法を選んだ理由)

| | A. mesh を CPU で切る | B. stencil で数える (GPU) | C. スカラー場を面で切る (CPU) |
|---|---|---|---|
| 仕組み | 三角形と面の交わりを輪につなぎ、多角形を三角形に分ける | 表面を stencil にだけ描いて「near 面の点が立体の内側か」を pixel ごとに求め、内側の pixel を near 面の位置に塗る | 面の上の 2D 格子で場を sample し、等値線の内側を三角形で埋める (marching squares) |
| 三角形の質への依存 | **大きい**。頂点の共有と多様体が要る。MC の細い三角形・重なった頂点で輪が壊れる | **無い**。数えるのは pixel を覆う面の枚数だけ。向き (巻き) にも依らない方法がある (上の「描き方」) | 無い (mesh を見ない) |
| 閉じていない mesh | その輪だけ蓋が出ない | pixel の筋・染みとして現れる。閉じた mesh を渡す手当てが要る (下の「蓋が付かない場合」と plan) | 影響無し |
| 速さ | 300 万頂点で数百 ms の見込み。**毎フレームは無理** (止まったときだけ作り直す) | mesh を 1 回余分に描くだけ (色無し・depth 無し)。毎フレームで問題無い | 面の格子 (数百 x 数百) の sample なので速い |
| 対象 | 閉じた共有頂点の mesh だけ。`isosurf` は実質不可 | 3 つとも同じ仕組み | 場が残っている `isosurf` だけ。`dsurface` (`meshms`) と `molsurf` は不可 |
| 色 | 頂点ごと (原子の色、地図の値) | 1 色。場所ごとの色は 3D texture が要る (plan) | 頂点ごと |
| 縁の一致 | 表面の切り口と一致 | pixel 単位で一致 (同じ mesh を描くので) | 表面は辺の上の線形補間、蓋は trilinear で、縁に格子より小さい隙間・はみ出しが出る |
| 外部レンダラー | 蓋が mesh なので、そのまま出る | 出ない。umbreon / POV-Ray 側に別の手当てが要る (plan) | そのまま出る |

**B を選んだ**。理由:
- 蓋が毎フレーム変わる (slab の面は視線に付いている) ので、毎フレーム作れる速さが要る。A は条件を満たさない。
- A の弱点 (入力の mesh の質で失敗する) は、まさに懸念のとおり `isosurf` で出る。B は三角形の質に依らない。
- 3 つの renderer を 1 つの仕組みで扱える。C は `isosurf` にしか使えない。
- B の弱点は「1 色」と「外部レンダラーに出ない」。
  - 色は、B の stencil を「形」に使い、塗る mesh を面の上の格子にすれば、表面と同じ塗り方にできる (plan)。
    蓋の形を mesh で作る必要は無いので、A の弱点は戻ってこない。1 色か表面と同じ塗り方かは、renderer ごとに選ぶ。
  - 外部レンダラーは、umbreon に同じ数え方を足す (plan)。

**B では切り口の triangulation をしない**。蓋の形は stencil が pixel 単位で決め、塗るための三角形は、入力の表面に
依らない自明なもの (1 色は画面全体の四角 1 枚、表面と同じ塗り方は規則的な格子) だけ。代わりに引き受ける制約:
- 数える mesh が閉じている必要がある (下の「蓋が付かない場合」と plan)。
- **蓋は mesh として存在しない** (画面の上にだけある)。
  - ray trace の画像には、umbreon に同じ数え方を別に実装して出す (plan)。
  - **形を書き出す形式 (STL、MQO) には蓋が出ない**。蓋ごと形が要る用途 (3D プリントなど) は、この plan の対象外。
    要るなら、その書き出しのときだけ CPU で蓋の mesh を作る (A か C) ことを別に考える。

検討して採らなかった簡易な方法: **裏面を蓋の色でベタ塗りする** (`gl_FrontFacing` で裏面だけ無照明の 1 色にする)。
stencil も追加の描画も要らないが、蓋の depth が「奥の裏面」のままなので、(1) 立体の中にある物 (リガンドの stick
など) が蓋の手前に見える、(2) AO と輪郭が中の凹凸を拾って平らに見えない、(3) 手前に別の表面があると区別できない。
断面の図としては足りないので採らない。

## テスト

- C++ `src/tests/modules/xtal/test_mapsurf_clipcap.cpp`: 数えるパスの投影が near 面を動かさず、far 面で切らない
  こと (正射影と透視の両方)。scene の `clip_cap` と renderer の `clip_cap_mode` / `clip_cap_color` が既定のままで、
  書いた値が読み戻せること。
- tritium `gfxManagerDrawState.test.ts`: `setClipCapPass` が、数えるパスで stencil を clear して色と depth を止め、
  塗るパスで bit を test し、0 で通常に戻すこと。`gfxManagerContract.test.ts`: peer の method 名。
- 見た目は目視で確かめた (`isosurf` の full 表示、`dsurface` の `meshms` / `distfield` / `edtsurf`、Fast GI あり)。
