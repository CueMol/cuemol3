# 原子 -> 数値の関数オブジェクト (`ScalarScheme`) による半径・太さの指定

Status: **未実装**。

色には「原子 -> 色」の関数オブジェクト (`ColoringScheme` とその subclass) がある。同じ形の「原子 -> 数値」の
class 群を作り、**値を 1 つしか持てない実数の property (半径、太さ) を、この object の property に置き換える**。
一様な値は「一様な値を返す object」になる。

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
  virtual double getAtomValue(MolAtomPtr pAtom) = 0;
  virtual void end();

  /// "0.3" -> a UniformScalar of 0.3
  static ScalarScheme *fromStringS(const LString &src);
};
```

- **どの原子にも必ず値を返す**。scheme の外に「既定値」は無い (置き換えた property が持っていた値は、
  `UniformScalar` の中に入る)。値の決まらない原子がありうる class は、その原子の値を自分で持つ (§2.2)。
- 値の単位は Å。負や NaN は 0 にする (描画の側が読む 1 箇所の関数で行う)。

### 2.2 subclass

| class | 対応する色の class | 内容 | 段階 |
|---|---|---|---|
| `UniformScalar` | `SolidColoring` | `value`。全原子で同じ。**今の実数の property に当たる** | 1 |
| `ElemScalar` | `CPKColoring` | 元素ごとの値 (`val_H/C/N/O/S/P/X`)。既定値は今の `vdwr_*` と同じ | 1 |
| `PaintScalar` | `PaintColoring` | (選択文, 数値) の列。先に一致したものが勝つ | 1 |
| `BfacScalar` | `BfacColoring` の `bfac` / `occ` | B-factor か occupancy を数値の範囲に写す | 2 |
| `DistScalar` | `BfacColoring` の `center` | 中心からの距離を数値の範囲に写す | 2 |
| `AtomPropScalar` | (`AtomPropColoring`) | 名前で指定した原子の property の値を使う | 2 |

**値の決まらない原子は、入れ子の scheme に聞く。** `PaintScalar` と `AtomPropScalar` は `base`
(`object<ScalarScheme$>`、既定は `UniformScalar`) を持ち、どの行にも一致しない原子や、その property を持たない
原子の値を `base` から取る。`cpk` で「リガンドだけ 2.0、ほかは元素ごとの半径」を書くために要る (`base` を
`ElemScalar` にする)。1 つの数値しか持てないと、リガンド以外の元素の差が消える。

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

- `auto`: `none` / `mol` / `rend` (`BfacColoring` と同じ意味)。`none` では `lowpar` / `highpar` を使う。
- `lowval` / `highval`: 範囲の両端の値。範囲の外は端の値に留める。範囲の幅が 0 のときは `lowval` と
  `highval` の中間にする (0 除算を避ける)。
- 自動範囲は、量を持つ原子だけから決める。

### 2.3 作らないもの

| 候補 | 作らない理由 |
|---|---|
| 二次構造・残基の種類・chain ごと | `PaintScalar` の選択文で書ける |
| 金属などの元素の追加 | `PaintScalar` の選択文で書ける。`ElemScalar` の表は `CPKColoring` と同じ 7 つに留める |
| 「今の値の何倍」という指定 | 置き換えなので「今の値」が無い |
| 原子ごとの表 (`PerAtomColoring` の数値版) | 値を原子の property に置き、`AtomPropScalar` で読めば足りる見込み。PyMOL の `alter vdw=` を作るときに決める (§4 段階 5) |
| topology の原子型の vdW 半径 (`TopparManager::getVdwRadius`) | 表面の計算と CPK の絵を揃える用途。要望が出たら足す |
| 数式・script (`ScriptColoring` の数値版) | 元になる `ScriptColoring` は今ビルドから外れている (`molvis.moddef` で無効)。当面の用途も無い |
| 残基番号に沿った変化 (`RainbowColoring` の数値版) | 用途が思い当たらない |

`PaintColoring` と `PaintScalar` は、列の編集・undo・event がほぼ同じになる。template でまとめる案はあるが、
**今回は `PaintColoring` に触らず、`PaintScalar` を別に書く**。保存と undo が動いているものを作り変える危険の
ほうが大きい。

## 3. property の置き換え

### 3.1 互換: 数値はそのまま読み書きできる

実数の property を object の property に変えるので、既存の scene、style、script、GUI の全てに影響する。色や選択の
property と同じ仕組みで、**一様な値は文字列の数値として扱う**。

- **読む**: object の property に文字列を入れると `fromStringS` が呼ばれる (`convToSPtrValueT`)。`sphr="0.3"` は
  `UniformScalar(0.3)` になる。既存の `.qsc` と `data/default_style.xml` などの style はそのまま読める。
- **書く**: `UniformScalar` は `isStrConv()` で真を返し、`toString()` が数値を返す。保存すると今と同じ
  `sphr="0.3"` の属性になり (`LDom2Node::setupByObject`)、古い CueMol でも読める。ほかの class は子要素になる。
  古い CueMol がそれを読んだときの挙動 (既定値に戻る見込み) は段階 1 で確かめる。
- **実数を直接入れる** (`setProp('sphr', 0.3)`): 今の変換は文字列しか見ないので、例外になる見込み。数値も
  受けるように変換を足す。入れないと、GUI・console の `set_node_prop`・script の全ての書き込み側を直すことになる。
- **読み返す側は直す必要がある**: `getProp('sphr')` は数値ではなく object を返す。

### 3.2 `ballstick`: `sphr`

型を `real` から `object<ScalarScheme$>` に変える (名前は同じ)。既定は `UniformScalar(0.3)`。

`m_sphr` を直接読む所が 4 つあるので、`getAtomRadius(pAtom)` にまとめる。

- `rendAtom` (display list。`m_sphr > 0` の判定も原子ごとにする)
- `renderShaderImpl`
- `renderCoordTexImpl`
- `drawVBondType1` (二重結合の副線の位置 `m_sphr * 2.0`。両端で別の値になる)

`anisou` は subclass で、`getSphr()` を楕円体の倍率に使う。同じ関数に替えれば原子ごとに効く。

球が棒 (`bondw`) より細くなると棒の端が見える。今も `sphr < bondw` で起きることなので、手当てはしない。

### 3.3 `cpk`: `vdwr_*` 7 つを `radius` 1 つに

`object<ScalarScheme$>` の property `radius` を足し、既定を `ElemScalar` にする。`vdwr_*` の値は `ElemScalar` の
中に入る。

- `vdwr_*` は script と既存の scene のために残すが、実体は持たず、`radius` の `ElemScalar` を読み書きする
  だけにする。`radius` がほかの class のときの書き込みは無視する (log に出す)。
- 保存するのは `radius` だけ。`nopersist` にすると読む側も飛ばされるので (`LScrObjBase::readFrom2`)、古い
  `.qsc` の `vdwr_*` は `readFrom2` の override で拾う。
- 半径を変えた `cpk` を古い CueMol で開くと、既定の半径に戻る。

半径を決める所は `CPK2Renderer::getVdWRadius` の 1 箇所で、4 つの経路 (display list、shader、座標 texture、
Fast GI の `collectOccluderBounds`) が全部これを呼ぶ。`collectOccluderBounds` は描画の pass の外から呼ばれるので、
`start` / `end` で囲む (囲まないと `RampScalar` の自動範囲が決まっていない)。

### 3.4 `tube`: `section.width`

`TubeSection` の `width` の型を変える (名前は同じ)。

- **`TubeSection` は `ribbon` / `cartoon` の helix・sheet・coil も使う**。こちらは継ぎ目の計算 (`JctTable`、
  `Ribbon2Renderer`) が `getWidth()` の 1 つの値を前提にしているので、原子ごとの値には対応しない。
  `UniformScalar` 以外が入れられたら断る (例外)。黙って一様に描くより分かりやすい。
- 断面の表 (`setupSectionTable`) には幅が掛かっている。`UniformScalar` では今のまま。それ以外では幅 1 で表を
  作り、`getEScl` が原子の値を倍率として返す。`section.tuber` (縦横比) は保たれる。
- 太さは pivot 原子の値を使い、残基の間は線形に補間する (putty と同じ)。
- **scheme を `getEScl` の中で評価してはいけない**。`getEScl` は座標更新のとき複数の thread から呼ばれ、smart pointer の
  コピー (参照カウントが atomic でない) や選択の評価ができない (`../architecture/tube-gpu-mesh.md`)。
  `beginRend` で pivot 原子の値を全部求めて「atom ID -> 値」の表に置き、`getEScl` は表を引くだけにする。
- 表を作り直すのは mesh を作り直すときだけ。座標だけの更新 (trajectory の再生など) では、`DistScalar` や距離を使う
  選択文の値は古いままになる。色も同じ挙動なので揃える。
- **putty は残し、今と同じく太さに掛かる倍率とする**。`width` が一様なら今と同じ絵になり、特別扱いは要らない。
- `nucl` は subclass で、筒の部分にそのまま効く見込み。目視で確かめる。

どの renderer も、property 自身と、その中 (`getParentName()` が property 名か「property 名 + `.`」で始まる) の
変更を `propChanged` で受けて表示を作り直す。`coloring` の扱いと同じ。

### 3.5 TypeScript 側で直す所

型が変わるので、段階 1・2 の PR に含める (後の PR に回すと、その間 GUI が壊れる)。

- inspector: `schema/ballstick.ts` (`anisou`、`tracestick` と共有)、`schema/shared/vdwRadii.ts` (`dsurface` と共有。
  `cpk` だけが変わる)、`schema/tube.ts` (Width1 / Width2 は `section.width` と `tuber` を掛け合わせて表示)。
  この段階では、一様なら今と同じ数値の行を出し、それ以外なら class 名だけを出して編集は無効にする。
- console: PyMOL の `stick_radius` (`sphr` も書く) と `cartoon_tube_radius`、ChX の `size` と表示の既定値。書き込みは
  §3.1 の変換でそのまま通る見込み。読み返している所を探して直す。
- reset、変更済みの印、drag 中の preview が、object の property でも効くこと。

## 4. 段階

1 段階 = 1 PR。前の PR を merge してから次に進む。

1. **C++ の土台と `ballstick` / `cpk`**: `ScalarScheme`、`UniformScalar`、`ElemScalar`、`PaintScalar` (undo、保存を含む)、
   数値からの変換、2 つの renderer、対応する TS の修正 (§3.5)。
2. **`tube` と、量から決める 3 つ** (`RampScalar`、`BfacScalar`、`DistScalar`、`AtomPropScalar`)、対応する TS の修正。
3. **op と console**: scheme を選ぶ op、`PaintScalar` の行を足す・変える・消す op。既存の `paintOps.ts` に形を合わせる。
4. **GUI**: 数値の行に、scheme を選んで編集する UI を足す。
   - 選択肢は「一様 / 元素ごと / 選択ごと / B-factor / 中心からの距離 / 原子の property」。選んだ種類の編集欄だけを出す。
     「一様」は今と同じ数値の行。
   - 「元素ごと」から「選択ごと」に切り替えたら、元の scheme を `base` に入れて引き継ぐ。
   - `PaintScalar` の編集欄は、Color pane の paint の表と同じ並び (選択文 + 値)。`PaintSelCell` と form-kit を
     使い、無い部品は先にカタログに足す。
   - 着手前に画面の案を見せて、置き場所 (inspector か専用の欄か) を決める。
5. **console の dialect** (必要になったら): ChX の `size atomRadius`、PyMOL の `set sphere_scale, v, sel` と
   `alter vdw=`。

### 後で検討する対象

- `tracestick` の `sphr`: `ballstick` と同じ形で置き換えられる。
- `bondw`: 1 本の結合の両端で値が違うとき、円錐にするか中点で段差にするかを決める必要がある。円錐は
  円柱の primitive (`CylinderIdxGpuPrim`) が半径を 1 つしか持たないので、shader の変更が要る。
- `dsurface` の `vdwr_*`: EDTSurf の経路は半径を元素の 7 種類の表 (`rasrad`) で渡すので、任意の値を渡せない。
- `ribbon` / `cartoon` の coil の太さ: helix や sheet との継ぎ目の計算も変わる (§3.4)。

## 5. テスト

新しく書くのは次のものだけ。C++ (`src/tests/modules/molstr`、`molvis`)。

| 契約 | 段階 |
|---|---|
| `sphr` に文字列でも実数でも数値を入れられ、一様な値は `sphr="0.3"` の属性として保存される | 1 |
| 古い `.qsc` の `vdwr_C` が `cpk` の `radius` に入る | 1 |
| `PaintScalar`: 先に一致した行が勝ち、一致しない原子は `base` の値になる。行の追加を undo すると戻る | 1 |
| `PaintScalar` (`base` つき) を `.qsc` に保存して読み直すと同じになる | 1 |
| `cpk`: `collectOccluderBounds` の半径が scheme の値になる (GL なしで半径を見られる経路) | 1 |
| `RampScalar` (`BfacScalar` で見る): 自動範囲の両端が `lowval` / `highval`、幅 0 で NaN にならない | 2 |
| `AtomPropScalar`: property の無い原子は `base` の値になり、自動範囲にも入らない | 2 |
| `tube`: 座標だけの更新 (並列) と作り直しで、同じ頂点になる | 2 |

op を足す段階 3 では、結合テスト (`*.itest.ts`) を 1 件足す。

絵は目視で確かめる: 3 つの renderer、`anisou`、`nucl`、`ribbon` (変わらないこと)、slab の蓋 (`AtomClipCap`)、
umbreon での書き出し。
