# Python scripting の残り

`cuemol` package、tritium のコマンド化、利用者のスクリプトは実装済み
([`python-api.md`](../architecture/python-api.md))。残っているのは次の項目で、どれも着手の時期を決めていない。

## グラフの表示

[解析 plot の調査](261202-plot-panel-survey-plan.md) に合流する。表示先ができたら、Python の側は戻り値で plot を
返せるようにする (今は表まで)。これを待っているスクリプト: Ramachandran plot (角度の計算は `ramachandran` に
ある)、AlphaFold の PAE ([PAE の plan](261112-chx-alphafold-pae-plan.md))。

## 長い計算の中断と進捗

Python は描画と同じ worker で、native の呼び出しの中で動く。その間 worker は message を受け取れないので、console の
Stop が届かない。案:

- renderer と worker が `SharedArrayBuffer` の flag を共有し、Stop はそこに書く (message を待たない)
- Python の側は協調的に見る: `Trajectory.iter_pos` の 1 フレームごとと、公開の `cm.check_stop()` /
  `cm.progress(done, total)` で flag を読み、立っていれば例外を出す。任意の時点での割り込みはしない
  (libcuemol2 の呼び出しの途中で止めると、scene が中途半端になる)
- 確かめること: Electron の renderer で `SharedArrayBuffer` が使える条件、flag を addon から libcuemol2
  (plugin の中の Python) に渡す口、進捗を描画と同じ thread からどう画面に出すか

## package の導入

`~/.cuemol/site-packages/` に置いた package は読む。導入は利用者が別の Python の pip で行う。アプリから導入する
コマンドは、同梱の runtime から pip を外してあること、任意のコードの実行になることから、作っていない。
