# AI agent の core tool を選び直す

## 背景

MCP server と AI agent は、どちらも core の op catalog を tool として出していて、出す op は同じ
(`docs/architecture/ai-agent-plugin.md` §5、`local-api-server.md` §3)。agent は MCP と違い、常に
見せる core と、`enable_toolsets` で後から有効にする toolset に分けている。残っているのは core の
選び方の見直し。

## core の選び方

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
    `export_image` (画像の保存)、`create_scene` (「新しいシーンで」)。
  - 出す候補: `list_renderer_types` (renderer の種類を `create_renderer` の説明に書けば要らない)、
    `rename_node`、`set_renderer_type`。
  - 決め方: agent panel で典型的な依頼 (表示を変える、色を塗る、測る、開く・保存する、シーンを
    分ける、アニメーション) を流し、`enable_toolsets` を最初に呼んだ回数が多い toolset の tool を
    core に、一度も呼ばれない core を toolset に移す。
- toolset の説明は、model が有効にする前に読める唯一の手がかり。core から出す op は、その
  toolset の説明に書く (scene タブの op を toolset `scene` に入れたとき、説明に書くまで model は
  「新しいシーンを作る tool は無い」と答えていた)。

使っていない toolset を会話の途中で外すことはしない。外すには、履歴から有効化を復元する今の
仕組み (`toolsetsEnabledIn`) に、何をいつ外したかを決定的に計算する処理を足す必要があり、
その割に、1 つの会話で多くの toolset を有効にすることは少ない。見える数が実際に問題になったら、
下の tool search で対処する。

**provider の tool search を使う (後の段階)**: Anthropic と OpenAI では `enable_toolsets` の
代わりに provider の tool search を使える (OpenAI では toolset を namespace にする、Anthropic では
core 以外を `defer_loading` にする)。model はそういう探し方を学習しているので、選び方は良くなる
見込みがある。Gemini には無いので、`enable_toolsets` は fallback として残す。provider ごとの
コードが増えるので、選び間違いが実際に問題になったら着手する。

## 実装の範囲

- `plugins/agent/worker/tools/` の core の一覧と `MAX_TOOLS`、op の `expose.tool`。
- `catalog/toolsets.ts` の説明。
- `docs/architecture/ai-agent-plugin.md` §5、`op-catalog.md`。

1 PR。provider の tool search は、その後必要になったら。

## 決めたこと

- core: 本数の固定 (21) をやめ、上の規則で選ぶ。toolset をやめて全部 (約 130 本) を最初から
  渡すことはしない (provider の指針の 30-50 本を大きく超え、毎リクエストの入力も増える)。
- 使っていない toolset を会話の途中で外すことはしない。

## 決めること

- core の入れ替え候補。典型的な依頼を流して確かめてから決める。
