# react-gui リファクタリング第 4 期の計画のレビュー

作成日: 2026-12-29

対象: [261229-react-gui-refactoring-4-plan.md](../plans/261229-react-gui-refactoring-4-plan.md)

目的に直接関係しない指摘と、費用の割に効果が小さい指摘は書いていない。
P1-P3、P7、P11、N1、N5 の主な主張をコードと照合した。数値や一覧をすべて検算したわけではなく、テストの実行と
アプリでの再現もしていない。

パスは断りがなければ `tritium/react-gui/src/renderer/` から。`S/` は `worker/server/services/`。

---

## 1. 結論

大きな手直しなしで着手できる。照合した項目の問題の見立ては合っていて、PR の順序と分け方もこのままでよい。
着手の前に、次の 4 点を計画に書き足すとよい。重要なのは P7 と P1 の 2 点。

| 項目 | 指摘 | 重要度 |
|---|---|---|
| P7 | `undoTxnResult` の戻り値を捨てると、失敗が成功として返る | 高 |
| P1 | `recordOp` の `null` を消すと、記録に `undefined` が入る | 高 |
| P3 | `useMolStructure` の既存の guard を共用すると、正しい応答も捨てる | 中 |
| N5 | 列挙した file だけを消すと、参照元の無効なコードと header が残る | 低 |

---

## 2. P7: `undoTxnResult` の戻り値を捨てない

今の service の多くは次の形をしている。

```ts
withUndoTxn(scene, label, () => { ... })
return { ok: true }
```

関数名だけを `undoTxnResult` に替えると、今は service の外に出ている例外が `fail()` に変わり、それが捨てられて
`ok: true` が返る。戻り値を捨てても tsc はエラーにしない。

また、`S/coloring/applyColoring.ts` の `applyPaintChoice` は、計画の 3 分類のどれにも入らない。

- 戻り値が `void` の内部関数で、外側の `setRendererColoring` は例外を `Result` に変えず、常に `ok: true` を返す。
- coloring を作れなかったときも `if (!coloring) return` で抜けるので、今でも失敗が成功として返る
  (計画が挙げている `naviCtxtMenu` と同じ問題)。

**計画への追記案**:

- 変更の規則に「`undoTxnResult` の戻り値は、必ず返すか判定する」を加える。
- PR の確認に「`undoTxnResult(...)` を式文として呼んでいる箇所が 0 件」を加える。
- `applyPaintChoice` は `Result` を返す形に直し、`setRendererColoring` がそれを返す。

---

## 3. P1: `null` を消す対象から `recordOp` を外す

変更 1 の補完が効くのは、`invokeOp` を通る呼び出しだけである。GUI の service が使う `recordOp`
(`worker/server/actions/serviceOps.ts`) は `invokeOp` を通らず、渡された args をそのまま記録する。
引数の型は同じ `CallArgs` なので、`null` を省いても tsc は通る。

op の `describe` には `null` とだけ比べるものがある。例えば `save_style_file`
(`worker/server/catalog/ops/styleOps.ts`) は `a.path === null` で判定するので、`path` を省くと Action History に
「Save style set X to undefined」と出る。

`null` を書いている呼び出しは、簡単な集計で `runOp` が 62 (131 個)、`recordOp` が 20 (29 個)。計画の
「約 60 呼び出し、約 120 個」は前者に当たると思われるが、本文では区別されていない。

**計画への追記案** (どちらか):

- 変更 2 の対象を、`runOp` など `invokeOp` を通る呼び出しに限ると明記する。
- 同じ補完を `recordOp` の入口にも入れる。

---

## 4. P3: `useMolStructure` の遅延取得には別の guard を使う

`features/selection/useMolStructure.ts` の既存の `guard` は `fetchChains` が使っていて、object のイベントのたびに
`next()` で進む。residue / atom の取得に共用すると、選択や表示を変えただけで取得中の正しい応答も捨てられる。

取得ごとに `next()` を呼ぶ形も使えない。複数の chain を並行して取得するので、後の取得が先の取得を無効にする。

**計画への追記案**:

- 遅延取得用に別の `useStaleGuard` を置き、`clearLazyCaches` のときだけ `next()` で進める。
- `StaleGuard` には現在の token を読む口が無いので、`next()` の戻り値を ref に持ち、取得の開始時にそれを控える。
- 古い取得の `finally` は、in-flight の表から同じ key の新しい取得を消しうる。token が古ければ表に触らない。

---

## 5. N5: 参照元の無効なコードも一緒に消す

**surface** (`src/modules/surface/`): `MolSurfBuilder.cpp` の 396-561 行 (`#ifdef SURF_BUILDER_TEST`) が
`RSCompBuilder.hpp` と `SESTgBuilder.hpp` を include している。計画の「ほかから include されていなければ header も
消す」に従うと、この無効なコードのために header が残る。次も対象に加える。

- `MolSurfBuilder.cpp` と `MolSurfBuilder.hpp` の `#ifdef SURF_BUILDER_TEST` の部分
- `surface.hpp:56` のコメントアウトされた `#define SURF_BUILDER_TEST`

**qlib** (`src/qlib/`): `TestClass.hpp` は `CMakeLists.txt:158` の header の一覧に載っているので、その行も消す。
`ClassA.qif`、`ClassB.qif`、`ClassS.qif`、`TestClass_mcinfo.cpp` も `TestClass.hpp` を参照しているので、
一緒に消す候補になる。
