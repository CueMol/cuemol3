# density map の Gaussian blur / sharpen: 残りの項目

フィルタ本体 (float の標本、`filter_bfactor` / `filter_dmin`、Density map pane の Filter section、op
`set_map_filter`、ChX の `volume gaussian` / `volume sharpen`) の仕様は
[../architecture/map-gaussian-filter.md](../architecture/map-gaussian-filter.md)。ここには未実装の項目だけを置く。

## 1. float の標本を必要になったときに読む

今は、読み込み時に float の標本を残す (64 Mvoxel 以下は既定で残し、それを超える map は 8 bit だけを持つ。
`keep_float` / `float_max_voxels`)。フィルタを使わない map でもメモリを 5 byte/voxel 使い、閾値を超える map では
フィルタが使えない。当面はこのままとする。

目指す形 (未着手):

- 読み込みは今までどおり 8 bit だけ (1 byte/voxel)。**フィルタが必要になったときに、source の file から
  float の標本を読む**。メモリは使うときだけで、大きさの閾値が要らなくなる。
- `.qsc` に埋め込む map は、8 bit ではなく **float32 を保存する** (source の file を参照できない map でも、
  フィルタが使えるように)。
- 着手時に決めること: gzip や fetch した map (source を読み直せないもの) の扱い、埋め込みの file の大きさ
  (8 bit の約 4 倍)、8 bit だけを持つ古い `.qsc` の扱い。

## 2. 速度

- **1 step の時間**: EMD-11638 (EM、全域表示の `isosurf`) で、フィルタの計算と等値面の作り直しを合わせて
  1 回あたり約 0.4〜0.6 秒 (Release build)。drag に追従するには重いので、drag 中だけ LoD を落とす、
  などの対策を検討する。計測は必ず Release build で行う (Debug build では数倍遅い)。
- **FFTW の thread 版**: 配布している FFTW (`libfftw3f.a`) に thread 版が無く、FFT は単一 thread。
  deplibs の build に `--enable-threads` を足すか、軸ごとに分けて `qlib::parallel_for` で回す。
- 重い map では、drag 中の preview をやめて離したときだけ計算する切り替え (今は常に preview する)。

## 3. メモリ

- 一定時間さわらなかったときの cache の解放 (今は B が 0 に確定したときと、float の入れ替えのときだけ)。
- 512³ 級の確保 (1 本 約 0.5 GB を 3 本) が Electron の worker 上で通ることの実測。確保の前の上限の判定
  (`MapFilter::kMaxAllocBytes`) は実装済み。

## 4. 量子化の範囲

sharpen で外れ値が伸びると min〜max が広がり、256 段の 1 段が σ に対して粗くなる。量子化の範囲を分位点で
切るかを、実際の map の見え方で決める。

## 5. GPU

FFT を GPU (compute shader) で行う。`xtal::MapFilter` (`setSource` / `apply` / `row`) が差し替えの境界。
macOS の OpenGL (4.1) には compute shader が無いので、描画 backend の方針 (Metal / WebGPU) が決まってから。
dev201608 の CUDA 版のように結果を texture に直接書く経路は、CPU の marching cubes には使えないので、
CPU への読み戻しも要る。

## 6. その他

- フィルタ済みの map を別の object として作る・file に書き出す。
- 他のフィルタ (median、Laplacian、bin、任意の low-pass / high-pass)、map 同士の演算。
- Brix の reader で float を残す。
- ChX の `volume gaussian` / `volume sharpen` をアプリ上の console で流した確認 (単体テストだけ)。
