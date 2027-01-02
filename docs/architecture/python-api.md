# Python API (`cuemol` package)

Python で解析をする人のための package。分子を NumPy の配列で読み、計算し、結果を分子に書き戻して色で見せる。
同梱の解析スクリプト (`cuemol.scripts`) は、そのまま使うものと、自分で書くときの手本を兼ねる。

置き場所は `pymod/python/cuemol/`。pymod (Python module) と [pybr plugin](pybr-plugin.md) (cuetty と、Python 入りの版の
tritium) が同じものを使う。標準の版に Python は無いので、全員に要る機能はここではなく C++ と op に置く。

```python
import cuemol as cm

mol = cm.load_file("1abc.pdb")
ca = mol.select("name CA and chain A")
ca.pos                                   # (N, 3) float64
ca.bfac = ca.bfac - ca.bfac.mean()       # one undo step
ca.residues.set_prop("disp", values)     # every atom of each residue gets the value
mol.create_renderer("cartoon").color_by("disp")
mol.scene.save("a.qsc")
```

## 1. 層と命名

| 層 | 名前の規則 | 互換性の約束 |
|---|---|---|
| `_cuemol_internal` | native module (pymod では `cuemol_internal._cuemol_internal`) | しない |
| `cuemol.internal` | TS の `CueMol` class (`tritium/core/src/cuemol.ts`) と同じ camelCase: `createObj`、`getService`、`createWrapper`、`isInstanceOf` | しない |
| `cuemol.wrappers` | mcwrapgen の生成物 (`src/perl/Pyclass.pm`)。基底は `BaseWrapper`。`cuemol.internal` だけを参照する | しない |
| `cuemol` | class とプロパティは qif の名前、関数は op と同じ名前 | する |

- 引数は snake_case。同じ意味の引数が op にあれば、その名前を snake_case にしたもの (`rendererType` -> `renderer_type`)。
  object と renderer を指す引数は `Id` を除いた名前 (`objId` -> `obj`、`refId` -> `ref`) で、uid ではなく object を渡す
- 公開の class は生成 wrapper を継承せず、`wrapped` に持つ。camelCase の method が補完に混ざらないようにするため。
  公開 API に無い操作は `mol.wrapped` で行う
- **同梱のスクリプトは公開 API だけで書く**。内部の API を使うと手本にならない。足りなければ公開 API に足す
- 失敗は例外。`None` や `False` で返さない
- Python 3.9 でも動くように書く (pymod を使う環境のため。埋め込みの Python はもっと新しい)

## 2. class

- `Atoms` は分子と **原子 ID** の配列を持つ。配列の添字は持たない: 原子を削除すると後ろが詰まり、黙って別の原子を
  読み書きするため。ID は使い回されず、削除の undo でも元に戻る ([`mol-atom-edit-undo.md`](mol-atom-edit-undo.md) §2)。
  無くなった ID があれば、読み書きのときに例外になる
- 実数の属性では、値の無い原子を NaN で表す。NaN を書くと、その原子の属性を消す。`bfac` と `occ` は必ず値が
  あるので、NaN を書くと例外
- `Residues` は (鎖名, 残基番号) ごとのまとまり。残基番号は挿入コード付きの文字列 (`"10A"`)
- `Residues.set_prop` は、元の `Atoms` に無い原子も含めて、残基の**全原子**に値を書く。cartoon は 1 原子から、
  表面は全原子から色を取るので、CA だけに書くと表示によって色が付かない
- 編集は 1 回ごとに undo 1 回。`undo_txn` でまとめると、その間が 1 回になる (入れ子は C++ が外側にまとめる)。
  例外がいちばん外側のブロックを抜ければ元に戻す (内側だけを抜けて途中で捕まえた例外では戻らない)
- `Trajectory.iter_pos` は表示中のフレームを変えずに、各フレームの座標を返す。フレームのある `Trajectory` の座標は
  書けない (`pos` への代入は例外)
- `load_scene` は、埋め込みデータの一部が壊れていれば警告を出し、読めた分だけで開く (警告は object の名前と、
  分子なら何原子中何原子まで読めたかを言う。途中まで読めた分子は消さない: それしか残っていない場合がある。
  `SceneXMLReader.getWarnings()`。tritium の scene を開く処理も同じ口を読む)。
  参照先のファイルが無ければ例外

## 3. 同梱のスクリプト

| スクリプト | 内容 | 手本として見せること |
|---|---|---|
| `color_by_file` | CSV の残基ごとの値で色付け | 値を原子の属性にして配色する |
| `displacement` | 重ねた 2 構造の残基ごとの変位 | 2 分子の対応付けと配列の計算 |
| `rmsf` | trajectory の揺らぎ (選択した原子でフレームを重ねてから測る) | フレームを回す処理 |
| `interface_residues` | ある選択の残基のうち、別の選択 (別の分子でもよい) に近いもの | 原子間距離の計算 (メモリに収まるよう分割する) と、表で返す戻り値 |
| `ramachandran` | 残基ごとの phi / psi | 残基をまたぐ原子の対応付けと二面角 |
| `color_by_conservation` | 配列 alignment (FASTA) の保存度で色付け | 外部のデータを構造の残基に対応付ける (配列を alignment する) |

スクリプトは 1 ファイルで完結させる (利用者のフォルダへの複写がそのまま動くように)。AlphaFold の pLDDT の配色は
スクリプトにしていない: B-factor の配色に gradient を設定する op (`set_multigrad_nodes`) が既にある。

`scripts/` を含む package のファイルは、pymod は wheel に丸ごと、pybr は `src/pybr/CMakeLists.txt` の glob で入る。

## 4. C++ の口

`MolCoord` の配列の method (`src/modules/molstr/MolCoordArray.cpp`)。原子 ID の配列を取り、その順に読み書きする。

| method | 型 |
|---|---|
| `getSelArray(sel)` | int32 の原子 ID |
| `getCrdArrayByID` / `setCrdArrayByID` | 読みは float32、書きは float32 か float64。`xyzxyz...` の 1 次元 |
| `getPropArrayByID` / `setPropArrayByID` | 読みは float64。`bfac`、`occ`、任意の名前の数値の属性 |
| `getPropStrArrayByID` | `name`、`element`、`confid`、`chainName`、`residName`、`residIndex`。NUL 終端の UTF-8 を並べた uint8 |
| `Trajectory.getFrameCrdArrayByID(frame, ids)` | float32。表示中のフレームは変わらない |

- 書き込みは txn の中なら undo に記録し、分子の modified flag を立てる。立てないと、元のファイルへの参照で
  保存されて値が残らない。失敗した書き込みは何も変えない
- 属性として書けるのは実数だけ。整数や文字列には「値なし」を表す値が無い

**配色**: `BfacColoring` の mode `prop` が、`propname` の数値の属性を色に写す (名前は `AtomPropScalar`、
[`atom-scalar-scheme.md`](atom-scalar-scheme.md) と同じ)。色、範囲、auto、gradient は B-factor の配色と共通で、
Color pane の B-factor の画面 (Mode の「Atom property」) と `set_coloring_prop` / `set_multigrad_nodes` がそのまま使える
([`bfac-multigradient.md`](bfac-multigradient.md))。値の無い原子には色を返さず (renderer の `defaultcolor` が出る)、
auto の範囲にも数えない。別の class にしないのは、同じ仕組みと編集画面を 2 つ持たないため。`AtomPropColoring` は
PyMOL session 由来の色コード (整数の属性 `col`) 専用のまま。

## 5. 属性の保存

原子の属性は、分子を `qdfmol` で埋め込んだときだけ残る。

- `SceneXMLWriter` の既定は **QDF1**。QDF0 は分子を PDB 形式で埋め込むので、任意の属性が警告なしに消える。scene が
  覚えている形式と明示した QDF0 は優先し、その場合に属性が残らないのは形式の制限。QDF1 のファイルは CueMol 2.2 では
  開けない
- 一部の原子だけが持つ実数の属性は、持たない原子に NaN を書き、`QdfMolReader` が NaN を飛ばして復元する。真偽値、
  整数、文字列の属性には値なしを表す値が無く、持たない原子は 0 や空文字列として復元される
- trajectory の topology は、QDF0 の scene でも `qdfmol` で埋め込む。フレームは埋め込まない
  ([`md-trajectory-lazy-loading.md`](md-trajectory-lazy-loading.md))

## 6. tritium のコマンド

`@cm.command` を付けた関数は、Python 入りの版の tritium で op になる (console の補完と help、マクロ、MCP、AI agent)。
関数そのものは変わらず、Python からは普通に呼べる。

```python
@cm.command
def rmsf(obj: cm.Trajectory, selection: cm.Selection = "name CA", color: bool = True):
    """Root mean square fluctuation of each residue over a trajectory."""
```

console では `rmsf traj1, name CA`。同梱のスクリプトは 3 つともコマンド。

**引数** (`cuemol/commands.py`): 型ヒントから決まる。

| 型ヒント | op の引数 |
|---|---|
| `bool` / `int` / `float` / `str` | boolean / integer / real / string |
| `Literal["a", "b"]` | enum |
| `cm.Selection` / `cm.FilePath` | selection / path。Python ではただの `str` (`Annotated`) |
| `cm.MolCoord` / `cm.Trajectory` / `cm.Renderer` | object (その class に限る) / renderer |

- 名前は camelCase にし (`renderer_type` -> `rendererType`)、object と renderer には `Id` を付ける (`obj` -> `objId`)
- 既定値があるか `| None` なら省略できる。省略した引数は渡さず、Python の既定値を使う (既定値が無ければ `None`)
- docstring が help と tool の説明になる
- 型ヒントは付けたときではなく一覧を作るときに読む。`str | None` は Python 3.9 では評価できず、pymod での import が
  失敗するため。コマンドにできない関数は、それだけを飛ばしてログに理由を出す
- 名前は ASCII の英数字と `_` だけ。1 つでも外れた tool 名があると、AI の provider が一覧ごと拒否する

**呼び出し**: C++ は `PythonBridge.callFunction` (文字列 1 つを渡して文字列を受け取る) だけを持つ。中身の JSON を
読み書きするのは、Python の `cuemol/host.py` と、tritium の `worker/server/services/python/`。

- **登録は engine の起動の後** (`ServiceModule.engineReady`)。service の `register` の時点では Python が動いていない。
  `replacePluginOps('python', ops)` は plugin 単位で op を入れ替え、名前がほかの op と重なるものは飛ばす。
  `PythonBridge` の class が無い標準の版では何も登録しない
- **対象の scene**: 呼び出しのたびに、渡された view を active にする (scene も active になる)。tritium は C++ の active
  scene を管理していないので、`current_scene()` はこれで決まる
- **undo**: 呼び出し全体が 1 回の undo。失敗すれば元に戻る (1 行に複数のコマンドを書いた場合は、先に成功した分と一緒に
  残る)。op の `mutates` は常に true: false にすると、変更が最後に rollback される。何も記録しなかった txn は C++ が
  捨てるので、redo は消えない。実行の中での `Scene.undo` / `redo` は例外にする
- **戻り値**は JSON にして `result` に、`print` したものは `output` に入る。NaN は null、JSON に無いものは `repr`。
  同じ key を持つ dict の list は、console で表になる (`Op.table` が null を返せば `format` に回る)

**Python を直接実行する op**: `run_python` (短縮形 `py`) は 1 行を実行して値を表示する。`cm` と `np` があり、変数は次の行に
残る。カンマや引用符もそのまま渡すため、op に `literal` を付けてある。`;` は行の区切りのまま。`run_python_file` は
ファイルを実行する。console のスクリプトの入口 (`run x.py`、`@x.py`) も、native dialect では同じ op を呼ぶ
(`ConsoleDialect.runOwnScript`。ほかの dialect は `.py` を断ったまま)。どちらも console だけに出す: 任意のコードの実行を AI と MCP client に渡さない。失敗したときは
traceback を表示する (コマンドの失敗では message だけを返し、traceback はログに出す)。

AI agent では toolset `python` に入る。op があるときだけ、切り替えの一覧に出す (`Toolset.optional`)。

**利用者のスクリプト** (`~/.cuemol/scripts/*.py`、`services/python/userScripts.ts`、`host.load_user_scripts`):
書き方の手引きは [`docs/guide/python-scripting.md`](../guide/python-scripting.md)。

- 起動時に、rc ([`user-dotfiles.md`](user-dotfiles.md)) の前に実行する (rc からコマンドを使えるように)。アプリは
  `loadDotScripts(dir)` で、headless の `tritium_cli` も同じ場所を読む。場所を worker が自分で決めないのは、
  統合テストが開発者の `~/.cuemol` を読まないようにするため
- ファイル 1 つが module 1 つ (`cuemol_user_scripts.<名前>`)。`_` で始まるファイルは実行せず、ほかのスクリプトが
  `import` する (フォルダを `sys.path` の**末尾**に足す。先頭だと、利用者のファイルが標準の module を隠す)
- 失敗したスクリプトは、そのファイルが途中までに定義したコマンドごと捨て、理由をログに出して残りを続ける
- **同名のコマンドは利用者の側が勝つ**。登録先を分けてあり (`commands._user_functions`)、利用者のファイルを消して
  読み直せば同梱のものに戻る
- `reload_python_scripts` は、前回の module を捨てて全部を実行し直し、op を入れ替える。console からしか呼べないので、
  AI agent の turn の間には起きない (turn の間は console のコマンドを断る)
- `copy_python_script <名前>` は、同梱のスクリプトを利用者のフォルダに複写して読み直す。同名のファイルがあれば断る。
  同梱のスクリプトは 1 ファイルで完結させてある (複写がそのまま動く)
- **追加の package**: 利用者のフォルダの隣の `site-packages` (`~/.cuemol/site-packages/`) を `sys.path` の末尾に足す。
  導入の仕組みは持たない (同じ版の Python の `pip install --target` で入れる)。同梱の NumPy が先に見つかる
- scene file は Python を実行しない (実行する仕組みを持たない)。実行されるのは、利用者のフォルダのファイルと、
  利用者が console で指示したものだけ

**制限**

- Python は描画と同じ worker で動くので、計算の間は画面が止まり、途中で止められない
- Python から作った scene (`create_scene`、`load_scene`) には tab が無い

## 7. テスト

配列の口、配色、保存と復元は C++ (`test_mol_array.cpp`、`test_bfac_coloring_prop.cpp`、`test_scene_roundtrip.cpp`、
`test_trajio.cpp`)。Python の `tests/api_tests/` は、公開 API の約束と、答えの分かる入力に対するスクリプトの値を見る。
型ヒントから引数を作る規則もここ (`test_commands.py`)。tritium につながることは `worker/integration/python.itest.ts`。
実行は `task build_pytest`。
