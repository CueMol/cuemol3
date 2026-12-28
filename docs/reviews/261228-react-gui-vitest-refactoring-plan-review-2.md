# react-gui の Vitest の refactoring 計画のレビュー (2 回目)

作成日: 2026-12-28

対象: [261228-react-gui-vitest-refactoring-plan.md](../plans/261228-react-gui-vitest-refactoring-plan.md)
の更新版 ([1 回目のレビュー](261228-react-gui-vitest-refactoring-plan-review.md) を反映したもの)。

レビューの範囲は 1 回目と同じ。目的 (変更のたびに直すテストの量を減らす) に対して費用と効果が
合っているか、テストの量をさらに減らせるか。目的に直接関係しない指摘と、費用の割に効果が
小さい指摘は書いていない。

---

## 1. 結論

更新版は 1 回目の指摘をすべて反映していて、進め方に問題は無い。残る指摘は 2 つで、どちらも
計画の §6.1 と §2 の「どこまで消すか」に関するもの。

---

## 2. §6.1-1 (worker の手書き guard) は、今の線引きだとほとんど減らない

1 回目のレビュー §3.1 の見積もりが粗かった分の訂正。

- 「消す」に挙げた型 (数値でない、enum に無い、`vec3` の要素数、uid の list の形) を題名で探すと、
  `renderer/worker/` で 12 件しか当たらない。
- その大半は `malformed JSON` の tolerant な読み取りで、「テスト方針」の「書くもの」に当たるので
  消せない。
- 約 220 件のほとんどは「残す」側に入る。名前の重複や空の名前、古い id、対象の種類の違い、
  数値の範囲。
- `NaN` を渡すテストも残る。renderer からの入口は型だけで、`number` は `NaN` を排除しない
  (`S/molops/regenMolSurfService.test.ts` は「UXP が blank の field から NaN を漏らす」と書いている)。

題名の grep なので正確な数ではないが、増える削除は 10 件前後と見る。Phase 6 で 220 件を分類し直す
費用には見合わない。

**提案**: 分類のやり直しはやめ、「型の種類の違いだけを確かめる guard は、見つけたら消す」の
1 行にする。計画の §1 の「§6.1 の 3 つの線引きによる削除が加わる」からも外す。

根拠として書かれた 2 点は確認できた。

- `checkArg` を呼ぶのは `catalog/toolSchema.ts` と `plugins/console/worker/dialects/native/fromCatalog.ts`
  の 2 か所。
- 本体の `invokeService` の呼び出しに `as never` などの cast は無い (§6.1-2 の根拠も成り立つ)。

---

## 3. 「畳み込みはしない」で、消せるものまで残している

監査が FOLD とした行には 2 種類が混ざっている。

- 行ごとに別の規則を持つもの。まとめても assert は減らないので、手を入れない判断で正しい。
- 監査自身が理由に「same-path-repeat」「one rule」「one contract」と書いているもの。「テスト方針」の
  「同じ経路を別の値で繰り返さない」に当たり、畳むのではなく代表 1 件を残して消せる。

後者は監査の表で FOLD の 164 行中およそ 36 行ある (理由の欄の grep による粗い数)。例:
`S/renderjob/renderJobAnimation.test.ts` の cancel 2 件と ffmpeg の preflight 3 件、
`main/quitFunnel.test.ts` の「no close timeout」2 件。

**提案**: 計画の §2 の規則を「assert が減らない畳み込みはしない。監査が同じ経路の繰り返しとした
FOLD は、代表 1 件を残して消す」に変える。今の §1.1 の但し書き (「同じ assert の繰り返しを消す
ものだけを行う」) だと、値だけが違う繰り返しは残る読み方になる。§2 の提案で減る分より、
こちらで増える分の方が大きいはず。

---

## 4. 小さい点

計画の §6.2-9 は「2 件目 (`setNodeUiCollapsed rejects unsupported node types`) は §6.1-1 のとおり
消す」としているが、§6.1-1 は「対象の種類が合わない場合」を残す側に置いている。node の種類が
型で絞られているなら、消す理由は「型で保証される」なので、その旨に書き換える。
