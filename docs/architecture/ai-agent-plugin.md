# AI Agent plugin (tritium) (日本語)

自然言語の指示から LLM が既存の worker service を呼んでシーンを組み立てる
チャット panel。`tritium/react-gui/src/plugins/agent/` の built-in plugin
([tritium plugin](tritium_plugin/_index.md))。**既定オフ**で、Settings > Plugins から
opt-in する。

UXP に無い新機能なので migration ADR ではなくここに置く。着手前の計画は
[`../plans/260912-ai-agent-plugin-plan.md`](../plans/260912-ai-agent-plugin-plan.md)。

---

## 1. 何を解決するか

tritium には 235 個の worker service (`fn(ctx, args) -> Result`) があり、シーン操作・
選択・レンダラ生成・解析・画像出力が全て構造化引数で呼べる。この資産の入口は今のところ
メニューとパネルしかなく、「1CRN を読み込んで cartoon で表示し、リガンド周辺 5 A を
stick で出す」のような複合操作は人が順に辿るしかない。

この plugin は同じ service 群を **LLM が呼ぶ**入口にする。ユーザーは日本語でも英語でも
やりたいことを書き、agent が順に service を呼んで、途中経過を streaming で返す。

---

## 2. 全体像

```
renderer                                       Web Worker                          main
+-- plugins/agent/renderer --------------+   invokePluginService   +-- plugins/agent/worker ----+
| AgentRoot (PluginRoots 配下, UI なし)    | ----------------------> | plugin.agent.runTurn       |
|  useAgentTurnRunner                    |   { quiet: true }       |  turnLoop: streamText()    |
|   - agentProgress.subscribe            | <---------------------- |   modelProvider -> OpenAI  |
|   - useSuppressUndoRedo(running)       |   [plugin-channel.      |     / Anthropic / Google   |
|   - parseModelSpec(model) -> provider  |    agent.progress, u]   |   -> tools/* = 既存 service |
|   - agentApiKeys[provider].get() -- IPC|                         |  1 turn = undo txn (区切り) |
|   - usePluginPrefs('agent')            |                         | plugin.agent.cancelTurn    |
| agentSessionStore (module singleton)   |                         | plugin.agent.listModels    |
| AgentModelPicker (pane 最上段)          |                         +----------------------------+
| AgentChatPane (SidePanel 配下)          |                                      |
|   ^/v = promptHistory (localStorage)   |          main: SECRET_GET/SET/STATUS
+----------------------------------------+ -------> (safeStorage; OPENAI_API_KEY /
                                                     ANTHROPIC_API_KEY /
                                                     GEMINI_API_KEY fallback)
```

- **LLM 呼び出しとツール実行は worker 内**。ツールは `fn(ctx, args)` の直接呼び出しで、
  IPC 往復が無い。turn 全体を 1 つの undo txn で包めるのも worker service 内だからこそ。
- **会話履歴は renderer が所有**し、毎 turn 引数で渡す。worker は turn 中の
  `AbortController` 以外に状態を持たない (`streamFetchToReader` と同じ形)。
- **API キーは main が保持**。renderer は送信時に読んで `runTurn` の引数に載せるだけで、
  React state にもディスクの設定ファイルにも残さない。provider ごとに 1 本ずつ持ち、
  モデルが名指しした側だけを読む。
- **LLM 層は Vercel AI SDK** (`ai` v7 + `@ai-sdk/openai` + `@ai-sdk/anthropic` + `@ai-sdk/google`)。
  worker bundle は IIFE なので全 provider と `zod` が静的に入る。`@ai-sdk/google` は `ai` と同じ
  `@ai-sdk/provider` / `provider-utils` を使う版 (4.0.70) に合わせてあり、SDK core は二重に入らない。

---

## 3. 設計判断

### 3.1 1 turn = 1 undo txn (保存などで区切る)、そして「変更したら必ず commit」

```
runExclusive(turn 全体)            -- 他の turn / console / MCP は txnBusy() で断られる
  tool を呼ぶたびに (runQueued):
    outsideTxn の tool なら  turn.txn.close()        -- 開いている txn を閉じてから txn の外で実行
    それ以外なら             turn.txn.open(scene)    -- 開いていなければ `AI: <指示の先頭 40 字>` で開く
                                                      (scene が前と違えば、前の txn を閉じてから開く)
  turn の終わりに turn.txn.close()
close(): その txn で変更があれば commit、無ければ rollback
```

Cmd+Z 一回で「AI に頼んだこと」が丸ごと戻るのが狙い。txn の外で走らなければならない op
(`outsideTxn`: `save_scene`、`clear_undo`) を呼んだときだけ、その前で txn を閉じ、次の tool で
新しい txn を開く (`TxnSegments`、`catalog/opRuntime.ts`)。保存も undo data の消去も undo stack を
空にするので、区切っても戻せたはずの step は減らない。区切りの間も turn は `runExclusive` を持つ
ので、MCP call や console の入力が割り込むことは無い。txn は tool ごとに開く (`mutates` で分け
ない): `mutates: false` でも条件次第で変更する op があり (`load_camera` など)、`replay` op の
action log への記録も txn が開いているときだけ行われるため。ツール内部の `undoTxnResult` /
`withUndoTxn` は C++ 側が入れ子を最外側に吸収するのでそのまま使える。

**mutating tool が 1 つでも成功していれば、cancel でも API エラーでも commit する。**
C++ の `rollbackTxn` は pending の編集を実際に revert するので、途中で止めた turn を
rollback すると**ユーザーが既に見た変更が巻き戻る**。read-only だけの turn は逆に
rollback する (空 txn の commit は redo スタックを消すため)。区切った txn もそれぞれこの規則で
閉じる。

**turn の対象の scene は途中で変わりうる**。`create_scene` / `switch_scene` と、`load_file` で `.qsc`
を開いたときは、返った sceneId / viewId を turn の対象にする (`TurnContext.retarget`)。これらの op は
`outsideTxn` なので前の scene の txn はその前に閉じ、次の tool が新しい scene で txn を開く。Undo は
scene ごとに 1 step ずつになる。

**実行中は Undo / Redo を止める** (`useSuppressUndoRedo`)。外側の txn が開いている間に
undo を走らせると、ユーザーが見ていない中途半端な状態に戻ってしまう。

既知の制約: **turn 実行中にユーザーが手で行った編集は同じ txn に吸収される**。lock は
undo の*実行*を止めるだけで編集は止めない。恒久策は C++ `UndoManager` に「直近 N txn を
統合」API を足すか、`Scene.qif` に `isInTxn` を露出して turn 開始時に他の txn が開いて
いたら拒否する案 (どちらも別プラン)。

### 3.2 loop は worker、provider 差は Vercel AI SDK に吸収させる

`turnLoop.ts` が `streamText` + `stopWhen: isStepCount(16)` で回す。履歴は毎回 `messages` として
渡す stateless な形 (OpenAI 側は `store: false`)。

worker の unhandled rejection は致命的 (`worker_launcher` が `__worker_crash__` を post し
transport が worker を破棄する) なので、**全ての await を try の中に置き**、
`for await` を途中で break しない。`result.responseMessages` / `result.usage` は
**成功経路でだけ await する** -- abort や error の後は遅れて settle するか reject する。

**provider 中立の層は自前で書いていない。** 当初は「2 つ目が要るまでは早すぎる」として OpenAI
直叩きにしていたが、Anthropic を足す段になって、自前の抽象より AI SDK に載せるほうが小さいと
判断した (`docs/plans/260913-ai-agent-ai-sdk-plan.md`)。SDK が吸収するのはリクエスト形・
ストリームイベント・履歴の表現で、こちらに残る provider 依存は `worker/modelProvider.ts` の
3 関数 (`createModel` / `providerOptionsFor` / `describeApiError`) と `shared/modelSpec.ts` の
2 関数だけ。**`turnLoop.ts` に provider 名は出てこない。**

`createModel` が DI の継ぎ目で、テストは `MockLanguageModelV4` を渡して turn 全体を回せる。

**モデル文字列が provider を決める**: Settings の Model は `openai:gpt-6.2-sol` /
`anthropic:claude-opus-5-5` / `google:gemini-flash-latest` の `provider:model`。prefix は
`gemini` ではなく `google` -- `providerOptions` のキーと同じ名前でないと `sanitizeHistory` が効かない。prefix 無しは OpenAI と読む (この plugin が
1 provider だった頃に保存された値を壊さないため)。provider 用の select を別に作らないのは、
モデルと provider が食い違う状態を作れてしまうから。

**`streamText` に素のモデル文字列を渡してはいけない** -- `'anthropic/claude-opus-5'` のような値は
Vercel AI Gateway 経由にルーティングされる。必ず `createModel` で `LanguageModel` を作る。

**reasoning effort は top-level の `reasoning`** に渡し、`providerOptions` 側には
reasoning 関連を一切書かない。理由は全 provider で同じ「SDK は未設定のキーだけ埋める」:

- OpenAI: `providerOptions.openai.reasoningEffort` を書くと top-level が無視される (merge されない)。
- Anthropic: SDK が **モデルごとに**使える thinking 設定を選ぶ (adaptive + effort が使えるモデルは
  それ、使えないモデルは `{ type: 'enabled', budgetTokens }`)。`thinking` を自分で埋めるとこの分岐が
  丸ごと飛ぶ。実際、adaptive を決め打ちしていたため Claude Haiku 4.5 への全リクエストが
  "adaptive thinking is not supported on this model" で落ちていた。
- Google: SDK がモデル世代ごとに `thinkingConfig` を選ぶ (Gemini 2.5 は `thinkingBudget`、3.x は
  `thinkingLevel`)。Anthropic と同じ理由で `providerOptions.google` は空。

`modelProvider.test.ts` がこの「書かない」契約を pin している (実リクエストを投げるまで見えないため)。

**Anthropic の prompt cache** は送信直前に最後の message へ `cacheControl` を付けて取る
(`withCacheBreakpoint`)。breakpoint はそこまでの prefix 全部 (tools -> instructions -> 履歴) を
対象にし、次 turn では同じ message が履歴に残るので prefix が一致する。tools に付ける案は tools
ブロックしかキャッシュしない (instructions は tools の後) ので不適。履歴に保存するのは
`cacheControl` の付いていない素の message -- OpenAI 側の履歴をバイト同一に保つため。

**provider をまたぐ履歴**: reasoning part は自分の provider しか読めない状態 (OpenAI の encrypted
content、Anthropic の thinking signature、Gemini の thought signature) を `providerOptions` の自分の
キーに持つ。相手に渡したときの挙動は未文書なので、`sanitizeHistory` が**別 provider の reasoning
part を落とす**。text と tool 呼び出しは残るので、会話は続く。Gemini 3 は tool call に thought
signature を要求するが、他 provider 由来の tool call には SDK が `skip_thought_signature_validator`
を自動で入れるので 400 にはならない。

**tool 一覧が変わった後の Anthropic の thinking**: Anthropic は thinking block を、それを作った
ときの tool 一覧に結び付け、一覧が変わった後でその block を送ると request 全体を拒否する
("Invalid `signature` in `thinking` block ... The `tools` list differs")。一覧は会話の途中で変わる
(`enable_toolsets` で次の step から tool が増える、更新で説明が変わる) ので、Anthropic への request
には `thinking.block_binding.prefix_mismatch_behavior: 'drop_block'` (beta
`thinking-binding-controls-2026-08-01`) を付け、結び付かない block は API 側で捨てさせる。失うのは
その step の推論だけで、回答と tool 呼び出しは残る。`providerOptions.anthropic.thinking` で
指定すると SDK がモデル別の thinking 設定を選ばなくなる (§3.2) ので、`createAnthropic` に渡す
`fetch` (`dropMismatchedThinking`) で request body の `thinking` に足す。

### 3.3 ツールは core の op catalog から生成する

tool は agent の中では宣言しない。core の op catalog (`renderer/worker/server/catalog/`、
[op-catalog.md](op-catalog.md)) の op のうち `expose.tool` を持つものを、`tools/index.ts` が
tool に変換する。schema は op の param DSL から `toolSchema()` が生成し (`strict` は全 property を
`required` に列挙 + `additionalProperties: false`、optional は `["string","null"]` で表す)、
モデルの引数は `readToolArgs()` で op の型に読み直してから catalog の `invokeOp` で実行する。
生成結果は `tools/schemaPin.test.ts` の snapshot がバイト単位で pin している。

`buildAiSdkTools` が turn ごとに `tool({ inputSchema: jsonSchema(...), strict, execute })` の
record を組む。`execute` は **throw しない** -- 失敗は `ok:false` を payload に載せる契約を保つ。
throw すると SDK が payload を自前のエラーテキストに置き換えるうえ、`is_error` を持つのは
Anthropic だけなので provider 間で挙動が割れる。

`execute` は turn ごとの promise chain で**直列化**する。SDK は同じ step の tool を並行に呼ぶが、
ダウンロードの後にレンダラ生成が来る順序が変わると、transcript と単一 undo txn の説明と食い違う。
進行中の `execute` は `turn.inflight` に積み、loop が `Promise.allSettled` してから txn を閉じる
(abort した stream は走っている tool を待たずに閉じるため)。

transcript の `tool_result` は **`execute` からではなくストリームの part から** push する。
`execute` から出すと、panel がまだ `tool_call` を処理していない時点で結果が届き得て、
結び付ける先が無い結果は捨てられ「running...」のまま残る。

各ツールは「LLM 向けの入力」を既存 service の args に変換し、結果を
`normalizeServiceResult()` で正規化する。**service の結果は 3 方言が混在**していて
(`Result<T>` / 素の `{ok}` / `{ok, error?, count?}`)、理由の無い失敗がそのまま渡ると
モデルは同じ呼び出しを延々と再試行する。だから失敗には必ず理由を付ける。

出力は `serializeToolOutput()` で JSON 化 (配列 200 件で truncate、8 KB で cap)。
`execute` はこの**文字列をそのまま返す** -- SDK は文字列を text output として扱い、
OpenAI の `function_call_output` / Anthropic の `tool_result` にそのまま載せるので、
モデルが見るバイト列は provider を問わず同じ。`ok:false` を JSON に埋め、
system prompt で「`ok:false` は失敗」と教える。

**strict (スキーマをサンプリング時に強制させるか) は provider ごとの判断**
(`usesStrictTools`)。OpenAI は本数に関係なく効き、Google は function calling の `VALIDATED` mode で
効く。Anthropic は strict な schema を 1 つの
grammar にコンパイルし、大きすぎると "The compiled grammar is too large" で拒否する --
この 21 本がそれに当たる。調整できるサイズの余地は無いので all-or-nothing。
strict を切った側で失うのは「引数が schema に従う保証」だけで、tool は受け取った値を
coerce し、おかしければモデルが読める理由を返すので、往復 1 回のコストで済む。

**スキーマは全 provider の strict モードが受ける共通部分だけを使う** (`type` / `description` /
`properties` / `required` / `additionalProperties` / `items` / `enum`)。Anthropic の strict は
数値・文字列の制約を受け付けず、配列は `minItems: 0 | 1` しか許さない。しかも tool 定義は
**毎リクエストに 21 本すべて載る**ので、1 本のスキーマが不正だとモデルが何を呼ぶつもりでも
リクエスト全体が 400 になる (実際 `measure_geometry` の `minItems: 2` が、測定と無関係な
プロンプトまで Anthropic で止めた。OpenAI は通っていた)。`tools/index.test.ts` が
キーワード集合を pin している。件数のような制約は description に書き、`run` で検証する。

登録順は **name 昇順で固定** (prompt caching の prefix を安定させるため)。
`tools/` と `catalog/` 配下は `*.service.ts` と命名しない -- worker の glob に拾われる。

**toolset**: 常に渡すのは `expose.tool: 'core'` の op と `enable_toolsets` だけ。それ以外の tool は
toolset (`catalog/toolsets.ts`) に属し、モデルが `enable_toolsets` で有効にした次の step から
AI SDK の `prepareStep` / `activeTools` で渡す (3 provider 共通に効く)。有効化は会話の間持続し、
次の turn では履歴中の `enable_toolsets` 呼び出しから復元する (`toolsetsEnabledIn`)。tool 一覧は
prompt cache の prefix に含まれるので、変わるのは toolset を有効にした時だけにしている。
provider 側の tool search (Anthropic の `defer_loading`、OpenAI の namespace 単位の tool search) は
将来の最適化として残す。モデルはその探し方を学習しているので選び方は良くなる見込みがあるが、provider
ごとのコードが増え、Gemini には無いので `enable_toolsets` は fallback として残る。選び間違いが実際に
問題になったら着手する。使っていない toolset を会話の途中で外すこともしない (履歴からの復元に、何を
いつ外したかの計算が要る割に、1 つの会話で多くの toolset を有効にすることは少ない)。

### 3.4 プロンプト

`instructions` は静的テキスト 1 本 (バイト一致でキャッシュに乗せる): 役割、原則
(ID は snapshot の値のみ使う / 選択式は `count_selection` で検証してから使う /
`ok:false` は失敗・2 回続いたら諦めて報告する / 曖昧なら訊く / 最後に 1〜3 文で報告)、
そして **選択式チートシート**。

チートシートは静的な転記。語彙の正本は `h3-kit/selection/selectionGrammar.ts`
(worker から import できない renderer モジュール) と `data/default_style.xml`
(C++ が起動時に読む) にあるため、ずれうる。`tools/index.test.ts` が全キーワードと
組み込み named selection 9 種の出現を検査して pin している。

動的な **scene snapshot** は system prompt に入れず、毎 turn の user item の先頭に
`<scene_state>...</scene_state>` として付ける。変わるものを末尾に置くのが prompt cache の
前提だから。同じ形が `get_scene_state` ツールとしても使える。

### 3.5 panel は module store を持つ

plugin の `Root` (`PluginRoots` 配下) と pane (`SidePanel` 配下) は**別の subtree**なので、
Root の React Context は pane に見えない。side pane は activity view の切り替えで unmount
もされる。よって会話状態は `agentSessionStore.ts` の module singleton
(`useSyncExternalStore`) に置き、turn を回す `useAgentTurnRunner` は Root に置く。

plugin を実行中に無効化すると Root が unmount されるので、その cleanup で
`cancelTurn` を送り、store を reset する。

composer の送信は `TextAreaField` の `onSubmit`。**自前で `key === 'Enter'` を見てはいけない**:
日本語入力では変換確定の Enter が来るので、変換のたびに書きかけが送信される。kit 側が
`isImeKey()` で除外している。

**既定は Enter = 改行、Cmd/Ctrl+Enter = 送信** (`submitKey: 'modifier-enter'`)。Enter 送信は
IME を除いてもなお誤送信が多い -- 数語で終わらない文章では、改行のつもりの Enter が
そのまま送信になる。Slack と同じく設定で切り替えられ (Settings > Plugins > AI Agent の
"Pressing Enter")、`'send the message'` を選ぶと Slack 既定の Enter 送信 / Shift+Enter 改行
になる。既定を Slack と逆にしているのは、失うもの (書きかけ) が取り戻せない側だから。
ショートカットは composer の Send ボタン横に出す (改行する field からは推測できないため)。

**送信済みの prompt は ↑/↓ で呼び戻せる** (`promptHistory.ts`)。シェルと同じ readline の規則で、
↑ で過去へ、↓ で戻り、いちばん下で書きかけの下書きが返ってくる。localStorage に直近 50 件
(`cuemol.agent.promptHistory`、LRU で同文は先頭へ移動)。**キャレットが先頭行 / 最終行にあるときだけ**
発火するので、複数行の下書きの中では矢印がキャレット移動のまま。IME 変換中も素通し (候補選択)。
記録は送信時で、失敗した turn の prompt も残す -- 言い直すために呼び戻すのが典型だから。

**transcript の行は縮まない** (`.agent-transcript > * { flex-shrink: 0 }`)。スクロールする flex 列の
中では子が既定で縮むので、会話が pane より長くなると行が潰れ、tool 行は縞になって disclosure
caret が押せなくなる。長さを吸収するのはスクロールバーの役目。

**Clear chat** はヘッダの actions に置く。transcript と会話履歴の**両方**を捨てる -- 消した会話が
以後の答えを誘導し続けるのはおかしい。`agentSession.reset()` ではなく `clear()` を使う:
`reset()` は runner も落とすので、Root が次に handler を張り直すまで composer が死ぬ。
turn 実行中は無効 (先に Stop する)。

---

## 4. host 側に足した汎用の受け皿

この plugin のために core へ入れたものは、全て **plugin id を書かない汎用機構**。
詳細は [tritium_plugin/api.md](tritium_plugin/api.md) と
[tritium_plugin/internals.md](tritium_plugin/internals.md)。

| 機構 | なぜ要ったか |
|---|---|
| push channel レーン (`definePluginChannel`) | streaming の delta を流す先。`WorkerTransport` の分岐は built-in 4 本が手配線で、plugin は足せない |
| `PluginServiceClient.invoke` の `opts` | 数十秒〜数分の turn を busy 表示から外す (`{ quiet: true }`) |
| plugin prefs (`usePluginPrefs` / `UiState.pluginPrefs`) | model 名と reasoning effort の保存先。plugin ごとの設定置き場が無かった |
| settings 寄与点 (`contributes.settings`) | その設定を Settings に出す口。`SettingControl` に `text` と `secret` を追加 |
| 汎用 secrets IPC (`definePluginSecret` / `main/secretStore.ts`) | API キーを設定ファイルに置かないため。`safeStorage` の利用は初 |
| secret 変更通知 (`onPluginSecretChanged`) | Settings でキーを変えたら panel の model picker を取り直すため。書き手 (Settings 行と `PluginSecret.set/clear`) が同じ renderer にいるので main からの push は要らない |
| undo/redo lock (`useSuppressUndoRedo`) | §3.1 |
| window に頼む口 (`catalog/windowHost.ts` と `plugin-host/WindowHostResponder.tsx`) | scene タブの操作と `.qsc` を開くのは window の仕事で、worker の turn から頼む道が無かった。MCP とも共有するので、どちらかの plugin ではなく core に 1 つだけ置く ([local-api-server.md](local-api-server.md) §3) |

ついでに shared へ移したもの: `worker/shared/pdbUrls.ts` (RCSB の座標 URL。getpdb plugin の
renderer にあり worker から import できなかった)、`worker/shared/fileOpenDefaults.ts`
(ダイアログ無しで `FileOpenOptions` を組むための純関数群)。

---

## 5. ツール一覧

`objId` / `rendId` / `nodeId` は `get_scene_state` が返す uid。`selection` は CueMol 選択式。
sceneId / viewId は `TurnContext` から補うのでモデルには見せない。定義は op catalog
(`catalog/ops/*.ts`) にある。

**core (常に渡す)**

| tool | mutates | 呼ぶ service |
|---|---|---|
| `get_scene_state` | no | `getSceneTree` + `getSelDefs` + scene 設定の読み取り |
| `set_visible` | yes | `setNodeVisible` |
| `delete_node` | yes | `deleteNode` (object / renderer / group。隠すだけなら `set_visible`) |
| `list_chains` | no | `getMolChains` |
| `count_selection` | no | `validateSelection` + `getSelHitCount` |
| `set_mol_selection` | yes | `applyMolSelString` |
| `focus_selection` | no (view は undo 対象外) | `focusMolSelection` |
| `rotate_view` | no (view は undo 対象外) | `rotateView` |
| `set_view` | no | `getViewXform` / `setViewXform` (zoom / slab / distance / center を個別に。`fitSlab` は中心とズームを保って slab を全分子に合わせる) |
| `create_renderer` | yes | `createRendererOnObject` (名前省略時は `unusedRendererName(type)`) |
| `set_renderer_selection` | yes | `setGenericProp` (`propName: 'sel'`) |
| `list_node_props` | no | `getGenericProps` (scene / object / renderer) |
| `set_node_prop` | yes | `getGenericProps` -> `setGenericProp` |
| `set_renderer_coloring` | yes | `setRendererColoring` (レンダラ全体の着色を置き換える) |
| `add_paint` | yes | `applyMolSelString` -> `setRendererColoring('paint-type-paint')` -> `paintRendererSelection` (object が対象なら `paintObjectSelection`) |
| `fetch_pdb` | yes (async) | `streamLoadFromUrl` |
| `capture_view` | no | `getSceneExportInfo` -> `exportScene` (一時ファイル) -> 画像を tool 結果に添付 |
| `measure_geometry` | yes | `MolCoord.getAtom` + `helpers/atomintr` の `appendMeasureLabel` |
| `load_file` | yes | `getCompatibleRendererNames` -> `loadObject` (`.qsc` は window が File > Open と同じ経路で開き、turn の対象をその scene に移す) |
| `export_image` | no (シーン不変。ファイルは書く) | `getSceneExportInfo` -> `exportScene` |
| `save_scene` | no (ファイルは書く) | `saveScene` (txn の外で走る。§3.1) |
| `enable_toolsets` | no | (agent 側の meta tool。turn の `toolsets` に追加) |

**toolset `analysis`**

| tool | mutates | 呼ぶ service |
|---|---|---|
| `analyze_interactions` | yes | `analyzeInteractions` (既定は炭素を含む接触を除く。`includeCarbon` で含める) |
| `list_residues` | no | `getMolResidues` (200 件 cap + `total` / `truncated`) |

**toolset `files`**

| tool | mutates | 呼ぶ service |
|---|---|---|
| `save_object` | no (ファイルは書く) | `getObjectSaveInfo` -> `saveObjectToFile` (writer は拡張子で選ぶ) |

agent が書けるのは (`fileAccess: 'requested'`、`catalog/outputFile.ts`):
- **ユーザーがその turn の依頼文に書いた path**。turn の始めに依頼文から path らしい文字列を抜き出し
  (`pathsInText`: `~/` `/` `./` `../` かドライブ名で始まり、空白か非 ASCII 文字までの並び、または
  引用符で囲んだもの)、`callerPath` と同じく正規化した集合を作る。モデルが渡した path を同じく
  正規化して比べ、拡張子の無い path が書かれていれば拡張子を補ったものも通す (「~/work/fig1 に」 ->
  `~/work/fig1.png`)。日本語を含む path は引用符で囲んだときだけ拾う。
- **ディレクトリを含まない名前**。デスクトップ (`os.homedir()/Desktop`) に置く。

それ以外のディレクトリ付きの path は断る (モデルが自分で選んだ場所には書かない)。結果には絶対パスを
返し、説明文でユーザーに full path を伝えるよう指示している。console と MCP (`fileAccess: 'any'`) は
任意のパスに書ける。

**toolset `render`**

| tool | mutates | 呼ぶ service |
|---|---|---|
| `render_image` | no (シーン不変。ファイルは書く) | `setSceneRenderSettings` (幅・高さを一時的に) -> `renderStart` (umbreon、`gi` / `npr`) -> `waitForRenderJob` -> 設定を戻す |

render job は GUI の Render パネルと同じ in-process job で走る。待つ間も view は動き、Stop
(`turn.aborted`) で `renderCancel` する。

**toolset `coloring`**

| tool | mutates | 呼ぶ service |
|---|---|---|
| `list_coloring_styles` | no | `getPaintColoringStyles` |
| `clear_paint` | yes | `clearPaintEntries` |
| `set_default_color` | yes | `setRendererDefaultColor` |

**toolset `view`**

| tool | mutates | 呼ぶ service |
|---|---|---|
| `set_projection` | no | `getViewProjection` / `setViewProjection` |
| `pan_view` | no | `translateView` |
| `focus_node` | no | `focusOnNode` |
| `focus_nodes` | no | `focusOnNodes` |

**toolset `map`**

| tool | mutates | 呼ぶ service |
|---|---|---|
| `fetch_map` | yes (async) | `streamLoadDensityMap` (既定 2fofc) |
| `fetch_emdb` | yes (async) | `fetchEmdbMap` (EMDB の cryo-EM map、推奨 level。PDB ID も可) |
| `list_map_contours` | no | `listMapRenderers` + `getMapRendererState` |
| `set_map_contour` | yes | `setMapRendererProp` |

**toolset `molops` / `xtal` / `selection` / `style` / `anim`**

| tool | toolset | mutates | 呼ぶ service |
|---|---|---|---|
| `superpose` | molops | yes | `superposeMol` |
| `create_surface` | molops | yes | `makeMolSurf` |
| `delete_atoms` | molops | yes | `deleteMolAtoms` |
| `rename_chain` | molops | yes | `changeChainName` |
| `merge_molecules` | molops | yes | `mergeMol` |
| `set_secondary_structure` | molops | yes | `reassignProt2ndry` |
| `show_symmetry` | xtal | yes | `showSymmRenderer` / `showUnitCellRenderer` |
| `define_selection` | selection | yes | `saveSelDef` |
| `list_renderer_styles` / `apply_renderer_style` / `set_renderer_styles` | style | apply と set のみ yes | `rendererStyle` |
| `list_renderer_types` | style | no | `getNewRendererOptions` |
| `set_renderer_type` | style | yes | `getRendererChangeTypes` で検査 -> `changeRendererType` (uid が変わるので新 uid を返す) |
| `rename_node` | scene | yes | `renameNode` |
| `animate` | anim | no | `anim/transport` (`play` / `stop` / `goTime`) |

**ほかの toolset の op** (console / MCP と共通の op。中身は [op-catalog.md](op-catalog.md))

| toolset | op |
|---|---|
| `analysis` (上の表に加えて) | `measure_selections` `list_interactions` `remove_interaction` `set_atom_label` `set_atom_labels` |
| `files` (上の表に加えて) | `fetch_url` `export_scene` |
| `formats` | `load_pdb` `load_mmcif` `load_mtz` `load_ccp4` `load_msms` `load_psf` `load_amber` (reader と option を指定して読む) |
| `coloring` (上の表に加えて) | `set_coloring_prop` `list_paint` `set_paint` `add_paint_at` `set_multigrad_nodes` `remove_paint` `move_paint` |
| `camera` | `list_cameras` `save_camera` `apply_camera` `delete_camera` `rename_camera` `move_camera` `set_camera_visibility` `clear_camera_visibility` `load_camera_file` `save_camera_file` `reload_camera` |
| `map` (上の表に加えて) | `fetch_map_url` `create_surface_from_map` `recenter_map` |
| `molops` (上の表に加えて) | `renumber_residues` `add_bond` `remove_bond` |
| `xtal` (上の表に加えて) | `create_symmetry_copy` `show_unit_cell` `set_symmetry` |
| `style` (上の表に加えて) | `create_preset_renderer` `remove_style` |
| `style_sets` | `create_style_set` `delete_style_set` `set_style_readonly` `load_style_file` `save_style_file` `define_color` `remove_color` |
| `selection` (上の表に加えて) | `remove_selection` |
| `scene` | `list_scenes` `create_scene` `switch_scene` `close_scene` (scene タブ。§3.1 で turn の対象を移す) `move_node` `copy_node` `paste_node` `create_group` `reset_prop` |
| `tools` | `calc_elepot` `set_elepot_coloring` `cut_surface` `recalc_surface` `list_morph_frames` `add_morph_frame` `remove_morph_frame` `convert_to_morph` |
| `render` (上の表に加えて) | `set_render_settings` |
| `anim` (上の表に加えて) | `set_frame` `list_anims` |
| `anim_edit` | `add_anim` `remove_anim` `move_anim` `set_anim_time` `set_anim_prop` `list_anim_props` `set_anim_generic_prop` `reset_anim_prop` `set_anim_options` |

MCP に出る op はすべて agent にも出る (`tools/index.test.ts` が pin)。`clear_undo` は `scene` に入る。

core は 22 件 (`enable_toolsets` を含む)。OpenAI の目安 (turn の始めに見える function は 20 本未満) の前後に
保つ。`tools/index.test.ts` の `MAX_TOOLS` が上限を pin しており、新しい op は使用頻度が低ければ toolset に入れる。

core は本数ではなく「よくある依頼の最初の step で要るか」で選んだ。典型的な依頼 15 件 (開く・表示を
変える・色・測る・画像とシーンの保存・レイトレース・カメラ・新しいシーン・アニメーション) を agent panel で
流し、`enable_toolsets` を最初に呼ばせた toolset の tool のうち、開く・保存・測る (`load_file` /
`export_image` / `save_scene` / `measure_geometry`) を core に入れ、どの依頼でも呼ばれなかった
`rename_node` / `set_renderer_type` / `list_renderer_types` を toolset に出した。`create_renderer` は
使えない type に使える type の一覧を返すので、`list_renderer_types` を先に呼ばなくてよい。
toolset の説明は、モデルが有効にする前に読める唯一の手がかりなので、そこにある操作を全部書く
(scene タブの op を `scene` に入れたとき、説明に書くまでモデルは「新しいシーンを作る tool は無い」と答えた)。toolset は 1 つ
10 本前後に保ち、有効にしたときに見える tool が一度に増えすぎないようにする (説明で選ばせる)。core に足すときは、使用頻度の低い core を toolset に移して枠を空ける
(何を op にし、どこに置くかは [op-catalog.md](op-catalog.md) §3.1)。

### 5.1 表示を画像で見せる (`capture_view`)

モデルが自分で呼ぶ tool で、ユーザーの発言に毎 turn 自動添付はしない (見る必要の無い turn で
token を払わないため)。

- **経路**: C++ の PNG exporter で `os.tmpdir()` に書き、worker で読んで base64 にし、即削除する。
  tool の結果は `ToolOutcome.image` に載せ、`toModelOutput` が JSON text の後ろに file part
  (`image/png`) として付ける。各 provider はこれを自分の画像 block に変換する (Anthropic は
  `tool_result` 内の `image`、OpenAI は `function_call_output` 内の `input_image`、Gemini は
  `functionResponse.parts[].inlineData`)。画像の無い tool の出力は SDK 既定と同じ
  `{ type: 'text' }` のままで、送るバイト列は変わらない。
- **サイズ**: 既定は長辺 1024px (1 枚およそ 1000 token)。`longSide` で 256-1568px。上限は
  Anthropic が縮小を始める大きさ (約 1568px / 1.15 MP) で全 provider 共通にした。細部は
  解像度より **`focus_selection` で寄ってから撮る**ほうが安い (token は画素数に比例) ので、
  system prompt と tool 説明でそう指示している。
- **履歴**: 会話は毎 turn 全部を再送するので、renderer が保存するときに `dropStaleImages`
  (`shared/historyImages.ts`) で**最新 1 枚以外を注記 text に置き換える**。同じ turn の中の
  step 間では SDK が全画像を保持する (before / after の比較はできる)。
- **panel 表示**: 同じ画像を progress の `tool_result.image` で renderer に送り、
  長辺 480px の JPEG に縮小して tool 行に常時表示する (`renderer/viewThumbnail.ts`)。
  transcript は session 中全行を持つので、原寸は保持しない。
core の枠が要るときに外す候補は、別の tool で代わりが利くもの。`tools/index.test.ts` が本数を pin している。

`list_node_props` / `set_node_prop` は当初 `get_renderer_props` / `set_renderer_prop` だったものを
**対象ノードを引数に取る形に広げた**もの。`resolvePropTarget` が scene / object / renderer を同じ
lookup で解決するので、広げるのに必要だったのは `nodeType` 引数 1 つだけで、代わりに
**scene 自身のプロパティが全部届くようになった** -- 背景色 (`bgcolor`)、ambient occlusion
(`aoEnabled` と `ao*` の調整値)、anti-aliasing (`aa_method` / `aaJitterLevel`)、CMYK proofing
(`use_colproof` / `icc_filename` / `icc_intent`)。これらに個別の tool を与えると scene だけで
上限を使い切るので採らなかった。`nodeType: "scene"` のときだけ `nodeId` は不要 (turn が既に
scene を固定しているため無視する) で、それ以外で `nodeId` が null なら書かずに error を返す。
色は `setProp` が文字列を C++ の `ColCompiler` に渡すので `white` でも `#204080` でも通る。

scene が設定を持つこと自体をモデルに気づかせるため、毎 turn の `<scene_state>` に
`settings: { bgcolor, aoEnabled, aa_method }` を載せている。**キー名が property 名そのもの**なので、
モデルは `list_node_props` を挟まずに `set_node_prop` を呼べる。残りは 1 回の読みで届く。

`add_paint` は 3 手を 1 本に畳んでいる。`paintRendererSelection` は塗る範囲を引数ではなく
**分子の現在の選択**から読み、かつ renderer の coloring が `PaintColoring` でないと拒否するため、
「選択を適用 -> (必要なら) PaintColoring へ切り替え -> エントリ追加」の順に呼ぶ必要がある。
モデルにこの順序を踏ませるより 1 本にしたほうが確実で、選択が変わるのは UI で手作業した場合と
同じ可視の副作用なので隠していない。`set_renderer_coloring` は全体を置き換えるので、
塗った領域を消してしまう -- その使い分けは system prompt に書いてある。

着色と paint の op (`add_paint` / `list_paint` / `set_paint` / `remove_paint` / `move_paint` /
`clear_paint` / `set_default_color` / `set_renderer_coloring`) は、対象を `nodeId` + `nodeType`
(`renderer` / `object`) で取る。object を指すと、その object の着色 (renderer が既定で従うもの) を
変える。Color pane が既定で object を対象にするので、その操作も同じ op で記録・再生できる。

`get_named_selections` は当初あったが外した。毎 turn の `<scene_state>` が
`namedSelections` を既に載せており、同じものを取りに行くだけの往復だったため。

`measure_geometry` は後から足した。UI の measure ツール
(`services/navi/measure.ts`) は**マウスで原子を拾う状態機械**で、画面座標の
hit test が前提なので、名前で原子を指定するモデルからは呼べない。そのため
「A10 と A20 の CA の距離」に対して agent は数値を返せず、一番近い
`analyze_interactions` (接触線の描画) に流れていた。新しい tool は
`MolCoord.getAtom(chain, resid, atomName)` で原子を引き、数値を返しつつ
measure ツールと**同じ** atomintr ラベルを描く (`appendMeasureLabel` を共有。
2 つ目の実装を持つと同じ操作が別の renderer に描かれ始める)。

torsion の符号は `qlib/VectorHelper.cpp` の `Vector4D::torsion` に合わせてある。
返す数値の隣に C++ が描いたラベルが出るので、片方だけ手系が逆だと最悪 -- しかも
もっともらしく見える。外積の順序 (`Vjk x A`) がその要。

description に必ず書いている曖昧点:

- uid は不透明な整数。名前から推測せず `get_scene_state` で取る
- `residueIndex` は文字列 (挿入コード付きがある)
- `focus_selection` は視点だけを動かし、選択は変えない (変えるのは `set_mol_selection`)
- `set_renderer_coloring` の style 名は `list_coloring_styles` のものだけ有効
- `fetch_pdb` / `load_file` は新しい object と既定 renderer を作る
- `export_image` はディスクにファイルを書く (agent は依頼文に書かれた path か、名前だけなら Desktop。console / MCP はパスを指定できる。`outputPath`)

`set_renderer_selection` が `setRendererSelection` ではなく `setGenericProp` を使うのは、
前者が定型の 6 種 (`all` / `visible` / ...) しか受け付けず任意の選択式を書けないため。

---

## 6. 設定と API キー

Settings > Plugins > AI Agent に 6 行:

| 設定 | kind | 既定 | 保存先 |
|---|---|---|---|
| Model | `combo` (3 provider の候補 11 件 + 自由入力、`provider:model`) | `openai:gpt-6.2-sol` | `UiState.pluginPrefs.agent.model` |
| Reasoning effort | `select` (`default`/`low`/`medium`/`high`) | `low` | `UiState.pluginPrefs.agent.reasoningEffort` |
| Pressing Enter | `select` (`start a new line` / `send the message`) | `start a new line` | `UiState.pluginPrefs.agent.enterKey` |
| OpenAI API key | `secret` | -- | OS キーチェーン (`safeStorage`)、`OPENAI_API_KEY` fallback |
| Anthropic API key | `secret` | -- | 同上、`ANTHROPIC_API_KEY` fallback |
| Google AI API key | `secret` | -- | 同上、`GEMINI_API_KEY` fallback (Google AI Studio の表記。SDK 既定の `GOOGLE_GENERATIVE_AI_API_KEY` は読まない) |

モデル id は候補リスト付きの自由入力 (`AGENT_MODEL_SUGGESTIONS`: OpenAI 4 件 + Anthropic 4 件 +
Google 3 件、それぞれ provider と用途を label に添える)。既定は `DEFAULT_AGENT_MODEL` 1 箇所。
Google は `gemini-pro-latest` / `gemini-flash-latest` / `gemini-flash-lite-latest` の alias を使う
(preview の改名が頻繁で、日付付き id はすぐ古くなるため)。存在しない id は 404 として panel に
そのまま出る。Gemini は無効なキーを 401 ではなく **400 "API key not valid"** で返すので、
`describeApiError` はそれもキーの問題として案内する。

**キーは provider ごと**に持ち、turn はモデルが名指しした provider のものだけ読む。
未設定のときの error 行は「どのキーを、どの行に」入れるかを名指しする -- 複数ある以上、
「invalid API key」だけでは直せない。

### 6.1 panel の model picker

panel 最上段の `Model` select (`AgentModelPicker`) は Settings の Model と**同じ pref を読み書き**
する (source of truth は pref。どちらで変えても揃う)。出すのは「今のキーで使えるモデル」だけで、
2 段で絞る (`useAvailableModels`):

1. **キーの無い provider を落とす**。`PluginSecret.status()` (source と末尾 4 文字だけ) で判定し、
   値は読まず通信もしない。
2. **キーのある provider は model list API に聞く** (`plugin.agent.listModels` ->
   `worker/modelList.ts`、選び方は `shared/modelCatalog.ts`)。OpenAI `/v1/models`、Anthropic
   `/v1/models` (ページ送り)、Gemini `v1beta/models` (`models/` prefix を外す、ページ送り)。
   各モデルの id、作られた日時 (OpenAI `created`、Anthropic `created_at`。Gemini は無し)、chat が
   できるか (Gemini は `supportedGenerationMethods` に `generateContent` があるか。Anthropic は全部。
   OpenAI は情報が無い) を返す。

provider ごとに 2 つの group で出す:

- **候補** (`AGENT_MODEL_SUGGESTIONS`、用途の label 付き) のうち一覧にあるもの (`availableChoices`)。
  一致は id 完全一致か日付付き snapshot (`<id>-YYYYMMDD` / `<id>-YYYY-MM-DD`) のみ -- prefix
  一致だと `claude-opus-5-5` を `claude-opus-5` の証拠と取り違える。
- **「<provider>: other models」**: 一覧にあるほかの chat モデルを新しい順に (`otherChoices`)。
  新しいモデルが出た日から、コードを変えずに選べるようにするため (候補だけだと、候補を書き換える
  まで新しいモデルが出なかった)。残すのは chat のモデル系列 (`CHAT_FAMILY_RE`: OpenAI は `gpt-` /
  `o<数字>`、Anthropic は `claude-`、Google は `gemini-`) で、一覧が chat できないと言わないもの。
  一覧には別の種類が混ざり、OpenAI の一覧は種類を言わず、Gemini の一覧は画像・音楽・世界モデル
  (`nano-banana`・`lyria`・`genie`) まで `generateContent` 可としているため、除外の名前を並べるの
  ではなく系列で残す (新しい種類が新しい名前で紛れ込まない)。そのうえで除くもの: 系列の中の別の
  種類 (`NOT_CHAT_RE`: embedding・TTS・画像・音声・realtime・`nano-banana`・`omni` など)、候補と
  その snapshot、ほかの一覧 id の snapshot、作られて 1 年を超えたもの (`OTHER_MODEL_MAX_AGE_MS`)。
  Gemini の一覧には日時が無いので、1 年の代わりに版で絞る: 一覧にある最新の major 版とその 1 つ前
  だけを残す。日時の無いものは日時のあるものの後に id の降順で並べる。それでも chat のできない
  モデルを選ぶと、turn がエラーになって panel に出る。

候補は「どれを選べばよいか」の目安 (label) を付けるためのもので、古くなっても新しいモデルは
other models に出る。

- 一覧の取得に失敗したら (オフライン等) その provider の候補を**全部出す** (キーはあるので、
  隠すほうが悪い推測)。other models は出ない。失敗は cache せず次の refresh で再試行。
- 取得結果はキーの fingerprint (source + 末尾 4 文字) ごとに session 中 cache する。pane は
  activity 切替で unmount されるが、再 mount では status IPC だけで済む。
- Settings でキーを保存・削除すると `onPluginSecretChanged` で取り直す。
- 候補に無い id (Settings で手入力、キーを消した provider のモデル) が pref に入っていれば、
  次の turn はそれで走るので、select の先頭にその値を 1 行足して表示する。

キーは `safeStorage` で暗号化して electron-store に base64 で入れる。**暗号化できない
環境 (keyring の無い Linux セッション等) では保存を拒否**し、環境変数を使うよう案内する
(平文では保存しない)。状態行には `....ab12` と末尾 4 文字だけ出し、値そのものは
ログにもエラー文言にも出さない。

---

## 7. 既知の制約

- **CueMol の機能のうち tool にしていないものは、モデルには存在しない**。system prompt は
  機能一覧を持たず tool の説明だけを渡すので、機能を増やす唯一の経路は tool の追加。
  逆に、呼べない機能を prompt に書くと「できます」と言って失敗する。モデルが「できない」と
  答えた操作を集めると、追加すべき tool の一覧がそのまま得られる。ラベル編集、結合編集、
  APBS、morph、アニメーションの編集、POV-Ray 出力などは UXP から移植済みだが未 tool 化。
- **turn 実行中の手動編集が agent の undo txn に吸収される** (§3.1)。
- **provider 切り替え時に chain of thought は引き継がれない**: 別 provider の reasoning part は
  `sanitizeHistory` が落とす (渡したときの挙動が未文書のため)。text と tool 呼び出しの履歴は残る。
- **Claude モデル間の切り替えで thinking block の署名が合わないと turn が落ちうる**。
  以前は `thinking.blockBinding.prefixMismatchBehavior: 'drop_block'` で吸収していたが、
  `thinking` を書くと SDK のモデル別解決が飛ぶので外した (§3.2)。`sanitizeHistory` が落とすのは
  「別 **provider** の reasoning」までで、同じ Anthropic 内のモデル差までは見ていない。
- **未検証**: OpenAI の `call_...` / Anthropic の `toolu_...` / Gemini の tool call id が、
  会話の途中で provider を切り替えたときに相手側で受理されるか。
- **`reasoningEffort` の意味は provider で異なる** (OpenAI: Responses の reasoning effort、
  Anthropic: adaptive thinking + effort、Google: thinking budget / level)。同じ 3 段を top-level `reasoning` で写像するが、
  体感は揃わない。
- **worker bundle が大きい** (plugin 導入で 1.45 MB -> 2.27 MB、Google provider 追加後の現在は約 2.73 MB)。`zod` は `@ai-sdk/provider-utils` が
  静的に import する必須 peer dep で、`jsonSchema()` しか使わなくても tree-shake できない。
  `@ai-sdk/gateway` も `ai` から静的に入る。
- **メニュー / コマンドから panel を開けない**: `activeView` が `MainLayout` のローカル
  state。`LayoutProvider` へ移して `UiState.sidebarActiveView` (現状 dead) を活かし、
  host の api に view を切り替える口を足すのは別タスク。
- **会話そのものはセッション内のみ** (再起動と plugin の OFF/ON で消える)。localStorage に残るのは
  送信した prompt の文字列だけ (§3.5) で、モデルの答えや tool の結果は残らない。
- **Markdown 表示なし** (依存追加を避けた)。必要なら後続で検討。
- `{ quiet: true }` は `tritium/CLAUDE.md` の表で「pointer-rate stream 専用」とされていた
  用途からの逸脱。数分の turn が Busy pill と wait cursor を占有するのを避けるためで、
  進捗は panel 自身が出す。
