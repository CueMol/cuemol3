# density map の Gaussian blur / sharpen (B-factor フィルタ)

density map を FFT し、逆空間で `exp(-B s² / 4)` の重みを掛け、逆 FFT で戻す。B-factor を動かしている間、
map の見た目 (contour / isosurface) がその場で変わる。正の B は blur (cryo-EM の map を低分解能で見やすくする)、
負の B は sharpen (高分解能の特徴を強調する)。UXP には無かった機能。

未実装の項目は [../plans/261226-map-gaussian-filter-plan.md](../plans/261226-map-gaussian-filter-plan.md)。

関連: [cryo-em-map-mode](cryo-em-map-mode.md)、[density-level-histogram](density-level-histogram.md)。

---

## 1. data の持ち方

`DensityMap` は、任意で **float32 の元の標本** (`ChunkedArray3D<float>`) を持つ。

| 種類 | 正の data | 8 bit の標本 | QDF に書くもの |
|---|---|---|---|
| float を持つ map | float32 | 表示用の cache。float (とフィルタ) から作り直せる。保存しない | float32 (`MAP3`) |
| float を持たない map | 8 bit | 唯一の data | 8 bit (`MAP1` / `MAP2`) |

- フィルタは **float の標本からだけ**計算する。8 bit の標本を FFT の元にはしない (256 段の量子化の誤差は白色に
  近く、sharpen で高分解能側が増幅される)。float を持たない map では、0 以外の `filter_bfactor` を断る。
- 描画・histogram・level の解決は、どちらの種類でも 8 bit の経路のまま。f32 から直接 marching cubes をする
  経路は無い: 省けるのは f32 -> 8 bit の量子化だけ (逆 FFT の 1 割以下) で、`isosurf` / `contour` /
  `gpu_mapmesh` / dust / histogram / level の解決を 2 系統にする価値が無い。
- float を持つ map の 8 bit は、**常に float の実測の min / max から同じ関数で量子化する**
  (`DensityMap::rebuildByteMap`)。読み込み直後、B を 0 に戻したとき、QDF から読み直したとき、のどれでも
  同じ標本になる。`CCP4MapReader` の header の `DMIN` / `DMAX` による 1 pass の量子化は、float を残すときは
  使わない (header の値が実測と違う file では、float なしの読み込みと ±1 bin ずれることがある)。
- 全部の map を float が正にはしていない。大きい EM map (1300³ で float 約 8.8 GB) のための 1 byte/voxel の
  streaming の読み込みは、そのまま残る。

### float を残す条件

reader の property `keep_float` (既定 true) と `float_max_voxels` (既定 64e6、0 = 上限なし)。
`DensityMap::wantsFloatMap()` が判断する:

- 格子点の数が `float_max_voxels` 以下なら残す。
- map が既に 0 以外の `filter_bfactor` を持つ (scene file から復元された) なら、大きさに関係なく残す。

対応する reader: `CCP4MapReader` (section streaming の中で float の section を書く)、`MapFFT` を使うもの
(`MTZ2MapReader`、`MmcifMapReader`)、`XplorMapReader`、`QdfDenMapReader` (`MAP3`)。Brix は float を残さない。

## 2. property

| property | 型 | 既定 | 意味 |
|---|---|---|---|
| `filter_bfactor` | real (Å²) | 0 | `exp(-B s² / 4)` (`s = 1/d`) の B。正 = blur、負 = sharpen、0 = フィルタなし |
| `filter_dmin` | real (Å) | 0 | sharpen のとき、これより高分解能の成分を 0 にする。0 は `filter_dmin_auto` |
| `filter_dmin_auto` | real (readonly) | | 自動の上限: data の分解能の上限が分かればそれ、無ければ格子の Nyquist (最も細かい軸の 2 倍) |
| `has_float_map` | boolean (readonly) | | float の標本を持つか |

- B の定義は結晶学の慣習。実空間では `σ² = B / (8π²)` の Gaussian。
- property なので、undo / redo、`.qsc` への保存、inspector、op がそのまま使える。フィルタ済みの標本は保存せず、
  読み込みのたびに float から作り直す (後から B を変えても劣化しない)。
- **data の分解能の上限** (`DensityMap::m_dDataRes`): 反射から map を作る reader (`MapFFT`) が、F が 0 でない反射の
  `s²` の最大から求めて渡す。`MapFFT` の格子は data より細かく (既定で分解能の 1/3)、その外側の殻には反射が
  無く float32 の丸め誤差だけが乗るので、格子の Nyquist まで sharpen すると雑音が信号より大きくなる。
  `MapFFT` の `m_mapr` は使わない (自動のときは軸ごとの最大指数からの推定で、6LU7 では 2.16 Å に対して
  2.90 Å になった)。`MAP3` の header の `dres` に保存する。
- map file (MRC など) には分解能の情報が無いので、自動の上限は格子の Nyquist になる。cryo-EM の map の
  sharpen では、利用者が `filter_dmin` に map の分解能を入れる必要がある (入れないと雑音が増幅される)。

### setter の状態遷移

`.qsc` は property の復元 (`Object::readFrom2`) が先で、reader による data の読み込みが後。

| map の状態 | `filter_bfactor` / `filter_dmin` を書いたとき |
|---|---|
| 未ロード (標本が空) | 値だけ持つ。`Object::readerDetached()` で適用する |
| ロード済み・float あり | 適用する (下の遅延の間は値だけ持つ) |
| ロード済み・float なし | 0 以外の `filter_bfactor` は例外で断る |

- 適用は `readerDetached()` で行い、標本を格納する method の完了では行わない。`CCP4MapReader` と `MapFFT` は
  標本 -> `setMapParams` -> `setXtalParams` の順に呼ぶので、標本の格納の時点では単位胞と格子の間隔が未設定。
- 未ロードで持った値が 0 以外なのに float が無かったとき (8 bit だけの古い QDF) は、フィルタなしで表示し、
  log に警告を出す。
- setter の中で計算が例外を投げたら、property の値を元に戻してから投げ直す。

## 3. 計算 (`xtal::MapFilter`)

1. float の標本を FFT の入力に写す (周期でない map は 0 埋めした大きさで)。
2. 3D の r2c FFT を 1 回行い、half-complex の配列を cache する (`setSource`)。
3. B が変わるたびに、cache を作業用の配列に写しながら重みを掛け、c2r の逆 FFT をする (`apply`)。
   `DensityMap` が結果の統計を取り直し、8 bit に量子化し、`OBE_CHANGED` (descr `mapDataChanged`) を出す。

- 3D の FFT にしているのは、cache で 1 step が逆 FFT 1 回になることと、直交でない単位胞と球形の分解能の上限を
  正しく扱えるため (ChimeraX は軸ごとの 1D FFT で、重みが軸ごとの積に分かれるものしか扱えない)。
- **`s²`**: FFT の周波数の index は FFT した箱に対する指数で、単位胞の Miller 指数ではない。0 埋めした map や
  単位胞の一部だけの map では両者が違うので、**実数の指数** `h = ih * nint / nfft` (軸ごと) に直してから、
  逆格子の計量テンソルで `s²` を計算する (`CrystalInfo::invressq(double, double, double)`)。
- **周期性と 0 埋め**: `isPeriodic()` かつ単位胞の全体を覆う map は、0 埋めなしの周期の FFT。それ以外は 0 で
  埋める。幅は現在の B に依らず、`|B| = 200 Å²` の `5σ` (約 8 Å) ぶんの格子点を足し、2・3・5 の積に切り上げる
  (B に合わせると slider を動かすたびに cache を作り直すことになる)。それを超える B が来たときだけ広げる。
- **cache を捨てる条件**: float の標本の入れ替え、埋める幅の変更、`map_type` の変更 (周期 / 0 埋めの前提が
  変わる)。`map_type` が変わったとき、`filter_bfactor != 0` ならその場で計算し直す。
- **sharpen の守り**: `s² > 1 / dmin²` は重みを計算せずに 0 を書く。内側は double で計算し、指数を 60 で
  止める (float32 の `exp` は約 88.7 を超えると `+Inf` になり、逆空間に 1 点でも `NaN` / `Inf` が混ざると
  逆 FFT で全 voxel が `NaN` になる)。止めたときは log に警告を出す。blur では上限を掛けない。
- 統計と量子化は、0 埋めを除いた元の範囲だけで行う (section ごとに並列、結果は thread の割り当てに依らない)。
- `siglevel` は描画時に解決されるので、σ 単位・上位 % の level はフィルタ後もそのまま使える。絶対値の
  level は数値が同じまま、見え方が変わる。

### メモリ

N を格子点の数として、float を持つ map は常時 5 byte/voxel (表示用 1 + float 4)。フィルタを使っている間は
cache・作業用・実空間の出力 (各 約 4 x Nfft byte) が加わる。

- cache は `endFilterUpdate()` で B が 0 に確定したときと、float の標本が入れ替わったときに解放する。
- **1 回の確保の上限**: FFTW の 3D の plan は連続した配列が要る。Electron の PartitionAlloc は約 2 GiB を
  超える 1 回の確保で null を返さずにプロセスが止まるので、`MapFilter::setSource` は確保の前に 1 本の byte 数を
  `kMaxAllocBytes` (2 GiB - 64 MiB) と比べ、超えるなら例外で断る。float の標本と 8 bit は `ChunkedArray3D`
  なので、この上限に掛からない。
- FFTW は単一 thread (配布している FFTW に thread 版が無い)。重み付け・統計・量子化は `qlib::parallel_for`。

## 4. 書き込みと再計算 (commit で逆 FFT を 2 回走らせない)

realtime の drag を離したときの commit は、undo を 1 step にするために「txn の外で元の値に戻す -> txn の中で
新しい値を書く」の 2 回の書き込みをする。`DensityMap` の setter がその場で逆 FFT をすると、最後の preview で
既に出来ている map に対して逆 FFT が 2 回走る。

- `DensityMap` は、8 bit を作ったときの `(bfactor, 実効の dmin)` を適用済みの値として持ち、同じ値の書き込みでは
  計算しない。
- `beginFilterUpdate()` / `endFilterUpdate()` の間の setter は、値を持つだけで計算しない。`endFilterUpdate()` は、
  「更新中」の印を先に落としてから、適用済みの値と違うときだけ計算する (例外で抜けても印が残らない)。
- 囲むのは `setGenericProp` (`services/props/write.ts`) の realtime commit の経路。duck-typing
  (`beginFilterUpdate` を持つ target だけ) で、`beginFilterUpdate()` -> 元に戻す -> txn の中で書く ->
  **txn の中の最後で** `endFilterUpdate()`、の順。計算が例外を投げると txn が rollback する。
- pane も inspector も `setGenericProp` (object の property) で書く。filter 専用の service は無い。

## 5. GUI

Density map pane (`features/density/DensityMapPane.tsx`) の Filter section。

- 並び: switch、「Filter」、現在の値の説明 (`blur, σ 1.13 Å` / `sharpen to 2.16 Å (auto)`。0 のときは無し)。
  その下に `B-factor` (-200 〜 200 Å²、realtime の drag) と `Res. limit` (B が負のときだけ有効)。
- フィルタは map object に掛かるので、同じ map の全 renderer が変わる。
- **switch**: B が 0 以外なら on。B が 0 のまま on にすると行が操作できるだけ (保存する値は無い)。off にすると
  B を 0 にして値を覚え、次に on にしたときに戻す (覚えるのは pane の中だけ)。
- float を持たない map では、switch と行を無効にする。
- `getMapRendererState` が `filter` (`objId`、`bfactor`、`dmin`、`dminAuto`、`hasFloat`、default の印) を返す。
- inspector の map object の page (`schema/densitymap.ts`) にも 2 行ある (`has_float_map` が false なら無効)。

### drag の経路

- `DragRow.onWrite` は worker の呼び出しの Promise を返す。`useRealtimeDragProp` はそれを待って preview を 1 件に
  まとめるので、重い property でも drag 中の逆 FFT が worker に積み上がらない。
- `useRealtimeDragProp` の `onCommit` は 4 つ目の引数で「この drag で preview を送ったか」を渡す。値が開始の
  ままなら書かない行 (`DragRow`、`NumRow`、`OptionalNumRow`、Generic タブの時刻) は、preview 済みなら abort
  (txn なしで元の値と default の印に戻す) を送る。最後の frame の preview は間引きで捨てられていることがあり、
  何もしないと object が途中の値に残るため。開始の値でも commit する行 (animation の timing) は今までどおり。

### Level の histogram の追従

フィルタで rmsd や min〜max は大きく変わる。`useLevelHistogram` は、取り直した `state.filter` の値が変わった
ときに、`getMapHistogramInfo` と histogram を取り直し、横軸の `domain` を新しい `state.uiAbsLevelRange` に戻す。

- 合図は `SEM_OBJECT` の event ではなく、`state` の値の変化。`state` は event の後で非同期に取り直されるので、
  event の時点で `domain` を空にすると古い範囲が入り直す。また `SEM_OBJECT` は別の object の変更でも出るので、
  利用者の zoom / pan が無関係な操作で戻ってしまう。
- B の drag 中 (`filterBusy`) は保留し、drag が終わってから 1 回だけ反映する。

## 6. op と console

- op `set_map_filter`: `objId`、`bfactor` または `sdev` (Å。`B = 8π² sdev²`)、`dmin`。`bfactor = 0` で解除。
  `dmin` を先に書く (sharpen の計算の前に上限を入れる)。
- ChX console: `volume gaussian #N [sDev σ | bfactor B]`、`volume sharpen #N bfactor B`。ChimeraX は新しい map を
  作って元を隠すが、こちらは map そのものを書き換える (2 回目のコマンドは重ねずに置き換える)。ChimeraX の
  `bfactor B` は `sdev = sqrt(|B| / (3 · 8π²))` なので、結晶学の B では `|B| / 3`。`step` / `subregion` /
  `valueType` / `modelId` は warning を出して無視する。
- PyM console には対応するコマンドが無い。

## 7. QDF

float を持つ map は signature `MAP3`: header の `mode` が 2、標本は float32 の `fmap` chunk (行ごとの固定長
record、host の byte order。reader が byte swap する)、header に `dres` (data の分解能の上限、0 = 不明)。
chunk の分け方は `MAP2` と同じ。8 bit の標本と量子化の `base` / `step` は書かない。`filter_bfactor = 0` の map でも
float を書く (8 bit だけにすると、読み直したときにフィルタが使えなくなる)。古い版の reader は signature で断る。
file は 8 bit のときの約 4 倍になる。

## 8. 参考にした実装

- `origin/dev201608` の `BSharpTool` / `CudaBSharpTool` と XUL の dialog (`map_sharp.xul`): 逆空間の配列を持って
  preview ごとに重み付けと逆 FFT をする構成、分解能の上限、-200 〜 200 Å² の範囲を引き継いだ。tool を attach する
  形と `HKLList` (構造因子そのもの) は持たず、property と float の map にした。重みの overflow の守りは
  dev201608 には無い。
- ChimeraX `map_filter` (`gaussian.py`、`vopcommand.py`、`filtergui.py`): 計算は float32、周期でない前提の
  0 埋め、modal でない panel と Immediate update を参考にした。

## 9. テスト

- `src/tests/modules/xtal/test_map_filter.cpp`: float が元であること (0 に戻すと一致、float なしは断る)、
  0 埋めした非等方の格子での `σ²` の加算、周期でない map で回り込まないこと、強い sharpen で有限のまま、
  reader が離れた時点での適用、QDF (`MAP3`) の往復、遅延の間に逆 FFT が走らないこと。
- tritium: `setGenericProp` の realtime commit の呼び出し順 (`genericPropsService.test.ts`)、
  `onCommit` の preview 済みの引数 (`useRealtimeDragProp.test.ts`)、ChX の B の換算 (`mapCommands.test.ts`)。
