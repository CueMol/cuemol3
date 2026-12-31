# 原子 -> 数値の関数オブジェクト (`ScalarScheme`)

色の「原子 -> 色」の関数オブジェクト (`ColoringScheme`) と同じ形の、「原子 -> 数値」の class 群。
`ballstick` (と subclass の `anisou`) の球の半径、`cpk` の半径、`tube` (と subclass の `nucl`) の太さを、原子ごとに
決める。

## 1. class

`src/modules/molstr/` の `ScalarScheme.{hpp,cpp}`、`PaintScalar.{hpp,cpp}`、`RampScalar.{hpp,cpp}`。

`getAtomValue(pAtom, value)` は、値を持たない原子に false を返す。`start` / `end` は描画の前後に呼ばれる。
値の単位は Å。

| class | 内容 | 値を持たない原子 |
|---|---|---|
| `DefaultScalar` | property なし。「数値の property に従う」という意味。scheme の property の既定 | 全部 |
| `UniformScalar` | `val`。全原子で同じ | なし |
| `ElemScalar` | 元素ごとの `val_H/C/N/O/S/P/X` に `factor` を掛ける | なし |
| `PaintScalar` | (選択文, 数値) の列。先に一致したものが勝つ | どの行にも一致しない原子 |
| `BfacScalar` | B-factor か occupancy (`source`) を値の範囲に写す | なし |
| `DistScalar` | 分子の中心 (`getCenterPos`) からの距離を値の範囲に写す | なし |
| `AtomPropScalar` | 原子の数値の property (`propname`) の値に `factor` を掛ける。`convert=linear` なら範囲に写してから掛ける | その property が無いか、数値でない原子 |

- 範囲への写し方は、後の 3 つの共通の親 `RampScalar` (abstract) が持つ。subclass は原子の量を返すだけ。
  量の出どころごとに class を分けたのは、要る property が違い、1 つにまとめると使わない property が並ぶため。
  - `auto`: 量の範囲。`none` は `lowpar` / `highpar`、`mol` は分子の全原子、`rend` は renderer が描く原子、`pivot` は
    主鎖の renderer が描く残基の pivot 原子から取る (pivot を持たない renderer では `rend` と同じ)。量を持つ原子だけを使う。
  - `lowval` / `highval`: 範囲の両端の値。範囲の外は端の値に留める。
  - `curve`: `linear` は両端を結ぶ直線。`mean` は平均で折れる 2 本の直線で、平均での値が `midval`。平均は自動範囲の
    ときだけ分かるので、`auto=none` では `linear` になる。
  - 幅 0 の範囲では、`linear` は両端の値の中間、`mean` は `midval`。
- **property 名と `PaintScalar` の行の属性名に `value` / `type` を使わない。** XML の読み込みはこの 2 つを node 自身の
  値と型として扱う (`LDOM2Stream.cpp` の `startElement`) ので、書き出されても読み戻されない。
- **scheme の中に別の scheme を入れる property は持たせない。** object 型の既定値は class で 1 個を共有するので、
  中を書き換えるとほかの renderer も変わる。`DefaultScalar` は property が無いので、共有されても問題ない。
- `PaintScalar` は `PaintColoring` と同じ列の編集 (`append` / `insertBefore` / `changeAt` / `removeAt` / `clear`) を
  持ち、1 つずつ undo に記録する。`PaintColoring` とはコードを共有しない (動いている側を作り変えないため)。

## 2. renderer の property との関係

| renderer | 数値の property | scheme の property |
|---|---|---|
| `ballstick`、`anisou` | `sphr` | `sphr_scheme` |
| `cpk` | `vdwr_*` | `vdwr_scheme` |
| `tube`、`nucl` | `section.width`、`putty_*` | `width_scheme` |

描画は scheme だけを見る。値は `ScalarEvaluator` が次の順で決める。

1. property に付いている scheme に聞く。
2. false なら、数値の property から作った内部の scheme (`sphr` -> `UniformScalar`、`vdwr_*` -> `ElemScalar`、`tube` は §4) に聞く。

負の値と NaN は 0 にする。内部の scheme は描画の開始時に作って終わりに捨てる。外には見せない。

- **数値と scheme は互いに書き換えない。** 数値を書いても scheme は外れず、scheme の値を持たない原子だけが変わる。
  数値だけの状態に戻すには scheme の property を reset する。数値は style の適用、scene の読み込み、inspector の
  drag の preview、animation からも書かれ、後の 2 つは undo に記録されない。数値の書き込みで scheme を外すと、
  戻せない形で失われる。
- 保存、style、undo は `coloring` と同じく object 型の property の普通の経路を通る。scheme が既定のままなら
  file には何も書かれない。

- **scheme が値を持たない原子は、消えも既定値にもならず、renderer 自身の数値で描く。** `PaintColoring` で一致しない原子が
  `defaultcolor` になるのと同じ。一部の原子だけを変える指定が、残りの原子の見た目を変えないようにするため。

例: `cpk` に「リガンド -> 2.0」の `PaintScalar` を付けると、ほかの原子は `vdwr_*` の元素ごとの半径のままになる。

```xml
<renderer type="cpk" ...>
  <vdwr_scheme type="PaintScalar">
    <paint sel="ligand" val="2.0"/>
  </vdwr_scheme>
</renderer>
```

## 3. 描画

- `ballstick`: display list、shader、座標 texture の 3 経路と、二重結合の副線の位置 (両端で別の値)。
- `anisou`: 楕円体の倍率に使う。
- `cpk`: 同じ 3 経路と、Fast GI の `collectOccluderBounds`。これは描画の外から呼ばれるので、自分の
  `ScalarEvaluator` を使う。
- scheme の property とその中の変更は `ScalarScheme::isChanged` で見分け、表示を作り直す。
- 座標だけの更新では半径を作り直さない (`DistScalar` や距離を使う選択文の値は古いままになることがある。色と同じ)。

## 4. `tube` の太さと putty

- scheme は `TubeSection` ではなく `TubeRenderer` が持つ。`TubeSection` は `ribbon` / `cartoon` も使い、継ぎ目の計算が
  幅 1 つを前提にしているため。`ribbon` / `cartoon` の太さは scheme では変えられない。
- 断面の表は幅 1 で作り (`setupSectionTable(1.0)`)、描くときに太さを掛ける。`section.tuber` の縦横比は保たれる。
- 太さは残基の pivot 原子の値で、残基の間は線形に補間する (`getWidthAt`)。
- scheme は `beginRend` で全残基について評価し、「atom ID -> 太さ」の表に置く。座標の更新は複数の thread から
  `getWidthAt` を呼ぶが、scheme の評価は smart pointer のコピーや選択の評価を含み、そこではできない。
- 法線は太さを掛ける前のベクトルから作り、端の cap は太さが 0 なら作らない。太さ 0 の残基には何も見えない。

putty の計算は無く、`putty_*` は次の内部の scheme を作る指定になる
(w = `section.width`、lo = `putty_loscl`、hi = `putty_hiscl`。`source` は `putty_tgt`)。

| `putty_mode` | 内部の scheme |
|---|---|
| `none` | `UniformScalar(w)` |
| `linear1` | `BfacScalar`: `auto=pivot`、`curve=linear`、`w / lo` から `w * hi` |
| `scale1` | `BfacScalar`: `auto=pivot`、`curve=mean`、`w / lo`、`w` (平均)、`w * hi` |

- 内部の scheme は `beginRend` のたびに作る。`section` は入れ子の object で、読み込みと style の適用では値が直接入り、
  `TubeRenderer` に知らされないため。
- 以前の putty は B-factor を補間してから太さに変えていた。今は太さを補間するので、`scale1` で隣り合う残基の
  B-factor が平均をまたぐ区間の途中だけ、太さがわずかに違う (残基の位置では同じ)。
- PyMOL の `cartoon tube` / `cartoon putty` は、数値の property を書くのと同じ transaction で `width_scheme` を reset
  する。付いたままだと、書いた数値が見えないため。

## 5. op

`ops/scalarOps.ts` (service は `services/rend/scalarScheme.ts`)。console と agent の `style` toolset に出る。
renderer が持つ scheme の property は 1 つなので、property 名は指定しない。

- `set_scalar_scheme rendId, scheme`: `default` / `uniform` / `element` / `paint` / `bfac` / `occ` / `dist` / `atomprop`。`occ` は
  `source=occ` の `BfacScalar`。今の scheme を
  中の値ごと新しいものに置き換える。`default` は property の reset。scheme の入った property 名を返す。
- scheme の中の値は、入れ子の property として `set_prop` で書く (`set_prop 1crn/tube1.width_scheme.lowval, 0.2`)。専用の
  op は作らない。
- `list_scalar_paint rendId`、`add_scalar_paint rendId, selection, value [, at]`、`set_scalar_paint rendId, number [, selection]
  [, value]`、`remove_scalar_paint rendId, number`。番号は 1 から。`at` を省くと先頭に入れるので、後から足した
  ものが勝つ (`add_paint` と同じ)。
- `add_scalar_paint` は、`DefaultScalar` の renderer には同じ undo の 1 回の中で `PaintScalar` を付ける。ほかの種類の scheme が
  付いていればエラーにする。黙って置き換えると、その scheme の値が失われるため。
- style から来た scheme は renderer の間で共有されるので、行を編集する前に renderer 自身のものにする。

scheme を使うほかの入口:

- PyMOL console の `sphere_scale` / `alter vdw=` / `stick_ball` / `preset.ball_and_stick`
  ([console-pymol-dialect.md](console-pymol-dialect.md) の「球の大きさ」) と、ChimeraX console の `size atomRadius`
  ([console-chimerax-dialect.md](console-chimerax-dialect.md))。原子ごとの半径は `PaintScalar` の行にする
  (`plugins/console/worker/runtime/atomRadii.ts`)。「今の半径の何倍」「+0.5」のような指定は、今ある行と元素ごとの半径の
  それぞれとの積集合の行に展開する。scheme には掛ける相手の「今の値」が無いため。
- PSE importer ([pymol-state-mapping.md](pymol-state-mapping.md))。

## 6. GUI (inspector)

`ballstick` / `anisou` / `cpk` の `Radius by`、`tube` / `nucl` の `Width by` で種類を選び、選んだ種類の行だけを出す
(`features/inspector/schema/shared/scalarScheme.ts`、`rows/ScalarSchemeRows.tsx`)。

- 種類は property の一覧から読む (`scalarKind.ts`)。一覧は入れ子の object の class 名を持たないので、どの子の property が
  あるかで見分ける。class に property を足すときはここも見る。
- 種類の変更は service `setScalarScheme`、中の値は普通の property の書き込み。B-factor と Occupancy は同じ class なので、
  間の変更は `source` だけを書き、範囲と値を残す。
- 既定の種類の名前は、数値の出どころ (`Fixed value` / `Element` / `Section width`)。`Uniform` と、`cpk` の `Element` は
  数値の行と同じことなので選択肢に出さない。console や scene file で付いていれば出す。
- `Selection` の表は Color pane の Paint の表と同じ部品 (`SelValueTable`)。`paintCrud.ts` と同じく `recordOp` で
  action log に残す。
- 全原子に値を与える種類では、効かない数値の行を無効にする。`cpk` の元素ごとの半径は行が多いので隠す。残りの原子が数値を使う `Selection` と
  `Atom property` では、`Other atoms` に畳んで出す。
- `Atom property` で、その名前の数値を持つ原子が 1 つも無ければ警告を出す (`checkScalarAtomProp`)。全原子が数値の
  ままになり、名前の間違いに気付けないため。
- putty の専用の欄は無い。putty が付いている scene でだけ、種類に `Putty (old setting)` と `putty_*` の行を出す。既定の
  種類に戻すと、scheme と putty を 1 回の undo で外す。新しい scene では `B-factor` を使う。

## 7. テスト

`src/tests/modules/molvis/test_scalar_scheme.cpp`: 数値と scheme が独立していること、`PaintScalar` の行の undo、
style の適用で scheme も利用者の数値も消えないこと、保存と読み込み。半径は GL の要らない
`CPK2Renderer::collectOccluderBounds` で見る。`AtomPropScalar` の property を持たない原子の扱いと自動範囲も
ここにある。

`src/tests/modules/molvis/test_tubegpumesh.cpp`: putty の残基の位置での太さ (`section.width` の変更、B-factor が全部
同じ場合を含む)、太さを変えた `tube` の並列の座標更新が作り直しと同じ mesh になること、太さ 0 でも法線が残ること。

結合テスト (`engine.itest.ts`): `add_scalar_paint` が 1 回の undo で戻ること、後から足した行が先になること、別の種類の
scheme を置き換えないこと、inspector が全種類を property の一覧から見分けられること、行の移動と複数の削除が 1 回の undo で
戻ること、原子の property の有無の判定。
`ownRadii` を使う 2 件は、`alter vdw=` と `sphere_scale` の積と、`size atomRadius` の設定・増減・既定への戻し。
`test_psefilereader.cpp` の `SphereAndBallSizes` は、PSE の球と `stick_ball` の半径。

## 8. 作らないもの、できないこと

| 候補 | 理由 |
|---|---|
| 二次構造・残基の種類・chain ごと、金属などの元素の追加 | `PaintScalar` の選択文で書ける。`ElemScalar` の表は `CPKColoring` と同じ 7 つに留める |
| 数式・script (`ScriptColoring` の数値版) | 元になる `ScriptColoring` は今ビルドから外れている (`molvis.moddef` で無効)。用途も無い |
| 残基番号に沿った変化 (`RainbowColoring` の数値版) | 用途が思い当たらない |
| 結合の太さ (`bondw`) | 両端で値が違うとき、円錐にするか中点で段差にするかを決める必要がある。円錐は円柱の primitive (`CylinderIdxGpuPrim`) が半径を 1 つしか持たないので、shader の変更が要る。PyMOL の `stick_h_scale` で水素への結合を細くするのにも要る |
| `dsurface` の `vdwr_*` | EDTSurf の経路は半径を元素の 7 種類の表 (`rasrad`) で渡すので、任意の値を渡せない |
| `ribbon` / `cartoon` の coil の太さ | helix や sheet との継ぎ目の計算が幅 1 つを前提にしている |

`tracestick` の `sphr` は、要れば `ballstick` と同じ形で足せる。
