# Plan Review: `261226-map-gaussian-filter-plan.md`

対象: [261226-map-gaussian-filter-plan.md](../plans/261226-map-gaussian-filter-plan.md)
日付: 2026-12-26

全体の方針（表示系は 8 bit のまま維持し、任意の `ChunkedArray3D<float>` から量子化し直す構成、`DensityMap` の永続 property 化、Phase 0 での実測先行）は妥当。以下は現行コードと照合して、そのまま進めると不具合・体感フリーズ・テスト破綻に直結する点のみをまとめたもの。

---

## 1. 0 埋め・部分 map での `s²` 計算と、forward FFT cache のパディング幅 (§2.2)

- **`CrystalInfo::invressq` の引数スケール**:
  `invressq` は現 `develop` の `src/modules/symm/CrystalInfo.hpp` には未移植だが、`dev201608` の `invressq(int h, int k, int l)` は `(h, k, l)` を**単位胞全体の Miller 指数**（FFT 格子数 `== m_nColInt` 等）と仮定していた。
  今回の対象である **0 埋めした map** (`N_fft > m_nCols`) や **単位胞の一部だけの map** (`m_nCols != m_nColInt`) では、FFT の周波数 index `(ih, ik, il)` をそのまま整数で渡すと `s²`（実空間の `σ` と `filter_dmin` のカットオフ分解能）がパディング率・部分格子率の分だけずれ、§7 の `σ²` 加算テストも通らない。
  単位胞に対する実数指数 `(ih * m_nColInt / double(N_fft_x), ik * m_nRowInt / double(N_fft_y), il * m_nSecInt / double(N_fft_z))` を逆格子計量テンソルに掛ける形にする必要がある（これなら非直交胞の部分 map でも 0 埋め EM map でも単一の式で一致する）。なお、逆 FFT 後の統計・量子化もパディングを除いた元の `(m_nCols, m_nRows, m_nSecs)` 領域だけで取る必要がある。
- **0 埋め幅と forward FFT cache の矛盾**:
  §2.2 で「r2c FFT を 1 回行い cache する」としつつ「blur は `5σ` 埋め、sharpen は最小幅」としているが、パディング幅を現在の `B` に依存させると、スライダーを負→正や大 `B` 側へ動かすたびに forward FFT のやり直しが必要になる。
  `B = 200 Å²` でも `σ ≈ 1.6 Å`（`5σ ≈ 8 Å`、十数ボクセル程度）なので、**cache 生成時はスライダー上限（例: `B = 200`）相当の固定幅で 0 埋め**しておき、コンソール等からそれを超える `B` が指定されたときだけ再パディング＋再 FFT する方針にすると cache がそのまま効く。

---

## 2. スライダーを離した瞬間 (`commit`) に逆 FFT が 2 回走る問題 (§3, §5 Phase 2)

- `tritium/react-gui/src/renderer/worker/server/services/map/props.ts:67-84` の `setMapRendererProp`（および `services/props/write.ts:188-227` の `setGenericProp`）の realtime commit は、Undo を 1 ステップとして記録させるために、マウスを離したときに
  1. Undo txn 外で `resetProp` または `setProp(originalValue)` に一度戻す
  2. 直後に Undo txn 内で `setProp(value)` を書き直す
  という 2 回書き込みを行う。
- 既存の renderer プロパティは描画キャッシュの dirty フラグを立てるだけなので無コストだが、`DensityMap` の property setter で同期的に逆 FFT＋量子化を走らせると、**ドラッグ最終フレームで既に `value` の map ができているのに、マウスを離した瞬間に `originalValue` への逆 FFT と `value` への逆 FFT が 2 回連続で走り**、400³ クラスでは離した瞬間に 2 秒以上固まる。
- C++ 側または専用 service 側で、commit の巻き戻し・再設定時に既に `m_map` が最終 `(bfactor, dmin)` と一致していれば逆 FFT を再実行せず `PropEditInfo` だけ積む（あるいは巻き戻し時は計算を抑止する）経路を最初から設計に入れておく必要がある。

---

## 3. `.qsc` の読み込み順（property → reader）と「float なし map での拒否」の衝突 (§2.1, §2.5, §7)

- `src/qsys/Object.cpp:745-804` / `src/qsys/SceneXMLReader.cpp:140-152` では、**`<object>` の property 復元 (`readFrom2`) が先に走り、reader (`CCP4MapReader` / `MTZ2MapReader` / `QdfDenMapReader`) によるデータ読込は後から**走る。
- そのため、`filter_bfactor` の setter を単純に「float 標本が無ければ例外で断る（§7）」にすると、`.qsc` 読込時点ではまだ map が空（float 未ロード）なので property 復元が失敗する。また、§2.5 には QDF 読込後のフィルタ適用だけ書かれているが、**外部ファイル参照の `.qsc`**（MRC や MTZ を参照したまま `filter_bfactor != 0` で保存したシーン）でも reader 完了後に `filter_bfactor != 0` を適用する処理が要る。
- 「未ロード（空 map）の間は setter は値だけ受け取って保持し、データロード完了時に適用する。ロード済みかつ float を持たない map への変更だけを断る」という状態遷移にする必要がある（あわせて、外部参照 `.qsc` で `filter_bfactor != 0` の map は reader 実行時に float を残すようにしておくと安全）。

---

## 4. Level ヒストグラム (`useLevelHistogram`) がフィルタ変更に追従しない (§3, §5 Phase 2)

- §3 で「Level の histogram もフィルタ後の分布になる (`getMapHistogram` を取り直す)」としているが、現行の `tritium/react-gui/src/renderer/features/density/useLevelHistogram.ts:70-143` と `h3-kit/gradient/useRebinnedHistogram.ts:84-122` は「同じ map の統計とヒストグラムは不変」という前提になっている。
  - `getMapHistogramInfo`（`min/max/sigma/quantStep`）は `rendId` 選択時の初回 1 回しか呼ばれない。
  - `useRebinnedHistogram` は `SEM_OBJECT` イベントを購読しておらず、`domain`（横軸表示範囲）も初回以降更新されない。
- blur / sharpen で密度の `rmsd` や `min`〜`max` は数倍〜十数倍変わるため、C++ 側のヒストグラム cache を捨てるだけでは UI 側は再取得されず、仮に再取得しても横軸 `domain` がフィルタ前の範囲に取り残される。
- Phase 2 の作業に「B-factor ドラッグ中はヒストグラム再取得を止め、フィルタ確定・リセット時に `getMapHistogramInfo` / `getMapHistogram` の再取得と `domain`（`uiAbsLevelRange`）の更新を行う」ことを含めておく必要がある。

---

## 5. 細部の契約の食い違い 2 点 (§2.2, §7)

- **§7「`keep_float` で読んだ 8 bit が今の読み込みと一致し、`filter_bfactor = 0` でその標本に戻る」**:
  現行の `src/modules/xtal/CCP4MapReader.cpp:775-793` は既定 (`use_header_stats=true`) で **ヘッダの `DMIN/DMAX`** から `base/step` を決めて 1-pass 量子化する一方、`filter_bfactor = 0` で float 配列から 8 bit を作り直すとき（および QDF から float を読み直すとき）は**実データの `min/max`** で量子化することになる。ヘッダ値と実測値がわずかに違う MRC ファイルではここで ±1 bin ずれて 2 つの条件が両立しないため、`keep_float` 時は最初から float 配列の実測 `min/max` で 8 bit を作る（＝今の読み込みとは ±1 bin 差を許容する）のか、ヘッダ `base/step` も保持するのかを Phase 1 前に決めておくとテストで迷わない。
- **`map_type` 変更時の cache 破棄**:
  `src/modules/xtal/DensityMap.hpp:276` の `isPeriodic()` は `map_type` プロパティ（`xtal` ↔ `em`）で後から切り替わるため、`map_type` が変わったときは `MapFilter` の forward FFT cache（周期／0 埋めの前提が変わる）を破棄し、`filter_bfactor != 0` なら再計算する必要がある。
