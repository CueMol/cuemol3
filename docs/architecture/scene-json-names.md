# 名前の文字と、scene の JSON / XML への書き出し

scene、object、renderer、renderer group、camera、style set などの名前に使える文字と、その名前が C++ から
JSON と XML に出るときの扱い。

## 経緯

MCP の client が scene の名前に引用符を入れたところ、Scene pane の tree と Sequence pane が空になり、
molview には分子が残った。`Scene::getSceneDataJSON()` が名前をそのまま `"..."` の間に連結していて、JSON
として読めなくなったため。この JSON は worker の 15 箇所ほど (scene tree、sequence、coloring、density map、
measure、op の `objectNodes` など) が読むので、名前 1 つで scene 全体が空に見えた。`"` のほか、制御文字と、
JSON のエスケープでない `\` (`\alpha`、`C:\dir`) でも同じことが起きていた。

## 契約

### JSON: 文字列は `LString::escapeQuots()` を通す

C++ が JSON の文字列に入れる、固定の識別子でない文字列 (名前、選択式、原子の表示) は `escapeQuots()` を通す。
`escapeQuots()` は `\` `"` を `\` 付きに、`\n` `\r` `\t` をその表記に、残りの 0x00-0x1F を `\u00XX` にする。
判定は `unsigned char` で行う (`char` は符号付きで、UTF-8 の 2 バイト目以降を制御文字と取り違えないため)。

通している所:

- `Scene::getSceneDataJSON()` の scene 名と object 名、`getRendDataJSON()` の renderer / group 名
- `GUIView::formatHitResult()` の `rend_name` / `obj_name`、各 renderer の `interpHit()`
  (`MolRenderer` の `message`、`MainChainRenderer` の `sel`、`SymmRenderer` の `symm_name`)。hover、click、
  矩形の選択が読む。`H2"` のような原子名はファイルから入る
- `AtomIntrRenderer::formatAidatJSON()`、`MorphMol::getFrameInfoJSON()`、`MultiGradient::getNodesJSON()`
- event の JSON (`Event::getJSON()` の系統) は元から通している

JSON 以外で `escapeQuots()` を使うのは `pybr.cpp` (Python の文字列) と `PovDisplayContext.cpp` (POV-Ray の
文字列) で、どちらもファイルの path。

名前に `\` を含む場合、以前は JSON のエスケープとして読まれていた (`a\b` が backspace)。今はそのまま出る。

### XML: 書けない制御文字は落とす

`.qsc` と clipboard の XML の属性 (`LDOM2Stream.cpp` の `escapeIntEntity`) は、`\t` `\n` `\r` を文字参照で書き、
残りの 0x00-0x1F は書かずに落として log に warning を出す。XML 1.0 はこれらを文字参照でも持てず、そのまま
書くと、保存は成功するのに読み戻せないファイルになる。保存を失敗させると scene 全体が保存できなくなるので、
出口では落とす。

### 名前: 制御文字を含むものは断る

`invalidNameReason` (`worker/shared/nodeName.ts`) が 0x00-0x1F と 0x7F を含む名前を断る。`"` と `\` と
非 ASCII は通す。`trim()` より前の、渡された文字列そのものを見る (`trim()` は前後の改行やタブを落とすので、
後ろで見ると経路によって「エラー」と「黙って落とす」に分かれる)。呼ぶ所:

| 所 | 通る経路 |
|---|---|
| `invokeOp` (`catalog/opRuntime.ts`) | op の `newName` の引数。MCP、agent、native / PyMOL / ChimeraX console |
| `renameNode` (`services/sceneTree/sceneOps.ts`) | GUI の rename |
| `setGenericProp` / `setGenericProps` (`services/props/write.ts`) の `name` | inspector、`set_node_prop`、`set_prop` |
| `createNewSceneAndView` | New Tab の dialog、`create_scene` (console は builtin でも見る) |

- op の引数は、`catalog/params.ts` の `newName()` で作る (semantic `newName`)。名前を**付ける**引数に使う:
  scene / object / renderer / group / camera / style set / 色と選択の定義 / animation の要素の作成と rename。
  既にある名前を指すだけの引数は `string()` のまま。
- 検証を `invokeOp` に置くのは、全ての呼び出し元が合流するのがそこだけだから。MCP と agent の
  `readJsonArg` は `string` を semantic を見ずに返し、PyMOL / ChimeraX console は自分で組んだ引数で
  `invokeOp` を呼ぶ。
- `write.ts` では undo の transaction を開く前に断る (開いた後に失敗すると、空の transaction が commit されて
  redo の履歴が消える)。`createNewSceneAndView` では `createScene()` の前に断る (後ろだと tab の無い scene が
  残る)。
- 見ていない経路: `paste_node` の XML、`.pse` の読み込み、名前以外の文字列の property。上の 2 つの出口が
  あるので、通っても pane は壊れず、保存したファイルも読める。

### console での書き方

`"` や `'` を含む名前を console で指す方法は dialect ごと:

- native: 引用符で囲む。両方の引用符を含む名前は、引用符の中のエスケープで書く
  ([op-catalog.md](op-catalog.md) の native dialect の節)。
- PyMOL: PyMOL が付ける綴り (`lig "A"` は `lig_A`) で指す
  ([console-pymol-dialect.md](console-pymol-dialect.md) の「PyMOL で書けない名前」)。
- ChimeraX: model は番号 (`#1`) で指すので、名前の文字は関係しない。

### 読めなかったとき

- `getSceneTree` は、scene の JSON が読めなければ worker の log に warning (scene の uid と parse の
  エラー) を出し、tree は空で返す。直前の tree は保たない (別の scene の行や消えた uid の行が残るため)。
- `EventSlots._parsePayload` は、event の payload が読めなければ warning を出して `{}` を返す。event は
  「何かが変わった」ことを伝えるので、observer は空の payload で refetch を続ける。

## テスト

- `tritium/core/src/tests/qsys/NameEscape.test.ts`: 名前が JSON を往復すること、制御文字を含む名前の object
  が XML から読み戻せること。
- `tritium/react-gui/src/renderer/worker/server/catalog/newName.test.ts`: 名前の検証と、`invokeOp` が op の
  前に断ること。
