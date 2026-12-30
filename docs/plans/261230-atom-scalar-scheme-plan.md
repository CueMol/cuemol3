# 原子 -> 数値の関数オブジェクト (`ScalarScheme`) による半径・太さの指定

Status: **未実装**。

色には「原子 -> 色」の関数オブジェクト (`ColoringScheme` とその subclass) がある。同じ形の「原子 -> 数値」の
class 群を作り、renderer の半径や太さを原子ごとに変えられるようにする。

最初の対象は `ballstick` の球の半径、`cpk` の半径、`tube` の太さ。

## 1. 今の状態

| renderer | 今の指定 | 原子ごとに変えられるか |
|---|---|---|
| `ballstick` (`BallStickRenderer`) | `sphr`、`bondw` (renderer に 1 つ) | 変えられない |
| `cpk` (`CPK2Renderer`) | `vdwr_H/C/N/O/S/P/X` | 元素ごとだけ。残基や選択では変えられない |
| `tube` (`TubeRenderer`) | `section.width` と `putty_*` | putty で B-factor / occupancy に比例させるだけ |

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
  virtual bool getAtomValue(MolAtomPtr pAtom, double &val) = 0;
  virtual void end();

  /// The value to draw with: base when the scheme has none for the atom
  double eval(MolAtomPtr pAtom, double base);
};
```

- **値を持たない原子は `false` を返し、renderer の今の property (`sphr`、`vdwr_*`、`section.width`) が使われる**。
  scheme は「上書き」で、今の property が既定値になる。色の `defaultcolor` と同じ関係。
- 基底 class に property を 2 つ持つ。
  - `mode`: `absolute` (値がそのまま Å。既定) / `scale` (renderer の既定値に掛ける倍率)。「リガンドだけ
    1.5 倍」は `scale` でないと書けない (CPK は元素ごとに既定値が違うため)。
  - `factor` (既定 1.0): scheme の値に掛ける係数。「vdW 半径の 0.25 倍の球」を、表を書き直さずに作れる。
- 結果が負や NaN になったら 0 にする (`eval` の 1 箇所で行う)。

**名前**: `ScalarScheme` を案とする。半径だけでなく太さにも使うので `RadiusScheme` は狭い。確定は §6。

### 2.2 subclass

| class | 対応する色の class | 内容 | 段階 |
|---|---|---|---|
| `UniformScalar` | `SolidColoring` | 常に `false`。各 property の既定値で、今と同じ絵になる | 1 |
| `ElemScalar` | `CPKColoring` | 元素ごとの値 (`val_H/C/N/O/S/P/X`)。既定値は `CPK2Renderer` の `vdwr_*` と同じ | 1 |
| `PaintScalar` | `PaintColoring` | (選択文, 数値) の列。先に一致したものが勝つ。どれにも一致しなければ `false` | 1 |
| `BfacScalar` | `BfacColoring` の `bfac` / `occ` | B-factor か occupancy を数値の範囲に写す | 2 |
| `DistScalar` | `BfacColoring` の `center` | 中心からの距離を数値の範囲に写す | 2 |
| `AtomPropScalar` | (`AtomPropColoring`) | 名前で指定した原子の property の値を使う | 2 |

**量の出どころごとに class を分ける** (`BfacColoring` のように 1 つの class の `mode` にはしない)。要る property と
性質が違い、まとめると使わない property が並ぶため:

- `BfacScalar`: `source` (`bfac` / `occ`)。全ての原子が値を持ち、座標が動いても変わらない。
- `DistScalar`: 中心は分子の中心 (`getCenterPos`)。座標が動くと値が変わる (§3.4)。中心を選択文や座標で指定する
  property は、要るようになったらこの class に足す。
- `AtomPropScalar`: `propname`。その名前の値を持たない原子は `false`。`convert` は `none` (値をそのまま使う。既定) /
  `linear` (範囲に写す)。半径そのものを property に持たせる使い方 (§4 段階 5 の `alter vdw=`) では、写さずに使う。

範囲への写し方は同じなので、3 つの共通の親 `RampScalar` (abstract) に置く。subclass は「原子の量を返す」
関数だけを書く。

- `auto`: `none` / `mol` / `rend` (`BfacColoring` と同じ意味)。`none` では `lowpar` / `highpar` を使う。
- `lowval` / `highval`: 範囲の両端の値。範囲の外は端の値に留める。範囲の幅が 0 のときは `lowval` と
  `highval` の中間にする (0 除算を避ける)。
- 自動範囲は、量を持つ原子だけから決める。

### 2.3 作らないもの

| 候補 | 作らない理由 |
|---|---|
| 二次構造・残基の種類・chain ごと | `PaintScalar` の選択文 (`helix`、`resn`、`chain`) で書ける |
| 金属などの元素の追加 | `PaintScalar` の選択文で書ける。`ElemScalar` の表は `CPKColoring` と同じ 7 つに留める |
| 原子ごとの表 (`PerAtomColoring` の数値版) | 値を原子の property に置き、`AtomPropScalar` で読めば足りる見込み。PyMOL の `alter vdw=` を作るときに決める (§4 段階 5) |
| topology の原子型の vdW 半径 (`TopparManager::getVdwRadius`) | 表面の計算と CPK の絵を揃える用途。要望が出たら足す |
| 数式・script (`ScriptColoring` の数値版) | 元になる `ScriptColoring` は今ビルドから外れている (`molvis.moddef` で無効)。当面の用途も無い |
| 残基番号に沿った変化 (`RainbowColoring` の数値版) | 用途が思い当たらない |

### 2.4 共通化しないもの

`PaintColoring` と `PaintScalar` は、列の編集・undo・event がほぼ同じになる。template でまとめる案はあるが、
**今回は `PaintColoring` に触らず、`PaintScalar` を別に書く**。`PaintColoring` は保存形式と undo の両方で多くの所から
使われていて、動いているものを作り変える危険のほうが大きい。

## 3. renderer への組み込み

### 3.1 property

| renderer | 追加する property | 既定値として使う今の property |
|---|---|---|
| `ballstick` | `sphr_scheme` | `sphr` |
| `cpk` | `vdwr_scheme` | `vdwr_*` |
| `tube` | `width_scheme` | `section.width` |

型は `object<ScalarScheme$>`、既定は `UniformScalar`。今の property は消さないし、意味も変えない。古い scene は
今と同じ絵で開く。新しい scene を古い CueMol で開くと、知らない property として無視され、一様な太さで描かれる
(`LScrObjBase::readFrom2`)。

どの renderer も `propChanged` で、property 自身と、その中 (`getParentName()` が `sphr_scheme` か
`sphr_scheme.` で始まる) の変更を受けて表示を作り直す。`coloring` の扱いと同じ。

継承する renderer にも property が付く:

- `anisou` (`BallStickRenderer` の subclass) は `getSphr()` を楕円体の倍率に使う。scheme を効かせるか、効かないと
  明記するかを段階 1 で決める。値は Å ではないので、`absolute` の意味が変わる点に注意。
- `nucl` (`TubeRenderer` の subclass) は、筒の部分に `width_scheme` がそのまま効く見込み。目視で確かめる。

### 3.2 `cpk`

半径を決める所は `CPK2Renderer::getVdWRadius` の 1 箇所で、4 つの経路 (display list、shader、座標 texture、
Fast GI の `collectOccluderBounds`) が全部これを呼ぶ。ここで `eval` を通す。

`collectOccluderBounds` は描画の pass の外から呼ばれるので、`start` / `end` で囲む。囲まないと、
`RampScalar` の自動範囲が決まっていない。

### 3.3 `ballstick`

`m_sphr` を直接読む所が 4 つある。`getAtomRadius(pAtom)` にまとめてから scheme を通す。

- `rendAtom` (display list。`m_sphr > 0` の判定も原子ごとにする)
- `renderShaderImpl`
- `renderCoordTexImpl`
- `drawVBondType1` (二重結合の副線の位置 `m_sphr * 2.0`。両端で別の値になる)

球が棒 (`bondw`) より細くなると棒の端が見える。今も `sphr < bondw` で起きることなので、手当てはしない。

### 3.4 `tube`

太さは pivot 原子の値を使い、残基の間は線形に補間する。putty と同じ仕組み (`getEScl`) に乗せる。

- `getEScl` は断面の表に掛ける倍率を返す。表には `section.width` が入っているので、`absolute` のときの倍率は
  `値 / section.width`。`section.width` が 0 のときは割れないので、scheme を無視して倍率 1 とする。
- `section.tuber` (縦横比) は保たれる。
- **scheme を `getEScl` の中で評価してはいけない**。`getEScl` は座標更新のとき複数の thread から呼ばれ、smart pointer の
  コピー (参照カウントが atomic でない) や選択の評価ができない (`../architecture/tube-gpu-mesh.md`)。
  `beginRend` で pivot 原子の倍率を全部求めて「atom ID -> 倍率」の表に置き、`getEScl` は表を引くだけにする。
- 表を作り直すのは mesh を作り直すときだけ。座標だけの更新 (trajectory の再生など) では、`DistScalar` や距離を使う
  選択文の値は古いままになる。色も同じ挙動なので揃える。

**putty との関係**: `width_scheme` が `UniformScalar` 以外なら、putty は無視する (掛け合わせない)。inspector では
putty の行を無効にする。putty は消さない。`linear1` は `BfacScalar` (`auto=rend`、`mode=scale`) に近いが、範囲を
pivot 原子だけから決める点が違い、`scale1` は平均値で折れる 2 本の直線なので、そのままでは置き換えられない。

## 4. 段階

1 段階 = 1 PR。前の PR を merge してから次に進む。

1. **C++ の土台と `ballstick` / `cpk`**: `ScalarScheme`、`UniformScalar`、`ElemScalar`、`PaintScalar` (undo、保存を含む)。
   2 つの renderer への組み込み。この時点で script と `.qsc` から使える。
2. **`tube` と、量から決める 3 つ** (`RampScalar`、`BfacScalar`、`DistScalar`、`AtomPropScalar`): §3.4、§2.2。
3. **op と console**: scheme を選ぶ op、`PaintScalar` の行を足す・変える・消す op。既存の `paintOps.ts` に形を合わせる。
4. **GUI**: inspector の該当行の下に scheme の選択を置く。
   - 選択肢は「一様 / 元素ごと / 選択ごと / B-factor / 中心からの距離 / 原子の property」。選んだ種類の編集欄だけを出す。
   - `PaintScalar` の編集欄は、Color pane の paint の表と同じ並び (選択文 + 値)。`PaintSelCell` と form-kit を
     使い、無い部品は先にカタログに足す。
   - 着手前に画面の案を見せて、置き場所 (inspector か専用の欄か) を決める。
5. **console の dialect** (必要になったら): ChX の `size atomRadius`、PyMOL の `set sphere_scale, v, sel` と
   `alter vdw=`。

### 後で検討する対象

同じ仕組みを広げられるが、最初の範囲には入れない。

- `ballstick` の `bondw`: 1 本の結合の両端で値が違うとき、円錐にするか中点で段差にするかを決める必要がある。円錐は
  円柱の primitive (`CylinderIdxGpuPrim`) が半径を 1 つしか持たないので、shader の変更が要る。
- `tracestick` の `sphr`: `ballstick` と同じ形で足せる。
- `dsurface` の `vdwr_*`: EDTSurf の経路は半径を元素の 7 種類の表 (`rasrad`) で渡すので、任意の値を渡せない。
- `ribbon` / `cartoon` の coil の太さ: helix や sheet との継ぎ目 (`JctTable`) が `section.width` を読むので、
  継ぎ目の計算も変わる。

## 5. テスト

新しく書くのは次のものだけ。C++ (`src/tests/modules/molstr`、`molvis`)。

| 契約 | 段階 |
|---|---|
| `eval`: 値の無い原子は既定値、`scale` は既定値に掛かる、負の値は 0 | 1 |
| `PaintScalar`: 先に一致した行が勝つ。行の追加を undo すると戻る | 1 |
| `PaintScalar` を設定した renderer を `.qsc` に保存して読み直すと、同じ列になる | 1 |
| `cpk`: `collectOccluderBounds` の半径に scheme が効く (GL なしで半径を見られる経路) | 1 |
| `RampScalar` (`BfacScalar` で見る): 自動範囲の両端が `lowval` / `highval`、幅 0 で NaN にならない | 2 |
| `AtomPropScalar`: property の無い原子は既定値になり、自動範囲にも入らない | 2 |
| `tube`: 座標だけの更新 (並列) と作り直しで、同じ頂点になる | 2 |

op を足す段階 3 では、結合テスト (`*.itest.ts`) を 1 件足す。

絵は目視で確かめる: 3 つの renderer、`anisou`、`nucl`、slab の蓋 (`AtomClipCap`)、umbreon での書き出し。

## 6. 決めること

1. **class の名前**: `ScalarScheme` と `ElemScalar` / `PaintScalar` / `BfacScalar` など (勧め)。別案は `AtomValueScheme`。
   保存形式に出る名前なので、段階 1 の前に決める。
2. **`mode` と `factor` を基底 class に置くか**: 置く (勧め)。無くすと class は単純になるが、「CPK の一部だけ
   1.5 倍」と「vdW 半径の 0.25 倍の球」が書けない。
3. **putty との関係**: scheme を設定したら putty を無視する (勧め)。別案は掛け合わせること。
