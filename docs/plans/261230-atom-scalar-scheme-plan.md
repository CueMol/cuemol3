# 原子 -> 数値の関数オブジェクト (`ScalarScheme`) による半径・太さの指定

Status: **未実装**。

色には「原子 -> 色」の関数オブジェクト (`ColoringScheme` とその subclass) がある。同じ形の「原子 -> 数値」の
class 群を作り、**半径や太さの実装を、実数 1 つからこの object に置き換える**。一様な値は「一様な値を返す
object」になる。今の実数の property (`sphr` など) は、指定の仕方の 1 つとして互換のために残す。

最初の対象は `ballstick` の球の半径、`cpk` の半径、`tube` の太さ。

## 1. 今の状態

| renderer | 今の property | 原子ごとに変えられるか |
|---|---|---|
| `ballstick` (`BallStickRenderer`) | `sphr` (実数 1 つ) | 変えられない |
| `cpk` (`CPK2Renderer`) | `vdwr_H/C/N/O/S/P/X` (実数 7 つ) | 元素ごとだけ。残基や選択では変えられない |
| `tube` (`TubeRenderer`) | `section.width` (実数 1 つ) と `putty_*` | putty で B-factor / occupancy に比例させるだけ |

一部だけ大きさを変えるには、renderer を分けて `sel` を書き分けるしかない。tube では、分けると spline が
そこで切れる。

この不足は他の plan にも出ている: ChimeraX の `size atomRadius`
([261107-chx-tutorial-survey-plan.md](261107-chx-tutorial-survey-plan.md) §7、§8)、PyMOL の `alter vdw=`
([260928-pymconsole-remaining-plan.md](260928-pymconsole-remaining-plan.md))。

## 2. class の設計

### 2.1 基底 class

`src/modules/molstr/ScalarScheme.{hpp,cpp,qif}`。`ColoringScheme` に合わせる。

```cpp
class MOLSTR_API ScalarScheme : public qlib::LSimpleCopyScrObject
{
public:
  virtual bool start(MolCoordPtr pMol, Renderer *pRend);   // before a pass
  // false: this scheme has no value for the atom
  virtual bool getAtomValue(MolAtomPtr pAtom, double &value) = 0;
  virtual void end();
};
```

- **値を持たない原子には false を返す**。その原子の値は、今の数値の property から決まる (§3.1)。
- 値の単位は Å。負や NaN は 0 にする (描画の側が読む 1 箇所の関数で行う)。

### 2.2 subclass

| class | 対応する色の class | 内容 | 段階 |
|---|---|---|---|
| `DefaultScalar` | `SolidColoring` | property を持たず、どの原子にも false を返す。「数値の property に従う」という意味。**全 renderer の既定** | 1 |
| `UniformScalar` | なし | `val`。全原子で同じ | 1 |
| `ElemScalar` | `CPKColoring` | 元素ごとの値 (`val_H/C/N/O/S/P/X`)。既定値は今の `vdwr_*` と同じ | 1 |
| `PaintScalar` | `PaintColoring` | (選択文, 数値) の列。先に一致したものが勝つ | 1 |
| `BfacScalar` | `BfacColoring` の `bfac` / `occ` | B-factor か occupancy を数値の範囲に写す | 2 |
| `DistScalar` | `BfacColoring` の `center` | 中心からの距離を数値の範囲に写す | 2 |
| `AtomPropScalar` | (`AtomPropColoring`) | 名前で指定した原子の property の値を使う | 2 |

`PaintScalar` はどの行にも一致しない原子、`AtomPropScalar` はその property を持たない原子に false を返す。ほかの
4 つは全ての原子に値を返す。

例: `cpk` に「リガンド -> 2.0」の `PaintScalar` を付けると、ほかの原子は `vdwr_*` の元素ごとの半径のままになる。

**入れ子の scheme (`base` のような property) は持たせない。** object 型の既定値は class で 1 個を共有するので、
入れ子の中を書き換えるとほかの renderer も変わり、これを防ぐには instance ごとの複製と親の情報の受け渡しが要る。
一致しない原子を数値以外 (例えば `ballstick` で元素ごと) にしたいときは、`PaintScalar` の行に選択文で書く。

**property 名と `PaintScalar` の行の属性名に `value` / `type` を使わない。** XML の読み込みはこの 2 つを node 自身の
値と型として扱う (`LDOM2Stream.cpp` の `startElement`)。`value` という property は書き出されても読み戻されず、
エラーも出ずに既定値になる。

`factor` (既定 1.0。値に掛ける係数) は `ElemScalar` と `AtomPropScalar` だけが持つ。「vdW 半径の 0.25 倍の球」を、
表や原子の property を書き直さずに作るため。ほかの class は、書く数値を変えれば済む。

**量の出どころごとに class を分ける** (`BfacColoring` のように 1 つの class の `mode` にはしない)。要る property と
性質が違い、まとめると使わない property が並ぶため:

- `BfacScalar`: `source` (`bfac` / `occ`)。全ての原子が値を持ち、座標が動いても変わらない。
- `DistScalar`: 中心は分子の中心 (`getCenterPos`)。座標が動くと値が変わる (§3.4)。中心を選択文や座標で指定する
  property は、要るようになったらこの class に足す。
- `AtomPropScalar`: `propname`。`convert` は `none` (値をそのまま使う。既定) / `linear` (範囲に写す)。半径そのものを
  property に持たせる使い方 (§4 段階 5 の `alter vdw=`) では、写さずに使う。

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

### 2.3 作らないもの

| 候補 | 作らない理由 |
|---|---|
| 二次構造・残基の種類・chain ごと | `PaintScalar` の選択文で書ける |
| 金属などの元素の追加 | `PaintScalar` の選択文で書ける。`ElemScalar` の表は `CPKColoring` と同じ 7 つに留める |
| 「今の値の何倍」という指定 | 描画に使う値は scheme だけが決めるので、掛ける相手の「今の値」が無い |
| 原子ごとの表 (`PerAtomColoring` の数値版) | 値を原子の property に置き、`AtomPropScalar` で読めば足りる見込み。PyMOL の `alter vdw=` を作るときに決める (§4 段階 5) |
| topology の原子型の vdW 半径 (`TopparManager::getVdwRadius`) | 表面の計算と CPK の絵を揃える用途。要望が出たら足す |
| 数式・script (`ScriptColoring` の数値版) | 元になる `ScriptColoring` は今ビルドから外れている (`molvis.moddef` で無効)。当面の用途も無い |
| 残基番号に沿った変化 (`RainbowColoring` の数値版) | 用途が思い当たらない |

`PaintColoring` と `PaintScalar` は、列の編集・undo・event がほぼ同じになる。template でまとめる案はあるが、
**今回は `PaintColoring` に触らず、`PaintScalar` を別に書く**。保存と undo が動いているものを作り変える危険の
ほうが大きい。

## 3. renderer への組み込み

### 3.1 今の property と scheme の関係

| renderer | 残す property (実数) | 足す property (`object<ScalarScheme$>`) | 数値から作る scheme (内部) |
|---|---|---|---|
| `ballstick` | `sphr` | `sphr_scheme` | `UniformScalar` |
| `cpk` | `vdwr_*` | `vdwr_scheme` | `ElemScalar` |
| `tube` | `section.width`、`putty_*` | `width_scheme` | `UniformScalar` / `BfacScalar` (§3.4) |

足す property の既定はどれも `DefaultScalar`。

**描画は scheme だけを見る。** 原子の値は次の順で決める。

1. property に付いている scheme に聞く。
2. false なら、**数値の property から作った内部の scheme** に聞く。これは全ての原子に値を返す。

内部の scheme は描画の開始時に今の数値から作り、終わったら捨てる。`start` / `end` は 2 つの scheme の両方に対して
呼ぶ。property として外に見せないので、編集も保存も undo もされない。

- **数値と scheme は互いに書き換えない。** 数値を書いても scheme は外れず、scheme の無い原子の値だけが変わる。
  一様に戻すには、scheme の property を reset する。
- 数値を書いたら scheme が外れる形にしない理由: 数値は、style の適用、scene の読み込み、inspector の drag の
  preview、animation (`RealPropAnim`) からも書かれる。後の 2 つは undo に記録されないので、scheme が戻せない形で
  失われる。
- **scheme を読む**と、付いている object がそのまま返る。default flag で返すものを変えない
  (`readFrom2` は flag を下ろす前に getter で親の情報を付けるので、変えると読み込んだ scheme が renderer と
  つながらない)。
- **数値の property の型と動作は変わらない**ので、既存の scene、style (`data/default_style.xml` の `sphr` など)、
  script、console の `set_node_prop` はそのまま動く。

**保存、style、undo** に専用の処理は要らない。`coloring` と同じく、object 型の property の普通の経路に乗せる。
scheme を付けていなければ今と同じ file になる。scheme を使った scene を古い CueMol で開くと、知らない property は
無視され、数値で描かれる。`DefaultScalar` は property を持たないので、class で共有されていても問題にならない。

どの renderer も、scheme の property と、その中 (`getParentName()` が scheme の名前か「その名前 + `.`」で始まる) の
変更を `propChanged` で受けて表示を作り直す。`coloring` の扱いと同じ。

### 3.2 `ballstick`

`m_sphr` を直接読む所が 4 つあるので、`getAtomRadius(pAtom)` にまとめる。

- `rendAtom` (display list。`m_sphr > 0` の判定も原子ごとにする)
- `renderShaderImpl`
- `renderCoordTexImpl`
- `drawVBondType1` (二重結合の副線の位置 `m_sphr * 2.0`。両端で別の値になる)

`anisou` は subclass で、`getSphr()` を楕円体の倍率に使う。同じ関数に替えれば原子ごとに効く。

球が棒 (`bondw`) より細くなると棒の端が見える。今も `sphr < bondw` で起きることなので、手当てはしない。

### 3.3 `cpk`

半径を決める所は `CPK2Renderer::getVdWRadius` の 1 箇所で、4 つの経路 (display list、shader、座標 texture、
Fast GI の `collectOccluderBounds`) が全部これを呼ぶ。`collectOccluderBounds` は描画の pass の外から呼ばれるので、
`start` / `end` で囲む (囲まないと `RampScalar` の自動範囲が決まっていない)。

### 3.4 `tube`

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
(`beginRend` の範囲の集計と `getEScl` の変換) は消す。数値の property から次の内部の scheme (§3.1) を作る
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

1. **C++ の土台と `ballstick` / `cpk`**: `ScalarScheme`、`DefaultScalar`、`UniformScalar`、`ElemScalar`、`PaintScalar`
   (undo、保存を含む)、2 つの renderer、今の property との関係 (§3.1)。この時点で script と `.qsc` から使える。
2. **`tube` と、量から決める 3 つ** (`RampScalar`、`BfacScalar`、`DistScalar`、`AtomPropScalar`)。
3. **op と console**: scheme を選ぶ op、`PaintScalar` の行を足す・変える・消す op。既存の `paintOps.ts` に形を合わせる。
4. **GUI**: 数値の行に、scheme を選んで編集する UI を足す。それまでの inspector は今の数値の行のまま。
   - 選択肢は「数値 (`DefaultScalar`) / 一様 / 元素ごと / 選択ごと / B-factor / 中心からの距離 / 原子の property」。選んだ種類の編集欄だけを出す。
     「数値」は今と同じ数値の行。
   - 全ての原子に値を返す scheme が付いている間は、数値を変えても見た目が変わらないので、数値の行を無効にする。
     「選択ごと」と「原子の property」では、残りの原子の値として有効のままにする。
   - `PaintScalar` の編集欄は、Color pane の paint の表と同じ並び (選択文 + 値)。`PaintSelCell` と form-kit を
     使い、無い部品は先にカタログに足す。
   - 着手前に画面の案を見せて、置き場所 (inspector か専用の欄か) を決める。
5. **console の dialect** (必要になったら): ChX の `size atomRadius`、PyMOL の `set sphere_scale, v, sel` と
   `alter vdw=`。

### 後で検討する対象

- `tracestick` の `sphr`: `ballstick` と同じ形で足せる。
- `bondw`: 1 本の結合の両端で値が違うとき、円錐にするか中点で段差にするかを決める必要がある。円錐は
  円柱の primitive (`CylinderIdxGpuPrim`) が半径を 1 つしか持たないので、shader の変更が要る。
- `dsurface` の `vdwr_*`: EDTSurf の経路は半径を元素の 7 種類の表 (`rasrad`) で渡すので、任意の値を渡せない。
- `ribbon` / `cartoon` の coil の太さ: helix や sheet との継ぎ目の計算も変わる (§3.4)。
- putty の行を GUI から消し、scheme の「B-factor」に一本化するか: 段階 4 で画面の案と一緒に決める。

## 5. テスト

新しく書くのは次のものだけ。C++ (`src/tests/modules/molstr`、`molvis`)。

| 契約 | 段階 |
|---|---|
| `PaintScalar` を付けて `sphr` を変えると、scheme は残り、一致しない原子の値だけが変わる。scheme を reset すると全原子が `sphr` になり、undo で戻る | 1 |
| style の適用で、付けた scheme は消えず、付けていなければ style (または利用者) の数値が効く | 1 |
| `vdwr_C` だけを変えた、scheme の無い `cpk` を読むと、炭素の半径だけが変わる | 1 |
| `PaintScalar`: 先に一致した行が勝つ。行の追加を undo すると戻る | 1 |
| `PaintScalar` と `UniformScalar` を `.qsc` に保存して読み直すと、同じ scheme になる | 1 |
| `cpk`: `collectOccluderBounds` の半径が scheme の値になる (GL なしで半径を見られる経路) | 1 |
| putty の互換: `linear1` / `scale1` の残基の位置での太さが、今の式の値と同じ (B-factor が全部同じ場合を含む) | 2 |
| `section.width` を後から変えても、putty の太さがそれに比例する | 2 |
| `AtomPropScalar`: property の無い原子は数値の property の値になり、自動範囲にも入らない | 2 |
| `tube`: 座標だけの更新 (並列) と作り直しで、同じ頂点になる | 2 |

op を足す段階 3 では、結合テスト (`*.itest.ts`) を 1 件足す。

絵は目視で確かめる: 3 つの renderer、`anisou`、`nucl`、`ribbon` (変わらないこと)、slab の蓋 (`AtomClipCap`)、
umbreon での書き出し。
