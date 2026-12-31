# PyMOL の状態と CueMol の対応 (PyM コンソール / PSE importer)

PyMOL の状態を CueMol に写す経路は 2 つある。

- **PyM コンソール** (`tritium/react-gui/src/plugins/pymol-console/`): PyMOL のコマンドを 1 行ずつ op に変える
  ([console-pymol-dialect.md](console-pymol-dialect.md))
- **PSE importer** (`src/modules/importers/PSEFileReader.cpp`): PyMOL が保存した最終状態 (`.pse`) を一度に写す

コードは共有しないが、写し方はこの表で揃える。どちらかを変えるときは両方をこの表に合わせ、pym-compare
(`~/proj64/pym-compare`) の 2 経路 (PyM コンソールの `tools/run_stage_b.sh`、PSE の `tools/run_stage_pse.sh`) で
画像を比べる。両方が同じように PyMOL と違えば描画側の差、片方だけなら写し方の差。

PyMOL の完全な再現は目標にしない (PyMOL の利用者が CueMol を使えることが目的)。

## 表現

renderer は object x 表現ごとに 1 つで、名前は `pym:<rep>`。PSE で読んだ scene も PyM コンソールで続けて
`hide sticks` や `set stick_radius` が効く。

| PyMOL | CueMol | 備考 |
|---|---|---|
| sticks | `ballstick` + `StickBallStick` (`pym:sticks`) | 球と円柱が同じ半径なので円柱の断面が出ない (PyMOL の stick) |
| spheres / nb_spheres | `cpk` (`pym:spheres`) | nb_spheres は結合の無い原子だけ |
| cartoon | `ribbon` (`pym:cartoon`)、核酸は `tube` (`pym:nucltube`) と `nucl` (`pym:nucl`) | CueMol の ribbon は核酸を描かない。PyMOL の核酸の cartoon (P を通る筒と、塩基対ごとの梯子の横木) を 2 つで描く: 筒は `tube` (style `PymNuclTube`: pivot P、丸い断面)、横木は筒を描かない `nucl` (`DefaultNucl,PymNucl`: `show_tube=false`、細い棒 `base_size` / `base_thick` 0.25)。`nucl` は横木を pivot (P) の色で塗るので、`pym:nucl` の paint だけ `elem P -> 塩基の炭素の色` を前に足す (筒は P の色、横木は炭素の色で、PyMOL の既定と同じ)。炭素の色は作るときに読む (`PerAtomColoring::getColorCode`、op `get_atom_color`) ので、後で塩基を塗り直しても横木は変わらない。横木は 1 本 1 色 (PyMOL は原子の色のグラデーション)。原子ごとの cartoon の型 (`cartoon tube` など) は下記 |
| ribbon | `tracestick` (`pym:ribbon`) | CA を直線でつなぐ trace |
| lines / nonbonded | `simple` (`pym:lines`) | lines は結合のある原子、nonbonded は結合の無い原子 |
| surface | `dsurface` (`pym:surface`) | 下記 |
| dots | `dsurface` を点で (`surftype=vdw`、`drawmode=point`) | |
| labels | `*namelabel` (`pym:labels`) | PSE は `REP_LABELS` の立った原子だけ (`hide labels` は文字列を残す) |
| distance / angle / dihedral | `atomintr` (計測の object の名前の renderer) | 線の色は `dash_color`、無ければ object の色。PSE は計測を、表示している最初の molecule に付ける (座標で持つので host はどれでもよい。表示している molecule が無いときだけ、host 用の空の molecule `measurements` を作る) |

- **surface**: `dsurface` の `sel` (形を計算する原子) は `protein or nucleic`。PyMOL は溶媒・リガンド・イオンを
  表面の計算に入れない (手元の PyMOL で、全原子と polymer だけの表面が同じ画像になる)。show / hide は `showsel`
  (表示する原子) を編集するので、一部を隠しても形は変わらない。PSE では surface の flag が立った原子を `showsel`
  にする。MolSurfObj (作ったときに一度計算して保存するメッシュ) は使わない。
  - 原子ごとの `transparency` (`set transparency, 0.5, sel`) は、値ごとに `dsurface` を分けて写す。分けるのは
    `showsel` だけで、`sel` (形) は同じなので、形は 1 つの表面のまま。最初の renderer が `pym:surface`、ほかは
    `pym:surface2`、`pym:surface3` ... (PyM コンソールの `show` / `hide surface` は `pym:surface` だけに効く)。
  - 原子ごとの `cartoon_transparency` は写さない (警告に出す)。spline の renderer を分けると、1 残基だけの部分
    (コーパスの用例は点在する変異残基) が描かれなくなるため。
- **結合**: CueMol の topology (`applyTopology`) は残基の型と pivot も決める (cartoon と selection が使う) ので
  今までどおり作り、その後で PSE の結合の表 (object data の `[6]`、`[原子, 原子, 次数, ...]`) を読む。CueMol に
  無い結合 (辞書に無いリガンド) を足し、すべての結合に次数 (2 二重、3 三重、4 芳香族) を付ける。PyMOL の
  `valence` は既定で on なので、`pym:sticks` は二重・三重結合を描く (`valbond_mode type1`。`valence` が 0 なら
  描かない)。PyM コンソールも sticks を作るときに同じにする。CueMol が作ってセッションに無い結合は消さない。
- **lines / nonbonded / nb_spheres**: PyMOL は `show nb_spheres` などで selection の全原子に flag を立て、描くときに
  結合の有無で絞る。PSE importer は `applyTopology()` の後の `getBondCount()` で、PyM コンソールは選択式
  (`NONBONDED`) で絞る。
- **原子ごとの cartoon の型** (PSE は原子の record の `[23]`):
  - タンパク質の cartoon の原子がすべて `tube` なら、`pym:cartoon` を `tube` renderer で作る (PyM コンソールの
    `cartoon tube` と同じ)。太さは `cartoon_tube_radius` (PyMOL の既定 0.5)。
  - `skip` の原子は cartoon から外す。
  - 一部だけの `tube` / `loop`、`oval` / `rectangle` / `dumbbell` / `arrow` は ribbon で描き、警告に出す。
    renderer を分けると、spline の renderer は selection の端を CA で止めるので、境界が 1 残基ほど切れる。
    コーパスで一部だけ使うのは 1 セッション (loop) なので分けない。
- **`cartoon_side_chain_helper`**: on なら、sticks と lines の selection から、cartoon が描く残基の主鎖を外す。
  式は PyM コンソールと同じ (`(shown) and not ((cartoon) and not (bysidech (cartoon)))`) なので、開いた後の
  コンソールは元の selection として読む。

## 色

PyMOL の色は原子のもので、どの表現も同じ色を描く。CueMol では分子 (MolCoord) の `coloring` を原子ごとの色の表
`PerAtomColoring` (C++ `importers`) にし、各 renderer は `* -> $molcol` の paint coloring でそれを読む。仕様は
[console-pymol-dialect.md](console-pymol-dialect.md) の「原子の色」。

- PSE: 全原子の色を表に書く。renderer の selection と表の保存は原子の名前で書く (QDF は読み直すと原子 id を
  振り直すため。selection は `MolCoord::toAtomNameSel`)。
- 色番号: PyMOL の色表 (`PSE_colors`)、`0x40RRGGBB` の直接色、PSE の `"colors"` リスト (`set_color` の色)。
  負の番号 (ramp など) は白。
- 表現ごとの色設定 (`cartoon_color`、`stick_color`、`sphere_color`、`surface_color`、`line_color`) は、その
  renderer の paint の先頭に `* -> 色` を入れる (`cartoon_color` は `nucltube` と `nucl` にも)。`-1` (default) は入れない。

## 設定

PyMOL の設定は全体の値と object ごとの値を持ち、表現を描くときに読む。CueMol では表現の renderer の property に
写す。PSE は既定値と違う設定だけを保存するので、PSE importer は保存されている設定だけを書く (object ごとの値
(ObjectMolecule の Object data [8]) が全体の値より優先)。

| PyMOL | CueMol |
|---|---|
| `stick_radius` | `pym:sticks` の `bondw` と `sphr` |
| `sphere_scale` (原子ごとの値も)、原子の `vdw` | `pym:spheres` の `vdwr_*` (object の倍率) と、それと違う原子の半径 (vdw x scale) を `vdwr_scheme` に |
| `stick_ball` / `stick_ball_ratio` / `stick_h_scale` | `pym:sticks` の `sphr_scheme` (元素ごと)。水素への結合は細くしない ([console-pymol-dialect.md](console-pymol-dialect.md) の「球の大きさ」)。PSE の原子ごとの `stick_ball` は写さない (警告に出す) |
| `cartoon_highlight_color` | `pym:cartoon` の `helix_usebackcol` / `helix_backcol` と `sheet_usesidecol` / `sheet_sidecol` (helix の内側と sheet の縁) |
| `cartoon_tube_radius` | tube の `pym:cartoon` と `pym:nucltube` の `section.width` |
| `surface_type` | `pym:surface` の `drawmode` (0 fill、1 point、2 line) |
| `label_outline_color` | `pym:labels` の `outline_color` と `outline_width` 1 px (PyMOL の縁取りの太さ)。`-1` (default) は縁取り無し |
| `label_font_id` | `pym:labels` の `font_name` / `font_weight` / `font_style` (5-8 sans、9-10 と 15-16 serif、11-14 mono、bold / oblique) |
| `label_position` | `pym:labels` の `dispx` / `dispy`。Å を、PSE の視点の縮尺 (PyMOL の画面の高さ `"main"` / zoom。画面無しで保存したセッションは高さ 600 とする) で px にする。後の zoom には追従しない。z は無視 |
| `stick_transparency` / `sphere_transparency` / `cartoon_transparency` / `transparency` | `pym:sticks` / `pym:spheres` / `pym:cartoon` (と `pym:nucltube`、`pym:nucl`) / `pym:surface` の `alpha` (= 1 - transparency) |
| `line_width` | `pym:lines` の `width` |
| `solvent_radius` | `pym:surface` の `proberad` |
| `bg_rgb` | scene の背景色 (PSE に無ければ PyMOL の既定の黒) |

| `label_size` / `label_color` | `pym:labels` の `font_size` / `color`。`label_color` は計測の数字 (`atomintr` の `labelcolor`) にも |
| `label_digits` / `label_distance_digits` (PSE は angle / dihedral も) | 計測の `digits` (小数の桁数)。`-1` なら `label_digits` |
| `dash_width` | 計測の `width` |
| `dash_gap` 0 | 計測の `stipple0` -1 (実線)。0 以外の間隔は写さない |

### ラベルと計測の既定

PyMOL の既定の見た目を、両方の経路で同じ値にする。PSE は style (`data/cuemol3_style.xml`) を付け、PyM コンソール
は作ったときに同じ値を書く (コンソールの計測は GUI のマウスの計測と同じ label set に入るので、style は変えない)。

- ラベル (`PymLabel`): 14 px、原子を中心に置く (`halign center` / `valign middle`)。
- 計測 (`PymAtomIntr`): 数字は 14 px、小数 1 桁 (PyMOL の `label_digits` 1)、線の幅 2.5 px (`dash_width`)。
- 文字の色: PyMOL の `label_color` の既定 `front` (背景の反対の色)。作るときの背景の明るさで、明るければ黒、
  暗ければ白にする。後で背景を変えても追従しない。
- 計測の数字は、線と別の色を持つ (`AtomIntrRenderer` の `labelcolor`。既定のままなら線の色 `color` で描く)。
  PyMOL は線が黄色、数字が `label_color` なので、白い背景で黄色の数字が見えなくならないように。
- 計測の数字と線の表示は、計測の object の header の表現の flag (`[3]`、bitmask) から読む。labels の bit が
  `showlabel`、計測の種類の線の bit (dashes / angles / dihedrals) が落ちていれば renderer を非表示にする
  (PyMOL は線だけ隠して数字を出せるが、CueMol は両方を隠す)。

PyM コンソールだけが写す設定 (`label_*`、`valence`、`cartoon_highlight_color` など) は
[console-pymol-dialect.md](console-pymol-dialect.md) の表。

## 視点

PyMOL の 18 要素の view (`get_view` / `set_view`、PSE の `"view"` は同じ値を 25 要素で持つ: 4x4 の回転、camera の
位置、origin、front / back、orthoscopic flag) を、どちらも同じ式で CueMol の camera にする
(`viewMatrix.ts` `pymolToCam`、`PSEFileReader::procViewSettings`): 中心は origin から camera の xy のずれを引いた点、
距離は camera の z、slab は front / back のどちらも切らない幅、zoom は `2 d tan(fov / 2)`、flag が正なら orthoscopic。

## map と mesh / surface

PyMOL の map (ObjectMap) はデータ、mesh (ObjectMesh、`isomesh`) と surface (ObjectSurface、`isosurface`) は
map から作った等値面の表示で、CueMol の map の object と、その上の renderer の関係に当たる。PSE には map の
格子の値そのものが入っているので、元のファイルが無くても読める。

- map: 最初の state の値 (Field、最後の軸が最も速い並び) から `DensityMap` を作る。
  - 結晶の map (CCP4 から読んだもの): 格子定数、空間群 (名前から)、格子の分割数 (div)、範囲の開始 (min)。
    `map_trim` で切り取った一部の範囲も、開始の位置で表せる。
  - 原点と格子の間隔を持つ map (`map_new`、静電ポテンシャル): 間隔 x 分割数の箱を cell (P1) とし、原点を
    `setOrigin` で持たせる。この種類も PSE の結晶の欄にダミー (1 A、空間群無し) を持つので、原点と間隔が
    あるかどうかで見分ける。
  - PyMOL の map の disable は map の枠を隠すだけで、mesh は見えたまま。CueMol は object を隠すと renderer も
    消えるので、map の object は常に表示にする。
- mesh は `contour`、surface は `isosurf` の renderer を、元の map の上に mesh の名前で作る (PyM コンソールの
  `isomesh` / `isosurface` と同じ)。色は object の色。
  - レベル: PyMOL の level は map の値 (CCP4 の map は PyMOL が読み込み時に正規化しているので σ と同じ)。
    renderer の `level` (map の値) に入れる。
  - 範囲: PyMOL が描いた範囲 (extent の最小・最大) を、その中心と、最も長い辺の半分の立方体にする。
  - carve: PSE は carve に使う原子を座標の一覧で持つ。座標が一致する原子を探し、その molecule と原子の名前の
    selection を `bndry_molname` / `bndry_sel` に、carve の幅を `bndry_rng` に写す。PyMOL の carve の selection は
    scene 全体で評価されるので、別の molecule の原子 (非表示の copy など) も入っていることがある。CueMol は 1 つの
    molecule で carve するので、表示している molecule、mesh の範囲の中の原子が多い molecule の順に選ぶ。
- 読む state は最初の 1 つ (他は警告)。gadget (colour ramp) は読まない。
- 大きな map: PSE の値は pickle の list なので、読み込みは 1 点ずつ C++ の値になる (1760 万点の map で 10 秒
  程度)。map を作る前にこの list を読むのは今までも同じで、増えるのは float の配列 1 つ分。

## その他

- `disable` した object は PSE の object の `visible` で読み、非表示にする。disable された group (と、その中の
  group) に入っている object と計測も非表示にする。group 自体は作らない (PyM コンソールの group の状態は
  コンソールの worker の中にあり、ファイルの読み込みからは触れない)。
- **state**: object の `state` 設定 (無ければ全体の `state`) の state を読む。state が 1 つしか無い object は、
  全体の `state` が何であっても それを読む (PyMOL の `static_singletons` の既定)。無い state なら最初の state。
  他の state は読まず、警告に出す。
- **named selection**: PSE の selection (object ごとの原子の番号の一覧) を、scene の named selection (原子の名前の
  式、scene の style set `default`) として作る。開いた後のコンソールで `show sticks, domainA` が効く。
  - `_` で始まるもの (PyMOL の内部用) と `sele` は作らない。
  - CueMol にすでにある名前 (`helix`、`water` などの macro) は、その意味を変えないように作らず、警告に出す。
  - CueMol の named selection は scene のすべての molecule で評価されるので、別の molecule の原子にも当たる
    もの (同じ名前の原子を持つ copy など) は作らず、警告に出す。
- 代替配座 (altloc) は原子の `confID` にする (同名の原子が改名されず、`dsurface` の代替配座の除外が効く)。
- PSE の中で読めない object (中身の配置が想定と違う) は、その object だけ飛ばして警告する。原子の無い
  pseudoatom、組の無い distance は何も作らない。

## PSE importer が読めなかったもの

PSE importer は、読めなかったものを飛ばして読み込みを続け、何を飛ばしたかを警告として返す
(`PSEFileReader::getWarnings`、種類ごとに 1 行)。「エラー無しで開けた」が「全部読めた」と区別できるようにするため。

- 対象:
  - 読まない種類の object (CGO、alignment、gadget (colour ramp) など)
  - 読めずに飛ばした object
  - 読まなかった state
  - ribbon で描いた cartoon の型 (一部だけの tube / loop、oval など)
  - 作らなかった named selection
  - 原子の表現のうち描かないもの (mesh、ellipsoids)
  - 描くときに PyMOL が決める色 (ramp など。白にする)
  - 原子ごと・結合ごとの設定 (`unique_settings`)
  - 見た目に効くが写していない設定
- 写していない設定は、PyMOL の既定値と違うときだけ数える (セッションは既定値のままの設定も持つことがある)。
  対象は `PSEFileReader.cpp` の `UNMAPPED_SETTINGS` の表で、設定を写すようにしたら表から外す。`valence` のように
  既定が on で、CueMol が描かない差は、ほぼすべてのセッションで出てしまうので入れない。
- 経路: worker の `readSceneFile` (`loadScene.ts`) が reader の `getWarnings` を読み (持つ reader だけ)、
  `loadScene` と `openSceneFile` の結果の `warnings` に載せる。GUI の「開く」は通知 (warning) に出し、コンソールの
  `load x.pse` (quiet で開く) は warning の行として出す。pym-compare の `pse_runner.py` はこれを log の warnings
  に入れる。

## 既知の差

- `.pse` を開く `openSceneFile` は CueMol2 `.qsc` 互換のため CueMol3 の look (AO / AA、ribbon の幅) を入れない。
  pym-compare の PSE 列と PyM コンソール列の見た目の差のうち、陰影と ribbon の幅はこれによる。
- PyMOL の視点の前後の clip (front / back) は写さない。CueMol の View は slab の奥の端で fog が 100% になるので、
  手前の clip に合わせて slab を縮めると奥が背景に溶ける。手前の構造が視界を塞ぐ画像 (コーパスで 1 枚) は
  そのまま。
- PyMOL の分子の他の state、CGO object は PSE からは読まない。PyM コンソールは
  最初の model だけを読み、`multiplex=1` / `split_states` で model ごとの object にする
  ([console-pymol-dialect.md](console-pymol-dialect.md))。
