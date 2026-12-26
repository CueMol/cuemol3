# density map の Gaussian blur / sharpen: 残りの項目

フィルタ本体 (float の標本、`filter_bfactor` / `filter_dmin`、Density map pane の Filter section、op
`set_map_filter`、ChX の `volume gaussian` / `volume sharpen`) の仕様は
[../architecture/map-gaussian-filter.md](../architecture/map-gaussian-filter.md)。ここには未実装の項目だけを置く。

## 1. cryo-EM の map の分解能の上限

map file には分解能の情報が無いので、自動の上限 (`filter_dmin_auto`) は格子の Nyquist になる。EMD-11638 で
`B = -50` を掛けると σ が 0.026 から 178 になった (Nyquist 1.07 Å まで雑音が増幅される)。今は利用者が
`Res. limit` に分解能を入れる必要がある。

- EMDB から取得した map は、entry の分解能を `DensityMap::setDataResolution()` に渡す
  ([get-pdb-emdb](../architecture/get-pdb-emdb.md) の取得の経路)。
- file から開いた map は、逆空間の強度の落ち方から分解能を見積もる案がある (未検討)。

## 2. 閾値を超える map の float

`keep_float` / `float_max_voxels` は reader の property として実装済みだが、GUI から指定する口が無い。

- File open の option (`Ccp4MapOptionsPane`) に「float の標本を残す」を足す。閾値 (64 Mvoxel) を超える map で
  明示したときだけ残る。メモリ (5 byte/voxel、フィルタ中は約 17 byte/voxel) を併記する。
- 別案: フィルタを初めて使うときに source の file を読み直して float を作る (メモリは使うときだけ。gzip・
  fetch・`.qsc` に埋めた map の扱いが別に要る)。

## 3. 速度

- **1 step の時間**: EMD-11638 (EM、全域表示の `isosurf`) で、フィルタの計算と等値面の作り直しを合わせて
  1 回あたり約 0.4〜0.6 秒 (Release build)。drag に追従するには重いので、drag 中だけ LoD を落とす、
  などの対策を検討する。計測は必ず Release build で行う (Debug build では数倍遅い)。
- **FFTW の thread 版**: 配布している FFTW (`libfftw3f.a`) に thread 版が無く、FFT は単一 thread。
  deplibs の build に `--enable-threads` を足すか、軸ごとに分けて `qlib::parallel_for` で回す。
- 重い map では、drag 中の preview をやめて離したときだけ計算する切り替え (今は常に preview する)。

## 4. メモリ

- 一定時間さわらなかったときの cache の解放 (今は B が 0 に確定したときと、float の入れ替えのときだけ)。
- 512³ 級の確保 (1 本 約 0.5 GB を 3 本) が Electron の worker 上で通ることの実測。確保の前の上限の判定
  (`MapFilter::kMaxAllocBytes`) は実装済み。

## 5. 量子化の範囲

sharpen で外れ値が伸びると min〜max が広がり、256 段の 1 段が σ に対して粗くなる。量子化の範囲を分位点で
切るかを、実際の map の見え方で決める。

## 6. GPU

FFT を GPU (compute shader) で行う。`xtal::MapFilter` (`setSource` / `apply` / `row`) が差し替えの境界。
macOS の OpenGL (4.1) には compute shader が無いので、描画 backend の方針 (Metal / WebGPU) が決まってから。
dev201608 の CUDA 版のように結果を texture に直接書く経路は、CPU の marching cubes には使えないので、
CPU への読み戻しも要る。

## 7. その他

- フィルタ済みの map を別の object として作る・file に書き出す。
- 他のフィルタ (median、Laplacian、bin、任意の low-pass / high-pass)、map 同士の演算。
- Brix の reader で float を残す。
- ChX の `volume gaussian` / `volume sharpen` をアプリ上の console で流した確認 (単体テストだけ)。
