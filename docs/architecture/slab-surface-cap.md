# slab の手前の面で切れた表面の蓋 (clip cap) (日本語)

表面 (`dsurface`、`molsurf`) と地図の等値面 (`isosurf`) が、view の slab の手前の面 (投影の near 面) で切れたとき、切り口を
平らな面で塞いで、中身の詰まった立体の断面に見せる。蓋の形は、表面を stencil に描いて pixel ごとに数えて決める
(mesh を切らない、切り口を三角形に分けない)。UXP には無かった機能なので migration ADR ではなくここに置く。

未実装の部分 (POV-Ray など) は
[plan](../plans/261206-slab-surface-cap-plan.md)。関連: [map-surface-dust](map-surface-dust.md)、
[direct-surface-renderer](direct-surface-renderer.md)、[gtao-screen-space-ao](gtao-screen-space-ao.md)、
[fastgi-ambient-occlusion](fastgi-ambient-occlusion.md)。原子の球・結合の棒の蓋は
[slab-atom-cap](slab-atom-cap.md)。

## 設定

蓋を付けるかどうかは scene に 1 つ、どう塗るかは renderer ごとに持つ。

| 置き場所 | プロパティ | 既定 | 意味 |
|---|---|---|---|
| scene | `clip_cap` (boolean) | `false` | 蓋を付けるかどうかの、全体のスイッチ |
| `isosurf` / `dsurface` / `molsurf` | `clip_cap_mode` (enum) | `solid` | `solid` (1 色) / `surface` (表面と同じ塗り方、下の「表面と同じ塗り方の蓋」) / `off` (この表面だけ蓋を付けない)。scene のスイッチが on のときだけ効く |
| `isosurf` / `dsurface` / `molsurf` | `clip_cap_color` (color) | (表面の色) | `solid` の蓋の色。既定のままなら表面の色に従う: `isosurf` は `color`、`dsurface` と `molsurf` は `defaultcolor`。既定のままの間は、読むと塗っている色 (表面の色) が返る |
| `isosurf` / `dsurface` / `molsurf` | `clip_cap_grid` (real、Å) | 1 | `surface` の蓋の、色を求める格子の間隔。0.1 以上 (それより小さい値は書き込みを断る) |

- 既定値は `.qsc` に書かれないので、この機能より前の `.qsc` は scene のスイッチが off のまま読まれ、見た目は
  変わらない。renderer の既定が `solid` でも、スイッチが off なら蓋は付かない。
- 「表面の色に従う」は、`clip_cap_color` が既定のまま (`isPropDefault`) かどうかで決める。色を書けばその色になる。
  既定のままの間は getter が表面の色を返す (qif の既定値の白は置き場所にすぎず、inspector や `props` に白と
  出ると、塗っている色と食い違うため)。
- style は「蓋を付けるか」ではなく「どう塗るか」を持てる (`clip_cap_mode`、`clip_cap_color` を style に書く)。
  既存の style は変えていない。
- scene のスイッチが on の間は、frame pipeline を必ず通す (`Scene::requiresFramePipeline`)。stencil があるのは
  pipeline の描画先 (`DEPTH24_STENCIL8`) だけで、既定の framebuffer には無いため。
- 新しく作る renderer は `solid` (`surface` は視点が動くたびに格子の色を求め直すので、その分高い)。
- **GUI**:
  - View pane の Zoom / Slab に `Slab caps` のスイッチ (scene の `clip_cap`、`features/molview/useSceneClipCap`)。
    slab を狭めて切り口が見えたときに探す場所なので、Slab の行の下に置く。scene の `clip_cap` の変更 (undo や
    console) を event で拾って表示を合わせる。書き込みは 1 回の undo。
  - 3 つの renderer の inspector の主な section (`dsurface` の Surface、`molsurf` の MolSurf、`isosurf` の Isosurf) に、
    蓋の行を足す (`schema/shared/clipCap.ts` の `clipCapRows`): `Clip cap` (Solid color / Same as surface / Off)、
    `Cap color` (Solid color のときだけ)、`Cap grid` (Same as surface のときだけ、0.1〜10 Å)。scene のスイッチが
    off の間も編集できる (効くのは on の間)。
- **ChX console**: `surface cap true|false [offset d] [subdivision s] [mesh true|false]` が scene の `clip_cap` を書く
  ([console-chimerax-dialect](console-chimerax-dialect.md))。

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
2. **塗る**: near 面のすぐ奥 (NDC の z = -1 + 小さな値) に画面全体の四角を描く。stencil test は「0 でない」
   (mask `0xff`。`INVERT` は 0 と `0xff` を行き来する。tube 系の巻き数の数え方 ([slab-tube-cap](slab-tube-cap.md))
   と同じ test) だけで、stencil には書かない。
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
- **pick のパス** (`pdc->isPickDraw()`): pick に参加していない renderer (`isosurf`、`molsurf`) は描かない。
  参加している `dsurface` は描く (下の「pick」)。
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
(`rawDepth < 1e-4`) では probe を引かない**。蓋は NDC の z = -1 + 1e-4 (`ClipCapPrim::NDC_OFFSET`、depth 5e-5) に
描くので、この条件で蓋だけが外れる (球・棒の蓋の帯も 1e-4 より手前にある。[slab-atom-cap](slab-atom-cap.md))。screen-space の AO はそのまま掛かる (平らな面なので何も起きない)。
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

## renderer ごとの描き方

- `isosurf` と `dsurface` は GPU の mesh (`TrigGpuPrim`) で表面を描くので、その mesh をそのまま数える。
- `molsurf` は display list で描く (`DispListRenderer`)。数えるパス用に、表面 object の全部の面を、display list と
  同じ座標 (`getXformVertAt`) で持つ GPU の mesh (`m_countPrim`) を作り、`display()` で蓋を描いてから display list
  を再生する。`showsel` は数える mesh に効かない (`dsurface` と同じく立体全体の断面)。表面の色が変わったときも
  作り直す (`invalidateDisplayCache` で捨てる)。
- 数えるパスは `ClipCapPrim::drawCount()` で描く: 輪郭線を付けず、pick のパスでは名前の無い面も捨てない program
  (下の「pick」) で描く。名前の無い面を捨てる通常の pick の program で数えると、stencil も更新されず偶奇が狂う。

### 透明な表面

透明な表面 (alpha < 1) は veil のパス (alpha ごとに別の描画先へ不透明に描き、後で重ねる) で描かれる。蓋も同じ
`display()` の中で描くので、veil の描画先に描かれ、表面と同じ alpha で重なる。veil の描画先も stencil を持つ
(`DEPTH24_STENCIL8`)。蓋を通して、立体の中の物 (ribbon など) が透けて見える。

### pick

pick に参加しているのは 3 つのうち `dsurface` だけ (`isPickSupported()`)。`dsurface` は pick のパスでも蓋を描く。
描かないと、蓋をクリックしたときに、切り口から見えている表面の裏側 (その頂点の原子の名前を持つ) が選ばれる。

- 蓋は「名前の無い面」として描く: renderer の番号と名前 0 を書く (`trig_pick_occl_frag.glsl`、
  `TrigGpuPrim::setPickOccluder`)。名前 0 は pick の解釈で miss になるので、蓋をクリックしても何も選ばれず、
  奥の物も選ばれない。
- 通常の pick の program (`trig_pick_frag.glsl`) は、名前 0 の面を捨てる (名前の無い形は奥の物を隠さない、という
  規則)。蓋はこの規則の例外: 見えている不透明な面で、その奥に見えていない物を pick させないため。
- pick のパスでは、塗り方 (`surface`) に依らず四角を 1 枚描く (色は要らない)。
- `isosurf` と `molsurf` は今も pick に参加せず、表面越しに中の原子を pick できる。蓋が付いてもこの挙動は
  変えない。

## 表面と同じ塗り方の蓋 (`clip_cap_mode = surface`)

蓋の**形**は stencil が決めるので、塗る mesh は切り口の形に合わせない。画面全体の四角の代わりに、蓋の面の上の
**規則的な格子**を描き、格子の点ごとに色を付ける (`ClipCapPrim::paintGrid`)。切り口の輪を追う処理も、多角形の
三角形分割も無い。

- **格子**: 蓋の面 (near 面のすぐ奥) の上で、画面と、数える mesh の箱 (`isosurf` は mesh cache と数える用の
  箱の蓋の箱、`dsurface` は表面全体の箱) が蓋の面と交わる範囲の重なりを覆う長方形を、`clip_cap_grid` の間隔で
  分ける。箱が蓋の面に届かなければ何も描かない。点は eye 座標で間隔の整数倍の位置に置き、外側に 1 マスの余白を
  付ける。AA の jitter で画面の長方形が少し動いても、前の格子がまだ覆っていれば作り直さない。
- **間隔の下限**:
  - `clip_cap_grid` は 0.1 Å 以上 (`ClipCapPrim::GRID_MIN_SPACING`)。それより小さい値は、setter が理由を付けて
    断り (`IllegalArgumentException`)、値は変わらない。console には理由がそのまま出る (worker の
    `setGenericProp` が binding の例外の文から setter の message を取り出して返す、`propSetterReason`)。
  - 描くときは、画面の上で 2 pixel (`GRID_MIN_PIXELS`) より細かくしない。それより細かくしても見た目は同じで、
    時間だけかかるため。この切り上げは見えないので、指定した間隔が黙って守られていない、とは見えない。
  - 1 辺の点は最大 1024 (`GRID_MAX`)。超えるのは、2000 pixel 程度より大きな画像で表面が画面いっぱいに写る
    場合だけで、そのときは間隔を広げる (1 マスが 2 pixel を少し超える)。
- **点の色**: 格子の点を、renderer が mesh を描くのと同じ座標に戻し (`paintGrid` を呼んだときの model-view の
  逆行列)、表面の頂点と同じ関数で色を求める (renderer の `capGridColors`)。色が求まらない点は表面と同じ既定の色。
  - `dsurface` の原子の色 (`molecule`): 点の「持ち主」の原子の色。表面の頂点の持ち主は、表面を作るときに
    `|p - c| - r` (原子の半径を引いた距離) が最小の原子として付いているので、蓋も同じ尺度で引く
    (`CapAtomGrid`: 表面を作った原子を一様な cell の格子に入れ、p の cell から外へ cell の環を広げて探す。
    中心までの距離で引く `AtomPosMap2` では、切り口の縁で表面と色がずれる)。探索の対象は `showsel` ではなく、
    表面を作った原子 (`sel`) の全体で、`showsel` で隠した原子の色も蓋には出る (蓋は立体全体の断面なので)。
    原子から `rmax + 2 * proberad + 2 * clip_cap_grid + 1` Å より遠い点は、既定の色にする (立体の外の点で、
    stencil で落ちる)。探索は並列 (`qlib::parallel_for`)、色の memo (`AtomColorMemo`) は直列。
  - `dsurface` の値の色 (`potential` / `multigrad`): その点の値を `getScalarColor` に通す。法線は 0 を渡す
    (`ramp_above` は法線の向きにずらして sample するが、蓋では切断面の上の値を引く)。
  - `isosurf` の原子の色 (`molecule`): 表面の頂点と同じく、中心までの距離で一番近い原子
    (`AtomPosMap2::searchNearestAtoms`) の色。
  - `isosurf` の地図の値の色 (`multigrad`): その点の地図の値を `MultiGradient` に通す。自分の地図で塗れば、
    密度で塗った断面になる。
  - `molsurf`: 表面の頂点と同じく、`target` の分子の中心までの距離で一番近い原子の色 (`molecule`)、または
    値の色 (`potential` / `multigrad`)。原子は `showsel` ではなく `sel` の全体から引く。
  - 単色の表面 (`isosurf` の `simple`、`dsurface` の原子でも値でもない色) は、格子を作らずに表面の色で
    `paintSolid` する。
- **作り直す時**: 視点 (model-view)、蓋の面の位置、格子の間隔が変わったとき、表面の色や形が変わったとき
  (`invalidateGrid()`: `isosurf` は `invalidateDisplayCache` / `invalidateMeshCache` / `invalidateAtomPosMap`、
  `dsurface` は `invalidateDisplayCache` / `invalidateGpuMesh`)。回転の間は毎フレーム作り直す。
- **見え方**: 色は格子の点の間で補間されるので、原子の色の境目は格子の間隔ほどの階段とぼけになる (表面の
  頂点の色と同じ程度)。点は立体の内側にあるので、表面に出ない埋もれた原子の色も出る (断面として正しい)。

## 閉じた mesh を数える

数える mesh が閉じていないと、穴を通る視線の pixel で偶奇が狂い、筋や染みになる。表示している mesh が開く
場合は、数えるパスにだけ、閉じた mesh を別に渡す。数える用のデータは、蓋が有効になって初めて `display()` の
中で作る (scene の `clip_cap` を後から on にしても、off の間に作った cache が使い回されないようにする)。蓋が
off の間は作らないので、費用もメモリも変わらない。

### `isosurf`: 数える用の箱の蓋

範囲の境界に蓋が表示されない場合 (box 表示で `cap_mode = auto`、または `cap_mode = off`) は、箱の面で mesh が
開く。蓋が有効なら、marching cubes で箱の蓋も作り (`m_bCountCaps`)、表示用の mesh cache とは別に持って
(`m_countCapPos`、GPU では `m_countCapPrim`)、数えるパスでだけ描く。表示は今までどおり (箱の面は描かない)。
切り口が箱の面まで達していれば、蓋は箱の断面の形になる。

- **負の level**: 数える用の箱の蓋は、等値面が囲む側を塞ぐ: 正の level では値が level より大きい側、負の level
  (差フーリエ図の負の peak) では小さい側 (`iSolidOut`)。逆の側を塞ぐと、周りの空洞を立体として数えて蓋が
  反転する。
- **表示される箱の蓋は、今までどおり level より大きい側**を塞ぐ (level の符号に依らない。`generateSurfObj` の
  出力も変えていない)。そのため、箱の蓋を表示していて level が負のときは、数えると反転するので蓋を描かない。
- **境界の鞍型の面** (面の 4 隅が内・外・内・外): 以前は蓋の三角形を出さず、小さな穴が残っていた。今は
  `bdr_saddle_tris` で塞ぐ。面の切り方は 2 通りあり (内側の 2 隅を別々に切り落とす / 外側の 2 隅を切り落として
  内側が六角形でつながる)、そのセルの marching cubes の三角形 (`triangleConnectionTable`) が面の上に持つ線分に
  合わせて選ぶ。合わせないと閉じない。これは表示される蓋と `generateSurfObj` にも効く (穴が塞がる)。
- marching cubes の中 (セルどうしの面) には穴は無い。白色ノイズの地図で、どの辺も偶数の三角形に属することを
  確かめた。

### `dsurface`: `showsel` で絞ったとき

`showsel` が三角形を隠していると、表示用の GPU mesh (表示する頂点だけを詰めてある) は開いている。蓋が有効なら、
表面全体を位置だけで持つ `m_countPrim` を作り、数えるパスではこちらを描く。蓋は**立体全体の断面**になり、表面を
隠した所にも断面が出る。`showsel` の切り口は平面ではないので、絞った表面だけを塞ぐ蓋は作れない。

3 つのアルゴリズムの mesh は、どれも描画の上で閉じている (1CRN と RNA 2 つで確かめた)。`meshms` は同じ位置に
index の違う頂点が重なった継ぎ目があり、index で数えると開いて見えるが、位置で数えると閉じている。

### 蓋を描かない場合

| renderer | 蓋を描かない条件 | 理由 |
|---|---|---|
| 共通 | scene の `clip_cap` が off、`clip_cap_mode = off`、fill 以外の drawmode | |
| `isosurf` | `bndry_*` の zone が有効 | zone の切り口が開く |
| `isosurf` | 箱の蓋を表示していて (full 表示、または `cap_mode = on`)、level が負 | 表示される箱の蓋が level より大きい側を塞ぐので、数えると反転する |
| `isosurf` | 箱の蓋を表示しておらず、dust が有効 | 隠した破片の箱の蓋を、破片ごとに数えから外す処理が無い |

## umbreon の蓋 (ray trace の画像)

stencil は画面の描画の仕組みなので umbreon には出ない。umbreon が**同じ数え方で蓋を自分で描く**
(umbreon の `Scene::clipCapMesh` / `Scene::groupClipCap`、仕様は umbreon の `docs/api/libumbreon.md` §4.2)。
CPU で蓋の形の mesh を作って渡す方法は、A の弱点 (`isosurf` で失敗する) を持ち込むので採らない。

umbreon 側:
- **数える**: 蓋を付ける renderer の数える用の mesh を、表示用とは別の Embree scene に入れる (shade しない)。
  一次光線ごとに、その scene との交点を `clipNear` より奥で全部数え (far では止めない)、group (section) ごとの
  偶奇を取る。奇数の group があればその pixel は蓋 (複数なら group id の大きい方)。交点の次は、透明の walk と
  同じ scale に合わせた epsilon だけ先から打ち直す (共有する辺・頂点で同じ交点を 2 度数えない)。
- **塗る**: `clipNear` の位置の、視点を向いた平面として shade する。`solid` は蓋の色、`surface` は cuemol2 が
  渡す格子の色を双線形補間する。material は表面 (renderer) と同じ。
- **蓋の点からの二次光線**: 影・AO の光線は全て切り取られた手前側へ出るので、打たない (影無し・遮蔽無し)。
  手前の geometry を無視して打つのと同じ結果になる。GI では蓋は gather せず、ambient の代わりに、遮るもの無しの
  半球の環境光を閉じた式で足す (gather しても全ての光線が環境に抜けるので、同じ値の期待値)。
  これが無いと、GI のときに蓋だけ ambient を失って暗くなる。
- **輪郭線**: 蓋の pixel は既存の `clipCut` 扱いで、切り口に輪郭線を引かない (画面と同じ)。
- 透明な renderer (veil) のパスでは、そのパスで隠す group の蓋も消す。

cuemol2 側 (`gfx::DisplayContext` の 4 つの virtual、既定は何もしない):
- `hasClipCapSolid()`: その DC が蓋を受け取るか。`UmbreonDisplayContext` は slab で切っていて
  `viewDist - slab/2 > 0` のとき true。
- `drawClipCapSolid(verts, faces)`: 数える用の閉じた mesh (model 座標。DC が model-view で eye 座標に直す)。
  renderer は画面の数えるパスと同じ mesh を渡す。
  - `isosurf`: `m_meshCache` の先頭 `m_nDustVerts` 頂点と数える用の箱の蓋 (`m_countCapPos`)。cache が無ければ作る。
  - `dsurface`: `m_verts` / `m_faces` の全部 (`showsel` で絞っても立体全体)。
  - `molsurf`: `MolSurfObj` の頂点と面 (xform 付き)。
- `setClipCapColor(color)`: `solid` の色。
- `setClipCapGrid(spacing, fn)`: `surface` の格子。DC が eye の z = slab/2 の面の上に、立体の箱と画面の交わりを
  覆う格子を作り (画面と同じ間隔の決め方: 最小 0.1 Å、2 px、`GRID_MAX`)、点ごとに `fn` で色を引く。
  `capGridColors` に色の context id を渡し、画面 (`getSceneID()`) では CMS をかけ、書き出し
  (`qlib::invalid_uid`) では生の色を使う。
- 蓋を描かない条件 (上の「蓋を描かない場合」) は画面と同じ。renderer は `isClipCapSolid()` / `isClipCapOn()` で
  DC に依らない条件を見て、画面の描画 (`isClipCapDraw`) と書き出しで共有する。

## 作り方の比較 (この方法を選んだ理由)

| | A. mesh を CPU で切る | B. stencil で数える (GPU) | C. スカラー場を面で切る (CPU) |
|---|---|---|---|
| 仕組み | 三角形と面の交わりを輪につなぎ、多角形を三角形に分ける | 表面を stencil にだけ描いて「near 面の点が立体の内側か」を pixel ごとに求め、内側の pixel を near 面の位置に塗る | 面の上の 2D 格子で場を sample し、等値線の内側を三角形で埋める (marching squares) |
| 三角形の質への依存 | **大きい**。頂点の共有と多様体が要る。MC の細い三角形・重なった頂点で輪が壊れる | **無い**。数えるのは pixel を覆う面の枚数だけ。向き (巻き) にも依らない方法がある (上の「描き方」) | 無い (mesh を見ない) |
| 閉じていない mesh | その輪だけ蓋が出ない | pixel の筋・染みとして現れる。閉じた mesh を渡す手当てが要る (下の「閉じた mesh を数える」) | 影響無し |
| 速さ | 300 万頂点で数百 ms の見込み。**毎フレームは無理** (止まったときだけ作り直す) | mesh を 1 回余分に描くだけ (色無し・depth 無し)。毎フレームで問題無い | 面の格子 (数百 x 数百) の sample なので速い |
| 対象 | 閉じた共有頂点の mesh だけ。`isosurf` は実質不可 | 3 つとも同じ仕組み | 場が残っている `isosurf` だけ。`dsurface` (`meshms`) と `molsurf` は不可 |
| 色 | 頂点ごと (原子の色、地図の値) | 1 色。場所ごとの色は 3D texture が要る (plan) | 頂点ごと |
| 縁の一致 | 表面の切り口と一致 | pixel 単位で一致 (同じ mesh を描くので) | 表面は辺の上の線形補間、蓋は trilinear で、縁に格子より小さい隙間・はみ出しが出る |
| 外部レンダラー | 蓋が mesh なので、そのまま出る | 出ない。umbreon は同じ数え方を自分で行う (下の「umbreon の蓋」)。POV-Ray は plan | そのまま出る |

**B を選んだ**。理由:
- 蓋が毎フレーム変わる (slab の面は視線に付いている) ので、毎フレーム作れる速さが要る。A は条件を満たさない。
- A の弱点 (入力の mesh の質で失敗する) は、まさに懸念のとおり `isosurf` で出る。B は三角形の質に依らない。
- 3 つの renderer を 1 つの仕組みで扱える。C は `isosurf` にしか使えない。
- B の弱点は「1 色」と「外部レンダラーに出ない」。
  - 色は、B の stencil を「形」に使い、塗る mesh を面の上の格子にすれば、表面と同じ塗り方にできる (plan)。
    蓋の形を mesh で作る必要は無いので、A の弱点は戻ってこない。1 色か表面と同じ塗り方かは、renderer ごとに選ぶ。
  - 外部レンダラーは、umbreon に同じ数え方を足した (下の「umbreon の蓋」)。

**B では切り口の triangulation をしない**。蓋の形は stencil が pixel 単位で決め、塗るための三角形は、入力の表面に
依らない自明なもの (1 色は画面全体の四角 1 枚、表面と同じ塗り方は規則的な格子) だけ。代わりに引き受ける制約:
- 数える mesh が閉じている必要がある (下の「閉じた mesh を数える」)。
- **蓋は mesh として存在しない** (画面の上にだけある)。
  - ray trace の画像には、umbreon が同じ数え方で蓋を出す (下の「umbreon の蓋」)。
  - **形を書き出す形式 (STL、MQO) には蓋が出ない**。蓋ごと形が要る用途 (3D プリントなど) は、この plan の対象外。
    要るなら、その書き出しのときだけ CPU で蓋の mesh を作る (A か C) ことを別に考える。

検討して採らなかった簡易な方法: **裏面を蓋の色でベタ塗りする** (`gl_FrontFacing` で裏面だけ無照明の 1 色にする)。
stencil も追加の描画も要らないが、蓋の depth が「奥の裏面」のままなので、(1) 立体の中にある物 (リガンドの stick
など) が蓋の手前に見える、(2) AO と輪郭が中の凹凸を拾って平らに見えない、(3) 手前に別の表面があると区別できない。
断面の図としては足りないので採らない。

## テスト

- C++ `src/tests/modules/xtal/test_mapsurf_clipcap.cpp`: 数えるパスの投影が near 面を動かさず、far 面で切らない
  こと (正射影と透視の両方)。scene の `clip_cap` と renderer の `clip_cap_mode` / `clip_cap_color` が既定のままで、
  書いた値が読み戻せること。白色ノイズの地図 (境界の鞍型の面を含む) で、数える mesh のどの辺も偶数の
  三角形に属すること (表示される箱の蓋、数える用の箱の蓋、負の level)。負の level で、数える用の箱の蓋が
  等値面の囲む側に付くこと (`MapSurfRenderer::countMeshEdges` で数える)。
- tritium `reprCommands.test.ts`: ChX の `surface cap true` が scene の `clip_cap` を書くこと。inspector の
  蓋の行は `rendererSectionParity` の snapshot。
- C++ `test_dsurf_color.cpp` の `DsurfCapAtomGrid.NearestMatchesBruteForce`: `CapAtomGrid` が、全部の原子を
  調べた場合と同じ原子 (`|p - c| - r` が最小) を返し、`maxd` より遠ければ返さないこと。
- C++ `test_dsurf_detail_calib.cpp` の `DISABLED_ClosedMeshPerAlgorithm` (必要なときに走らせる診断): `dsurface` の
  3 つのアルゴリズムの mesh の、辺ごとの面の数 (index と位置の両方)。
- tritium `gfxManagerDrawState.test.ts`: `setClipCapPass` が、数えるパスで stencil を clear して色と depth を止め、
  塗るパスで bit を test し、0 で通常に戻すこと。`gfxManagerContract.test.ts`: peer の method 名。
- C++ `test_umbreon_export.cpp` の `UmbreonExport.ClipCapPaintsTheCutOfTheSolid`: DC に渡した立方体の
  蓋が umbreon の scene に渡り、1 色と格子 (model 座標の平行移動付き) の色で切り口を塗ること。umbreon 側は
  `tests/test_clip_planes.cpp` の立方体の蓋のテスト。
- 見た目は目視で確かめた (`isosurf` の full 表示と box 表示、`dsurface` の `meshms` / `distfield` / `edtsurf` と
  `showsel` で絞った場合、`molsurf` (MeshMS の SES) の 1 色と表面と同じ塗り方、透明な `molsurf`、Fast GI あり、
  240³ の入り組んだ等値面、umbreon の `dsurface` の蓋を Fast GI の画面と比べて)。
