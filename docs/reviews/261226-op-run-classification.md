# op の `run` の分類 (第 3 期 E2)

> 2026-12-26 追記: (c) の 1・3・4 は案どおりに直した。2 (`set_frame`) はそのままにした。

[第 3 期の計画](../plans/261226-react-gui-refactoring-3-plan.md) の E2。`run` の本体が 16 行以上の op を
1 つずつ読み、(a) op 固有の処理、(b) GUI の service と重複、(c) GUI と結果が違う、に分けた。

## 結論

- **(b) は 0 個。** 30 個のどれも、仕事そのものは GUI と同じ service を呼んでいる。`run` に書いてあるのは、
  引数の検査 (console や model が渡す text の読み取り)、省略時の値、失敗の説明、結果の整形である。
  計画の Q2 (「service に置くべき処理が混ざっている」) は、読んでみると当たっていなかった。
  **service へ移すものは無い。**
- **(c) は 4 件。** 下の一覧。計画どおり、直さずに確認を待つ。
- `editOps.ts` (655 行、op 22 個) は section ごとに 4 file に分けた (`editOps.ts`・`rendererEditOps.ts`・
  `paintOps.ts`・`exportOps.ts`)。op の一覧の順序、名前、説明、tool の schema は、分ける前後で
  1 byte も変わらないことを確かめた。

## (a) op 固有の処理 (そのまま)

| op | `run` がしていること |
|---|---|
| `measure_geometry` | atom の指定を読み、同じ atom や一直線を断り、値を計算して返す。描くのは service の `appendMeasureLabel` |
| `add_paint` | 選択が空・0 個を断る。塗り分けでない colouring なら先に切り替える。塗るのは service |
| `set_renderer_coloring` | style 名と palette の色名を確かめて coloring の id にする。設定は service |
| `create_renderer` / `create_preset_renderer` / `list_renderer_types` | 作れる type / preset かを確かめ、名前を決める。作るのは `createRendererOnObject` |
| `capture_view` / `export_scene` / `save_object` / `render_image` | 出力先と大きさ、形式を決める。書くのは service |
| `calc_elepot` | 省略時の値を補い、job の終わりを待つ |
| `set_map_filter` / `set_view` / `set_secondary_structure` / `superpose` / `create_symmetry_copy` | 引数の組み合わせを断り、省略時の値を補う |
| `list_node_props` / `list_residues` / `count_selection` / `reset_prop` | 結果を tool 向けの形に整える、該当なしを説明する |
| `paste_node` / `add_morph_frame` / `set_anim_prop` | 挿入位置を番号から index にする |
| `load_mtz` / `load_ccp4` / `fetch_map` / `fetch_map_url` | reader の option の組み立て |
| `analyze_interactions` / `save_scene` | 引数の読み取りと結果の整形 |

## (c) GUI と結果が違う、または理由が伝わらない (確認待ち)

### 1. 25 個の op が、service の失敗の理由を捨てている (27 か所)

第 2 期で、service は失敗に必ず理由を付けるようになった。しかし op の側が、その理由を固定の文に
置き換えている。例: `create_renderer` は service が何を返しても「The renderer could not be created.」と言う。

- 対象: `export_image`・`capture_view`・`save_camera`・`set_projection`・`pan_view`・`rotate_view`・`set_view`・
  `reset_prop`・`create_group`・`create_surface_from_map`・`list_interactions`・`remove_interaction`・
  `export_scene`・`list_renderer_styles`・`apply_renderer_style`・`set_renderer_styles`・`save_object`・
  `list_node_props`・`get_prop`・`list_renderer_types`・`create_renderer`・`create_preset_renderer`・
  `set_renderer_type`・`list_morph_frames`・`add_morph_frame`。
- GUI は同じ失敗で service の理由を alert に出す。console と MCP では理由が見えない。
- 案: 固定の文の後ろに service の理由を付ける (`The renderer could not be created: <理由>`)。
  「id が無い」を言い換えている所 (`NO_OBJECT` など) は、model に次の手を教える文なのでそのままにする。
- 影響: console と MCP の失敗の文言が変わる。成功の経路は変わらない。

### 2. `set_frame`: 範囲外の frame を、op は断り、Trajectory の pane は丸める

- op (`moreOps.ts`): `frame must be from 0 to N-1.` で失敗する。object の `frame` に直接書く。
- GUI (`plugins/mdtools/worker/trajectory.ts` の `setTrajectoryFrame`): 0 から N-1 に丸めて書く。
- 実装が 2 つあるのは、op が core にあって plugin の service を呼べないため (morph にも使う)。
- 案: そのままにする。console の利用者には、黙って丸めるより断るほうが誤りに気付ける。

### 3. `reset_prop <node>.*`: 変更済みが `name` / `sel` だけのとき、op は失敗する

- op は変更済みの property を集めて service に渡す。service は `name` と `sel` を除く
  (`NON_RESETTABLE_KEYS`)。残りが 0 個だと service が失敗を返し、op は
  「could not be reset (does it have a default?)」と言う。
- GUI の Reset all は、同じ状態では押せない (何も起きない)。
- 案: op が集める段階で `NON_RESETTABLE_KEYS` を除き、0 個なら成功 (何もしない) にする。1 行の変更。

### 4. `set_coloring_prop`: 存在しない property 名で、理由の無い失敗になる

[全 op の結合テストで見つかったこと](261226-op-matrix-findings.md) の 1。service が例外を投げている。
- 案: service を `undoTxnResult` + `failFrom` にし、理由を付ける。

## 計画から変えた点

- **「op の一覧の schema を pin するテストを足す」は足していない。** 説明文まで含めて固定すると op を
  直すたびに更新が要り、名前だけなら全 op の結合テスト (op を足すと行が要る) が既に守る。
  今回の分割は、分ける前後の一覧 (名前・順序・説明・schema) を比べて確かめた。
