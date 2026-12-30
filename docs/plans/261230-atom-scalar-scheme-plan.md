# 原子 -> 数値の関数オブジェクト (`ScalarScheme`): `tube` の太さ、量から決める class、op、GUI

Status: **一部だけ未実装**。

土台の class (`ScalarScheme`、`DefaultScalar`、`UniformScalar`、`ElemScalar`、`PaintScalar`) と `ballstick` / `cpk` の
仕様は [../architecture/atom-scalar-scheme.md](../architecture/atom-scalar-scheme.md)。ここには残りだけを書く。
数値の property と scheme の関係 (数値から内部の scheme を作る、互いに書き換えない) は、`tube` でも同じにする。

## 1. 今の状態

`tube` (`TubeRenderer`) の太さは `section.width` (実数 1 つ) と `putty_*` で決まり、原子ごとに変えられるのは
putty で B-factor / occupancy に比例させるときだけ。一部だけ太さを変えるには renderer を分けるしかなく、分けると
spline がそこで切れる。

この不足は他の plan にも出ている: ChimeraX の `size atomRadius`
([261107-chx-tutorial-survey-plan.md](261107-chx-tutorial-survey-plan.md) §7、§8)、PyMOL の `alter vdw=`
([260928-pymconsole-remaining-plan.md](260928-pymconsole-remaining-plan.md))。

## 2. class の設計

| class | 対応する色の class | 内容 |
|---|---|---|
| `BfacScalar` | `BfacColoring` の `bfac` / `occ` | B-factor か occupancy を数値の範囲に写す |
| `DistScalar` | `BfacColoring` の `center` | 中心からの距離を数値の範囲に写す |
| `AtomPropScalar` | (`AtomPropColoring`) | 名前で指定した原子の property の値を使う |

`AtomPropScalar` はその property を持たない原子に false を返す (数値の property の値になる)。`factor` (既定 1.0。
値に掛ける係数) を持つ。

**量の出どころごとに class を分ける** (`BfacColoring` のように 1 つの class の `mode` にはしない)。要る property と
性質が違い、まとめると使わない property が並ぶため:

- `BfacScalar`: `source` (`bfac` / `occ`)。全ての原子が値を持ち、座標が動いても変わらない。
- `DistScalar`: 中心は分子の中心 (`getCenterPos`)。座標が動くと値が変わる (§3)。中心を選択文や座標で指定する
  property は、要るようになったらこの class に足す。
- `AtomPropScalar`: `propname`。`convert` は `none` (値をそのまま使う。既定) / `linear` (範囲に写す)。半径そのものを
  property に持たせる使い方 (§4 段階 4 の `alter vdw=`) では、写さずに使う。

範囲への写し方は同じなので、3 つの共通の親 `RampScalar` (abstract) に置く。subclass は「原子の量を返す」
関数だけを書く。

- `auto`: `none` / `mol` / `rend` (`BfacColoring` と同じ意味) と、`pivot` (renderer が描く残基の pivot 原子だけ。
  主鎖の renderer 向け。今の putty の範囲)。`none` では `lowpar` / `highpar` を使う。
- `lowval` / `highval`: 範囲の両端の値。範囲の外は端の値に留める。
- `curve`: `linear` (両端を結ぶ直線。既定) / `mean` (平均で折れる 2 本の直線。平均のときの値は `midval`)。`mean` は
  今の putty の `scale1` に要る。自動範囲のときだけ使える。
- 範囲の幅が 0 のときは、`linear` では `lowval` と `highval` の中間、`mean` では `midval` にする (0 除算を避ける。
  今の putty と同じ値)。
- 自動範囲と平均は、量を持つ原子だけから決める。

### 作らないもの

| 候補 | 作らない理由 |
|---|---|
| 二次構造・残基の種類・chain ごと | `PaintScalar` の選択文で書ける |
| 金属などの元素の追加 | `PaintScalar` の選択文で書ける。`ElemScalar` の表は `CPKColoring` と同じ 7 つに留める |
| 「今の値の何倍」という指定 | 描画に使う値は scheme だけが決めるので、掛ける相手の「今の値」が無い |
| 原子ごとの表 (`PerAtomColoring` の数値版) | 値を原子の property に置き、`AtomPropScalar` で読めば足りる見込み。PyMOL の `alter vdw=` を作るときに決める (§4 段階 4) |
| topology の原子型の vdW 半径 (`TopparManager::getVdwRadius`) | 表面の計算と CPK の絵を揃える用途。要望が出たら足す |
| 数式・script (`ScriptColoring` の数値版) | 元になる `ScriptColoring` は今ビルドから外れている (`molvis.moddef` で無効)。当面の用途も無い |
| 残基番号に沿った変化 (`RainbowColoring` の数値版) | 用途が思い当たらない |

## 3. `tube` への組み込み

`width_scheme` (`object<ScalarScheme$>`、既定 `DefaultScalar`) を足す。

- scheme は `TubeSection` ではなく `TubeRenderer` が持つ。`TubeSection` は `ribbon` / `cartoon` も使い、継ぎ目の計算
  (`JctTable`、`Ribbon2Renderer`) が幅 1 つを前提にしているため。`ribbon` / `cartoon` は何も変わらない。
- 断面の表 (`setupSectionTable`) には `section.width` が掛かっている。`tube` では幅 1 で作った表を使い、`getEScl` が
  scheme の値をそのまま倍率として返す。`section.tuber` (縦横比) は保たれる。
- 太さは pivot 原子の値を使い、残基の間は線形に補間する。
- `TubeRenderer::renderSplineTo` の `e11` / `e12` が 0 かの判定は、倍率を掛ける前のベクトルで行う。今は掛けた後に
  調べ、0 なら隣の断面で置き換えるので、太さ 0 の残基に直前の太さの細い筒が残る。法線 (`getNormVec`) も倍率を
  掛ける前の `e11` / `e12` から作る (1 つ前の断面の `e21` / `e22` も同じ)。掛けた後の 0 から作ると法線が 0 になり、
  筒の先端の陰影が崩れる。倍率は縦横同じなので、太さが 0 でない所の絵は変わらない。
- **scheme を `getEScl` の中で評価してはいけない**。`getEScl` は座標更新のとき複数の thread から呼ばれ、smart pointer の
  コピー (参照カウントが atomic でない) や選択の評価ができない (`../architecture/tube-gpu-mesh.md`)。
  `beginRend` で pivot 原子の値を全部求めて「atom ID -> 値」の表に置き、`getEScl` は表を引くだけにする。
- 表を作り直すのは mesh を作り直すときだけ。座標だけの更新 (trajectory の再生など) では、`DistScalar` や距離を使う
  選択文の値は古いままになる。色も同じ挙動なので揃える。
- `nucl` は subclass で、筒の部分にそのまま効く見込み。目視で確かめる。

**putty**: `putty_mode`、`putty_tgt`、`putty_loscl`、`putty_hiscl` は指定の入口として残し、putty の計算そのもの
(`beginRend` の範囲の集計と `getEScl` の変換) は消す。数値の property から次の内部の scheme を作る
(w = `section.width`、lo = `putty_loscl`、hi = `putty_hiscl`):

| `putty_mode` | 作る scheme |
|---|---|
| `none` | `UniformScalar(w)` |
| `linear1` | `BfacScalar`: `auto=pivot`、`curve=linear`、`lowval = w / lo`、`highval = w * hi` |
| `scale1` | `BfacScalar`: `auto=pivot`、`curve=mean`、`lowval = w / lo`、`midval = w`、`highval = w * hi` |

`putty_tgt` は `BfacScalar` の `source` になる。

- 内部の scheme は `beginRend` で 5 つの値から毎回作る。値が変わったときに作り直す形にはしない: `section` は入れ子の
  object で、読み込みと style の適用では `TubeSection` に直接値が入り、`TubeRenderer` には知らされない。
- GUI の putty の行、PyMOL の `cartoon putty` は、今の property を書くのでそのまま動く。ただし `width_scheme` が
  付いていると見た目が変わらないので、`cartoon putty` と `cartoon tube` は同じ transaction の中で `width_scheme` を
  reset する (両方を扱う `applyCartoonType` の 1 箇所)。
- **今と絵が変わる所が 1 つある**: 今の putty は B-factor を補間してから太さに変え、scheme は太さに変えてから補間する。
  `linear1` では同じ結果になる。`scale1` では、隣り合う 2 残基の B-factor が平均をまたぐ区間の途中だけ、太さが
  わずかに変わる (残基の位置での太さは同じ)。この差は受け入れる。

## 4. 段階

1 段階 = 1 PR。前の PR を merge してから次に進む。

1. **`tube` と、量から決める 3 つ** (`RampScalar`、`BfacScalar`、`DistScalar`、`AtomPropScalar`)。
2. **op と console**: scheme を選ぶ op、`PaintScalar` の行を足す・変える・消す op。既存の `paintOps.ts` に形を合わせる。
3. **GUI**: 数値の行に、scheme を選んで編集する UI を足す。それまでの inspector は今の数値の行のまま。
   - 選択肢は「数値 (`DefaultScalar`) / 一様 / 元素ごと / 選択ごと / B-factor / 中心からの距離 / 原子の property」。選んだ種類の編集欄だけを出す。
     「数値」は今と同じ数値の行。
   - 全ての原子に値を返す scheme が付いている間は、数値を変えても見た目が変わらないので、数値の行を無効にする。
     「選択ごと」と「原子の property」では、残りの原子の値として有効のままにする。
   - `PaintScalar` の編集欄は、Color pane の paint の表と同じ並び (選択文 + 値)。`PaintSelCell` と form-kit を
     使い、無い部品は先にカタログに足す。
   - 着手前に画面の案を見せて、置き場所 (inspector か専用の欄か) を決める。
4. **console の dialect** (必要になったら): ChX の `size atomRadius`、PyMOL の `set sphere_scale, v, sel` と
   `alter vdw=`。

### 後で検討する対象

- `tracestick` の `sphr`: `ballstick` と同じ形で足せる。
- `bondw`: 1 本の結合の両端で値が違うとき、円錐にするか中点で段差にするかを決める必要がある。円錐は
  円柱の primitive (`CylinderIdxGpuPrim`) が半径を 1 つしか持たないので、shader の変更が要る。
- `dsurface` の `vdwr_*`: EDTSurf の経路は半径を元素の 7 種類の表 (`rasrad`) で渡すので、任意の値を渡せない。
- `ribbon` / `cartoon` の coil の太さ: helix や sheet との継ぎ目の計算も変わる (§3)。
- putty の行を GUI から消し、scheme の「B-factor」に一本化するか: 段階 3 で画面の案と一緒に決める。

## 5. テスト

新しく書くのは次のものだけ。C++ (`src/tests/modules/molstr`、`molvis`)。

| 契約 | 段階 |
|---|---|
| putty の互換: `linear1` / `scale1` の残基の位置での太さが、今の式の値と同じ (B-factor が全部同じ場合を含む) | 1 |
| `section.width` を後から変えても、putty の太さがそれに比例する | 1 |
| `AtomPropScalar`: property の無い原子は数値の property の値になり、自動範囲にも入らない | 1 |
| `tube`: 座標だけの更新 (並列) と作り直しで、同じ頂点になる | 1 |

op を足す段階 2 では、結合テスト (`*.itest.ts`) を 1 件足す。

絵は目視で確かめる: `tube`、`nucl`、`ribbon` (変わらないこと)、umbreon での書き出し。
