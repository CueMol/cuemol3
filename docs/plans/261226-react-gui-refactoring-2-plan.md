# react-gui リファクタリング第 2 期 (提案と計画)

`tritium/react-gui` の 2 回目の大規模リファクタリングの提案。第 1 期 (2026-08) の記録は
[../architecture/react-gui-refactoring.md](../architecture/react-gui-refactoring.md)、
import 規則は [../architecture/react-gui-layering.md](../architecture/react-gui-layering.md)。

状態: **残りは下の 3 項目だけ**。済んだ項目の結果は react-gui-refactoring.md の「第 2 期」、
規則は react-gui-layering.md にある。

## 残っている項目

どれも必要になったら着手する。

- **`ConsolePanel.tsx` (620 行) の分割**。中身は補完・履歴検索・キー操作の callback が互いを参照する形で、
  表示部品として切り出せる所が無い。分けるなら入力の状態を reducer か hook に寄せる設計変更になり、
  キー操作の目視確認が要る。
- **`AnimationPanel.tsx` (671 行) の分割**。transport と strip は既に別 component。残るのは strip の drag と
  「落とした span を保持する」状態で、hook に出すと依存が 10 個を超える。drag の目視確認が要る。
- **wrapper の型変換の実行時の確認**。`helpers/wrapperCast.ts` は型だけを変える。`getClassName()` で
  確かめるようにすると、今は通っている誤った cast が throw になりうるので、1 class ずつ別 PR で行う。
  `Record` や局所の interface への `as unknown as` (約 340 か所) は対象外。
