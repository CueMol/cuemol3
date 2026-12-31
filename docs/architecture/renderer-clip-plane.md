# renderer ごとの clipping plane と、その断面の蓋 (日本語)

renderer ごとに、その renderer に固定した clipping plane を 1 枚持てる。面で切れた部分は描かず、切り口には slab の蓋と
同じ仕組みで蓋 (cap) を付ける。object を書き換えて切る `Mol surface cutter` (`cut_surface`) の代わりになる機能で、
面は壊さずに付け外しでき、どの種類の renderer にも効く。UXP には無かった機能なので migration ADR ではなくここに置く。

面と蓋は renderer ごとに独立している: renderer ごとに違う面、違う蓋の塗り方で切れ、scene の `Slab caps`
(`clip_cap`) とは関係なく付く。

蓋の仕組みの元は
[slab-surface-cap](slab-surface-cap.md)、[slab-atom-cap](slab-atom-cap.md)、[slab-tube-cap](slab-tube-cap.md)。

## 面の持ち方

| 置き場所 | プロパティ | 既定 | 意味 |
|---|---|---|---|
| renderer (基底の `qsys::Renderer`) | `clip_planes` (string) | 空 | 1 枚を `nx ny nz px py pz` (法線と面上の点)。複数枚は `|` で区切る |

- **法線 n は残す側を向く**。`dot(n, x - p) < 0` の側を切る。setter が単位長に直して持つ。
  **断面 (蓋) の外向きの法線は `-n`** (切る側を向く)。蓋の照明はこれを使う。
- **renderer の local 座標**で持つ: `Scene` が `pRend->getXformMatrix()` を積む直前の座標。面は renderer に付いて動き、
  `xformMat` を変えると切り口は形に対して同じ位置のまま一緒に動く。
  - 「renderer が頂点を描く座標」ではない。`isosurf` は `display()` の中でさらに地図の行列を積み、頂点は格子の
    座標で描く。面はその外側。
  - 追従しないもの: object の原子の座標そのものを書き換える操作 (座標を動かす重ね合わせ)、地図 object の `xformMat`。
- **面の持ち主はこのプロパティ 1 つ**。面を書き換える C++ の method は無い。保存 (`.qsc`)、undo、style、console の
  `set`、変更の通知 (`Scene::rendererChanged` -> 再描画と Fast GI の probe の焼き直し) が、プロパティの経路 1 つで
  済む。読む側は `Renderer::getClipPlanes()` (`const std::vector<gfx::ClipPlane> &`)。既定 (空) は `.qsc` に書かれない。
- **上限は 1 枚** (`Renderer::MAX_CLIP_PLANES`)。値の書式・`getClipPlanes()`・シェーダーの配列 (4 枚分、
  `DisplayContext::MAX_CLIP_PLANES`) は複数枚を扱える形で、増やすときに足りないのは「蓋が、ほかの面でも切られる」
  処理だけ。上限を超える枚数、書式の誤り、長さ 0 の法線は、setter が理由を付けて断り、面は変わらない。
- 区切りが `;` でないのは、console で `;` がコマンドの区切りだから。

## 切る (シェーダーの `discard`)

WebGL2 には `gl_ClipDistance` が無いので、フラグメントシェーダーで切る。

- 面は eye 座標の平面の式 (`vec4`: 単位法線と offset) で渡す。`MatricesBlock` の UBO に `u_ClipPlanes[4]` と
  `u_ClipInfo` (`.x` = 枚数、`.y` = 数えるパスの印) がある (`matrices_inc.glsl`、C++ は
  `ShaderObject::MatricesBlock`、272 byte)。
- `DisplayContext::setClipPlanes(planes)` は、呼ばれた時点の model-view 行列で local 座標の面を eye 座標に直して
  持つ。prim が描くときに `ShaderObject::setupMat` が UBO に詰める。
- **面を渡す場所は 2 つ**。どちらも renderer の `xformMat` を積んだ後、`display()` / `displayPick()` の前:
  - `Scene::displayRendImpl`: 画面の描画 (輪郭線用の `display()` と本体。Fast GI の probe を焼くパスも通る)。
  - `Scene::displayPick`: GPU pick と hover highlight (`displayRendImpl` を通らない独自のループ)。
- **renderer を描き終えたら 0 枚に戻す** (`clearClipPlanes()`)。戻さないと、最後に描いた renderer の面で、後から描く
  label と UI の overlay (center mark など) が切られる。label は切らない。
- 頂点シェーダーが面までの符号付き距離を varying (`v_clipDist`、eye 座標に対して線形) で渡し、フラグメント
  シェーダーが負なら捨てる。入っているシェーダー:
  - mesh: `trig_*`、輪郭線の `trigedge_*`、pick の `trig_pick_*` / `trig_pick_occl_*`。
  - 線: `linew_inc.glsl` を使う 6 つの頂点シェーダーと `linew_frag` / `linew_pick_frag`。
  - 地図の mesh: `mapmesh2_vert` / `mapmesh_frag`。
  - impostor の球・棒 (`sphere_body_frag` / `cylinder_body_frag`): 見えている表面の点が切る側なら捨てる
    (球・棒の内側の面は描かない。切り口は蓋が塞ぐ)。
- **CPU の当たり判定**: `Scene::processHit` が renderer ごとに `HittestContext` に面を渡し、
  `HittestContext::callDisplayList` が候補の点を面で落とす (`GUIView` の `hitTestImpl` / `hitTestRect` /
  `hitTestPolygon` はどれもここを通る)。`processHit` は `xformMat` を積まないが、候補の点も面も local 座標
  なので合う。

## 蓋

蓋の設定は slab の蓋と同じプロパティ (`clip_cap_mode`、`clip_cap_color`、`clip_cap_grid`) で、蓋が付く renderer も
同じ。**scene の `clip_cap` には依らない**: 面の蓋は `clip_cap_mode` が `off` でなければ付く。`Scene::requiresFramePipeline`
は、面を持つ renderer があるときも true (stencil があるのは pipeline の描画先だけ)。

### パスごとの面の使い方 (`DisplayContext::setClipPlaneMode`)

1 つの renderer の `display()` の中で、同じシェーダーを複数のパスに使う。UBO の面は `display()` の前に入っているので、
パスごとに使い方を切り替える (`ClipCapPrim` が切り替える)。

| パス | mode | 面の使い方 |
|---|---|---|
| 本体、輪郭線、pick | `CPM_CUT` | 切る |
| slab の蓋の数えるパス | `CPM_OFF` | 使わない (near 面の点が、切る前の立体の内側かを数える) |
| slab の蓋の塗るパス | `CPM_CUT` | 切る (near 面の上で、面が切った側には塗らない) |
| 面の蓋の数えるパス | `CPM_COUNT` | 視線の上で面より奥の fragment だけを残す |
| 面の蓋の塗るパス | `CPM_OFF` | 切らない (面が自分の蓋を切らないように) |

`CPM_OFF` は UBO の枚数を 0 にする。`CPM_COUNT` は `u_ClipInfo.y` を立て、`trig_frag` / `trig_pick_occl_frag`
(数えるパスが使う 2 つ) が次の式で判定する。

### 表面と tube 系の蓋 (stencil)

`isosurf` / `dsurface` / `molsurf` (偶奇) と `tube` / `ribbon` / `cartoon` / `nucl` (巻き数) は、slab の蓋と同じく
mesh を stencil に描いて数え、面の上に四角を塗る (`ClipCapPrim::beginPlaneCount` / `paintPlaneSolid` /
`paintPlaneGrid`)。

1. **数える**: pixel ごとの視線の上で、**面との交点より奥にある**表面の枚数を数える。偶奇 (巻き数) が、面の上の
   点が立体の内側かを与える。
   - 条件の式: eye 座標の fragment の位置を `e`、面を `(n, w)`、その pixel の視線の向きを `v` として、
     `(dot(n, e) + w) * dot(n, v) > 0` の fragment を残す。`v` は透視では `e`、正射影では `(0, 0, -1)` で、
     `u_ProjectionMatrix[2][3]` で選ぶ。面が視点を向いていても裏を向いていても (面を付けた後で回転した場合)、
     正射影でも透視でも、この 1 つの式で合う。本体の「残す側」の判定とは別物: 面が裏を向くと、数えるのは
     切る側の fragment になる。
   - 頂点シェーダーは `(s, q)` (`s` = 符号付き距離、`q = dot(n, v)`。どちらも eye 座標に線形) を varying で渡す。
   - far で切られないように、slab の蓋と同じ投影 (`countProjMat`) を使う。
2. **塗る**: 面の上の、数える mesh の箱の断面を覆う四角 (`surface` の塗り方では格子) を、renderer の model-view
   行列のまま、通常の depth test と stencil の「0 でない」で描く。法線は `-n`。箱が面に届かなければ何も描かない。
   - **四角は立体の大きさに留める**。頂点の fog の座標は `|eye z|` で、視点の後ろまで届く四角では補間できない
     (巨大な四角にすると蓋が fog で真っ黒になる)。tube 系は mesh の箱を持たないので、蓋を描くときに GPU の mesh の
     頂点から箱を求めて持つ (`TubeGpuSupport::m_planeBox`、mesh を作り直す・更新するたびに捨てる)。
3. **本体**を `discard` 付きで描く。

**蓋用の `ClipCapPrim` は slab の蓋と別に持つ** (`m_planeCap`)。格子の cache が 1 面分なので、共用すると 1 フレームの
中で互いの cache を壊す。

**格子は renderer の local 座標で作る** (`paintPlaneGrid`)。slab の蓋は視点に付いているので回転のたびに色を
求め直すが、面の蓋は renderer に固定で、視点を回しても zoom しても断面の色は変わらない。面、格子の間隔、箱、
表面の色や形 (`invalidateGrid()`) が変わったときだけ作り直す。slab の蓋の「画面の上で 2 pixel より細かく
しない」は視点に依るので使わない (1 辺の点の上限 `GRID_MAX` だけで抑える)。色の求め方 (renderer の
`capGridColors`) は slab の蓋と同じ。

`isosurf` の蓋が付く条件 (zone、負の level、dust) は slab の蓋と同じ (`MapSurfRenderer::isCountClosed`)。数える用の
箱の蓋 (`wantCountCaps`) は、scene の `clip_cap` が on か、renderer が面を持つときに作る。

### 球・棒の蓋 (式)

`cpk` / `ballstick` / `tracestick` と `nucl` の塩基の棒は、slab の蓋と同じく stencil を使わず、impostor の shader が
式で塗る。`u_capMode` の 3 / 4 が面の蓋 (1 / 2 は slab の蓋。2 と 4 は 1 色)。prim の
`drawClipCap(pdc, bSolid, rgb, bPlane)`、renderer 側は `AtomClipCap::drawCaps` が slab の蓋と面の蓋を、それぞれ
有効なら描く。

- **頂点**: 面の上に、球の切り口の円 (中心を面に射影した点、半径 `sqrt(r^2 - d^2)`) を囲む四角を置く。棒は、軸の
  うち面から半径以内の区間の両端を、面の上の座標で `±r` 広げた四角。面の上の 2 つの軸は `capPlaneFrame`
  (`clip_cap_inc.glsl`)。
- **fragment**: 面の上の点が球・棒の内側かを判定し、外なら捨てる。法線は `-n`。自分の面では切らない。
- **重なりの順は window depth の帯**で付ける。`gl_FragDepth` を、その pixel の面の depth に帯を足した値にする:
  球 `[0, +2e-5)`、棒 `[+2e-5, +3e-5)`、帯の中は power distance の順 (`capDepth`)。表面・tube 系の蓋は差 0。
  - eye 座標の距離でずらす方法は採らなかった: 視点の距離 200〜300 A では float の z の 1 ULP も `DEPTH24` の
    1 LSB も 2〜3e-5 A あり、小さな幅に層と順を収めると段が足りず Z-fighting する。
  - **ずらす向きは奥**。球・棒は本体を先に描いてから蓋を描くので、手前にずらすと、面が裏を向いたときに手前の
    球の面を蓋が突き抜ける。
- slab の蓋の分岐は面で切る (両方 on のとき、slab の蓋の円が面の切った側に出ないように)。

`ballstick` の環の板には、面の蓋は付かない。

### 陰影と影

面で切り取った部分は、**照明の上でも無いもの**として扱う。Fast GI の probe を焼くパスも `Scene::display` を通るので、
面が渡って切られ、probe は「切った後の scene」の遮蔽を持つ。蓋の pixel は probe をそのまま引くので、手前に残った物
(面を持たないほかの renderer、同じ renderer の残った部分) の影と遮蔽が蓋に落ち、切り取った部分は影を落とさない。
object を書き換える `cut_surface` と同じ見え方になる。

- slab は違う: 切り取った部分が影・遮蔽を落とし続け、蓋は depth で見分けて probe を外す。slab では蓋の手前に
  何も残らないのでそれで済む。この扱いは変えていない。
- 焼くパスでは蓋を描かない (`ClipCapPrim::isCapDraw`)。切った立体は、焼くパスでは口の開いた殻として写る。

## op

| op | 内容 |
|---|---|
| `clip_renderer rendId [, normal, point [, cap ]]` | renderer に面を固定する。面を省くと、view の今の slab の手前の面。既にある面は置き換える。`cap` (`solid` / `surface` / `off`) は `clip_cap_mode` を同じ undo で書く (省くと今の設定のまま) |
| `remove_clip_plane rendId` | 面を外す (`clip_planes` を既定に戻す。空の値を `.qsc` に残さない) |

- service は `worker/server/services/molops/clipRendererByPlane.ts` (`clipRendererByPlane` / `unclipRenderer`、
  renderer を複数取れる。1 回の呼び出しが 1 回の undo)。
- **slab の手前の面** (`slabFrontPlane`): 視点を向く単位ベクトルを `z = rotation^-1 * (0, 0, 1)` として、面上の点は
  `view の中心 + z * d`、法線は `-z`。`d = min(slab / 2, view の距離 - 0.1)` (`GUIView::computeSlabPlanes` の near の
  下限に合わせ、面が視点の後ろに行かないようにする)。`cut_surface` と同じ面。
- **world から local へ** (`planeToLocal`): 点は `R^-1 (p - t)`、法線は `R^T n` (`R`、`t` は renderer の `xformMat`)。
- 記録 (action log) には world の面を書くので、再生は view に依らない。
- 操作の流れ: slab を狭めて切りたい位置に合わせる -> `clip_renderer` -> slab を広げる。

## umbreon (ray trace の画像)

umbreon も、画面と同じく renderer の面で切り、蓋を付ける。面で切り取った部分は**どの光線に対しても無いもの**で、
蓋は普通の面として照明・影・AO・GI を受ける (手前に残った物の影が蓋に落ちる)。

umbreon 側 (umbreon の `docs/api/libumbreon.md` の「group ごとの clip plane」「clip plane の蓋」):
- `Scene::groupClipPlanes`: group (= section = renderer) ごとの面。その group の形を含む Embree の geometry に filter を
  登録して、切る側の交点を断る。一次光線・透明の walk・影・AO・GI・反射の全部に効く。球・棒は切った後の内側の面を
  見せない (画面と同じ)。
- `GroupClipPlane::cap`: 蓋。面の上の板を user geometry として scene に入れ、光線と面の交点が立体の内側
  (slab の蓋と同じ数え方) か球・棒の内側なら当たりとする。slab の蓋と違い、形として存在する。
- slab の蓋 (`groupClipCap`) は、group の面が near 面の点を切っている所には出ない。

cuemol2 側:
- `UmbreonDisplayContext` は、section を閉じるとき (`appendIntData`)、`DisplayContext::getClipPlanes()` の面 (eye 座標。
  umbreon に渡す形も eye 座標) を、その section の group の `GroupClipPlane` にする。
- 蓋の書き出しは slab の蓋と同じ呼び出し (`drawClipCapSolid` / `setClipCapColor` / `setClipCapGrid` /
  `setClipCapPrims` / `setClipCapSection`) を使い、**どの蓋の話かを先に伝える**:
  - `DisplayContext::hasClipPlaneCap()`: その DC が面の蓋を受け取るか (umbreon は、描いている renderer が面を持つ間 true)。
  - `DisplayContext::setClipCapTargets(bSlab, bPlane)`: 続く呼び出しが slab の蓋・面の蓋のどちらの (両方の) ものか。
  - renderer は `gfx::ClipCapPrim::exportTargets(pdc, slab の蓋が on, 面の蓋が on)` を呼ぶ。DC が受け取る蓋が 1 つでも
    あれば true を返すので、立体と塗り方を渡す。**書き出しの条件は scene の `clip_cap` だけに依らない**
    (面の蓋は `Slab caps` が off でも出る)。
  - **立体は 1 回だけ渡す**。umbreon の数える用の立体 (`clipCapMesh`) は slab の蓋と面の蓋で共有で、同じ立体を 2 回
    入れると偶奇が潰れて両方の蓋が消える。塗り方 (色、球・棒の蓋、数え方) は両方で共通で、蓋の mode と格子だけが
    別 (`SectionCap::planeMode` / `planeGrid`)。
  - 面の蓋の格子 (`setClipPlaneCapGrid`) は、画面と同じく面の上の格子 (立体の箱の断面を覆う。画像の解像度に
    依らない)。
- umbreon の版は `build_scripts/deplibs.env` の `UMBREON_GIT_REF`。

対応していないもの (umbreon 側の制限): `ballstick` の環の板の面の蓋は、slab の蓋も on のときだけ出る (画面には
出ない)。発光する形を切った場合、切った部分も光源として sample される。

## GUI

Tools > `Cut by slab plane...` (`CutSurfByPlaneDialog`。UXP の `Mol surface cutter` のダイアログを広げたもので、
メニューの表記もそれに合わせて変えた)。面を動かす UI は無い。

- `Method` (`SegmentField`) で OK の動作を選ぶ:
  - `Clip renderer` (既定): `Target renderer` の renderer か renderer group に、今の slab の手前の面を固定する
    (`clipRendererByPlane`)。`Cross section` は蓋の塗り方で、`Renderer setting` (今の `clip_cap_mode` のまま、既定) と、
    その renderer の型が持つ mode (`Solid color` / `Same as surface` または `Atom colors` / `No section`)。
    蓋を持たない型 (`simple` など) と group では出ない (group の member は型が違い得るので、それぞれの設定のまま)。
  - `Cut surface`: UXP のままの入力 (`molsurf` の object、`Cross section`、`Section mesh density`) で `cutSurfByPlane`。
  - `Remove clip`: 面を持つ renderer (member が面を持つ group) だけを候補に出し、面を外す (`unclipRenderer`)。
- 候補は worker の `listClipTargets` が返す: renderer と group を object ごとに並べ、clip が効く renderer の uid
  (group は member 全部)、面を持つかどうか。型の名前が `*` で始まる補助の renderer (選択の表示など) は出さない。
- scene tree で renderer か group を選んだ状態で開くと、それが `Target renderer` の初期値になる。
  dialog は tree の選択を持つ `SceneTreeProvider` より外側 (`DialogProvider`) に描かれて選択を読めないので、
  command (`useToolCommands`) が選択を読み、`initialTargetId` として渡す。dialog は開くたびに取り直す renderer の
  一覧が届いた時点でそれを選ぶ (前回の一覧にまだない renderer でも先頭に落ちないようにするため)。
- 蓋の塗り方は、後から inspector の `Clip cap` の行でも変えられる。inspector の行、context menu、scene tree の印は
  足していない。
- 型ごとの mode の表は、ダイアログが持つ (`CAP_MODES`。inspector の `schema/shared/clipCap.ts` と同じ内容)。

## 対応しないもの、制限

- **POV-Ray の書き出し**: 面も蓋も出さない。対応する予定は無い。
- 形を書き出す形式 (STL、MQO) の蓋、断面だけを残す表示 (`cut_surface` の `Section only`)。
- 面を GUI で動かす操作 (ドラッグ、数値の編集) と面の枠の表示、1 つの renderer に 2 枚以上の面。
- デスクトップの native (`OcView`、UXP) は蓋のパスを持たない (`hasClipCapPass()` が false)。
- `Scene::processHit` は renderer の `xformMat` を積まないので、CPU の当たり判定は `xformMat` を持つ renderer でずれる
  (面とは関係の無い、以前からの問題)。

## テスト

- C++ `test_mapsurf_clipcap.cpp` の `ClipCapPropTest.ClipPlanesRoundTripAndRefusals`: `clip_planes` が既定で空、
  書いた面が保存と読み込みで残ること、長さ 0 の法線・上限を超える枚数・書式の誤りを断って面が変わらないこと。
- C++ `test_displaycontext_names.cpp` の `DisplayContextClipPlanes.KeptInEyeSpaceOfTheCurrentModelView`:
  `setClipPlanes` が、その時点の model-view で面を eye 座標に直し、`isClipped` (CPU の当たり判定が使う) が切る側の
  点だけを落とすこと、`clearClipPlanes` の後は何も落とさないこと。
- tritium `clipRendererByPlaneService.test.ts`: slab の手前の面の向きと下限、`xformMat` を持つ renderer の local 座標
  への変換、`clip_planes` の wire 形式と 1 回の undo、面を外すと property を reset すること、`listClipTargets` が
  group を member の uid に広げ、補助の renderer を出さないこと。
- tritium `cutSurfByPlaneDialog.test.tsx`: 既定の `Clip renderer` の OK が `clipRendererByPlane` を (蓋の mode を
  付けずに) 呼ぶこと、`Remove clip` が面を持つ候補だけを出して group の member 全部を外すこと、`Cut surface` の
  既存の契約。
- C++ `test_umbreon_export.cpp` の `UmbreonExport.ClipPlaneCapNeedsNoSlab`: `setClipPlanes` の面が umbreon に渡り、
  slab で切っていなくても面の蓋が描かれること、蓋を渡さなければ何も塗られないこと。umbreon 側は
  `tests/test_clip_planes.cpp` (切る、二次光線、蓋、slab との組み合わせ)。
- 数えるパスの式、蓋の見た目 (回転した後の裏向きの面、slab の蓋との組み合わせ、輪郭線、透明) はシェーダーの中に
  あるので、目視で確かめた (1CRN の `dsurface` の 1 色・表面と同じ塗り方、`cartoon`、`cpk`)。
