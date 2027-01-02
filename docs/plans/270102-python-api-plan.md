# Python のスクリプトを tritium のコマンドにする

[`cuemol` package と同梱のスクリプト](../architecture/python-api.md) は cuetty と pymod で動く。残りは、tritium から
使えるようにすること (PR 2) と、利用者が自分のスクリプトを足せるようにすること (PR 3)。対象は Python 入りの版
([`pybr-plugin.md`](../architecture/pybr-plugin.md) §8) だけ。

## PR 2: tritium との接続

- `PythonBridge` に、コマンドの一覧と、名前と引数 (JSON) を渡して結果を受け取る呼び出しを足す
- `@command` を付けた関数を、型ヒントと docstring から op の定義に直し、op catalog に登録する。console の補完と
  help、マクロ、MCP、AI agent から使える。引数名は機械的に変換する
  (`renderer_type` -> `rendererType`)。object と renderer の引数は型ヒントで見分け、`Id` を付ける (`obj` -> `objId`)
- **登録の時期**: `initCueMol` の後。今の `registerPluginOps` は worker の起動時に呼ばれ、その時点では Python が
  まだ動いていない
- **入れ替え**: 今の `registerPluginOps` は、同じ plugin の op を別の一覧で登録し直すと例外になる。plugin 単位で
  op を入れ替える口を catalog に足す (PR 3 の読み直しでも使う)。core やほかの plugin の op と名前が重なるコマンドは、
  それだけを飛ばして警告する。AI agent の tool 一覧は turn の間に変わらない前提なので、入れ替えは turn の外で行う
- **対象の scene**: 呼び出しのたびに `sceneId` と `viewId` を渡し、その間だけ Python の「現在の scene」にする。
  tritium は C++ の `activeSceneID` を設定していないので、それには頼れない。op の txn もこの scene に開くので、
  別の scene を編集すると undo に入らない
- **`mutates` は常に true**。false のまま変更すると、最後に rollback されて変更が消える。何も変えなかった場合の
  commit は C++ が捨て、redo も残る
- **省略した引数**: 既定値のある引数は `optional` にする。op には null で届くので、渡さずに Python の既定値を使う
- console から Python の式とファイルを実行する
- `PythonBridge` の class が無ければ (標準の版)、何も登録しない

```python
@cm.command
def rmsf(obj: cm.MolCoord, selection: cm.Selection = "name CA", color: bool = True):
    """Per-residue fluctuation over a trajectory."""
```

`Selection` は型ヒントのためだけの名前で、op の `selection` の引数に対応する。この例の op は `rmsf objId, selection, color`。

## PR 3: 利用者のスクリプト

- `~/.cuemol/scripts/` の `.py` を読み、コマンドにする
- 同梱のスクリプトを複製して編集する (利用者の側を優先)、再起動なしの読み直し
- チュートリアル
- scene file に入った Python を自動では実行しない

## 後回し

- グラフと表の表示: [解析 plot の調査](261202-plot-panel-survey-plan.md) に合流する
- 長い計算の中断と進捗の表示。Python は描画と同じ worker で動くので、計算の間は画面が止まる
- 追加の package (`site-packages`) の導入
- ほかのスクリプト: 界面の残基、配列の保存度、pLDDT / PAE、Ramachandran
