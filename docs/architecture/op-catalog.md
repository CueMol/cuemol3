# Op catalog と console (native / PyMOL / ChimeraX dialect)

CueMol を名前で操作する呼び出し元 (AI agent の tool、console のコマンド、MCP server) が
共有する「操作の定義」の仕様。まだ実装していない項目は
[マクロとバッチ実行の plan](../plans/261011-macro-batch-plan.md) にある。

## 1. 構成

```
core   renderer/worker/server/catalog/
         params.ts        param DSL (.qif 型 + 意味型)
         op.ts            Op / OpContext / OpVerb / OpExposure
         opRuntime.ts     invokeOp (唯一の実行入口)、runInTxn、txnLabel
         toolSchema.ts    JSON Schema 生成 (toolSchema) と JSON 引数の読み込み (readToolArgs)
         toolsets.ts      toolset の定義
         refs.ts          名前 -> uid、property path の解決
         consoleFormat.ts console 用の整形 helper
         ops/*.ts         op 本体 (既存 worker service を呼ぶ adapter)
plugin agent/worker/tools/      op -> AI SDK tool、enable_toolsets
plugin console/worker/
         runtime/         dialect 非依存の実行系 (1 submit = 1 txn、Stop、script、log)
         parser/          カンマ文法 (PyMOL 由来の引数パーサ。native と PyMOL が DialectSyntax として使う)
         completion/      Tab 補完の dialect 非依存の部分 (engine.ts)
         dialects/native/ op catalog から生成するコマンド + console 自前の builtin
         dialects/registry.ts  plugin が登録した dialect
         dialect-api.ts   dialect を足す plugin に公開する唯一の入口
plugin mdtools/worker/trajOps.ts  plugin が足す op (registerPluginOps、md-trajectory-console-ops.md)
plugin pymol-console/worker/     PyMOL 語彙のコマンド (書き込みは op を runOp で呼ぶ)、selection 翻訳 (sel/)
plugin chimerax-console/worker/  ChimeraX 語彙のコマンド (op を invokeOp で呼ぶ)、atom spec 翻訳 (spec/)
```

op 本体は新しい層を作らず、既存の worker service 関数を呼ぶ。GUI と同じ service を通るので、
GUI でできる操作は op を 1 つ書けば agent と console の両方に出る。
ServiceMap から tool を自動生成はしない (service の形は UI の都合で、説明文が無く、数も多すぎる)。
`CmdId` (renderer の UI handler) とも層が違うので共通化しない。

依存の向き (ESLint で強制): `worker/server` は plugin を import しない。console の runtime と
console plugin は dialect の plugin (`pymol-console` / `chimerax-console`) を import しない (登録を通して受け取る)。
dialect の plugin は console の内部を `@plugins/console/worker/dialect-api` (と `shared/dialectMeta`) からしか
使わず、互いを import しない。ChimeraX dialect は worker service を許可した読み取り専用の補助だけ import する
([console-chimerax-dialect.md](console-chimerax-dialect.md) §1)。

plugin は `registerPluginOps(pluginId, ops)` で op を足せる (mdtools の MD trajectory の op)。一覧は
`allOps()` / `findOp()` / `toolOps()` / `toolsetOps()` / `mcpOps()` / `consoleCommandOps()` の関数で読み、
module の評価時に固定しない (後から登録された op が入らなくなるため)。
engine が動いてから決まる op (Python のコマンド) は `replacePluginOps` で plugin ごと入れ替える
([python-api.md](python-api.md) §6)。その名前は利用者が付けるので、命名の規約 (§5.1) の対象にしない。
[md-trajectory-console-ops.md](md-trajectory-console-ops.md) §1。

## 2. param DSL

| 種別 | 宣言 | JSON Schema | console での書き方 |
|---|---|---|---|
| `.qif` スカラー | `boolean` / `integer` / `real` / `string` / `enumOf(values)` | boolean / integer / number / string / string+enum | `true`/`false`/`on`/`off`、数値、文字列 |
| 省略可能 | `optional(p)` | `[type, "null"]` | 省略 (既定値 `''`) |
| object uid | `objectId(desc, objClass?)` / `rendererId` | integer | `1crn`、`#12`。`objClass` (例 `'MolCoord'`) を付けると、その class か派生 class の object 以外を console / qax の解決時に拒否する (`"x" is not a MolCoord object`) |
| node uid | `nodeId(desc, typeParam)` | integer + 種別 enum | `1crn`、`1crn/cartoon1`、`#12` (種別も解決される)。object と renderer の区切りは `/` だけ (object 名がファイル名由来で `.` を含むため) |
| node uid の列 | `nodeIds(desc)` | integer の配列 | `1crn 2xyz/cartoon1`、`1*` (空白区切り。パターンは一致した node 全部に広がり、重複は除く。1 回の op 呼び出しに全部を渡し、node ごとに op を繰り返さない。どれか 1 つでも引けなければ失敗)。記録は node ごとの path を改行でつないで持ち (`NODE_LIST_SEP`)、qax では node 1 つにつき同じ名前の `<arg>` を 1 つ書く |
| selection | `selection` | string | CueMol 選択式をそのまま (bind 時に `validateSelection`) |
| colour / path | `color` / `path` | string | 色名・`#rrggbb` / cwd 基準のパス |
| renderer type | `rendererType` | string | 補完は対象 object の作成可能 type |
| property | `propName` / `propValue` / `propPath` | string | `propPath` は `obj/rend.prop` / `obj.prop` / scene の `prop` (node の後ろに `.` で property) |
| ファイルの列 | `paths` | string の配列 (空は不可) | `a.xtc b.xtc`、`run*.dcd` (空白区切り。パターンは展開する。1 回の op に全部を渡す)。qax ではファイル 1 つにつき `<arg>` 1 つ。[md-trajectory-console-ops.md](md-trajectory-console-ops.md) §2 |
| 座標 | `vec3` | number の配列 (3 要素は読み込み時に検査) | `x y z` |
| 原子列 | `atoms` | `{chain, resid, atomName}` の配列 | `A.20.CA A.21.CA` |

`run` の引数型は DSL から推論される。console が文字列から変換できる種別だけに限っているのが、
コマンドを自動生成できる条件 (zod などの汎用 schema を使わないのはこのため)。

- **名前の解決** (`refs.ts`): session をまたいで一意な id は持たず、名前か `#uid` で引く。CueMol の
  名前は一意でないので、複数に一致する名前は失敗にして uid を求める (`names more than one node`)。
  - 名前が重なる node は、型名と uid を足した path でも指せる: `1crn/@*selection` (名前の無い
    selection renderer)、`1crn/cartoon1@cartoon`、`1crn@MolCoord`、`1crn/simple1@simple#40`。
  - `@型名` は、その文字列全体を名前に持つ node が無いときだけ型名として読む。
  - `#uid` は、名前と型名で絞った候補から 1 つを選ぶのに使う。候補の中に無い uid は無視する
    (別の session では uid が変わるため)。それで 1 つに決まればその node、決まらなければ失敗。
  - 記録 (action log・qax) はこの順で path を作る (`refs.ts` の `recordedPath`): 名前で一意なら
    `obj/rend`、だめなら型名を足し、それでも重なれば uid も足す。
  - **パターン** (console だけ。`resolveRefs` / `expandPropPath`): 名前の部分に `*` (任意の文字列) と
    `?` (任意の 1 文字) を書くと、一致する node 全部を指す。`*` (全 object)、`1crn/*`、`*/cartoon*`、
    `*/@cartoon` (パターンの中では、型名の前の空の名前は任意の名前に一致する)。
    - 照合するのは名前だけ。`@型名` は完全一致のまま (`*selection` のように型名に `*` が入るため)。
      `#uid` はパターンと一緒に書けない。
    - `/` の無いパターンは object を指し、一致する object が無く引数が renderer を取るときだけ renderer を探す
      (名前と同じ規則)。引数が取れない node (kind 違い、`objClass` に当たらない object) は黙って除く。
    - zsh と同じく、逃がしていない `*` / `?` は常にパターン。名前の中の文字としての `*` は `\*` か引用符で
      書く (`glob.ts`。`\` の後の文字はそのものに一致する)。型名の部分は逃がさなくてよい。
    - property path ではノード部分だけがパターンになる。`/` があれば最初の `.` まで、無ければ object に
      一致する最も長い dotted prefix (`*` は `.` にも一致するので、`*.pdb.visible` は `1ox1.pdb` の `visible`)。
      property 部分の `*` は今までどおり (`reset_prop 1crn.*`)。
  CueMol に「分子」という概念は無く、原子を持つ object は class `MolCoord` (とその派生 `AnimMol` など)。
  param 名は `objId` に統一し (`molId` は使わない)、class の制約は `objectId(desc, 'MolCoord')` の
  `objClass` で表す。派生の判定は `refs.ts` の `isObjectOfClass` で、C++ の `getClassName` は自分の
  class しか返さないため、生成 wrapper の継承 (`class AnimMol extends MolCoord`) を
  `ctx.svc.isInstanceOf` (`CueMol.isInstanceOf`、`wrapper_map` の class への `instanceof`) で見る。
  - 命名の規約: object を指す引数・型・文言では `molecule` / `mol` を使わず、`objId` と qif の class
    名 (`MolCoord`) で書く。qax のマクロの `<param type>` も qif の class 名にする。ただし、`MolCoord`
    の object でなければ意味が無い (または `MolCoord` に限っている) 機能の名前には `mol` / `molecule`
    を使ってよい (例: op `merge_molecules`、help の分類 `Molecule editing`、`isMolecule`)。
- **selection**: native・agent・MCP は CueMol の選択式をそのまま受け、PyMOL 構文への翻訳 (`sel/`) は
  通さない。PyMOL の選択式を受けるのは PyMOL dialect だけ。

## 3. Op

```ts
defineOp({
  name, description, params, mutates,
  toolNote?,                   // モデルにだけ見せる文 (tool と MCP の説明で description の後に足す)
  expose: { tool: 'core' | ToolsetId | false, console: boolean },
  aliases?: [{ name, fixed?, defaults?, order?, summary?, group? }],
  group,                       // help の分類 (OP_GROUPS)
  outsideTxn?(args): boolean,  // txn の外で走らせる (例: .qsc の load)。console の文字列でも JSON の値でも呼ばれる
  needsScene?: false,          // scene が無くても走る (scene タブの op)。呼び出し元は scene を作らず txn も開かない
  format?(data): string[],     // console での表示 (無ければ汎用の key: value 表示)
  run(ctx, args, oc: OpContext),
})
```

- `description` は agent・MCP の tool 説明と console の help で共通。モデルにだけ向けた文 (console に無い
  `capture_view` を勧める文など) は `toolNote` に書く。tool の説明は `toolDescription(op)` (description の後に
  空行を挟んで toolNote) で、console の help と Summary は `description` だけを使う。
- alias の `group` は、op と別の主題で探されるもの (`set_bgcolor` は `set_prop` の alias だが `viewing` に出す)。
  省くと op の `group`。
- `OpContext` は `sceneId` / `viewId` / `callId` / `markMutated` / `noteStream` / `streamId` と、
  UI を持つ呼び出し元だけが渡す `openScene`、中断を伝える `cancelled()`、書き込み先の制限
  `fileAccess` (`'any'` = console と MCP、`'requested'` = agent で `requestedPaths` (依頼文に書かれた
  path) と desktop、既定は desktop のみ。`catalog/outputFile.ts`)。
- window に頼む口 `window` (`catalog/windowHost.ts`): scene タブの一覧・作成・切り替え・閉じる、と
  `.qsc` を開く。worker が `WINDOW_REQUEST_CHANNEL` で要求を push し、core の `WindowHostResponder`
  (`plugin-host/`、`App` に 1 つ) が `useSceneTabs` / `useOpenSceneFile` で処理して `windowReply`
  service で返す。reqId ごとの promise で待つ。scene タブの op (`catalog/ops/sceneTabOps.ts`、
  toolset `scene`、`console: false`) がこれを使い、作成・切り替えの後は `retarget(sceneId, viewId)` で
  呼び出し元に以後の対象を伝える (agent は turn の対象を移す。MCP は call ごとにアクティブなタブを
  見るので要らない)。console は同名の builtin を持つ (§5) ので、これらの op は出さない。
- op の名前と引数は型でつながっている (`catalog/opArgs.ts` の `OpArgsMap`: op 名 -> 呼び出しの引数。
  `null` を取れる引数は省略できる)。service が記録する `recordOp` と、console の dialect が op を呼ぶ
  `runOp` はこれを受けるので、op の名前や引数名を変えると、ずれた箇所が compile error になる。
  map は `defineOp` が残す名前の literal と `CORE_OPS` から導く。plugin の op は、登録する一覧の隣で
  `PluginOpArgs` を declaration merging で広げて加える (`mdtools/worker/trajOps.ts`)。
- `invokeOp` が唯一の実行入口: selection 引数を実行前に検査し (どの呼び出し元でも同じ)、throw を
  失敗に変え、成功した `mutates` op で `markMutated` を呼ぶ。
- 引数の読み方: console は文字列を、MCP と agent は JSON を、それぞれ型に読んでから同じ `checkArg`
  (`catalog/argValues.ts`) で検査する。整数に 1.5、真偽値に `maybe` は、どちらから来ても断る。
  文字列の真偽値・数値は `parseBoolText` / `parseNumberText` (空は数値にしない) で読み、property 値・
  アニメーションの property・reader のオプション・PyMOL dialect も同じ関数を使う。
- MCP と agent の JSON の引数では、省略できる引数の文字列 `"null"` を null と同じに読む
  (`readToolArgs(op, input, { nullString: true })`)。モデルは nullable の引数の null を文字列で書くことがあり、
  自由な文字列の引数ではそれが名前として通ってしまう (`preset: "null"`)。qax の再生はこれをしない
  (記録の `"null"` は op が実際に受け取った値)。console の native で引用符の無い `null` を省略とするのと揃う。
- 入力ファイルのパスは `callerPath` (`catalog/outputFile.ts`) で絶対パスにする: `~` は home、相対は
  desktop から (console は自分の cwd で解決済み)。出力の `outputPath` と同じ基準。
- 一覧の番号は 1 から (`worker/shared/numbered.ts` の `numbered` / `pickByNumber` / `checkPosition` /
  `findBySpec`)。よく出る失敗の文言は `catalog/errors.ts`。
- `runInTxn` が txn 規則: 変更があれば (途中で失敗しても) commit、無ければ rollback
  (空 commit は redo を消すため)。agent の 1 turn、console の 1 submit がそれぞれ 1 txn。
  `outsideTxn` の op は `runExclusive` で txn の外で走らせるが、その間も `txnBusy()` は busy を返す
  (scene の保存・open の途中に他の編集が割り込まないように)。
- 結果は op の値をそのまま返し、表示は呼び出し元が決める (agent / MCP は JSON、console は `format`)。
- 後から足す機能のための前提: 実行は `invokeOp` 以外から呼ばない (操作の記録や入れ子の管理を
  ここに足す)。params の順序と型は catalog に残す (引数から command 文字列を組み立て直せるように)。

## 3.0 `run` に書くもの

`run` は GUI と同じ service を呼ぶ。`run` に書くのは、その呼び出しの前後だけである:
引数の検査 (console や model が渡す text の読み取り、引数の組み合わせの拒否)、省略時の値、
失敗の説明 (model に次の手を教える文)、結果の整形。仕事そのもの (scene を変える処理) を `run` に
書くと、GUI と console で結果が食い違う。2026-12 に `run` が 16 行以上の 30 個を読んだ時点で、
仕事を自前で持つ op は無かった。

op は file ごとに `XXX_OPS` の配列で並べ、`catalog/index.ts` の `CORE_OPS` がそれを連結する。
この順序が tool と console の command の並びになるので、file を分けるときも配列の順は保つ
(`editOps.ts` の `EDIT_OPS` は、`rendererEditOps.ts`・`paintOps.ts`・`exportOps.ts` の op も
元の順で並べている)。

どの op も、実物の engine で 1 回は実行される (`worker/integration/ops.itest.ts`)。op を足したら
`opMatrix.ts` に行を足す ([react-gui-layering.md](react-gui-layering.md) の「実物の engine を通る結合テスト」)。

## 3.1 何を op にするか

- **基準**: ユーザーが「〜して」と頼む単位の操作。GUI 内部の補助は op にしない: マウス操作の補助
  (`naviHover` / `measurePick` / `rectSelect` など)、名前の提案 (`propose*`)、dialog の初期値
  (`get*Info`)、`drainLogMessages`、`cancelAllJobs`。
- `undo` / `redo` は op にしない。console では builtin、agent では turn 単位の txn と衝突する。
- console 自身の機能 (`cd` / `pwd` / `ls` / `run` / log / `help`) も op にせず native dialect の
  builtin にする (agent / MCP は使わない)。
- **置き場所** (agent): よくある依頼の最初の step で要るもの、頻繁に使い無いと別の tool で代用されるもの (slab だけ変えたいのに
  `focus_selection` で中心とズームまで変える、など) は `core`。それ以外は toolset。`core` が上限
  (`MAX_TOOLS`) に当たっているときは、使用頻度の低い `core` を toolset に移してから足す。
  toolset は 1 つ 10 本前後に保ち、大きくなるものは一緒に使う単位で分ける (`view` と `camera`、
  `anim` と `anim_edit`、`style` と `style_sets` など)。toolset 側は有効にしたときだけ見えるので、
  dialog 由来の重い操作 (Tools 系・アニメーション編集・形式ごとの load) も toolset に入れて agent に出す。
  txn の外で走る op (`save_scene` は core、`clear_undo` は toolset) も agent に出る (agent の turn は txn を区切って実行する)。
- console には toolset に関係なく全ての op が出る (`expose.console`)。例外は `capture_view`
  (画像はモデルに見せるもので、console には出す場所が無い)。

## 4. AI agent への公開

- `expose.tool: 'core'` は常に渡す (上限 22、`MAX_TOOLS`。選び方は [ai-agent-plugin.md](ai-agent-plugin.md) §5)。
- toolset に属する op は、モデルが `enable_toolsets` で有効にした次の step から渡す
  (`prepareStep` / `activeTools`)。有効化は会話の間続き、履歴から復元する。
- 詳細は [ai-agent-plugin.md](ai-agent-plugin.md) §3.3 / §5。
- tool の規則と selection の早見表は `catalog/guide.ts` (`TOOL_RULES`、`SELECTION_CHEAT_SHEET`) に
  あり、agent の system prompt と MCP の `instructions` が共有する。結果の JSON 化は
  `catalog/toolOutput.ts` の `serializeToolOutput`。

## 4.1 MCP への公開

- `expose.tool !== false` の op を全て MCP の tool として公開する (toolset の段階なし)。
  agent に出る op と同じ (agent は toolset を有効にした後で見える)。
  1 call = 1 undo txn (`MCP: <name>`)、`fileAccess: 'any'`。
- agent の turn・console の submit・MCP の call は `txnBusy()` で排他し、busy なら待たずに断る。
- 詳細は [local-api-server.md](local-api-server.md)。

## 5. Console

**dialect の一覧**: native は console plugin 自身の dialect (`shared/dialectMeta.ts` の `NATIVE_META`)。それ以外は
**dialect ごとの plugin** が足す (`plugins/pymol-console/`、`plugins/chimerax-console/`)。各 dialect は `DialectMeta`
(id・表示名 `label`・prompt・undo label の接頭辞 `txnPrefix`・action log の source `actionSource`・履歴の localStorage
key `historyKey`・script ファイル `scripts: { ext, submit }[]`・`tritium_cli` での色) を宣言する。

- renderer: dialect の plugin は manifest の `contributes.extensions['console.dialect']` に meta を寄与する
  ([plugin の寄与点](tritium_plugin/contributions.md) の extensions)。console の `useDialectMetas()` が native と
  **有効な** plugin の meta を並べ、panel (切り替え・prompt・履歴)・`/console/info` の `dialects`・endpoint での
  dialect の検証がそれを読む。plugin をオフにすると、その dialect は panel と `tritium_cli` から消え、endpoint が断る。
  保存された pref が今は無い dialect を指していれば、既定 (native) に落とす。
- worker: dialect の plugin の `worker/dialect.service.ts` の `register` が起動時に `registerDialect` (`dialect-api.ts`) で実装を登録する
  (`dialects/registry.ts`)。worker は plugin のオン / オフを知らず、登録された dialect を全部持つ。undo label・action source・
  script の持ち主 (`scriptOwner`) は登録された dialect の meta から引く。
- 制約: オフの dialect の script (`.pml`) を native で走らせると、「その dialect に切り替えて」と言う
  (切り替え先が今は無いことまでは言わない)。
- dialect を外すのは、その plugin のディレクトリと `plugins/index.ts` の 1 行を消すだけ。console と native には手が入らない。
- dialect の plugin が使える console の内部は `worker/dialect-api.ts` が re-export するものだけ (runtime の型、カンマ文法、
  補完の共通部分、path・opContext・quit・log・help の補助)。eslint が検査する。

**dialect の文法** (`runtime/types.ts` の `DialectSyntax`。どの dialect も必ず持つ): `split` (submit を行に分ける。
script を走らせる行 (`@file`)、断る行 (PyMOL の `/python`)、echo と log に出す表記、scene コマンドの後の残りを
送り直すための原文を持つ `DialectLine` を返す)、`resolve` (コマンド名。runtime は行ごとに、その行を走らせる直前に呼ぶ)、
`bind` (引数を param に。usage の要求とエラーもここ。runtime は走らせる直前に、その行の scene (`BindScene` の
`ctx` / `sceneId`) を任意の 3 番目の引数で渡す。scene によって文法が変わる dialect (ChimeraX は scene の名前付き
selection を selector として読む) のため)、`complete` (Tab。書き戻しの文法も dialect)。runtime と completion service はこれを呼ぶだけで、
どの dialect の文法も既定にしない。runtime がコマンドについて知るのは `ConsoleCommand` の flag だけ:
`undoStack` (lone の undo / redo を txn の外で)、`unlogged` (log に書かない)、`scriptParam` (`run file` の
引数。lone の qax なら action ごとに 1 txn で再生)。別の dialect の script (拡張子で `scriptOwner`) は、
`<file> is a <label> script; switch the console to the <label> dialect to run it` と共通の文言で断る。

**runtime**: 1 submit = 1 txn (label は dialect の接頭辞 `cmd:` / `pym:`)、失敗で以降を中止。ただし dialect が
「想定内の未対応」と印を付けた結果 (`CmdOutcome` / bind の結果の `unsupported`) と、dialect の `unsupportedCommand` が
理由を返した知らないコマンドは、`Warning: <理由>; skipped` と出して飛ばし、残りを実行する (txn はそのまま 1 つ。
今これを使うのは ChX: [console-chimerax-dialect](console-chimerax-dialect.md) §1)。
lone `undo` / `redo` と `outsideTxn` のコマンドは txn の外、script は最大 8 段のネスト、Stop で
ダウンロードも中断。`outsideTxn` のコマンドは他と同じ行・script に置けない (`Error: this <name> must be the
only command on the line; run it on its own after the script`) が、op が `deferAtEnd` を持つもの
(`save_scene` だけ) は投入の**末尾**に置ける: runtime はそれを txn の commit 後まで持ち越して順に実行する
(`runtime/standalone.ts` の `runDeferred`)。図を作って保存するまでを 1 本の script にするため。
- 持ち越した後に通常のコマンドが来たら `must come at the end of the script` で止める。判定は
  「持ち越しが空でない状態で通常のコマンドが来た」なので、入れ子の script でも投入全体の末尾かで決まる
- txn が失敗・中断したら持ち越しは実行しない (保存しない)
- qax の中 (`<cmd>`) では持ち越さず従来どおりエラー。qax を単独で流す経路は txn ごとに実行し、
  持ち越しを実行する箇所を通らないため。持ち越しがある状態で qax を実行するのも同じ理由で断る
- シーンファイルの `load_file` は持ち越さない: worker は `openScene` の要求を返すだけで、窓が開くのは
  応答の後なので、後続の `save_scene` が開く前のシーンを保存してしまう
terminal からは thin client `tritium_cli` で同じ runtime を使える (作業ディレクトリは client 側。
[local-api-server.md](local-api-server.md) §5)。

**native dialect** (既定。prompt `CueMol>`):

- コマンドは `CONSOLE_COMMAND_OPS` から生成する。op 名 (`set_visible`) と各 alias (`show` / `hide`)
  の両方で呼べる。alias は 1 つの op を呼ぶ別名で、引数を固定 (`fixed`。引数一覧に出ず、指定できない)・
  既定 (`defaults`)・並べ替え (`order`) できる。ユーザー定義のコマンド列とは別物。
- 引数は PyMOL と同じくカンマ区切り (`zoom 1crn, chain A and resid 10:20`)。selection が空白を
  含むため、空白区切りは採らない。括弧と引用符の中のカンマは区切りにしない (`parser/parseArgs.ts`)。
- param の説明は JSON の呼び出し元に合わせて書く (`Null leaves it.`、`[x, y, z]`) ので、console もその書き方を
  受け付ける。省略できる引数に引用符なしの `null` を書くと省略と同じ (bind 直後の文字列で判定するので、
  引用符付きの `"null"` は `null` という名前のまま)。数値の並び (vec3 / quat) は `x y z` と `[x, y, z]` の
  どちらでも書ける。逆向きに、記録や Copy as commands でコマンドを書き出す `quoteArg` (`catalog/cmlFormat.ts`)
  は文字列の `null` を引用符で囲む。
- 引用符の中では、`\` の次が `"` `'` `\` のときだけエスケープとして読む (`'it\'s "B"'`、`"it's \"B\""`)。
  `'` と `"` の両方を含む名前を書くための規則で、native だけが持つ (`commaSyntax` の `quoteEscapes`。PyMOL の
  文法にエスケープは無い)。それ以外の `\` は文字のままなので、引用符の中の Windows の path は変わらない
  (`"C:\dir\x.pdb"`)。引用符の外の `\` も文字のまま (list の引数だけは下記の zsh の規則)。読む側は
  `splitCommands` (`;` の分割)、`scanArgs` (引数の切り出し)、`opensGroup` (補完)、`unquoteArg`、
  `splitPathWords` (list の語) で、書く側は `inQuotes` (`catalog/cmlFormat.ts`): 引用符で囲むとき、閉じて
  しまう引用符と、エスケープに読まれてしまう `\` (引用符か `\` の前、末尾) にだけ `\` を付ける。
- 行の読み方は dialect ごと (`ConsoleDialect.syntax`、下記)。native と PyMOL はカンマ文法 (`parser/commaSyntax.ts`)
  を、引数の割り当て規則だけ変えて使う (`rule`、`parser/bindArgs.ts` の `assignArgs`):
  - native は **Python の呼び出しと同じ**: 位置引数は先頭から順に埋まり、名前付き (`name=value`) の後には書けない。
    同じ引数を 2 回書くとエラー。
  - PyMOL dialect は PyMOL のまま: 位置引数は名前付きも数えた全体の番号の引数に入り、重複は後勝ち、LEGACY 展開あり。
- コマンド名も dialect ごと (`commaSyntax` の `exactNames`): native は**正式名 (op 名か alias) の完全一致だけで実行**し、
  省略形 (一意な前方一致 `sho`、`_` の省略 `s_n`) は実行せずに `Error: unknown command: "open" (did you mean
  open_log?)` と候補を出す。別の dialect のつもりで打った動詞 (`open 1a0m 1crn`) が、その動詞で始まる唯一の
  コマンド (`open_log`) として走り、`1a0m 1crn` という名前の log を書いたことがあるため。省略形は Tab の補完で
  使える (補完の規則は変えない)。PyMOL dialect は PyMOL のとおり省略形で実行する (PyMOL の script が使う)。
- 主な alias: `show` / `hide`、`select`、`zoom` / `center`、`turn`、`view` / `slab` / `fit_slab`、
  `load` (`.qsc` は panel が開く) / `fetch`、`set` / `get` (property path)、`set_bgcolor`、`props`、`scene`、
  `count`、`delete` / `rename` / `retype`、`render` (ray tracing / GI。Stop で中断)、
  `save` / `write`、`save_view` / `restore_view` / `cameras`、`projection` / `pan` / `focus`、
  `contour`、`define`、`style`。
- Tools メニューの dialog に当たる `calc_elepot`・`cut_surface`・`clip_renderer`・`list_morph_frames` /
  `add_morph_frame` / `remove_morph_frame`、アニメーション編集の `list_anims` / `add_anim` /
  `set_anim_prop` などは、agent では toolset `tools` / `anim_edit` に入る。
- `show` / `hide` は `set_visible` の alias。CueMol では renderer が表現なので、PyMOL の `show`
  (表現を足す) と意味が衝突しない。
- console 自前の builtin: `cd` / `pwd` / `ls` / `run` / `open_log` / `close_log` / `log` /
  `undo` / `redo` / `help`、scene (タブ) の `list_scenes` (短縮形 `scenes`) / `create_scene` /
  `switch_scene` / `close_scene` ([local-api-server.md](local-api-server.md) §5.2)、undo の各項目が実行した op を
  出す `list_actions` と、それを qax ファイルに書き出す `export_actions`。script は qax (`.qax`、XML) で、
  `run x.qax` は action ごとに 1 txn で再生する。`open_log` も qax で書く。それ以外の拡張子のファイルは
  コマンド行のテキストとして読む ([action-log.md](action-log.md))。
- `quit` / `exit` (両 dialect 共通。`runtime/quitCommand.ts`。`exit` は引数を取らない `quit`): app を終了する。worker は
  scene コマンドと同じく `requestScene({ op: 'quit', force })` で panel に渡し、`runSubmission` が
  `IPC.APP_QUIT` で main (`main/appQuit.ts`) に頼む。Cmd+Q と同じ保存確認を出し、`force` (`true` /
  `--force` / `-f`) なら確認なしで終了する。後続のコマンドは捨てる。script (`run` / `@file`) 内では使えない。
- `help` は主題 (op の `group`、`OP_GROUPS`) の一覧だけを出し、`help <subject>` (`help animation` など) で
  その主題のコマンドを、`help <command>` で書式と引数を出す。出力は Markdown
  ([console-help-markdown.md](console-help-markdown.md))。
- 結果は op の `table` (Markdown の表。[console-help-markdown.md](console-help-markdown.md))、無ければ `format`、
  それも無ければ `formatData` (key: value、名前の列は折り返し、最大 40 行)。
- node (object / renderer / node) と property path の引数は、`load` のパスと同じく空白区切りの列
  (`runtime/paths.ts` の `splitPathWords`。空白を含む名前は `my\ mol` か引用符)。
  `hide 1crn 2abc/cartoon1`、`set 1crn/simple1.width 2abc/simple1.width, 0.5`。
  語が 1 つでパターンでなければ今までどおり 1 回だけ実行し、失敗はエラー。
  記録した action を console の行として見せる `cmlFormat.ts` は、これらの値に空白や名前の `*` / `?`
  があれば引用符で囲み、貼り戻しても 1 つの node として読まれるようにする。
- 語が 2 つ以上か、パターン (§2 名前の解決) を含むと、指す node ごとに op を 1 回ずつ実行する
  (`fromCatalog.ts` の `readTargets`。node 引数は `#uid` に置き換えて、名前で書いたときと同じ
  `readConsoleArgs` -> `invokeOp` を通す。property path は記録に uid が残らないよう `recordedPath` で
  書いた path (`1crn/simple1.width`) に置き換える。読み直して別の node になるときだけ `#uid.prop`)。
  - ある node で失敗したら `<path>: <error>` の warning を出して残りを続け、コマンドは成功扱い
    (行の後続コマンドも script も止めない)。一致しないパターンは `no matches found: <pattern>` の warning。
  - 出力のある op は、node ごとに `<path>:` の見出しを付ける。
  - 複数の対象を指せるのは 1 コマンドに 1 引数だけ (2 つあれば直積になるので断る)。
  - 対象は実行前に全部決める。途中で消えた node (group ごと消した子など) は、その回が失敗して warning になる。
  - undo は submit 全体で 1 txn のまま。記録は node ごとの op になる ([action-log.md](action-log.md))。
- `load` / `load_*` の `path` は空白区切りのパスの列で、パターン (`*` / `?`) も書ける
  (`load *.pdb ~/pdb/1c*.pdb`。書式と Tab は [console-completion.md](console-completion.md))。
  - 実行時に展開し、ファイルごとに op を 1 回ずつ実行する (上と同じく失敗は warning)。一致しない
    パターンは `no matches found: <pattern>` の warning。書き出す側の path は 1 つのパスのまま。
  - 空白を含む名前は引用符か `\ ` で書く (以前は引用符なしで書けた)。
  - `.qsc` は txn の外で開くので、パスを 1 つだけ書いたときにしか開かない。パターンや列の中の
    `.qsc` は warning を出して飛ばす (`outsideTxn` には列を「パスなし」として渡す)。
- **Tab 補完** (dialect の `syntax.complete`。カンマ文法は `parser/commaComplete.ts`、文法を持たない共通部分は `completion/engine.ts`。候補の返し方と client 側のメニューは [console-completion.md](console-completion.md)):
  - 入力途中の行を実行時と同じ規則で読む (`scanArgs` の partial、`assignArgs`)。書きかけの括弧の中は 1 つの引数。
  - その位置に書けるものを全部出す: 次の位置の引数の値と、まだ書いていない引数の `name=` を、見出しを分けて一覧する。
    `name=` を書いた後はその引数の値。native で名前付きの後は `name=` だけ。
  - 値の候補源は param の意味型から (`fromCatalog.ts` の `completionOf`): enum 値、object / renderer / node 名、
    selection (scene と app の名前)、色、renderer type (object、renderer、読み込むファイルの reader、分子)、
    property path (階層ごと)、property 値、ファイル (path 型)。前の引数は名前で受け取る (`SourceContext.bound`)。
  - 候補は文字列か `CompletionItem { text, then }`。確定後に付ける区切りは候補ごと: `name=`・`obj.`・ディレクトリは
    何も付けず、値は引数が残っていれば `, `。何も入力していないときに候補が `name=` 1 つだけなら、書かずに一覧する。
  - 照合は引数全体を先に、それで始まる候補が無ければ最後の単語 (空白・カンマ・括弧の後)。
  - 候補が無いときのファイル名 fall back は PyMOL dialect だけ (`commaSyntax` の `fileFallback`)。native は path 型の引数だけがファイルを出す。

**PyMOL dialect** (prompt `PyM>`): 従来の pymconsole のコマンド。PyMOL の名前・引数・選択式
(CueMol 式へ翻訳) と `pym:<rep>` 規約はこの dialect の中に閉じる (詳細は
[console-pymol-dialect.md](console-pymol-dialect.md))。
コマンドは PyMOL の引数と文言のまま、書き込みをすべて op で行う (`runOp`、ChimeraX dialect と共通の入口。
native の生成コマンドは通らない)。worker service は読み取りにだけ使い、eslint が許可リストで検査する。
`ray` は native の `render_image` で一時ファイルに描き、undo 位置とカメラを署名として覚える。
直後の `png` (幅・高さ指定なし) は、署名が変わっていなければその画像を書き出す。`png ..., ray=1`
はその場で ray tracing する。

**panel**: toolbar の CueMol / PyMOL 切り替え、または `native` / `pymol` と打つと切り替わる。
選択は plugin preference (`console.dialect`)、履歴は dialect ごと (PyMOL は旧 key を引き継ぐ)。`Ctrl-R` で履歴を検索できる ([console-history-search.md](console-history-search.md))。

## 5.1 コマンド名の規約

op 名 (= console のコマンド名、MCP と agent の tool 名) と alias は次の規約で付ける。
`plugins/console/worker/dialects/native/naming.test.ts` が動詞と `help` の分類を検査する。
語順を `名詞_動詞` にしないことで失う「同じ対象の op が Tab 補完で並ぶ」性質は、`help` の主題
(`OP_GROUPS`) で補う。

- **op 名は `動詞_目的語`** (snake_case): `list_cameras`、`add_paint`。`名詞_動詞` (`anim_add`) や
  名詞だけ (`scenes`) の op 名は付けない。目的語が自明な固有の動作は動詞だけ (`superpose`、`animate`)。
- **動詞の語彙**:

  | 動詞 | 意味 |
  |---|---|
  | `list` | 複数のものを一覧する (目的語は複数形) |
  | `get` | 1 つのものの状態や値を読む |
  | `set` / `reset` | 既にあるものの属性を書き換える / 既定値に戻す |
  | `create` / `delete` | scene の node (object・renderer・group・camera・scene) を作る / 消す |
  | `add` / `remove` | あるものの中の項目 (bond・paint・アニメーション要素・morph frame・相互作用) を足す / 除く |
  | `move` / `rename` | 並べ替える / 名前を変える |
  | `clear` | 中身を全部消す |
  | `apply` | 名前の付いたもの (style・camera) を当てる |
  | `load` / `save` | CueMol のファイルを読み書きする |
  | `export` | 画像や他の形式に書き出す |
  | `fetch` | ネットワークから取ってくる |
  | `calc` / `recalc` | 計算して結果を作る / 作り直す |
  | `show` / `hide` | 表示する / 隠す (この意味だけ。情報の表示には使わない) |

  固有の動詞 (`superpose`、`measure`、`merge`、`cut`、`rotate`、`pan`、`focus`、`center`、
  `recenter`、`orient` (主軸を画面の軸に合わせる)、`analyze`、`render`、`animate`、`renumber`、`define`、`count`、`capture`、`convert` (object の型を変える)、`copy` / `paste` (node の XML を取る / その XML から足す)、`reload` (元のファイルから読み直す)、`quit` / `exit` など) は、
  上の動詞と意味が重ならないものに限って使う。`make` / `gen` / `new` (→ `create`)、
  `compute` / `regen` (→ `calc` / `recalc`)、`change` / `update` (→ `set`)、一覧の `get` (→ `list`) は使わない。
- **目的語**: `scene`、`object`、`renderer`、`group`、`camera`、`view`、`prop(s)`、`selection`、
  `paint`、`anim`、`morph_frame`、`map_contour`、`surface`。分子に限るものは `mol` を付ける
  (`set_mol_selection`) が、chain / residue には付けない (`list_chains`)。
- **alias** (console だけの短縮形。MCP と agent には出さない):
  - 1 語の動詞 (`load`、`save`、`write`、`delete`、`select`、`focus`、`turn`、`render`、`count`)。
  - 名詞だけの alias は「引数なしで表示、引数ありで設定」するものに限る (`scenes`、`cameras`、`props`、
    `scene`、`view`、`slab`、`projection`、`style`、`contour`)。作成や書き出しに名詞の alias は付けない。
  - op 名と同じ形 (`動詞_目的語`) の alias は、汎用の op の特定の使い方を別の主題に出すときだけ
    (`set_bgcolor` = `set_prop` の path が `bgcolor`。help の View に出す)。
  - PyMOL の語 (`ray`、`png`) は PyMOL dialect が持ち、native には入れない。

## 6. 未対応 (範囲外)

- GUI の操作のうち op の組み合わせで表せないものは agent / console / MCP から使えない。主なもの:
  renderer からの style の作成、同じ scene の 2 つ目の view、動画のレンダリング、対称分子の原子への Center。

採らないと決めたもの:

- ServiceMap から tool を自動生成すること (service の形が UI 都合で、説明文が無く、数も多い)。
- CmdId (GUI のコマンド) との共通化 (renderer 側の UI handler で層が違う)。
- session をまたいで一意な UID (ref は名前と `#uid` で解決し、名前が重複したら失敗させる)。
- MCP でディスクに触れる tool の確認ダイアログ / ディレクトリ制限 (localhost + token で守り、`fileAccess: 'any'`)。
- stdio の MCP server。

### Tools 系の op (`ops/apbsOps.ts`, `ops/toolOps.ts`。console と MCP)

- `calc_elepot`: APBS の job (pdb2pqr -> apbs、外部プロセス) を dialog と同じ service で
  起動し、終わるまで待つ (`waitForApbsJob`、Stop で kill)。実行ファイルのパスと既定の force field は
  Settings の値を `ApbsConfigProvider` が worker に送っておいたもの (`setApbsDefaults`、
  `services/apbs/defaults.ts`)。他の値は dialog の既定 (温度 298.15、誘電率 78.54 / 2.0)。
- `cut_surface`: view の前面 slab 面で分子表面を切る (Mol surface cutter)。
- `clip_renderer` / `remove_clip_plane`: renderer に clipping plane を固定する・外す (object は書き換えない。
  [renderer-clip-plane](renderer-clip-plane.md))。
- `list_morph_frames` / `add_morph_frame` / `remove_morph_frame`: 分子の morphing frame の一覧・追加 (PDB ファイル
  または scene の分子から。普通の分子は先に MorphMol に変換され uid が変わる)・削除。再生の設定は
  Animation panel。
- `set_secondary_structure` は再計算に dialog の `ignoreBulge` / `helixGapAngle` も取る。
- `convert_to_morph objId`: MolCoord を MorphMol に変える (Morph dialog の Convert)。

### アニメーション編集の op (`ops/animOps.ts`。console と MCP)

Animation panel と element inspector が使う service をそのまま呼ぶので、undo の単位も panel と同じ。
再生・停止・時刻移動は既存の `animate`。

- `list_anims`: 長さ・再生状態・loop・開始カメラと、要素ごとの番号 (1 から)・名前・型・`#uid`・
  絶対時刻 (相対時刻と追従先)。時刻の参照が解決しないときはその理由。対象 (`rend` / `endcam` / `mol`)
  が今のシーンで解決しない要素には `[No renderer "x".]` などを添える (保存後に renderer を消した場合など、
  再生しても何も起きない要素)。
- `list_anim_props element` (`anim_props`): 要素の property を `set_anim_prop` の名前と型で並べる表
  (読んだ行をそのまま書き戻せる)。`startMs` / `endMs` は `set_anim_time` で書く相対時刻。見つからない対象には
  `not found` を添える。inspector の読み出し (`getAnimElementDetail`) を使い、専用の inspector 欄の無い
  `RealPropAnim` (`rend` / `startValue` / `endValue`) と `RendXformAnim` (`rend`) も読む。
- `add_anim type [, name] [, before]`: `spin` / `camera` / `show` / `hide` / `slidein` / `slideout` /
  `mol` / `wait`。直前の要素に追従する (panel の追加と同じ)。
- `remove_anim` / `move_anim element, by|to|end` / `set_anim_time element, startMs, endMs` (追従先からの相対 ms)。
- `set_anim_prop element, prop, value`: inspector で書ける property (`name`、`timeRefName`、`disabled`、
  `quadric`、`angle`、`axis` (`"0 1 0"`)、`endcam`、`ignore*`、`rend`、`hide`、`fade`、`tgtAlpha`、
  `direction`、`distance`、`mol`、`startValue`、`endValue`)。値は property の型に変換する。
  `rend` / `endcam` / `mol` は名前を再生時と同じ解決で確かめ、無ければエラーにする
  (`services/anim/targets.ts` の `findMissingTarget`。C++ は名前を持つだけで再生時に引くので、打ち間違いは
  黙って何も再生しない)。`rend` はカンマ区切りの `obj/rend` か object 名なしの `rend`
  (`Object::getRendByName` / `Scene::getRendByName`。renderer group も引ける)、`endcam` は scene のカメラ、
  `mol` は MorphMol の object。空は「なし」として通す。あとから作る renderer を先に指定したいときは
  検証しない `set_anim_generic_prop` を使う。
- `set_anim_options [loop] [, startCamera]`。
- 要素は `list_anims` の番号、`#uid`、名前で指定する (同名が複数なら番号か uid を求める)。
  `list_morph_frames` などの番号も同じく 1 から。
- `set_anim_generic_prop element, prop, value` / `reset_anim_prop element, props`: 上の一覧に無い property (Inspector の generic tab) の書き込みと既定値への reset。

### GUI の編集操作の op (`ops/editOps.ts` ほか。console と MCP)

dialog・context menu・panel が使う service をそのまま呼ぶ (undo の単位も GUI と同じ)。一覧は 1 から番号を振る。

- `reset_prop path` (inspector の Reset。`node.*` で Reset all = 変更済みで既定値のある property を 1 txn で)、
  `clear_undo` (Edit > Clear undo data。txn の外で実行)
- `renumber_residues objId, shift|start, value [, selection] [, renumber]`、`add_bond` / `remove_bond objId, A.20.SG A.45.SG`、
  `set_symmetry objId, a, b, c, alpha, beta, gamma, spaceGroup`
- `create_group objId [, name]`、`create_surface_from_map rendId` (map の isosurf のみ)、`recalc_surface surfId [, density] [, backend]`
- `list_interactions` / `remove_interaction rendId, number` (距離・角度・二面角の個別削除)
- `list_paint` / `set_paint` / `remove_paint` / `move_paint` (paint の各エントリー。原子は最初に一致したエントリーの色)、
  `add_paint_at nodeId, selection, color [, at]` (`at` 番の前に挿入、null で末尾)、
  (`add_paint` も含め、paint の op は molecule の selection を変えない。`add_paint` は selection 式を
  paint service (`paintRendererSelection` / `paintObjectSelection` の `selStr`) に直接渡し、原子に当たるかを
  先に確かめてから、配色が `PaintColoring` でないときだけ切り替える。判定は配色の class だけで行う: Paint
  メニューの判定 (`getRendererPaintInfo`) は molecule の選択が空だと偽になるので、それを使うと 2 回目の
  `add_paint` で配色が作り直され 1 回目の色が消える。GUI の Paint メニューは従来どおり今の選択を塗る)、
  `set_multigrad_nodes rendId, nodes` (`"-1 blue; 0 white; 1 red"`)
- `set_scalar_scheme rendId, scheme` / `list_scalar_paint` / `add_scalar_paint` / `set_scalar_paint` /
  `remove_scalar_paint` (`ops/scalarOps.ts`。原子ごとの球の半径・tube の太さ。
  [atom-scalar-scheme.md](atom-scalar-scheme.md) §5)
- `set_atom_label objId, atoms, on` (原子 1 つの名前ラベル)、`set_atom_labels objId, selection, format, rendererName` (selection の原子すべてに書式付きの名前ラベル。format が null なら外す。rendererName の `*namelabel` が無ければ DefaultLabel の style で作る。null は navigate tool の名前の無い renderer。PyMOL の `label`)、`measure_selections objId, selections, label` (selection どうし。`"a; b"`)、
  `measure_geometry` の `atomObjects` (2 つ目以降の原子の object。object をまたぐ計測)
- `show_unit_cell objId`、`create_symmetry_copy objId, matrix, name, ...` (4x4 行列を行ごとに 16 個。renderer の引数は `create_renderer` と同じ)
- `move_node nodeId, by|to|end` (object は scene の中、renderer はその object の renderer の中で数える)、
  `set_render_settings settings` (`"key=value; ..."`)
- 並べ替えの op (`move_node` / `move_paint` / `move_anim` / `move_camera`) の行き先は、`by` (今の位置からの段数。負が上。端で止まる)・`to` (1 始まりの番号)・`end` (`top` / `bottom`) のどれか 1 つで指す (`catalog/moveDest.ts`)
- `set_elepot_coloring rendId [, map] [, low] [, high]` (molsurf / dsurface を静電ポテンシャルで色付け)
- `recenter_map rendId` (map を view の中心で描き直す)、`export_scene path [, format] [, width] [, height] [, transparent] [, dpi] [, selection]` (`selection: false` は png に selection の強調表示を描かない。C++ の `ImgSceneExporter` の `showsel` が、描く間だけ `*selection` renderer を `Renderer::setVisible` で隠して戻すので、scene も undo の履歴も変わらない。既定は画面どおり描く)
  (png / pov / stl / mqo)
- camera: `rename_camera`、`move_camera name, by|to|end`、`save_camera` / `apply_camera` の `withVisibility`
  (表示・非表示も保存・適用。適用時は txn を commit する)
- `animate` に `pause` を追加し、`timeMs` は seek のときだけ必要
- camera の visibility とファイル: `set_camera_visibility name, entries` (`"on 1crn; off 1crn/cartoon1"`。
  ここに無い node は camera が覚えない)、`clear_camera_visibility name`、`load_camera_file path`、
  `save_camera_file name [, path]` (null は元のファイル)、`reload_camera name`
- 貼り付け: `paste_node kind, form, xml, target, targetType` (scene tree の Paste。Copy した XML から
  object / renderer / group / style set / camera を足す。名前は貼り付け先で重ならないように付け直す)
- コピー: `copy_node nodeId, nodeType` (scene tree の Copy。object / renderer / group の XML を、`paste_node` に
  渡す `kind` / `form` と一緒に返す。scene を変えないので記録しない)

### style set の op (`ops/styleOps.ts`。console と MCP、help の分類は `styles`)

set は名前で指す。同じ名前があれば scene の set を global (system / user) の set より先に使う。

- `create_style_set name`、`delete_style_set styleSet`、`set_style_readonly styleSet, readonly`
  (変更済みの set は read only にできない)
- `load_style_file path` (scene に read only の set として読む)、`save_style_file styleSet [, path]`
  (null は元のファイルへ上書き)
- Style Editor: `define_color name, color [, styleSet]`、`remove_color` / `remove_selection` / `remove_style styleSet, name`
- `define_color` と `define_selection` の `styleSet` は、その名前の set が無ければ scene に同じ名前で作る。
  null は `default` という名前の set (scene の既定の set。MolSelPane が書き込める set の無い scene に作るのも
  この名前)

### 視点・frame・書き出しの op (PyMOL dialect の op 化で足したもの)

- `set_view` の `rotation`: camera の向きを quaternion `[a, x, y, z]` で書く (param 種別 `quat`。`vec3` と同じく
  console では空白区切りか `[a, x, y, z]`、qax では `a x y z`)。`set_view` (と alias の `view`) の報告は zoom・slab・
  distance・center に加えて `rotation [a, x, y, z]` (小数 4 桁) を出し、そのまま `rotation=` に貼り戻せる。
  camera file (`.qcm`) の `rotation` 属性は x, y, z, w の順で、並びが違う (param の説明に書いてある)。書く順は rotation -> center -> distance -> slab -> zoom
  (`setViewXform`)。C++ の `View::setSlabDepth` が slab をその時点の distance の 2 倍までに切り詰めるので、
  distance を先に書かないと遠い視点の slab が欠ける。
- `focus_nodes nodeIds` (console の `focus`): object・renderer・renderer group を混ぜて、向きを変えずに全部が
  収まるように center・zoom・slab を合わせる (scene tree で複数選択して Focus したときと同じ)。範囲は node ごとに
  `focus_node` が合わせる範囲 (molecule の原子、renderer の selection、map の cell 全体) を view の軸で読んだ
  box (`MolCoord::getFitBoxJSON` / `DensityMap::getFitBoxJSON`) の和で、合わせるのは `View::fitToBox`
  (4 A より細い軸は 4 A に、zoom は幅か高さを view の縦横比で、slab は奥行き)。node が 1 つなら
  `focus_node` と同じ処理。`focus_node` (node 1 つ) は PyMOL dialect が使うので残している。
- `focus_selection objId, selection, zoom` (console の `zoom` / `center`): object の中の selection に視点を
  合わせる (`zoom` false は中心だけ)。object の選択は書き換えず、undo の行も作らない (選択も変えたいときは
  `set_mol_selection` と組み合わせる)。selection が null なら object の今の selection を、文字列から compile
  し直さずにそのまま使う。今の selection が空なら失敗にする (C++ は空の selection を全原子として数えるので、
  そのまま使うと分子全体に合ってしまう)。agent では `core`。
  - 以前は選択を書き換えてから視点を合わせる `center_view` があったが、名前と意味が合わず、null の selection が
    空文字として代入されて選択が消える不具合もあったので、`focus_selection` に一本化した。
- `orient_view objId, selection`: selection の主軸を画面の軸に合わせてから合わせる (`MolCoord.orientView`)。
  `focus_selection` と同じく `mutates: false`、`replay: true`。agent では toolset `view`。
- `set_frame objId, frame`: 複数 frame を持つ object (morph、MD trajectory) の frame を 0 から指定する。範囲外は
  断る。再生と同じく undo の step にしない (`mutates: false`、`replay: true`)。toolset `anim`。
- `save_object` の `selection` / `format` / `link`: selection の原子だけを書く (writer の `sel`)、writer 名で
  形式を選ぶ。`link` (既定 true) は object の参照元を書いたファイルに付け替える (Save as と同じ)。selection を
  付けたときは常に付け替えない (部分のファイルから読み直すと残りの原子を失うため)。
- `create_renderer` の `mapCenterPolicy`: map の renderer を作るときの中心の決め方 (load と同じ値)。

### view property と reader のオプション

- **view property** (View > View property の inspector と同じ generic property bridge):
  - `list_node_props` / `set_node_prop` の `nodeType` に `view` を足した。nodeId は不要で、呼び出し元の view を指す。
  - console では `props view`、`get view.stereoMode`、`set view.centerMark, axis` と書く。property path の補完は先頭で `view.` を出す。
  - `view.` で始まる path は、`view` という名前の object が無いときだけ view を指す (`refs.ts` の `resolvePropPath`)。
  - View の property には既定値が無いので (View.qif の default はコメントアウト)、`reset_prop view.xxx` は断る。
- **ファイルの読み込みと reader のオプション** (`catalog/fileLoad.ts`、`ops/loadFormatOps.ts`):
  - reader の選び方は GUI と同じ規則 (`shared/openFileKind.ts` の `classifyOpenFile`。File > Open・drop と共有):
    scene reader の拡張子なら scene として開く。拡張子を受け持つ reader がちょうど 1 つならそれ、2 つ以上か
    無ければ中身で決める (sniff)。その後は `OpenObjByPath` と同じく、選んだ reader の既定のオプションで `loadObject`。
  - `load_file` (`load`) の引数は `path` / `rendererType` / `selection` / `name` だけで、オプションは reader の既定値。
  - **renderer 未指定の load** (`load_file` / `load_<format>` / `fetch_pdb` / `fetch_url`、PyM console の
    `load` / `fetch` も同じ `buildHeadlessFileOpenOptions` を通る): `rendererType` も `selection` も null の分子は
    preset `DefaultPymRendPreset` (`data/cuemol3_style.xml`) で描く。現行 PyMOL の `auto_show_classified`
    (load 時に residue を分類して表示を決める) に合わせたもので、protein -> `ribbon` (PyMOL の cartoon にあたる)、nucleic -> `nucl`、
    炭素を含む ligand 残基 -> `ballstick` (Stick style)、炭素を含まない ligand 残基 (イオン等) -> `cpk`、
    水 -> `simple` (結合の無い原子は十字)。group 名は GUI の preset と同じ命名 (`defaultpym_1`)。
    `rendererType` か `selection` を指定すれば従来どおり renderer 1 本、分子でない object はその object の
    既定 renderer (map なら `contour`)。明示の `preset` はこれより優先する。
  - load / fetch の op は、指定した renderer (preset・`rendererType`) を必ず作る (`requireRenderer`。
    `applyRendererArgs` が付ける)。読み取ったオブジェクトがそれを持てるかを、シーンに足す前に確かめる
    (`services/rend/requiredRenderer.ts`。preset はそのクラスの `-rendpreset`、種類はファイルを開くダイアログと
    同じ一覧で、内部用の `*group` は含まない)。持てなければシーンを変えずに失敗し、使えるものを
    `Available: ...` で並べる。シーンに足す前に断るのは、agent のターンのように外側に undo transaction が
    あると、内側の rollback では足したオブジェクトが残るため。確かめた後で作成が失敗したときは、
    オブジェクトを `destroyObject` で消してから失敗する。GUI の読み込みは厳密にせず、renderer が作れなくても
    オブジェクトを残す (DEV_ISSUES 23)。fetch の op の失敗の文言は、ダウンロードの失敗だけに
    `1EMA could not be downloaded:` を付ける。
    PyMOL との差: organic の nb_spheres、50 原子未満 / 50 万原子超の特例、炭素の object 色は無い。
    GUI の File Open は対象外 (履歴の無いときの初期値は `simple` のまま)。
  - オプションを変えるときは形式ごとの op (agent では toolset `formats`)。引数名は `fileOpenTypes.ts` の
    option 型と同じで、null は reader の既定値。
  - 形式ごとの op は 1 op = 1 reader で、上の選び方 (sniff) を使わずにその reader で読む (`fileLoad.ts` の
    `readerTarget`)。読めなければ reader の例外で失敗する (`load_ccp4 f.pdb` → Invalid file format)。
    sniff の誤判定 (CCP4 map が NAMD coor と判定されたことがある) に左右されないため。ただし C++ reader が
    寛容なものは失敗しないことがある (PDB reader は知らない行を読み飛ばすので、`load_pdb f.cif` は object を作る)。
  - `load_file` の `reader` は、sniff を飛ばしてその reader で読む (`readerTarget`。PyMOL の `load ..., format=`)。
    オプションを変える手段にはしない: `rendererType` の候補は、その前の `path` を読む reader の object から作る
    (`fileRendererTypes`) ので、後ろに書く `reader` は補完に効かない。オプションと補完を reader に合わせたいときは
    形式ごとの op を使う。形式ごとの op は path param に自分の reader を持たせ (`path(desc, readerName)`)、補完も
    その reader で引く。
    - `load_pdb` (PDB): `loadModel`、`loadAnisou`、`loadAltConf`、`loadSegid`、`build2ndry`、`autoTopology`
    - `load_mmcif` (mmCIF の座標モデル。structure factor の CIF map は `load_file` か `fetch_map`): `loadModel`、
      `loadAnisou`、`loadAltConf`、`build2ndry`、`autoTopology`
    - `load_mtz`: `columnF`、`columnPhi`、`columnWeight`、`resolutionLimit`、`gridSpacing` (列を指定するとその列を使う)
    - `load_ccp4`: `normalize`、`truncateMin`、`truncateMax` (指定すると切り捨てる)、`mapType`、`subsample`
    - `load_msms` (`vertFile`)、`load_psf` (`coordFile`)、`load_amber` (`coordFile`)
