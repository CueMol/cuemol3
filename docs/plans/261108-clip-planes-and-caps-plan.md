# scene とカメラに付いた clipping plane (ChimeraX の `clip`)

Status: **未実装 / 着手の条件あり**。ChimeraX の `clip` (near / far / front / back の 4 枚の面、model ごとの切り替え) と
同等のことを、CueMol3 でできるようにする。

renderer ごとに固定した面 1 枚で切ることと、その蓋は実装済みで ([renderer-clip-plane](../architecture/renderer-clip-plane.md))、
この plan はその基盤 (シェーダーの `discard`、pick、CPU の当たり判定、蓋、umbreon) を使う。足りないのは、
**scene とカメラに付いた面**、それを全部の renderer に効かせること、ChX の `clip`、GUI。

**着手の条件**: ChX のためだけに入れず、renderer ごとの面とは別に GUI でも役に立つことを確かめ、ユーザーの判断を
得てから着手する。見込む用途は、scene 全体を 1 枚の面で切る断面の図と、薄く切り出してモデルを見る表示 (今の slab は
奥側を切らずに fog で薄めるだけ)。

関連:
- 図作りのコーパス (リポジトリの外の `/Users/user1/proj64/chx-compare/figcorpus/`) で `clip` は「未対応」の ERROR に
  なっている (trimmings の `symclip`、`centersel`、`cootmode_white`、`caps_on` / `caps_off`)。
- [console-chimerax-dialect](../architecture/console-chimerax-dialect.md)、[slab-surface-cap](../architecture/slab-surface-cap.md)。

---

## 1. ChimeraX の `clip`

確かめたもの: `/Users/user1/ext/ChimeraX` の `docs/user/commands/clip.html`、`src/bundles/graphics/src/` の
`clipping.py`・`view.py`・`opengl.py`。

```
clip [near d|off] [far d|off] [front d|off] [back d|off] [position point-spec] [axis vector-spec] [coordinateSystem model-spec]
clip off | ~clip
clip list
clip model model-spec [on|off]
```

- **near / far**: 視線に垂直で、**カメラに付いている** (`CameraClipPlane`)。回転しても画面の中で同じ奥行きに残る。
- **front / back**: **scene に付いている** (`SceneClipPlane`)。scene と一緒に回り、向きは自由 (`axis`、既定は作った
  ときの視線の向き)。
- 距離は Å。near / far は視点から遠ざかる向きが正。基準は `position` があればその点、無ければ今の面の位置、面を新しく
  有効にするときは表示中の物の箱の中心。面を off にすると位置は忘れる。
- 引数無しの `clip` は `clip front 0` と同じ。`clip list` は、今の面を再現するコマンドを log に出す。
- `clip model #1 off` は、その model を front / back で切らないようにする (near / far には効かない)。

## 2. 面の持ち方

- **scene の面 (front / back)**: `Scene` に持つ。1 枚 = 名前、有効か、法線と面上の点 (world 座標)。`.qsc` に保存し、
  既定 (面無し) は書かない。
- **カメラの面 (near / far)**: `Camera` に持つ。1 枚 = 有効か、視点の中心からの奥行きの差 (Å、遠ざかる向きが正)。
  カメラと一緒に保存し、カメラの適用・animation (`CamMotion`) でも扱う。ChimeraX は「カメラからの距離」で持つが、
  今の slab と同じ「中心からの差」にし、ChX からは作るときに直す。
- **slab** はそのまま残す (投影の near / far と fog)。near / far の面は、その内側をさらに切る。ChX で作るときは、slab が
  面より狭ければ広げる。
- **renderer ごとの切り替え**: renderer の property `clip_by_planes` (boolean、既定 true)。false なら front / back で
  切らない (near / far は常に切る)。ChimeraX は model ごとだが、CueMol の表面は object の renderer なので、
  「表面だけ切って原子は切らない」に renderer ごとのほうが合う。

## 3. 切ることと蓋

- `Scene` が renderer を描く前に渡す面の配列 (今は renderer 自身の面だけ。`displayRendImpl`・`displayPick`・
  `processHit` の 3 か所) に、その renderer に効く scene とカメラの面を足す。`DisplayContext::setClipPlanes` は
  呼ばれた時点の model-view で local 座標の面を eye 座標に直すので、world の面は renderer の `xformMat` を戻した
  local 座標に、カメラの面も同じ座標に直して渡す。
- **枚数**: シェーダーの配列は 4 枚分 (`DisplayContext::MAX_CLIP_PLANES`)。renderer の面 1 枚と near / far / front / back
  を全部使うと 5 枚になるので、配列を増やす。
- **蓋**: 今は「1 枚の面の蓋が、自分の面では切られない」形。複数枚では、面ごとに数えて塗ることを繰り返し、
  **蓋をほかの面では切る**処理を足す (`DisplayContext::setClipPlaneMode` は全部の面を一度に切り替えるので、
  数える面を選べるようにする)。球・棒の蓋 (式) も同じ。
- 面の蓋の色と塗り方は renderer の `clip_cap_mode` などをそのまま使う。蓋を scene の `clip_cap` に従わせるかは決める
  こと (§6)。
- **umbreon**: group (= renderer) ごとの面を既に受け取るので、その renderer に効く面を渡す形にする。`clip_by_planes` が
  false の renderer には渡さなければよい。group に複数枚の面と蓋を渡せるかは、着手時に umbreon 側を確かめる。

## 4. op と GUI

- **op** (1 回の op = 1 回の undo): `set_clip_plane {name, enabled, normal?, point?, offset?}`、`clear_clip_planes`、
  `list_clip_planes`。`clip_by_planes` と `clip_cap` は既存の `set_node_prop` で書く。
- **GUI**: View pane に「Clipping」の項目 (front / back の有効、今の視線の向きで置き直すボタン、位置の数値、near / far の
  有効と数値)。renderer の property に「Clip by planes」。マウスで面を動かす操作は扱わない。

## 5. ChX console

- `near` / `far`: 中心からの差に直してカメラの面を作る。基準は §1 のとおり。
- `front` / `back`: scene の面を作る。法線は `axis`、無ければ今の視線の向き。`coordinateSystem` があればその model の
  座標で読む。
- `off` (面ごと、全体)、`~clip`、引数無し、`clip list` (再現するコマンドを出す)。
- `clip model <spec> on|off`: spec が指す renderer の `clip_by_planes` を書く。

## 6. 段階、決めること

段階 (PR を分け、1 つマージしてから次へ): 1. 面と切る処理、op、ChX の `clip`。2. 複数枚の蓋。3. GUI。4. umbreon。

決めること:
1. カメラの面を `Camera` に持つ (推し: 図の視点の保存で切り方も戻る) か、`View` に持つ (保存しない) か。
2. renderer ごとの `clip_by_planes` でよいか。
3. scene とカメラの面の蓋を、slab の蓋と同じく scene の `clip_cap` に従わせるか、renderer の面と同じく常に付けるか。
   ChX の `surface cap` は `clip_cap` を書くので、従わせるほうが ChimeraX に近い。

## 7. テスト (最小)

- **C++**: scene の面、カメラの面、`clip_by_planes` が `.qsc` の往復で残り、既定値は書かれないこと。
- **tritium**: ChX の `clip near -10 far 10 position <点>`、`clip front 0 axis x`、`clip model #1 off`、`clip list` が出す
  op の列と、`clip list` の出力をそのまま流すと同じ面になること (1 件にまとめる)。
