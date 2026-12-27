# WebGPU の試作 (S) の記録

[計画](../plans/261227-webgpu-ready-gfx-refactoring-plan.md) の S。merge しない branch `spike/webgpu-s` で行う。
確かめたことを項目ごとに書き足していく。

## 1. Electron 42 の worker の `OffscreenCanvas` に WebGPU で描けるか

`tritium/react-gui/e2e/spike/webgpuProbe.mjs`: build 済みのアプリを起動し、その window から blob の worker を
作って、adapter の取得、device の取得、`OffscreenCanvas` の `webgpu` context への描画、texture への描画と
読み戻しを行う。

| 環境 | 結果 |
|---|---|
| macOS arm64 (Apple M2、Electron 42.11.16 / Chromium 148.0.7778.280) | **描ける。** 追加の switch は不要 |
| macOS x64 | 未確認 |
| Windows | 未確認 |
| Linux | 未確認 |

macOS arm64 で分かったこと:

- worker の中に `navigator.gpu` がある。`OffscreenCanvas.getContext('webgpu')` が通り、描いた色を
  読み戻して一致した (0.2, 0.6, 0.9 -> 51, 153, 229)。
- adapter は Metal 3。adapter の取得 6.8 ms、device の取得 1.8 ms (初期化を待つ時間は小さい)。
- canvas の format は `bgra8unorm`。
- 使える feature に `clip-distances`、`float32-filterable`、`float32-blendable`、`depth32float-stencil8`、
  `dual-source-blending`、`timestamp-query`、`shader-f16`、`indirect-first-instance` がある。
- 上限: uniform buffer の binding は 65,536 byte、offset の境界は 256 byte、storage buffer の binding は
  約 4 GB、color の attachment は 8、compute の workgroup は 1024。
- 最初の読み戻しは 74 ms かかった (pipeline の compile を含む 1 回目の値。繰り返しの費用は 5 で測る)。

手元に Windows と Linux の機械が無いので、残りの 3 環境は確かめられていない。
