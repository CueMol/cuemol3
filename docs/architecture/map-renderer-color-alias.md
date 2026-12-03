# map renderer の `defaultcolor` (`color` の別名) と default フラグ

map renderer (`xtal::MapRenderer`、`isosurf` / `contour` など) の色は `color` プロパティ 1 つで、
`defaultcolor` はその別名 (`nopersist`、qif の既定値なし) として置かれている。tritium の Solid デッキや
`$molcol` を持つスタイル (`DefaultHSCPaint`) は、どの renderer にも `defaultcolor` で書くため。
このページは、別名と本体で default フラグと reset 先を共有する仕組みを記録する。UXP の移植項目ではない。

## 背景: 別名だけ書くと保存されなかった

default フラグ (`LDefaultFlagImpl`、`src/qlib/LScrObjects.cpp`) はプロパティ名ごとに持ち、2 つの名前が
同じ値を指すことを知らない。以前は次のことが起きていた。

- Solid デッキで Default 色を `$molcol` にすると `defaultcolor` のフラグだけが落ち、`color` は default の
  まま残った。保存時、`defaultcolor` は `nopersist` で、`color` は default フラグ付きなので `LDOM2Stream`
  が出力せず、qsc に `$molcol` が残らなかった。読み込むと qif 既定値 (isosurf は 0.85 gray) になり、
  molecule colormode でも全面グレーで描かれた。
- `StyleSheet::applyStyleHelper` は `isPropDefault(key)` が false のプロパティを飛ばす。`defaultcolor` は
  qif 既定値が無いので常に false で、`DefaultHSCPaint` の `defaultcolor="$molcol"` (Color パネルの
  「Molecule color」) が map renderer に入らず、選んだ直後からグレーだった。

map renderer の molecule colormode では、`MapSurfRenderer::setupColorEnv()` が `color` を
ColoringScheme のフォールバック色として渡す。SolidColoring は常にフォールバック色を返すので、
`color` が `$molcol` のときだけ分子の着色が等値面に出る。そのため `color` の値が失われると見た目が変わる。

同じ型の不具合は `level` (`siglevel` の nopersist な別名) でも起きていた。そちらは `setLevel()` の中で
`siglevel` のフラグを落として直している ([cryo-em-map-mode.md](cryo-em-map-mode.md) のプロパティ表)。

## 仕組み (`src/modules/xtal/MapRenderer.{hpp,cpp}`)

**default フラグの読み替え**: `isPropDefault` / `hasPropDefault` / `setDefaultPropFlag` を override し、
`defaultcolor` を `color` に読み替えてから基底に渡す。これで

- `defaultcolor` への書き込みが `color` を「変更済み」にし、保存時に `color` として書かれる。
- スタイル適用で `defaultcolor` が default 扱いになり、スタイル値が入る。`color` を明示的に設定した後は
  どちらの名前でも飛ばされる。スタイル由来の値は `color` が default のままなので qsc には書かれず、
  読み込み時のスタイル再適用で戻る。
- undo が記録・復元するフラグが本体のものになる。

`applyStyleHelper` はプロパティ名の昇順で進むので、`color` (スタイル値が無ければ qif 既定値に戻る) の後に
`defaultcolor` (スタイル値を入れる) が処理される。この順序に依存している。

**reset と既定値**: `resetProperty` / `getPropDefault` も override し、`color` と `defaultcolor` の
どちらで呼ばれても、スタイルの `defaultcolor` -> スタイルの `color` -> qif の `color` 既定値、の順で
解決する。`resetProperty` は名前を書き換えて基底に委譲せず、**呼ばれた名前のまま** `LPropEvent` を出す。
tritium の Coloring パネルは `defaultcolor` の変更イベントで取り直す (`useRendererColoringState.ts` の
`shouldRefetchColoring`) ため、undo (`PropEditInfo::undo` -> `resetProperty("defaultcolor")`) の
イベントが `color` に化けると 3D 表示と Default 欄が食い違う。

`MapSurfRenderer` は `color` の既定値を qif で上書きしているだけなので、基底の変更で足りる。

## tritium (`applyColoring.ts` の `applyStyleColoring`)

coloring スタイルを選ぶとき、`resetProp('coloring')` に加えて `resetProp('defaultcolor')` も呼んでから
`applyStyles` する。フラグ共有後は、一度でも色を変えた renderer では `defaultcolor` が非 default になり、
「Molecule color」を選んでもスタイルの `$molcol` が飛ばされるため。この reset はどの renderer にも効き、
分子の renderer で既定色を変えた後に coloring スタイルを選ぶと、既定色はスタイル値か qif 既定値に戻る。

## 互換性

- qsc の形式は変わらない。修正後に Solid デッキで `$molcol` にして保存したファイルは `color="$molcol"` を
  持ち、修正前のビルドで開いても (読み込み時に `color` が「変更済み」になるので上書き保存しても) 色が残る。
- 「Molecule color」で塗って保存したファイルは `$molcol` を値として持たず、スタイル名だけを持つ。修正前の
  ビルドで開くとグレーになる。
- 修正前に Solid デッキで `$molcol` にして保存したファイルには `$molcol` が入っていないので、どのビルドで
  開いてもグレー。Default 色を設定し直して保存し直す必要がある。

## 既知の問題

- 「Reset to default style」(`paint-type-resetdef`) は `coloring` と `colormode` だけを reset する。
  `color` が `$molcol` のまま `colormode="solid"` になり、`MolColorRef` のフォールバック (半透明の gray)
  で描かれて色欄と食い違う。molsurf でも同じ。直すには coloring スタイルを外すかどうかの判断が要る。

## テスト

`src/tests/modules/xtal/test_maprenderer_color.cpp` の `MapColorAliasTest`:

| テスト | 固定する契約 |
|---|---|
| `AliasWriteSurvivesSaveAndLoad` | `defaultcolor` への書き込みが qsc の往復で残る |
| `StyleDefaultColorIsAppliedAndIsResetTarget` | スタイルの `defaultcolor` が default 扱いで入り、`getPropDefault` と reset の戻り先になり、往復で残り、ユーザーの色を上書きしない |
| `UndoOfAliasWriteRestoresValueFlagAndEventName` | 別名への書き込みの undo が値と default フラグを戻し、イベント名を `defaultcolor` のまま出す |
