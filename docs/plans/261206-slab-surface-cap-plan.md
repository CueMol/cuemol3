# slab の手前の面で切れた表面に蓋 (cap) をする

Status: **一部が未実装**。表面 (`molsurf` / `dsurface`) と地図の等値面 (`isosurf`) が、view の slab の手前の面
(front clipping plane) で切れたとき、切り口を平らな面で塞いで、中身の詰まった立体の断面に見えるようにする。

今の仕様 (stencil で数えて形を決める描き方、scene の `clip_cap` と renderer の `clip_cap_mode` / `clip_cap_color`、
`isosurf` と `dsurface` の 1 色の蓋、蓋が付かない条件、この方法を選んだ理由) は [slab-surface-cap](../architecture/slab-surface-cap.md)。
この plan は、そこに無い残りだけを持つ。以下で「描き方」「設定」「数えるパス」「塗るパス」と書くのは、そのページの
もの (方法 B = stencil で数える方法)。

関連:
- [261108-clip-planes-and-caps-plan.md](261108-clip-planes-and-caps-plan.md): 向きを自由に決めた clip 面と、その蓋。
  蓋は CPU で mesh を切って作る方針 (§3.3) だった。この plan は対象を「slab の手前の面」に絞り、蓋の作り方を
  下の比較で選び直す。ここで選んだ方法は、向きの自由な面にもそのまま使える (§7)。
- [map-surface-dust](../architecture/map-surface-dust.md)、[direct-surface-renderer](../architecture/direct-surface-renderer.md)、
  [renderer-group-alpha](../architecture/renderer-group-alpha.md)、[gtao-screen-space-ao](../architecture/gtao-screen-space-ao.md)、
  [gpu-id-picking](../architecture/gpu-id-picking.md)。

---

## 1. 今の状態 (調べたこと)

### 切る面

- slab の手前の面は、投影の near 面そのもの (`GUIView::computeSlabPlanes` の `slabnear = dist - slab/2` を
  `setUpProjMat` がそのまま投影行列に渡す)。切っているのは GL の near clip で、シェーダーは関わらない。
- 投影の far は `dist + slab` (fog は `dist + slab/2` で終わる)。
- 面は視線に垂直で、回転・zoom・slab の変更のたびに、表面に対する位置が変わる。**蓋は毎フレーム変わる**。

### 3 つの renderer の mesh

| | mesh の持ち方 | 閉じているか | スカラー場 |
|---|---|---|---|
| `isosurf` | 頂点を共有しない三角形の列 (`m_meshCache`)。fill は `TrigGpuPrim` | full 表示 (`cap_mode` auto) は箱の面まで蓋をして閉じる。**開く場合**: box 表示 (既定で蓋無し)、`bndry_*` の zone の切り口、`cap_mode = off`、境界の鞍型セル (`bdr_tris[5]` / `[10]`、三角形を出さない) | 地図が CPU に残る。GPU には無い |
| `dsurface` | 頂点を共有する mesh (`m_verts` / `m_faces`)、renderer に 1 つ。fill は `TrigGpuPrim` | `distfield` は閉じる見込み (格子に余白、辺の key で頂点を共有)。`meshms` (既定)・`edtsurf` は未確認。**`showsel` で隠した頂点の三角形は落とすだけ**なので、表示を絞ると開く | `distfield` の場は build の後に捨てる。`meshms` (既定) は解析的な SES で、場が無い |
| `molsurf` | `MolSurfObj` の mesh。display list だけ (`TrigGpuPrim` を持たない) | 生成元による (MeshMS、MSMS、PLY、`generateSurfObj` の三角形の列)。`showsel` で開くのは `dsurface` と同じ | 無い |

### 描画の経路

- app の画面と PNG の保存は WebGL2。AO・AA・透明な renderer のどれかがあれば `FrameRenderPipeline` を通り、
  無ければ既定の framebuffer に直接描く。
- pipeline の描画先 (scene、veil、pick、書き出し用) の depth は `DEPTH24_STENCIL8` で、**stencil 8 bit が既にある**
  (depth の blit のために選んだ形式で、stencil は今どこでも使っていない)。既定の framebuffer には stencil が無い
  (`getContext('webgl2', { antialias: false })`)。
- AO は scene の depth・法線・material の 3 枚を読む。蓋もこの 3 枚に書けば、AO は平らな面として扱う。
- 透明な renderer は「veil」(alpha ごとに別の描画先へ不透明で描いて後で重ねる) で描く。
- 輪郭線は screen-space ではなく、`TrigGpuPrim::drawEdges` が同じ mesh を膨らませてもう一度描く。同じ mesh を
  別のシェーダーと状態で 2 度描く例は既にある (輪郭線、pick)。
- ライティングは片面で、`gl_FrontFacing` を使うシェーダーは無い。WebGL は culling 無しで始まる。
- 外部レンダラー: umbreon は一次光線を `clipNear` で切るだけ (蓋無し)。POV-Ray は既定では切らない
  (`clipPlane` が on なら mesh を CPU で切る、蓋無し)。

### 既存の mesh の切断 (`MolSurfObj::cutByPlane2`)

- 頂点を IN / OUT / ON に分け、切り口の辺を輪につなぎ、CGAL の制約付き Delaunay で三角形に分ける。
- **頂点を共有した閉じた mesh を前提にする**。`isosurf` の三角形の列は辺がつながらないので、輪にならない。
- 失敗の経路がコードにある: 面が平面に近すぎると中断 (`Face %d is too close to the cutting plane`)、輪が閉じ
  なければその輪を捨てる、制約の挿入の失敗は無視。
- object を書き換える (undo 付き)。`dsurface` と地図には使えない。

## 3. 残りの設計

### 3.3 閉じた mesh を渡す手当て

B は「数える mesh が閉じている」ことだけを要る。開いていると、穴を通る視線の pixel で偶奇が狂い、筋や染みになる。

- **`showsel` で絞った `dsurface` / `molsurf`**: 数えるパスには、隠した三角形も含めた**全体の mesh** を渡す。
  蓋は「立体全体の断面」になり、表面を隠した所にも断面が出る。`showsel` の切り口は平面ではないので、絞った
  表面だけを塞ぐ蓋は、この方法でも mesh を切る方法でも作れない。
  - `dsurface` の `buildGpuMesh` は、表示する頂点だけを詰めた頂点 buffer を作っている。index を別に持つだけでは
    全体を描けないので、頂点 buffer を全頂点にして表示用と数える用の 2 つの index を持つか、数える用の buffer を
    別に持つ (位置だけでよい)。`showsel` が絞られていないときは表示用をそのまま使う。
- **`isosurf` で箱の面が開く場合** (box 表示、`cap_mode = off`。どちらも `!isCapEnabled()`): 蓋が有効な間は、
  箱の面の蓋 (`cap_mode` の蓋) を数えるパスにだけ含める。表示は今のまま (箱の面は描かない)。
  - **負の level**: 箱の蓋は今、値が level より大きい側を塞ぐ。負の level の等値面 (Fo-Fc の負の peak) では、
    立体は値が level より**小さい**側なので、そのまま使うと周りの空洞を立体として数え、蓋が反転する。数える用の
    箱の蓋は、表示している等値面が囲む側 (level の符号で決まる) を塞ぐ。
  - **dust**: 隠した破片の箱の蓋まで数えると、見えない破片の断面が出る。箱の蓋の三角形も破片に入れて
    (頂点の key は既にある)、表示する破片の分だけを数える。mesh cache では箱の蓋に印を付け、表示からは外す。
- **`isosurf` の境界の鞍型セル** (`bdr_tris[5]` / `[10]`): 三角形を出すように直す (今は小さな穴が残る)。
  - `bdr_tris` は 1 面に最大 3 三角形だが、つながる側の鞍型 (六角形) は 4 つ要る。表の形から直す。
  - 対角のどちらをつなぐかは、面の 4 bit ではなく、セルの 8 bit の `iFlagIndex` に対する
    `mct::triangleConnectionTable` の辺のつなぎ方に合わせる (合わないと閉じない)。
- **marching cubes の中の曖昧な面**: 標準の表は、隣り合うセルが鞍型の面を共有する所で、まれに穴が開く。
  段階 0 で、実際の地図の `isosurf` についても境界の辺を数える。穴があれば pixel の筋になるので、頻度を見て、
  表を直す (曖昧さを解く版にする) か許容するかを決める。
- **`isosurf` の `bndry_*` の zone**: 切り口が開いたままなので、zone が有効な renderer には蓋を付けない (決定済み)。
  zone のかかった地図に蓋を付けるのは段階 5 で、やり方 (§6 の C) はそのときに決める。
- **数える用のデータは `display()` で遅れて作る**: scene の `clip_cap` を後から on にしても、renderer の cache は
  無効にならない。off の間に作った cache には数える用のデータが無い (`isosurf` の箱の蓋を含まない
  `m_meshCache`、`dsurface` の表示する頂点だけの buffer)。`display()` の中で「蓋が有効なのに数える用のデータが
  無い」を見て、そのときに作る (`isosurf` は箱の蓋付きで mesh cache を作り直す、`dsurface` は全体の buffer を
  足す)。蓋が off の間は作らないので、off のときの費用とメモリは今と変わらない。
- **`meshms` / `edtsurf` / MSMS / PLY の閉じ具合**: 未確認。段階 0 で「境界の辺 (1 つの三角形にしか属さない辺) の
  数」を数えて確かめる。開いている生成元は、直すか、蓋の対象から外す。

### 3.5 表面と同じ塗り方の蓋 (`clip_cap_mode = surface`)

蓋の**形**は stencil が決めるので、塗る mesh は切り口の形に合わせなくてよい。画面全体の四角の代わりに、
near 面の上の**規則的な格子**を描き、頂点ごとに色を付ける。

- **格子**: near 面のすぐ奥の平面の上で、renderer の箱が面と交わる範囲を覆う長方形を、`clip_cap_grid` の間隔で
  三角形に分ける。切り口の輪を追う処理も、多角形の三角形分割も無い (入力の mesh の質に依らない)。
- **頂点の色**: 格子の頂点の world 座標に対して、表面の頂点と同じ関数で色を求める。
  - 原子の色で塗る表面 (`dsurface` / `molsurf` の既定、`isosurf` の molecule): 一番近い原子の色
    (`AtomPosMap2::searchNearestAtoms` と `AtomColorMemo`)。切り口の縁で表面の色とつながる。
    - `dsurface` は「一番近い原子」の決め方を表面と揃える。表面の頂点は近傍探索ではなく、build のときに付いた
      原子の id を使い、その id は `|p - c| - r` (原子の半径を引いた距離) が最小の原子。蓋の格子の点には id が
      無いので新しく引くが、中心までの距離で引くと切り口の縁で表面と色がずれる。
      - `AtomPosMap2::searchNearestAtom` は中心までの距離の 1 点探索だけで、`DirectSurfRenderer` は
        `AtomPosMap2` を持っていない。`dsurface` に探索の構造を持たせ、半径を引いた距離で引く探索を足す
        (中心の距離で一番近い原子を引き、その距離 + 最大の半径の範囲の候補から `|p - c| - r` の最小を選ぶ)。
      - 探索の対象は、`showsel` ではなく、表面を作った原子 (`sel`) の全体。
  - 地図や静電ポテンシャルの値で塗る表面 (multigrad / potential): その点での値を `getScalarColor` /
    `MultiGradient` に通す。`getScalarColor` は `m_bRampAbove` が有効だと `pos + norm * m_dRampVal` を sample する。
    蓋の法線 (視点向き) を渡すと切断面より手前の値になるので、蓋では法線を 0 にして切断面の上の値を引く。`isosurf` を自分の地図の値で塗れば、ChimeraX の蓋と同じ「密度で塗った断面」になる。
- **作り直す時**: near 面が動くたび (回転、zoom、slab、中心の移動)。格子は 200 x 200 でも 4 万点で、色を求める
  のは 1 点あたり近傍探索 1 回か地図の sample 1 回なので、毎フレームでも数 ms の見込み (段階 2 の最初に測る)。
  重ければ、動かしている間は粗い格子にして、止まったら既定の間隔で作り直す。
- **制約**: 色は格子の頂点の間で補間されるので、原子の色の境目は格子の間隔だけぼける (表面の頂点の間隔と同じ
  程度にしておけば、表面の塗りと同じ見え方になる)。stencil の外の格子は描かれないだけなので、無駄は fill だけ。
- 頂点の色を求める点は立体の**内側**にある。「一番近い原子」は内側の点でも決まるが、表面から深い所では、
  表面には現れない埋もれた原子の色が出る。断面としては正しい見え方 (中の残基の色が見える)。

### 3.6 透明・pick・輪郭線

- **透明な表面**: veil のパスでも同じ手順 (数える → 塗る → 本体) で描く。蓋は表面と同じ alpha になる。
- **pick**: pick のパスに参加しているのは 3 つのうち `dsurface` だけ (`isPickSupported()`)。`dsurface` は pick の
  パスでも蓋を描き、「原子無し」の id を書く (描かないと、蓋をクリックしたときに立体の中や奥の物が選ばれる)。
  - 専用の最小シェーダーで、`discard` せずに depth と `o_Pick = uvec4(u_rend_idx, 0u, 0u, 0u)` を書く。名前 0 は
    pick の解釈で miss になる。既存の `trig_pick_frag.glsl` は名前 0 を `discard` する (名前の無い形は奥の物を
    隠さない、という規則) ので流用できない。蓋はこの規則の例外にする: 見えている不透明な面で、その奥に
    見えていない物を pick させないため。
  - color mask を止めて depth だけ書く方法は、`dsurface` より先に描かれた中の原子の id を消せないので使えない。
  `isosurf` と `molsurf` は今も pick に参加せず、表面越しに中の原子を pick できる。蓋が付いてもこの挙動は
  変えない (蓋越しにも pick できる)。pick への参加を変えるのは、この plan の対象外。
- **輪郭線**: 蓋の縁には足さない (表面の切り口の縁は今も線が無い)。必要になれば後で考える。
- **裏面**: 蓋が付けば、切り口から裏面は見えなくなる。片面のライティングはそのままでよい。

## 4. GUI と console

- **View pane**: Slab の行のそばに `Cap surfaces` のスイッチ (scene の `clip_cap`)。form-kit の `SwitchField`。
- **renderer の inspector** (`molsurf` / `dsurface` / `isosurf` の section): `Clip cap` (Solid color / Same as surface /
  Off)、`Cap color` (Solid color のときだけ)、`Cap grid` (Same as surface のときだけ)。form-kit の既存部品
  (`SelectField`、`ColorField`、`NumericField`) で組む。scene のスイッチが off の間も編集できる (効くのは on の間)。
- **ChX console** の `surface cap true|false`: scene の `clip_cap` を書く。`subdivision` は「renderer ごとの
  `clip_cap_grid` で決める」と warn して無視する。`offset` / `mesh` も warn して無視する。
- 新しい op は足さない (scene も renderer も既存のプロパティの op で書ける)。

## 5. 段階

済んだ分 (試作での確認、描画の基盤、scene のスイッチ、`isosurf` / `dsurface` の 1 色の蓋) は architecture に移した。
残りを、この順で進める。段階ごとに PR を分け、1 つマージしてから次に進む。

1. **閉じた mesh を渡す手当て** (§3.3): 今は蓋を描かないことで避けている場合に、蓋が付くようにする。
   - `isosurf`: 数える用の箱の蓋 (box 表示、`cap_mode = off`)、負の level、dust との整合、境界の鞍型セルの穴。
   - `dsurface`: `showsel` で絞ったときの、数える用の全体の buffer。
   - 数える用のデータを `display()` で遅れて作る。
   - 先に確かめること (試作で残したもの): 各生成元の mesh の閉じ具合 (`meshms`、`edtsurf`、実際の地図の `isosurf` の
     境界の辺の数、marching cubes の中の曖昧な面)、大きな表面 (数百万頂点) でのフレーム時間、Windows (D3D) での
     動作。開いている生成元は、直すか、蓋の対象から外す。
2. **表面と同じ塗り方の蓋**: §3.5 (`clip_cap_mode` に `surface` を足す)。格子を作る時間を最初に測る。
3. **`molsurf`、透明、pick、GUI、ChX**: `molsurf` は display list だけなので、数えるパス用に GPU の mesh を持たせるか、
   display list を数えるパスの状態で再生するかを、ここで決める。§3.6、§4。
4. **umbreon**: §6。umbreon の repo の変更と、cuemol2 の書き出しの変更。
5. **残り (要るものだけ)**: §6 の zone と POV-Ray。数えるパス用の、位置だけの最小のシェーダー (今は表面の
   通常のシェーダーを color mask で止めて使っている。フレーム時間の測定で要ると分かったら)。表面の箱が near 面と交わらない
   フレームで数えるパスを飛ばすこと (今は毎フレーム行う)。

## 6. 外部レンダラーと、後で足すもの

### umbreon (ray trace の画像)

stencil は画面の描画の仕組みなので、umbreon には出ない。**umbreon に、同じ数え方の蓋を別に実装する**
(umbreon の repo の変更が要る)。CPU で蓋の形の mesh を作って渡す方法は、A の弱点 (`isosurf` で失敗する) を
そのまま持ち込むので採らない。

umbreon の今 (`/Users/user1/proj64/umbreon`、79cebda): 一次光線の t の範囲を `[clipNear, clipFar]` に詰めて切る
(`shading/transparency.hpp` の `clipRangeT`)。切られた pixel には印 (`clipCut`) を付けている。影・AO・GI の光線は
切らない。蓋は無い。

足すもの:
- **数える**: 蓋を付ける geometry に印を付けて渡す。一次光線ごとに、その geometry との交点を `clipNear` より奥で
  全部数え (far では止めない)、奇数なら「その pixel は蓋」とする。画面の stencil と同じ判定になる。
  交点を全部数えるには、Embree の filter 関数で数えるか、交点から先へ光線を打ち直す。
- **塗る**: 蓋の pixel は、`clipNear` の位置の、視点を向いた平面として shade する。
  - `solid`: geometry に付けた蓋の色。
  - `surface`: cuemol2 が §3.5 と同じ格子 (頂点の色付き) を「蓋の塗り」として渡し、umbreon は蓋の点で格子の色を
    引く (格子は clip 面の上にあるので、光線との交点がそのまま蓋の点)。画面と同じ色の出方になる。
- **蓋の点からの二次光線**: 影・AO の光線は今は切らないので、そのままだと、切り取られた手前の部分が蓋の上に
  影を落とし、蓋が真っ暗になる (蓋の点は立体の内側にある)。蓋の点から出る二次光線は、clip 面より手前の
  geometry を無視する (決定済み)。
- **切り口の輪郭線**: 蓋と表面の境目に線を引くかは、既存の `clipCut` (切り口に輪郭線を出さない処理) と合わせて
  決める。
- cuemol2 側 (`UmbreonDisplayContext`): 蓋を付ける renderer の mesh に印と色を付けて渡す。`showsel` で絞った
  表面と `isosurf` の box 表示は、§3.3 と同じく「数える用の閉じた mesh」を渡す (表示用とは別の、見えない
  geometry として)。

umbreon に入るまでは、ray trace した画像には蓋が出ない (render のダイアログで伝える)。

### POV-Ray

閉じた mesh は `inside_vector` を付ければ `intersection { mesh2 {...} plane {...} }` で POV-Ray 自身が断面を塞ぐ
(1 色)。書き出しの変更だけで済む見込み (未確認)。既定では POV-Ray は slab で切らないので、優先度は低い。

### `isosurf` の zone の切り口

C (地図を面で切る marching squares) なら、sample ごとに zone の内外を見られるので、開いた mesh でも蓋の形を
作れる。必要になったら、zone のかかった `isosurf` だけ C で形を作る。

## 7. 向きの自由な clip 面との関係

[261108 の plan](261108-clip-planes-and-caps-plan.md) の面 (カメラの near / far、シーンの front / back) の蓋も、この plan の
方法で描く。261108 の §3.3 (CPU で蓋を作る) は、この方法に置き換えた: シーンの面では、数えるパスにその面の
`discard` をかけ、塗るパスでは画面全体の四角の代わりに「その面の上の大きな四角」を通常の depth で描く。
設定 (scene の `clip_cap`、renderer の `clip_cap_mode` など) と閉じた mesh の手当ては、この plan のものを共有する。
261108 は、この plan が先に入っている前提。

## 8. テスト (最小、残りの分)

- **C++ (gtest)**:
  - 数えるパスに渡す mesh が閉じていること: `isosurf` の full 表示と、box 表示 + 数えるパス用の箱の蓋で、
    どの辺もちょうど 2 つの三角形に属する (鞍型セルの修正が壊れると気付く)。負の level でも閉じ、箱の蓋が
    等値面の囲む側に付くこと (蓋の反転に気付く)。`dsurface` で `showsel` を絞っても、数えるパス用の buffer は
    全体のままであること。
  - `surface` の格子の頂点の色が、同じ位置の表面の頂点と同じ関数の結果になること (原子の色の 1 件)。
- **tritium**:
  - ChX の `surface cap true` が scene の `clip_cap` を書くこと (1 件)。
- 見た目 (蓋の縁、AO、透明、pick) はユーザーの目視で確かめ、テストにしない。

## 9. 決めたこと、決めること

決めたこと (2026-12-06。実装した分の決定は architecture に書いた):
- 蓋は 1 色 (`solid`) と表面と同じ塗り方 (`surface`) を renderer ごとに選べるようにする。
- `showsel` で絞った表面には、立体全体の断面を出す (§3.3)。
- zone (`bndry_*`) のかかった `isosurf` には、蓋を付けない (段階 5 まで)。
- umbreon には蓋の機能を別に実装し、蓋の点からの二次光線は clip 面より手前の geometry を無視する (§6)。
- pick の蓋は、今 pick に参加している `dsurface` だけ。整数版のシェーダーで描く (§3.6)。
- 261108 の plan の §3.3 (CPU の蓋) は、この方法に置き換えた (§7)。

段階 1 の確認の結果で決めるもの: marching cubes の中の曖昧な面を直すか、開いている生成元の扱い (§3.3)、
新しい scene の `clip_cap` の既定を on にするか。
