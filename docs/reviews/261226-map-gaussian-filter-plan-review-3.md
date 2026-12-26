# Plan Review: `261226-map-gaussian-filter-plan.md` (updated 2)

対象: [261226-map-gaussian-filter-plan.md](../plans/261226-map-gaussian-filter-plan.md)
前回レビュー: [261226-map-gaussian-filter-plan-review-2.md](261226-map-gaussian-filter-plan-review-2.md)
日付: 2026-12-26

前回レビューの 2 点（`tritium/react-gui/src/renderer/worker/server/services/props/write.ts` での `beginFilterUpdate` / `endFilterUpdate` の囲みと txn 内での順序、`has_float_map` / `filter_dmin_auto` の `.qif` 公開）はすべて適切に反映されている。

あらためて C++ / Tritium 全体の関連コード（`dev201608` の移植元を含む）と照合し、未指摘で実装時に実際の不具合・フリーズ・`NaN` 化に直結する点は以下の 4 点。

---

## 1. `DensityMapPane` (`DragRow`) で preview の間引きが効かず逆 FFT が滞留する問題と、`0` に戻して離したときの preview 残留 (§2.6, §3, §5 Phase 2)

§5 Phase 2 で「pane の `DragRow` の preview / commit / abort の約束と合うかを着手時に確かめる」とされている箇所について、現行コードに 2 つ具体的な不整合がある。

1. **`DragRow.onWrite` が Promise を返していない**:
   `tritium/react-gui/src/renderer/hooks/react/useRealtimeDragProp.ts:103-116` の `sendPreview` は `Promise.resolve(onPreview(v)).finally(...)` で worker 実行中のフレームを 1 件に間引く仕組みだが（Inspector の `state/inspector/InspectorProvider.tsx:413-438` は `writeNode` の Promise を返すため効く）、pane 側の `features/density/densityMap/DragRow.tsx:58-75` は `onWrite: (...) => void` となっており、`features/density/DensityMapPane.tsx:182-194` も Promise を捨てる `utils/fireService.ts:42-50` で呼んでいる。
   このまま重い `filter_bfactor` を繋ぐと `inFlightRef` が即座に `false` に戻り、ドラッグ中の全 `mousemove` 分の逆 FFT が worker キューに直列に積まれて、マウスを離した後も数秒〜数十秒固まる。`DragRow.onWrite` が `cm.invokeService('setGenericProp', ...)` の Promise を返すようにする必要がある。
2. **ドラッグ開始値（例: `0`）に戻して離したときに中間 preview が残る**:
   Promise による間引きが効いている状態（Inspector の `features/inspector/rows/NumRow.tsx:56-69` も同様）で、例えば `0 → 50 → 0` と動かして `50` の逆 FFT 実行中に `0` でマウスを離すと、`0` の preview は `pendingRef` に入ったまま `onRelease` で破棄され、さらに `DragRow.tsx:75-76` / `NumRow.tsx:57-58` の `if (v === original) return` によって commit も送られないため、**C++ 側が `B = 50`（かつ `isdefault = false`）のまま取り残される**。realtime ドラッグ中に一度でも preview を送った後に `v === original` で離した場合は、早期 return ではなく `onAbort(original, wasDefault)`（txn なしの巻き戻し）を送る必要がある。

---

## 2. Reader 内の設定順序と、`.qsc` 遅延フィルタの適用タイミング (§2.1, §2.5, §5 Phase 1)

- `src/modules/xtal/QdfDenMapReader.cpp:103-206` は `setXtalParams` → `setMapParams` → 標本格納の順だが、**`src/modules/xtal/CCP4MapReader.cpp:823-842` と `src/modules/xtal/MapFFT.cpp:508-524`（MTZ）は逆に「標本格納 (`endByteMap` / `setMapFloatArray`) → `setMapParams` → `setXtalParams`」の順**で呼ぶ。
- そのため、§2.1 / §2.5 の「data の読み込みが済んだ時点で適用する」を標本格納メソッド完了時に引っ掛けると、§7 の埋め込み QDF テストは通る一方で、外部 MRC / MTZ 参照の `.qsc` ではその時点でまだ `m_nColInt/RowInt/SecInt == 0` かつ単位胞未設定のため、`s²`（`h = ih * m_nColInt / Nfft_x`）と `filter_dmin_auto` が正しく計算できない。
- 全読込経路（通常 load / QDF chunk / 外部参照 `.qsc`）で `read()` 完了後に呼ばれる `Object::readerDetached()`（`src/qsys/ObjReader.cpp:43-52`）で未適用の初期フィルタを走らせる形にすると順序依存が起きない。

---

## 3. Sharpen (`B < 0`) での `float32` 指数オーバーフロー（全ボクセル `NaN` 化）と、MTZ 由来 map の `filter_dmin_auto` (§2.1, §2.2, §6)

- **`0.0f * (+Inf) = NaN` による全ボクセル `NaN` 化**:
  移植元の `dev201608`（`BSharpTool::applyBfacTmpAry`）は `float(exp(-B * s² / 4))` をそのまま複素係数に掛けているが、`float32` は指数引数が `88.7` を超えると `+Inf` になる（スライダー端の `B = -200` でも `d < 0.75 Å`、たとえば `1.0〜1.1 Å` 分解能の MTZ で `MapFFT` が `1/3` 格子 `~0.35 Å` → Nyquist `~0.7 Å` を作るケースや、op / コンソールからの大 `|B|` で到達する）。逆空間の 1 点でも `0.0f * (+Inf) = NaN` や `±Inf` が混ざると、c2r 逆 FFT で**実空間の全ボクセルが `NaN` に壊れる**。`s² > 1/dmin²` を先に `0` に落とした上で、重み乗算後の複素係数が `float32` の有限値を超えないよう指数上限ガードが必要。
- **MTZ 由来 map の `filter_dmin_auto` (§2.1, §6)**:
  §6 で `HKLList` を持たず `MapFFT` の出力 float map から再 FFT する方針にした結果、`src/modules/xtal/MapFFT.cpp:277-315` は反射の分解能上限 `m_mapr` に対して既定で `1/3` の格子（格子 Nyquist `= (2/3) m_mapr`）を作るため、`[m_mapr, (2/3) m_mapr]` の高分解能殻には元の反射ではなく `MapFFT` 逆変換時の `float32` 丸め誤差（`~1e-7`）が乗る。
  `filter_dmin_auto` を格子 Nyquist にすると、`2.0 Å` の通常の MTZ（格子 Nyquist `1.33 Å`）でも `B = -150〜-200` でその丸め誤差殻が `exp(|B| s² / 4) ≈ 10⁹〜10¹²` 倍されて信号の `10²〜10⁵` 倍のノイズに化ける。`MapFFT` が既に算出している `m_mapr` を `DensityMap` に渡しておき、MTZ 由来ではそれを `filter_dmin_auto`（無ければ格子 Nyquist）にするのが低コストで確実（なお QDF にこの分解能上限も 1 フィールド保存しておけば `.qsc` 読み直し後も維持できる）。

---

## 4. `useLevelHistogram` の `domain` 更新と `getMapRendererState` の非同期レース・無関係イベント (§3)

- 現行の `tritium/react-gui/src/renderer/features/density/useLevelHistogram.ts:73-90` は、`domain === null` になると同期的に `state?.uiAbsLevelRange`（`homeDomain`）を `domain` に入れる。ところが `state` は `features/density/useDensityMapPanel.ts:84-90` が `SEM_OBJECT`（30ms debounce）を受けて非同期に `getMapRendererState` を取り直した結果なので、`useLevelHistogram` が `SEM_OBJECT` を受けて先に `domain` をリセットすると、**まだ更新前の古い `state.uiAbsLevelRange` が即座に再設定されてしまい、フィルタ後の範囲に追従しない**。
- あわせて、`SEM_OBJECT` は同じシーン内の分子移動や別オブジェクトの変更でも発火するため、イベント発火だけで `domain` を戻すとユーザーのヒストグラム zoom / pan が無関係な操作でリセットされる。対象 map の統計（または新しい `state.uiAbsLevelRange` / フィルタ値）が実際に変わったことを見て（B の drag 中は保留し drag 終了時に反映）、`getMapHistogramInfo` 再取得と `domain` 更新を行う形にする必要がある。
