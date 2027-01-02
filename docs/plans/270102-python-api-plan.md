# 利用者の Python スクリプトを tritium のコマンドにする

同梱のスクリプトは tritium のコマンドになっている ([`python-api.md`](../architecture/python-api.md) §6)。残りは、利用者が
自分のスクリプトを足せるようにすること。対象は Python 入りの版
([`pybr-plugin.md`](../architecture/pybr-plugin.md) §8) だけ。

## 利用者のスクリプト

- `~/.cuemol/scripts/` の `.py` を読み、コマンドにする
- 同梱のスクリプトを複製して編集する (利用者の側を優先)、再起動なしの読み直し
  (`replacePluginOps` で入れ替える。AI agent の turn の間は行わない)
- チュートリアル
- scene file に入った Python を自動では実行しない

## 後回し

- グラフと表の表示: [解析 plot の調査](261202-plot-panel-survey-plan.md) に合流する
- 長い計算の中断と進捗の表示。Python は描画と同じ worker で動くので、計算の間は画面が止まる
- 追加の package (`site-packages`) の導入
- ほかのスクリプト: 界面の残基、配列の保存度、pLDDT / PAE、Ramachandran
