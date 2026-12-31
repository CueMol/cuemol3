# 原子 -> 数値の関数オブジェクト (`ScalarScheme`): console の dialect と PSE

Status: **一部だけ未実装**。

class と、`ballstick` / `cpk` / `tube` での使い方の仕様は
[../architecture/atom-scalar-scheme.md](../architecture/atom-scalar-scheme.md)。ここには残りだけを書く。

## 1. 今の状態

scheme は GUI、op、scene file、style、script から付けられる。PyMOL console は `sphere_scale` と `stick_ball` を scheme に写す。

## 2. 作らないもの

| 候補 | 作らない理由 |
|---|---|
| 二次構造・残基の種類・chain ごと | `PaintScalar` の選択文で書ける |
| 金属などの元素の追加 | `PaintScalar` の選択文で書ける。`ElemScalar` の表は `CPKColoring` と同じ 7 つに留める |
| 「今の値の何倍」という指定 | 描画に使う値は scheme だけが決めるので、掛ける相手の「今の値」が無い |
| 原子ごとの表 (`PerAtomColoring` の数値版) | 値を原子の property に置き、`AtomPropScalar` で読めば足りる見込み。PyMOL の `alter vdw=` を作るときに決める (§3 の 2) |
| topology の原子型の vdW 半径 (`TopparManager::getVdwRadius`) | 表面の計算と CPK の絵を揃える用途。要望が出たら足す |
| 数式・script (`ScriptColoring` の数値版) | 元になる `ScriptColoring` は今ビルドから外れている (`molvis.moddef` で無効)。当面の用途も無い |
| 残基番号に沿った変化 (`RainbowColoring` の数値版) | 用途が思い当たらない |

## 3. 残り (必要になったら)

1. **ChX console の `size atomRadius`** ([261107-chx-tutorial-survey-plan.md](261107-chx-tutorial-survey-plan.md) §7、§8)。
2. **PyMOL console の `alter vdw=`** ([260928-pymconsole-remaining-plan.md](260928-pymconsole-remaining-plan.md))。
3. **PSE importer の `sphere_scale` / `stick_ball` / `stick_ball_ratio` / `stick_h_scale`**: PyMOL console と同じ写し方にする
   ([../architecture/pymol-state-mapping.md](../architecture/pymol-state-mapping.md) の「設定」)。`sphere_scale` は原子ごとの値も持つ。

### 後で検討する対象

- `tracestick` の `sphr`: `ballstick` と同じ形で足せる。
- `bondw` (PyMOL の `stick_h_scale` で水素への結合を細くするのにも要る): 1 本の結合の両端で値が違うとき、円錐にするか中点で段差にするかを決める必要がある。円錐は
  円柱の primitive (`CylinderIdxGpuPrim`) が半径を 1 つしか持たないので、shader の変更が要る。
- `dsurface` の `vdwr_*`: EDTSurf の経路は半径を元素の 7 種類の表 (`rasrad`) で渡すので、任意の値を渡せない。
- `ribbon` / `cartoon` の coil の太さ: helix や sheet との継ぎ目の計算も変わる (幅 1 つを前提にしている)。
