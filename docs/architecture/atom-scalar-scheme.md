# 原子 -> 数値の関数オブジェクト (`ScalarScheme`)

色の「原子 -> 色」の関数オブジェクト (`ColoringScheme`) と同じ形の、「原子 -> 数値」の class 群。
`ballstick` (と subclass の `anisou`) の球の半径と、`cpk` の半径を、原子ごとに決める。

残りの対象 (`tube` の太さ、B-factor などから決める class、op、GUI) は
[../plans/261230-atom-scalar-scheme-plan.md](../plans/261230-atom-scalar-scheme-plan.md)。

## 1. class

`src/modules/molstr/ScalarScheme.{hpp,cpp}` と `PaintScalar.{hpp,cpp}`。

`getAtomValue(pAtom, value)` は、値を持たない原子に false を返す。`start` / `end` は描画の前後に呼ばれる。
値の単位は Å。

| class | 内容 | 値を持たない原子 |
|---|---|---|
| `DefaultScalar` | property なし。「数値の property に従う」という意味。scheme の property の既定 | 全部 |
| `UniformScalar` | `val`。全原子で同じ | なし |
| `ElemScalar` | 元素ごとの `val_H/C/N/O/S/P/X` に `factor` を掛ける | なし |
| `PaintScalar` | (選択文, 数値) の列。先に一致したものが勝つ | どの行にも一致しない原子 |

- **property 名と `PaintScalar` の行の属性名に `value` / `type` を使わない。** XML の読み込みはこの 2 つを node 自身の
  値と型として扱う (`LDOM2Stream.cpp` の `startElement`) ので、書き出されても読み戻されない。
- **scheme の中に別の scheme を入れる property は持たせない。** object 型の既定値は class で 1 個を共有するので、
  中を書き換えるとほかの renderer も変わる。`DefaultScalar` は property が無いので、共有されても問題ない。
- `PaintScalar` は `PaintColoring` と同じ列の編集 (`append` / `insertBefore` / `changeAt` / `removeAt` / `clear`) を
  持ち、1 つずつ undo に記録する。`PaintColoring` とはコードを共有しない (動いている側を作り変えないため)。

## 2. renderer の property との関係

| renderer | 数値の property | scheme の property |
|---|---|---|
| `ballstick`、`anisou` | `sphr` | `sphr_scheme` |
| `cpk` | `vdwr_*` | `vdwr_scheme` |

描画は scheme だけを見る。値は `ScalarEvaluator` が次の順で決める。

1. property に付いている scheme に聞く。
2. false なら、数値の property から作った内部の scheme (`sphr` -> `UniformScalar`、`vdwr_*` -> `ElemScalar`) に聞く。

負の値と NaN は 0 にする。内部の scheme は描画の開始時に作って終わりに捨てる。外には見せない。

- **数値と scheme は互いに書き換えない。** 数値を書いても scheme は外れず、scheme の値を持たない原子だけが変わる。
  数値だけの状態に戻すには scheme の property を reset する。数値は style の適用、scene の読み込み、inspector の
  drag の preview、animation からも書かれ、後の 2 つは undo に記録されない。数値の書き込みで scheme を外すと、
  戻せない形で失われる。
- 保存、style、undo は `coloring` と同じく object 型の property の普通の経路を通る。scheme が既定のままなら
  file には何も書かれない。

例: `cpk` に「リガンド -> 2.0」の `PaintScalar` を付けると、ほかの原子は `vdwr_*` の元素ごとの半径のままになる。

```xml
<renderer type="cpk" ...>
  <vdwr_scheme type="PaintScalar">
    <paint sel="ligand" val="2.0"/>
  </vdwr_scheme>
</renderer>
```

## 3. 描画

- `ballstick`: display list、shader、座標 texture の 3 経路と、二重結合の副線の位置 (両端で別の値)。
- `anisou`: 楕円体の倍率に使う。
- `cpk`: 同じ 3 経路と、Fast GI の `collectOccluderBounds`。これは描画の外から呼ばれるので、自分の
  `ScalarEvaluator` を使う。
- scheme の property とその中の変更は `ScalarScheme::isChanged` で見分け、表示を作り直す。
- 座標だけの更新では半径を作り直さない (距離を使う選択文の値は古いままになる。色と同じ)。

## 4. テスト

`src/tests/modules/molvis/test_scalar_scheme.cpp`: 数値と scheme が独立していること、`PaintScalar` の行の undo、
style の適用で scheme も利用者の数値も消えないこと、保存と読み込み。半径は GL の要らない
`CPK2Renderer::collectOccluderBounds` で見る。
