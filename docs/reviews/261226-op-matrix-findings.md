# 全 op の結合テストで見つかったこと

> 2026-12-26 追記: 不具合 1 は直した (service が理由つきの失敗を返す)。

[第 3 期の計画](../plans/261226-react-gui-refactoring-3-plan.md) の E1。`allOps()` の 150 個のうち 131 個を
実物の engine で 1 回ずつ実行した (`tritium/react-gui/src/renderer/worker/integration/ops.itest.ts`)。
131 個は全部 `ok` を返す。計画どおり、見つけた不具合は直さずにここへ書く。

## 不具合

### 1. `set_coloring_prop` に存在しない property 名を渡すと、理由の無いエラーになる

- 再現: `set_renderer_coloring 1CRN/lines, paint-type-solid` の後で
  `set_coloring_prop 1CRN/lines, no_such, 1`。
- 結果: op は `{ ok: false, error: "" }` を返す。console には空のエラーが出る。
- 原因: service `setColoringProp` (`services/coloring/applyColoring.ts`) が、C++ の `setProp` の例外を
  `withUndoTxn` からそのまま投げる。`Result` を返す契約に反していて、log に
  `service 'setColoringProp' threw instead of returning fail()` が出る。例外の message も空である。
- GUI からは起きない (GUI は存在する property だけを書く)。console と MCP からは起きる。
- 直す案: `undoTxnResult` に替え、例外を `failFrom` で理由つきの失敗にする。message が空のときは
  「colouring に property `<name>` は無い」と補う。

## op として実行できなかったもの (不具合ではない)

- **style を作る op が無い。** `remove_style` を試すには style が要るが、style を作るのは GUI の
  「renderer から style を作る」だけで、op が無い。テストでは style の入った file を書いて
  `load_style_file` で読ませている。console や MCP から style を作れないのが意図どおりかは未確認。
- **読み込んだ style set は read only で始まる。** 編集する op の前に `set_style_readonly <set>, false` が要る。
- **`measure_selections` は native の console から呼べない。** 引数の区切りが `;` で、native の console は
  `;` を command の区切りに使う。MCP からは呼べる。

## 除外した 19 個

| 理由 | op |
|---|---|
| `network` (server から取得する) | `fetch_pdb`、`fetch_url`、`fetch_entry`、`fetch_map`、`fetch_emdb`、`fetch_map_url` |
| `gl` (描いた画像を読む) | `capture_view`、`export_image` |
| `external` (別の program を動かす) | `render_image`、`calc_elepot` |
| `fixture` (入力の file が repository に無い) | `load_mtz`、`load_psf`、`load_amber`、`load_msms`、`load_trajectory`、`add_traj_block`、`list_traj_blocks`、`remove_traj_block`、`move_traj_block` |
