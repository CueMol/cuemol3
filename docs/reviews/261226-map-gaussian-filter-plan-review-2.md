# Plan Review: `261226-map-gaussian-filter-plan.md` (updated)

対象: [261226-map-gaussian-filter-plan.md](../plans/261226-map-gaussian-filter-plan.md)
前回レビュー: [261226-map-gaussian-filter-plan-review.md](261226-map-gaussian-filter-plan-review.md)
日付: 2026-12-26

前回レビューの 5 点（実数逆格子指数による `s²` 計算と固定幅 0 埋め cache、スライダー commit 時の二重逆 FFT 回避、`.qsc` の property → reader 読込順と外部参照 map の float 保持、`useLevelHistogram` の取り直しと `domain` 更新、`keep_float` の実測 min/max 量子化と `map_type` 変更時の cache 破棄）、および PartitionAlloc の単一確保 ~2 GiB 上限事前検査（§2.3）はいずれも適切に反映されている。

新しく追加された箇所（§2.1, §2.3, §2.6, §3）と現行コードを照合して、実装時に手戻り・不整合になりうる点は以下の 2 点のみ。

---

## 1. Inspector (`schema/densitymap.ts`) の書き込み経路と float 有無の `.qif` 公開 (§2.1, §2.6, §3)

- **`setGenericProp` との関係**:
  §2.6 で「GUI の書き込み (pane と inspector の行) は filter 専用の service を通し、汎用の `setGenericProp` の commit の手順は変えない」、§3 で「`features/inspector/schema/densitymap.ts` にも 2 つの property を出す」としているが、`tritium/react-gui/src/renderer/features/inspector/PropertiesTab.tsx:126-143` / `SchemaSection.tsx:152-261` の通常の schema 行はすべて `onSet` → `setGenericProp` に直結しており、行単位で別 service を呼ぶ口が無い。
  低コストな選択肢は次のどちらか:
  1. Inspector の行は `realtime` ドラッグにしない（`numInput` または `realtime: false`。`originalValue` 付きの 2 回書き込みが起きないため、`setGenericProp` のままで二重逆 FFT にならない）。
  2. `tritium/react-gui/src/renderer/worker/server/services/props/write.ts:45-49` の既存 `resetLabelFormats` と同じ duck-typing（`typeof target.beginFilterUpdate === 'function'`）で `setGenericProp` の `originalValue !== undefined` 経路を囲む（数行で済み、Inspector の realtime 行も Generic タブも専用行なしでカバーできる）。
- **float 有無（および自動 Nyquist 値）の公開**:
  `schema/densitymap.ts`（`PropCtx`）は `getGenericProps` が返す `.qif` プロパティしか参照できない。float を持たない map で Inspector の行も `disabledWhen` で無効化できるよう、`DensityMap.qif` に `has_float_map`（readonly boolean。必要なら placeholder 用の自動 Nyquist 分解能も readonly real）を足しておくと、pane と Inspector の両方から追加 API なしで参照できる。

---

## 2. `endFilterUpdate()` の呼び出し位置と例外時のフラグ復帰 (§2.3, §2.6)

- drag を経ない直接入力（例: 数値欄から巨大な `B` を確定し、§2.3 の 2 GiB 上限チェックで `MapFilter` が例外を投げるケース）では、`endFilterUpdate()` で初めて計算と検証が走る。
- 次の 2 点を守る形にする必要がある:
  1. **Undo トランザクションの中で `endFilterUpdate()` を呼ぶ**: `commitUndoTxn` の後で呼ぶと、上限超過等で例外が出ても不正な値の Undo ステップが確定してしまう。`tritium/react-gui/src/renderer/worker/server/services/withUndoTxn.ts:60-81` のコールバック末尾（`commitUndoTxn` の前）で呼べば、例外時に `rollbackUndoTxn()`（`src/qsys/UndoManager.cpp:271-298`）が走って元の値と default フラグへ自動で巻き戻る（通常の drag 後は適用済み値と一致するため何もしない）。
  2. **C++ 側のフラグ復帰**: `endFilterUpdate()` が例外で抜けるときも「更新中フラグ」が立ったまま残らないよう、先にフラグを落としてから throw する（残ると以後その map の setter が計算しなくなる）。
