# 主鎖 renderer の接続判定 (link mode)

ribbon / cartoon / tube / spline / trace / tracestick など `MainChainRenderer` の派生は、隣の残基と
つながっているかどうかで segment を切る。その規則を renderer の property `linkmode` で選ぶ。

| モード | 値 | 規則 |
|---|---|---|
| C-N link mode | `cn` (既定) | topology が作った残基間の link (`MolResidue::isLinkedTo`) |
| CA link mode | `ca` | CA を通る主鎖の結合を距離で見る。CA だけのモデルは残基番号の連続 |

renderer ごとの設定で、scene に保存され、undo と style が効く。既定が `cn` なので、`linkmode` を
持たない scene file の表示は変わらない。`linkmode` を知らない旧版は、この property を読み飛ばして
scene file を開く。

## なぜ 2 つあるか

`cn` の link は topology 適用時に C-N の距離 (蛋白質は 1.469 A 以下、次が PRO なら 1.501 A 以下) で
作る。残基内の結合は辞書の原子名で張り、距離を見ない。このため次の 2 種類のモデルが期待どおりに
描けなかった。

- **CA の位置が歪んだモデル** (N-CA や CA-C が伸びている): C-N が正常なら `cn` では全部つながり、
  切れ目が出ない。PyMOL は結合をすべて距離で作るので、伸びた結合のところで切れる。
- **CA 原子だけのモデル**: C と N が無く link が作れないので、`cn` では全残基が別 segment になる。

`ca` は PyMOL が結合を作るときの距離の基準を借りて、この 2 つを扱う。**PyMOL の表示の再現は目的に
していない** (下の「PyMOL と揃えていないところ」)。

## 判定 (`MainChainRenderer::isLinked`)

`isLinked(prev, cur)` が両モード共通の入口で、`isNewSegment` と `DisoRenderer` が使う。次のどれかなら
偽を返す (呼び出し側に前提を置かない。`DisoRenderer` は pivot の無い残基も渡す)。

- `prev` か `cur` が null
- chain 名が違う
- どちらかの pivot 原子 (`getPivotAtom`) が null

その上で、

- **`cn`**: `prev->isLinkedTo(cur)`。
- **`ca`**: `prev` と `cur` の pivot 原子の名前がどちらも `CA` のときだけ、`isCaLinked`
  (`src/modules/molstr/CaLinkCrit.cpp`) を使う。それ以外 (核酸、`pivotatom` で別の原子を指定した
  場合) は `cn` と同じ。

`isCaLinked` の規則:

| 場合 | 判定 |
|---|---|
| `prev` か `cur` に N と C がどちらも無い (CA だけのモデル) | `cur` の残基番号が `prev` と同じか +1 なら接続。挿入コードは見ない |
| それ以外 | 下の 3 組の距離がすべて上限以下なら接続。原子が無ければ切る |

| 組 | 上限 (A) |
|---|---|
| CA(prev) - C(prev) | 2.05 |
| C(prev) - N(cur) | 1.975 |
| N(cur) - CA(cur) | 1.975 |

上限は PyMOL の式 `(vdW1 + vdW2) / 2 + 0.35` の値 (vdW 半径 C 1.70、N 1.55)。

pivot の決め方はモードで変わらない (辞書の pivot、または `pivotatom`)。辞書に無い残基は `ca` でも
pivot を持たず、そこで切れる。

## 判定の時点と cache

`ca` の結果は renderer が残基の組ごとに cache する (`m_caLinkCache`)。捨てるのは pivot の cache と
同じ時点 (topology の変更、`attachObj` / `detachObj`、`pivotatom` の変更) と、`linkmode` の変更。
**原子の移動では捨てない**。trajectory の再生中は、最初に判定した時点の座標での接続を保ち、frame
ごとに segment が変わることはない。

`SplineRenderer` 系は segment の分割結果を `SplineCoeffSet` に持つので、`setLinkMode` を override して
それも捨てる (`setPivAtomName` と同じ)。

## 短い segment

歪んだ CA のモデルでは、1 残基おきに切れて 1-2 残基の segment が続く領域ができる。

- `SplineRenderer` 系 (tube / ribbon / spline) は 1-2 残基の segment を描かない。`Ribbon2Renderer`
  (cartoon) は 1 残基の segment を描かない (ログも出さない)。その領域の本体は空白になる。
- trace は 1 残基の segment を点で描く。

## 点線 (DisoRenderer)

`DisoRenderer` は target renderer の `isLinked` で切れ目を決め、target の `linkmode` で点線の引き方を
変える。

- **target が `cn`**: 隣り合う残基どうしで判定し、切れていれば点線を引く。両端の残基で target が
  曲線の向き (`getDiffVec`) を返すときだけ描く。`linkmode` を足す前と同じ規則。
- **target が `ca`**: target が描かない残基 (短い segment の残基、pivot の無い残基) を飛ばす。
  切れ目の手前で最後に描かれた残基と、その先で最初に描かれた残基を 1 本の点線で結ぶ。点線は chain を
  またがない。

`ca` でだけ飛ばすのは、`cn` の既存の scene の点線を変えないため。trace / tracestick は曲線の向きを
返さないので、どちらのモードでも target にすると点線は出ない。

## PyMOL と揃えていないところ

- **蛋白質の主鎖だけが対象**。核酸、辞書に無い残基、`pivotatom` を変えた場合は `cn` と同じ。
- **segment の切り方**: PyMOL の cartoon は切れ目を点線でつないで segment を続けるが、CueMol は
  segment を切る。
- **結合経路は CA-C-N-CA の 3 組だけを見る**。PyMOL は距離で作った全結合から任意の経路を探す。
- **CA だけのモデルの判定**は「N と C が無い」で代用している (PyMOL は「CA が 1 本も結合を持たない」)。
- **ファイルに結合情報がある場合と altloc** に対する PyMOL の挙動は再現しない。
- **結合そのものは変えない**: `ca` は renderer の segment 判定だけを変える。`MolBond`、stick 表示、
  選択、`MolResidue::isLinkedTo` は `cn` のまま。

## GUI

inspector の `Link mode` 行 (`C-N link` / `CA link`。
`tritium/react-gui/src/renderer/features/inspector/schema/shared/linkMode.ts`) を、ribbon / cartoon /
spline / tube / trace / tracestick の page に置く。`ca` が効かない nucl の page には置かない。
console からは `set <obj>/<renderer>.linkmode, ca`。

## テスト

`src/tests/modules/molstr/test_mainchain_linkmode.cpp`: 伸びた CA-C での切れ方 (モードの切り替え)、
CA だけのモデルの番号による接続、pivot の無い残基を渡したときの `isLinked` の契約。
