# AI agent と MCP でできることを揃える

## 背景

MCP server と AI agent は、どちらも core の op catalog を tool として出している。違うのは
呼び手が app の外 (MCP client) か中 (agent panel) かだけのはずだが、今は agent の方ができる
ことが少ない:

| 差 | MCP | agent | 原因 |
|---|---|---|---|
| `expose: { tool: false, mcp: true }` の `save_scene` / `clear_undo` | ○ | × | undo stack を触るので、turn 全体を包む 1 undo txn の中では走らせられない |
| scene (タブ) の `list_scenes` / `create_scene` / `switch_scene` / `close_scene` | ○ | × | MCP plugin が renderer 側で答えている (`plugins/mcp/renderer/sceneTools.ts`)。agent の loop は worker にあり、renderer に頼む道が無い |
| `.qsc` を開く (`load_file` に scene file) | ○ | × (File > Open を案内) | 同上。`OpContext.openScene` を MCP と console だけが渡している |
| ファイルの書き出し先 | 指定どおり (`fileAccess: 'any'`) | ファイル名だけ、desktop に書く (`'desktop'`) | モデルが決めた path はユーザーが選んだ path ではない、という判断 |

ほかの MCP だけの op は agent の toolset に入れた (toolset の一覧は
`docs/architecture/ai-agent-plugin.md` §5、大きさの規則は `op-catalog.md` §3)。

残りの制限も外せる: 「1 回の依頼を Cmd+Z 1 回で戻す」は、turn 全体を 1 txn にしなくても、txn を
必要なところで区切れば保てる。

## 方針

- **agent に出す op と MCP に出す op を同じにする**。`expose.mcp` を廃止し、MCP も agent も
  `expose.tool !== false` で決める。
- **undo は「区切られた turn txn」にする** (1)。
- **window 側で答える操作 (scene タブ、`.qsc` を開く) を agent からも使えるようにする** (3)。
- core (常に見える tool) の選び方を見直す (2.1)。

## 1. undo: 区切られた turn txn

今: `runInTxn(scene, 'AI: ...')` が turn 全体を包む。

変更後は、turn が txn を**区切りで閉じ、次の op の前にまた開く**:

- txn の外で走る op (`outsideTxn`: `save_scene`、`clear_undo`、`.qsc` を開く) と scene タブの op
  (3) 以外の op を呼ぶ直前に、txn が開いていなければ、その時の対象 scene で開く
  (`AI: <依頼の先頭>`)。op が `mutates` かどうかでは分けない: `mutates: false` でも条件次第で
  `markMutated()` する op がある (`load_camera`、`save_camera_file`)。turn の最初の op から txn の
  中に入るので、`replay` op が action log から抜けることも無い (`opRuntime.ts` は txn が開いて
  いるときだけ記録する)。
- 次のとき、開いている txn を閉じる。閉じ方は今と同じ: 変更があれば commit、無ければ rollback
  (空 txn の commit は redo stack を消すため)。
  - `outsideTxn` の op の直前。その op は MCP と同じく txn の外で走らせる。
  - scene タブの op (`create_scene` / `switch_scene` / `close_scene`) の**直前**。特に
    `close_scene` は、閉じた後では commit する scene が無い。
  - turn の終わり (cancel / エラーでも、変更があれば commit。今の規則のまま)。

結果として、Cmd+Z 1 回で戻る範囲は「依頼 1 回のうち、保存や scene の切り替えで区切られた
ひとまとまり」になる。保存・scene を開く・`clear_undo` はもともと undo stack を空にするので、
そこで区切っても、戻せたはずの範囲は減らない。

**排他**: 今は「txn が開いていること」が他の turn / MCP call / console 入力を断る印
(`txnBusy`) を兼ねている。txn を区切ると、区切りの間に MCP call が割り込める。そこで turn の
間は txn とは別の lock (`turnBusy`、catalog の `opRuntime.ts`) を持ち、`txnBusy()` はそれも見る。
`runExclusive` (outsideTxn の op) は、自分の turn が持つ lock なら通す。

turn 中の Undo / Redo の停止 (`useSuppressUndoRedo`) と、turn の途中で手で行った編集が txn に
吸収される既知の制約は、今のまま。

## 2. `save_scene` / `clear_undo` を agent へ

1 の後、`save_scene` は toolset `files`、`clear_undo` は toolset `scene` に入れる。`expose.mcp` を
型から消し、「MCP に出す op の集合 == agent に出す op の集合」を catalog の test で pin する。

### 2.1 core の選び方

core の本数は `tools/index.test.ts` の `MAX_TOOLS` (21) で pin している。21 は OpenAI の
「turn の始めに見える function は 20 本未満」という目安を 1 本超えた値。toolset は 1 つ 10 本前後に
保つ規則で分けた (`op-catalog.md` §3)。

provider の今の指針:
- OpenAI: turn の始めに見える function は 20 本未満が目安 (強い制約ではない)。あまり使わない
  tool は tool search で後から読み込ませる。tool search は namespace 単位で探すのが推奨
  (`gpt-5.4` 以降)。
- Anthropic: 見えている tool が 30-50 本を超えると選び間違いが増える。tool search
  (`defer_loading`) を使うなら、よく使う 3-5 本だけを常に見せる。
- Gemini: tool search は無い。

効くのは core の本数より「ある時点で見えている tool の合計」。core の規則:

- **core は 20 本前後**。本数ではなく「よくある依頼の最初の step で要るか」で選ぶ。
  `MAX_TOOLS` は目安として残し、中身を見直す:
  - 入れる候補: `load_file` (「~/x.pdb を開いて」はよくある)、`measure_geometry`、
    `export_image` (画像の保存)。
  - 出す候補: `list_renderer_types` (renderer の種類を `create_renderer` の説明に書けば要らない)、
    `rename_node`、`set_renderer_type`。
  - 決め方: agent panel で典型的な依頼 (表示を変える、色を塗る、測る、開く・保存する、アニメ
    ーション) を流し、`enable_toolsets` を最初に呼んだ回数が多い toolset の tool を core に、
    一度も呼ばれない core を toolset に移す。

使っていない toolset を会話の途中で外すことはしない。外すには、履歴から有効化を復元する今の
仕組み (`toolsetsEnabledIn`) に、何をいつ外したかを決定的に計算する処理を足す必要があり、
その割に、1 つの会話で多くの toolset を有効にすることは少ない。見える数が実際に問題になったら、
下の tool search で対処する。

**provider の tool search を使う (後の段階)**: Anthropic と OpenAI では `enable_toolsets` の
代わりに provider の tool search を使える (OpenAI では toolset を namespace にする、Anthropic では
core 以外を `defer_loading` にする)。model はそういう探し方を学習しているので、選び方は良くなる
見込みがある。Gemini には無いので、`enable_toolsets` は fallback として残す。provider ごとの
コードが増えるので、選び間違いが実際に問題になったら着手する。

## 3. window 側の操作を agent から使えるようにする

scene タブの 4 tool を catalog の op にし、op の中から window に頼む口を `OpContext` に足す:

```ts
interface OpContext {
  // ...
  /** Ask the window: scene tabs and opening a scene file. Absent when nobody answers. */
  window?: WindowHost
}
interface WindowHost {
  listScenes(): Promise<NumberedScene[]>
  createScene(name: string | null): Promise<{ sceneId: number; viewId: number }>
  switchScene(sceneId: number): Promise<{ sceneId: number; viewId: number }>
  /** `null` closes the active scene, as MCP's close_scene does now. */
  closeScene(sceneId: number | null, discard: boolean): Promise<...>
  openSceneFile(path: string): Promise<{ sceneId: number; viewId: number }>
}
```

- **window に頼む口は core に 1 つだけ置く**。worker -> renderer の要求 (reqId ごとの promise で
  待つ) と、renderer で答える側を、plugin ではなく core (`plugin-host` と worker の
  `catalog`) に置く。MCP と agent は個別に on/off できるので、どちらかの plugin に置くと他方
  だけのときに動かず、両方に置くと二重に答える。
- 答える側は今の `plugin-host` の `listScenes` / `createScene` / `switchScene` / `closeScene` と
  `openSceneFile` を使う。`createScene` と `openSceneFile` は今 `viewId` を返さないので、返す
  ようにする。
- scene の指定は今の MCP と同じく `list_scenes` が返す sceneId (`close_scene` の `null` は
  active な scene)。
- **scene が無くても走る op**: scene タブの op には `needsScene: false` を付け、worker 側
  (`mcp.service.ts` の `!scene` の検査、`runInTxn`、agent の txn) はこれを見て scene を要求せず
  txn も開かない。タブが 0 のときの `list_scenes` が勝手に空のタブを作らないため (今の MCP は
  `sceneTools` を `ensureActiveScene()` の前に処理してこれを守っている)。
  - MCP の renderer (`McpRoot.tsx`) は catalog を見られないので、console の
    `runSubmission.ts` と同じ形にする: active な scene が無ければまず `sceneId: 0` で worker を
    呼び、`not-found` が返ったら `ensureActiveScene()` してから送り直す。agent は worker の中で
    判定できる。
- MCP の `sceneTools.ts` は消し、この op にそろえる。
- **console**: console には同名の builtin (`builtins.ts` の `list_scenes` ほか) があるので、新しい
  scene タブの op は `expose.console: false` にする。builtin を op にまとめるのは別の作業。
- **`.qsc` を開く**: `load_file` の `oc.openScene(path)` (op の後で呼び手が開く) は今のまま残す。
  agent も MCP と同じく、op の後で `window.openSceneFile` を呼ぶ。
- `switch_scene` / `create_scene` / `.qsc` を開いた後は、返った `sceneId` / `viewId` を turn の
  対象にする。
- `close_scene` は今の MCP と同じく、未保存の scene は `discard` を明示したときだけ閉じる。
  agent が turn の対象の scene を閉じたら、その turn はそれ以上 scene の op を断る
  (`switch_scene` / `create_scene` で別の scene を対象にすれば続けられる)。

## 4. ファイルの書き出し先

agent はファイル名だけを受け付け desktop に書き、ディレクトリ付きの path はエラーで断る
(`catalog/outputFile.ts`)。これを、**ユーザーが依頼文に書いた path なら、そこに書く**ようにする。
モデルが自分で選んだ path を断る、という今の目的は保ったまま、「~/work/fig1.png に保存して」が
効くようになる。

- turn の始めに、そのユーザー発言から path らしい文字列を抜き出し、console と同じ正規化
  (`callerPath`: `~` の展開、絶対 path 化) をかけた集合を作る。
- 書き出すときは、モデルが渡した path を同じく正規化し、集合と比べる。集合には、発言にあった
  path そのものと、拡張子の無いものにはその op の拡張子を補ったものを入れる。モデルが拡張子を
  補った場合 (発言は `~/work/fig1`、モデルは `~/work/fig1.png`) も、モデルが拡張子を付けずに
  渡して op が補う場合も、これで通る。
- 集合に無いディレクトリ付きの path は、今と同じくエラーで断る。ファイル名だけなら今と同じく
  desktop に書く。
- 実装は `OpContext.fileAccess` に第 3 の値 (`'requested'` と許す path の集合) を足し、
  `outputFile.ts` で判定する。

(Settings のスイッチや、MCP と同じ `'any'` にそろえる案は採らなかった。)

## 5. 実装の範囲と段階

- `renderer/worker/server/catalog/opRuntime.ts`: `turnBusy` lock、区切り txn の helper。
- `plugins/agent/worker/turnLoop.ts` / `tools/index.ts`: 区切り txn、`OpContext.window`、
  scene 切り替え後の対象の更新、依頼文の path。
- `renderer/worker/server/catalog/op.ts` / `index.ts` / `outputFile.ts`: `expose.mcp` 廃止、
  `needsScene`、`'requested'`。
- `save_scene` (`moreOps`) と `clear_undo` (`editOps`) の `expose`。
- window に頼む口 (core の worker と `plugin-host`)、scene タブの op。`plugins/mcp/renderer/
  sceneTools.ts` を削除。
- `docs/architecture/ai-agent-plugin.md` (§3.1 undo、§3.3 / §5 tool 一覧)、`op-catalog.md`
  (§3 / §4.1)、`local-api-server.md`。

段階は 3 つ (それぞれ 1 PR、順に merge):
1. 1 の区切り txn と `turnBusy`。2 の `save_scene` / `clear_undo` を agent へ。`expose.mcp` の廃止と、
   MCP と agent の op の集合が等しいことの test。
2. 3 の window に頼む口と scene タブの op、agent からの `.qsc`。4 のファイルの書き出し先。
3. 2.1 の core の見直し (典型的な依頼を流して決める)。provider の tool search は、その後
   必要になったら。

## 6. テスト (最小)

- catalog: MCP に出る op の集合 == agent に出る op の集合 (core + 全 toolset)。
- turn: 変更 op -> `save_scene` -> 変更 op で、txn が 2 つ commit され、`save_scene` は txn の外で
  走る。変更の無い区切りは rollback される。
- 排他: turn の区切りの間に来た MCP call は busy で断られる。
- window の口: worker の要求に renderer が答え、`switch_scene` の後の op が新しい scene に効く。
  MCP でタブが 0 のときの `list_scenes` はタブを作らない。
- 書き出し先: 依頼文にある path (`~` 付き、拡張子なしでモデルが拡張子を補ったものを含む) には
  そこに書き、無いディレクトリ付きの path は断る。

## 決めたこと

- ファイルの書き出し先: 依頼文に書かれた path なら、そこに書く (4)。
- core: 本数の固定 (21) をやめ、2.1 の規則で選ぶ。toolset をやめて全部 (約 130 本) を最初から
  渡すことはしない (provider の指針の 30-50 本を大きく超え、毎リクエストの入力も増える)。
- 使っていない toolset を会話の途中で外すことはしない (2.1)。

## 決めること

- core の入れ替え候補 (2.1 の 1)。典型的な依頼を流して確かめてから決める。
