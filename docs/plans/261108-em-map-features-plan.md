# 電顕 map の機能: 囲む体積で level を決める、原子モデルから密度を作る

電顕 (cryo-EM) の map 対応として、今後入れる機能の計画。どれも ChimeraX の tutorial を ChX console で比べたときに、
CueMol 側の機能が無くて同じ絵にならなかったもの ([261107-chx-tutorial-survey-plan.md](261107-chx-tutorial-survey-plan.md) §6)。

1. **囲む体積 (分子量) で level を決める**: ChimeraX の `volume encloseVolume` / `fastEncloseVolume`。
   → [261221-em-map-inspection-plan.md](261221-em-map-inspection-plan.md) に移した。
2. **原子モデルから密度 map を作る**: ChimeraX の `molmap`。

**未着手 / 今後実装する**。

関連:
- [cryo-em-map-mode](../architecture/cryo-em-map-mode.md): EM map の level は「格子点の上位 N%」で持つ。
- [261107-chx-tutorial-survey-plan.md](261107-chx-tutorial-survey-plan.md) §6: ChX の `volume encloseVolume` は今は
  断っている (飛ばして続ける)。
- [console-chimerax-dialect](../architecture/console-chimerax-dialect.md)

---

# 1. 囲む体積 (分子量) で level を決める

[261221-em-map-inspection-plan.md](261221-em-map-inspection-plan.md) の Phase 1 (§3.2) に移した
(全体表示・zone・sharpen と合わせて進めるため)。

---

# 2. 原子モデルから密度 map を作る (`molmap`)

原子モデル (MolCoord) から、指定した分解能の模擬的な密度 map を作る。電顕 map とモデルの比較 (差分 map、当てはめの
確認)、低分解能での見え方の確認、図の作成に使う。quickstart では `molmap #2 10` (1grl から 10Å の模擬 map) と、それを
使った差分 map (`vol subtract #1 #3 minrms t`) が出てくる。

## ChimeraX の機能

`map/src/molmap.py` の `molmap`:
- 各原子に、原子番号を重みにしたガウス関数を置き、その和を格子に書く。
- 標準偏差 = 分解能 × `sigmaFactor` (既定 1/(π√2) ≈ 0.225)。
- 格子間隔は既定で分解能の 1/3 (`gridSpacing`)、原子の範囲の周りに分解能の 3 倍の余白 (`edgePadding`)。
- 各ガウス関数は標準偏差の 5 倍 (`cutoffRange`) で打ち切る。
- `balls true` でガウス関数の代わりに球を使う。
- 結果は新しい map の model になる。

## CueMol で使えるもの

- 原子から密度を作る仕組みはまだ無い。
- `DensityMap` は、値の配列と格子の情報を外から与えて作れる (`setMapFloatArray`、`setMapParams`、`setXtalParams`、
  `src/modules/xtal/DensityMap.hpp`)。電顕 map と同じく、単位胞 = 格子の箱、空間群 P1、`map_type = em` として作る。

## 変更の案

- **libcuemol2**: 原子の選択と分解能などから `DensityMap` を作る関数 (例 `MolCoord` から呼べる builder) を足し、qif で
  公開する。ガウス関数の和は、各原子について打ち切り半径の中の格子点だけを足す (原子数 × 半径内の格子点数)。大きな
  分子でも数秒以内を目安にし、必要なら並列化する (`qlib/parallel.hpp`)。
- **op / GUI**: map を作る op (`make_density_map` のようなもの) と、object のメニューか Density map 関連の pane からの
  入口。入口の形は着手時に UI の案を作って決める。
- **ChX console**: `molmap <atoms> <resolution> [gridSpacing] [edgePadding] [sigmaFactor] [cutoffRange]`。新しい map の
  model を作り、ChimeraX と同じく次の既定色で表示する。

## 関連して検討するもの (比較で出てきたもの)

- **map 同士の演算** (`vol subtract` など、新しい map を作る演算): 模擬 map との差分に使う。`minrms` (差が最小になる
  ように尺度を合わせる) を含む。今は ChX で断っている (飛ばして続ける)。
- **`fitmap`** (原子モデルを map に当てはめて動かす): 最適化と、model の座標を変換する仕組みが要る。quickstart の
  `fit #2 in #1` で 1grl が map の中に入る。

## テスト (最小限)

- C++: 原子 1 個から作った map で、ピークの位置が原子の座標に、広がりが指定した標準偏差に一致すること。

