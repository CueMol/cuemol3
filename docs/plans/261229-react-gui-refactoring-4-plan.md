# react-gui リファクタリングの、次の回の候補と判断待ち

作成日: 2026-12-29

第 4 期の調査で見つかり、行わなかったもの。済んだ項目の結果は
[../architecture/react-gui-refactoring.md](../architecture/react-gui-refactoring.md) の「第 4 期」、層の規則は
[../architecture/react-gui-layering.md](../architecture/react-gui-layering.md) にある。

パスは断りがなければ `tritium/react-gui/src/` から。不具合は、コードを読んで確かめただけで、アプリでの再現はしていない。

---

## 1. 次の回の候補

その領域を触るときに見直す。

| 候補 | 根拠 |
|---|---|
| データ取得の guard の残り | 約 23 file。`useLiveFetch` に移せるもの、1 回だけの取得、初期取得 + push の 3 種類に分かれる |
| inspector の対象の種類を表にする | `InspectorProvider.tsx` と `InspectorPanel.tsx`。種類を 1 つ足すと約 10 か所を触る |
| 旧 dialog を form-kit に移す | `SymmetryChangeDialog`、`ApplyRendStyleDialog`、`CreateRendStyleDialog`、`TextPromptDialog`、`QscWriterOptionDialog`。その後 ESLint で固定 |
| render window の型の複製 | `shared/types/renderWindow.ts` が renderer の型を写していて、食い違いを cast で通している |
| 設定の保存と読み込み | 7 つの context が load / save を個別に実装。`SettingsPane` は読みと書きで別の振り分けを持つ |
| scene tree の置き場所 | `features/scene` と `state/sceneTree` が循環している |
| render と APBS の job hook の共通化 | 同じ状態遷移が 2 つ |
| file-open dialog を形式ごとの記述に | 形式を足すと 4 種類の場所を触る |
| 分子の選択を設定する処理 | `*selection` renderer を作る処理が 6 か所にある |
| dialect の「無視する引数」の宣言、読み取り helper の共有 | 宣言と警告が別々で、食い違っている |
| PyMOL console で op の失敗の理由を見せる | 約 26 か所が固定の文に置き換えている |
| 記録の node 引数を catalog から導く | `recordOp` の 81 か所が引数名を手書きしている |

調査で見つかり、まだ直していない不具合:

- scene を切り替えた直後に、前の scene の undo 履歴が表示されうる (`state/undoRedo/useUndoRedoState.ts`)
- 動画の結果と Morph の dialog で、対象を速く切り替えると古い応答が残りうる
- `CenterUpdateRow` の reset が undo 2 段になる
- inspector の参照先の一覧と Selection の候補が、分子の読み込みや切り替えに追従しない
- 計測の取り消しと hit test が重なると、消した印が再び出る
- console / MCP の `paste_node` の記録に 64 KB の上限が効かない
- 送信中の dialog を Escape で閉じられる
- C++ の例外の文に、ソースの絶対パスが入る。`propSetterReason` が画面に出す前に落としていて、消すと例外の書式を読む側も
  変えることになるので、益が小さい

---

## 2. 決めてから着手するもの

**console / agent の実行中の GUI の編集**: console の行、MCP、agent、マクロは `txnBusy()` を見て重なりを断るが、GUI の
service は見ない。そのため `fetch` の待ち時間などに GUI で編集すると、console 側の txn に入りうる。その行が失敗して rollback
されると GUI の編集も戻り、op の実行中は GUI の操作が記録されない。直し方で操作感が変わるので、方針を決めるまで着手しない。

| 案 | 利点 | 欠点 |
|---|---|---|
| 実行中は GUI の編集を断る | 単純で、結果が予測できる | 長い `fetch` や agent の間、編集できない |
| 終わるまで待たせる | 編集が失われない | 反応が無いように見える。待つ間に対象が消えうる |
| 待ち時間の間は txn を閉じる | 操作を妨げない | console の 1 行が 1 つの undo にならない場合がある |

着手する前に、`fetch` 中に色を変えて失敗させ、実際に起きることを確かめる。

**`features/log/LogReplDraft.tsx` (225 行)**: どこからも使われていないが、意図して残した下書きと書いてある。消してよいかを
決める。

**libcuemol2 の、意図を確かめないと直せないもの**: 決まったものは、再現するテストを先に書いて直す。

| 対象 | 今の挙動 | 決めること |
|---|---|---|
| `View::setRotQuat` | ゼロや非有限の四元数を、単位四元数ではなくゼロ四元数にする。`RotQuatFallbackOnZeroQuat` がこの挙動を固定している | 単位四元数にしてよいか (テストも直す) |
| `View::getForwardVector` (`forward_vec`) | 回転なしで (0, 0, +1)。camera が -z を見るなら符号が逆 | 符号を直すか、「手前向き」と文書にするか。script から使える property |
| `RainbowColoring` の `incr_mode=resid` | 色相の幅を残基数 N で割り、最後の残基が `end_hue` に届かない | N - 1 で割るか。既存の scene の色が変わる |
| `LScrTime` の文字列 | 小数部がゼロ詰めされないミリ秒 (`"1.5"` は 1 秒 5 ミリ秒) | 読みの互換を保って書式を変えるか、今のまま文書にするか |
| 辞書の disulfide の link | `TopoDB::findLink` が `poly="true"` の無い link を飛ばすので、`data/prot_top.xml` の `disulfide` / `CYS-MPR` / `MPR-CYS` は使われない。SG-SG は file の record からだけできる | 機能として実装するか、データを消すか |
| umbreon の `aoBentNormal` | 設定と配線はあるが、umbreon の `aoSkyColor` / `aoGroundColor` を渡す口が無く既定の白のままなので、入れても絵が変わらない | 色の設定を足すか、設定の項目を消すか |
