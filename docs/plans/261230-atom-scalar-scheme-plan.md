# 原子 -> 数値の関数オブジェクト (`ScalarScheme`): op、GUI、console の dialect

Status: **一部だけ未実装**。

class と、`ballstick` / `cpk` / `tube` での使い方の仕様は
[../architecture/atom-scalar-scheme.md](../architecture/atom-scalar-scheme.md)。ここには残りだけを書く。

## 1. 今の状態

scheme は scene file、style、script からしか付けられない。`PaintScalar` の行を編集する op も、GUI も無い。

原子ごとの半径の不足は他の plan にも出ている: ChimeraX の `size atomRadius`
([261107-chx-tutorial-survey-plan.md](261107-chx-tutorial-survey-plan.md) §7、§8)、PyMOL の `alter vdw=`
([260928-pymconsole-remaining-plan.md](260928-pymconsole-remaining-plan.md))。

## 2. 作らないもの

| 候補 | 作らない理由 |
|---|---|
| 二次構造・残基の種類・chain ごと | `PaintScalar` の選択文で書ける |
| 金属などの元素の追加 | `PaintScalar` の選択文で書ける。`ElemScalar` の表は `CPKColoring` と同じ 7 つに留める |
| 「今の値の何倍」という指定 | 描画に使う値は scheme だけが決めるので、掛ける相手の「今の値」が無い |
| 原子ごとの表 (`PerAtomColoring` の数値版) | 値を原子の property に置き、`AtomPropScalar` で読めば足りる見込み。PyMOL の `alter vdw=` を作るときに決める (§3 段階 3) |
| topology の原子型の vdW 半径 (`TopparManager::getVdwRadius`) | 表面の計算と CPK の絵を揃える用途。要望が出たら足す |
| 数式・script (`ScriptColoring` の数値版) | 元になる `ScriptColoring` は今ビルドから外れている (`molvis.moddef` で無効)。当面の用途も無い |
| 残基番号に沿った変化 (`RainbowColoring` の数値版) | 用途が思い当たらない |

## 3. 段階

1 段階 = 1 PR。前の PR を merge してから次に進む。

1. **op と console**: scheme を選ぶ op、`PaintScalar` の行を足す・変える・消す op。既存の `paintOps.ts` に形を合わせる。
2. **GUI**: 数値の行に、scheme を選んで編集する UI を足す。それまでの inspector は今の数値の行のまま。
   - 選択肢は「数値 (`DefaultScalar`) / 一様 / 元素ごと / 選択ごと / B-factor / 中心からの距離 / 原子の property」。選んだ種類の編集欄だけを出す。
     「数値」は今と同じ数値の行。
   - 全ての原子に値を返す scheme が付いている間は、数値を変えても見た目が変わらないので、数値の行を無効にする。
     「選択ごと」と「原子の property」では、残りの原子の値として有効のままにする。
   - `PaintScalar` の編集欄は、Color pane の paint の表と同じ並び (選択文 + 値)。`PaintSelCell` と form-kit を
     使い、無い部品は先にカタログに足す。
   - 着手前に画面の案を見せて、置き場所 (inspector か専用の欄か) を決める。
3. **console の dialect** (必要になったら): ChX の `size atomRadius`、PyMOL の `set sphere_scale, v, sel` と
   `alter vdw=`。

### 後で検討する対象

- `tracestick` の `sphr`: `ballstick` と同じ形で足せる。
- `bondw`: 1 本の結合の両端で値が違うとき、円錐にするか中点で段差にするかを決める必要がある。円錐は
  円柱の primitive (`CylinderIdxGpuPrim`) が半径を 1 つしか持たないので、shader の変更が要る。
- `dsurface` の `vdwr_*`: EDTSurf の経路は半径を元素の 7 種類の表 (`rasrad`) で渡すので、任意の値を渡せない。
- `ribbon` / `cartoon` の coil の太さ: helix や sheet との継ぎ目の計算も変わる (幅 1 つを前提にしている)。
- putty の行を GUI から消し、scheme の「B-factor」に一本化するか: 段階 2 で画面の案と一緒に決める。

## 4. テスト

op を足す段階 1 で、結合テスト (`*.itest.ts`) を 1 件足す。
