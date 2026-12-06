# 地図の等値面の小さな破片を隠す (surface dust) (日本語)

電顕の地図を等値面で描くと、本体の周りにノイズの小さな破片 (dust) が浮く。`isosurf` (`MapSurfRenderer`) は、
等値面をつながった破片に分けて大きさを測り、小さな破片を隠せる。`contour` (`MapMeshRenderer`) の mesh も、同じ
仕組みで線のつながりごとに隠せる (下の「contour の mesh」)。ChimeraX の `surface dust` に当たる機能で、
GUI (renderer の inspector と Density map pane) と ChX console (`surface dust` / `surface undust`、`surface zone` の
`maxComponents`) から使う。UXP には無かった機能なので migration ADR ではなくここに置く。

関連: [cryo-em-map-mode](cryo-em-map-mode.md) (full 表示と LoD。この機能が主に効く場面)、
[console-chimerax-dialect](console-chimerax-dialect.md) §6 (ChX のコマンド)。

## プロパティ (`MapSurfRenderer.qif`、`MapMeshRenderer.qif`)

| プロパティ | 型 | 既定 | 意味 |
|---|---|---|---|
| `dust_size` | real | 0 | 0 以下は「隠さない」。閾値の metric では、値が `dust_size` 以下の破片を隠す。rank の metric では、大きい順に `max(1, floor(dust_size))` 個を残す (`0 < dust_size < 1` で全部が消えないように) |
| `dust_metric` | enum | `size` | `size` (破片の頂点を囲む箱の一番長い辺、Å)、`area` (面積、Å²)、`volume` (体積、Å³)、`size_rank` / `area_rank` / `volume_rank` |

- 既定値は `.qsc` に書かれないので、この機能より前のファイルの見え方は変わらない。
- `contour` の `dust_metric` は `size` と `size_rank` だけ (線には面積も体積も無い)。
- `MapRenderer` ではなく `MapSurfRenderer` と `MapMeshRenderer` のそれぞれに置く。metric の集合が違い、
  `gpu_mapmesh` (`GLSLMapMeshRenderer2`、legacy) は線を GPU の shader で作るので CPU 側に破片の情報が無く、
  対応しないため。
- dust は表面 object への変換 (`generateSurfObj()`) にもかかる。見えているとおりの表面が書き出される。

## 破片の求め方 (`MapSurfDust.{hpp,cpp}`)

### 頂点の同一視: 格子の辺の key

marching cubes の結果は 3 頂点で 1 三角形の平らな列で、頂点は共有しない。破片に分けるには、隣のセルが出した
同じ頂点を同一視する必要がある。

座標では同一視できない。`cubeEdgeDirection` には負の向きの辺 (2, 3, 6, 7) があり、同じ格子の辺を片方のセルは
`v0 -> v1`、もう片方は `v1 -> v0` の向きで補間する (`f` と `1 - f`) ので、座標が bit 単位で一致しない。表示用の
mesh cache は float で持つので、座標が 100 格子程度なら 1 ulp が 1e-5 格子ほどになり、量子化しても境目をまたいで
破片が割れる。

そこで marching cubes の段階で、各頂点 (`MCVert`) に整数の key を持たせる (`dust::packKey`):

- 辺の交点: 辺の 2 つの端点のうち座標の小さい方の格子点 (cell-grid、範囲の始点からの相対、`m_nStep` 倍済み) と、
  辺の軸 (0..2)。
- cap (範囲の境界の蓋) の格子点: その格子点と `KEY_NODE` (3)。交わるセルの cap と、角がすべて内側のセルの cap の
  両方に付ける。
- 詰め方は各軸 20 bit の固定 shift (`(gx << 42) | (gy << 22) | (gz << 2) | axis`)。範囲の大きさに依らないので、box
  表示で `m_nAct*` が `m_nStep` の倍数でなく、端のセルの格子点が `m_nAct*` を超えても隣の行と衝突しない。

key は slab の一時 buffer (`MCVert`) にだけ持ち、表示用の mesh cache (`CachedVert`) には持ち込まない (メモリは
増えない)。連結成分は、(key, 三角形) の組を sort し、同じ key が続く三角形を union-find でつないで求める。
hash より速く、結果がスレッド数に依らない。

### 大きさの測り方

Å の座標で測る (cell-grid -> world の `calcXformMat()` をかける。格子が直交でない結晶の地図でも正しい)。

- `size`: 破片の頂点を囲む world 座標の箱の一番長い辺 (ChimeraX の `blob_size` と同じ)。
- `area`: 三角形の面積の和。
- `volume`: 破片の world の箱の中心 `p0` からの符号付き体積 `sum((v0 - p0) . ((v1 - p0) x (v2 - p0))) / 6` の絶対値。
  - 閉じた破片では囲む体積そのもの。開いた破片では、穴の縁から `p0` へ扇形を張って蓋をした体積になる。
  - 開いた面は珍しくない: box 表示 (既定で cap 無し)、`bndry_*` の zone (切り口に蓋は無い)、`cap_mode = off`、
    full 表示でも境界のセルが鞍型 (`bdr_tris[5]` / `bdr_tris[10]`、三角形を出さない) のとき。「開いていれば 0」に
    すると、`volume` 系で本体ごと消える。
  - `p0` を引くのは、大きな ORIGIN を持つ EM の地図で、小さな破片の体積が桁落ちしないようにするため。
  - ChimeraX の `boundary_loops` + `cap_volume` (穴のループごとに重心へ蓋) は入れていない。境界の辺をループに
    組む処理が要るわりに、使われ方 (図作りのコーパスでは `size` と `size rank` だけ) に対して効果が小さい。

## mesh cache の並べ替えと、軽い更新

`buildMeshCache()` は、dust が有効 (`dust_size > 0`) なら、破片を今の metric の降順に並べ、`m_meshCache` を破片
ごとに詰める (頂点を共有しないので、三角形を並べ替えても描画は同じ)。残す破片は常に先頭の K 個になるので、
表示に使うのは先頭 `m_nDustVerts` 頂点だけ (GPU mesh、display list の再生、頂点色の解決)。`m_meshBox` (Fast GI の
probe の範囲) は、先頭 K 個の破片の cell-grid の箱 (`Comp::box`) を合わせて求める (頂点を走査しない)。dust が無効
なら今までどおり slab の順に並べ、追加の計算は無い。

| 変わったもの | 処理 |
|---|---|
| level、範囲、LoD、center、cap など (`invalidateGeomCache()`) | marching cubes から作り直し、dust もかけ直す (ChimeraX の `update true`) |
| `dust_size` (破片の情報があるとき) | K を求め直すだけ (`applyDustCut()`)。GPU mesh と display list を作り直し、marching cubes はしない |
| `dust_metric` (破片の情報があるとき) | 保持した 3 つの値で破片を並べ替え、`m_meshCache` を詰め直す (`reorderDustComps()`、O(頂点数)) |
| 上の 2 つで、破片の情報が無いとき | `invalidateGeomCache()` |

- 「破片の情報がある」は `m_bMeshCacheValid && m_bDustCompValid`。`.qsc` の読込の直後や level を変えた直後 (まだ
  描いていない) でも `dust_size > 0` はありうるので、前の値ではなくこの状態で判断する。dust が無効のまま作った
  mesh に対して dust を有効にしたときも、破片の情報が無いので作り直しになる。
- Density map pane の `Dust` の drag (preview を毎フレーム書く) で marching cubes が走らないようにするのが、この段の
  目的。
- MOLFANC (分子の色) の近傍原子は、隠れた頂点も含めて全部解決する (`resolveAidCache()`)。`aid` は頂点と一緒に
  並べ替わるので、後で破片が表に出ても色が付いている。

## contour の mesh (`MapMeshRenderer`)

`contour` の mesh は、格子の 3 方向の断面 (XY / YZ / ZX) それぞれの等高線を線分で描いたもの。線分の端点は必ず
格子の辺の上の交点 (`m_pXCrsLst` / `m_pYCrsLst` / `m_pZCrsLst` の 1 要素) で、1 つの交点は 2 方向の断面から
共有される (X 方向の辺の交点は XY の断面と ZX の断面の線が通る)。そこで端点に等値面と同じ key
(`dust::packKey(i, j, k, 辺の軸)`、buffer の index) を付け、key を共有する線分をつなぐと、3 方向の線の網が
等値面の破片と同じ単位にまとまる (`dust::labelLineComponents`)。

- 測るのは `size` (破片の端点を囲む world 座標の箱の一番長い辺) だけ。`Comp::area` / `volume` は 0 のまま。
- 線分の列挙は `forEachSegment()` の 1 か所 (断面の 1 マスの 4 辺の交点の有無から線分を引く表)。dust が無効な
  ときは今までどおり display list に直接描き、追加のメモリも計算も無い。
- dust が有効なときは、線分を破片ごとに大きい順に並べた `m_segCache` (1 線分 = float 6 個) を作り、先頭
  `m_nDustSegs` 本だけ描く。`size` と `size_rank` はどちらも大きさの順なので、並べ替えは作るときの 1 回だけ。
- `dust_size` / `dust_metric` の変更は、cache があれば切る位置を求め直して display list を作り直すだけ
  (`dustChanged()`。交点の buffer を作り直す `generate()` は走らない)。ほかの変更は全て
  `invalidateDisplayCache()` の override を通り、cache を捨てる (線の太さだけは mesh を変えないので捨てない)。
- 範囲の端の扱いは等値面と同じ (box 表示では box で切れた密度が小さな破片に見えることがある)。`bndry_*` の
  zone で消えた交点は線を引かないので、zone の後の mesh を測る。

## 合わせて直した不具合

角がすべて内側の境界のセル (`iFlagIndex == 0 && bCap`) の cap は、`border_plane` の `dx2, dy2, dz2` に `m_nStep` を
掛けていなかった。`m_nStep > 1` (EM の地図の full 表示でよく起こる) では蓋が 1 格子分の小片になり、周りの蓋との
間に隙間があった。今は stride 分の大きさの蓋を出す。dust ではこの小片が key でつながらず、孤立した破片として
消えて穴が空くため、同時に直した。

## ChimeraX と違う点

- 大きさを測るのは、範囲 (box / full の境界、`bndry_*` の zone) と LoD で切り出した後の mesh。ChimeraX の
  `surface dust` は zone で隠れた部分も含めて測る (`surface zone ... maxComponents` は zone の後で測るので、そちらと
  は一致する)。
- box 表示 (結晶の地図の既定) では、box の端で切れた大きな密度が小さな破片に見えて隠れることがある。center を
  動かすと box が変わり、破片の判定も変わる。
- LoD の stride が粗いと、stride より小さい破片は marching cubes の段階で消え、大きさの値も少し変わる。
  `zoom_refine` で stride が変わると、かけ直される。
- cap が有効なら、cap の面も破片の一部として測る。
- `volume` の開いた破片の扱い (上記)。ChimeraX が 0 とする非多様体の破片も、CueMol は値を持つ。

## GUI

- **renderer の inspector** (`features/inspector/rows/HideDustRows.tsx`、`ISOSURF_SECTIONS` の custom block):
  `Hide dust` のスイッチ、`Dust size`、`Dust metric`。スイッチはプロパティではなく `dust_size > 0` の表示で、on に
  すると ChimeraX の既定の 5 (`HIDE_DUST_DEFAULT_SIZE`) を書き、off にすると `dust_size` を既定値に戻す
  (`.qsc` に書かれない状態)。大きさと metric は on のときだけ編集できる。`Dust size` の単位は metric で変わる
  (Å / Å² / Å³、rank は単位なしで 1 刻み)。上限は `1e9` (`NumericField` は手入力も上限で切り詰めるため、
  `volume` の Å³ で足りる大きさにする)。
- **Density map pane** (`features/density/DensityMapPane.tsx`): isosurf か contour の renderer を選んでいるとき
  だけ、Level の下に `Dust` の 1 行を出す。ラベルのすぐ右にスイッチ (`FieldGridRow` の `labelAddon`)、その右に大きさの
  `DragRow`。dust は level と組で調整するので、level のすぐ下に置く。
  - スイッチの off は 0 を書く (undo できる。inspector と違って既定値には戻さない)。
  - `DragRow` には `max={Infinity}` を渡す。上限を有限にすると、手入力や console で入れた値も触ったときに
    上限へ切り詰められるため。drag は一定の感度で、刻みは metric ごと (size 0.5 Å、area 5 Å²、volume 50 Å³、rank 1
    で整数表示)。
  - metric の切り替えは inspector に任せ、pane には出さない (pane は「よく触る値だけ」という方針)。
  - worker の `getMapRendererState` は `dust: { size, metric } | null` (dust を持たない renderer では null) と
    `defaults.dust_size` を返し、`setMapRendererProp` は `dust_size` を他の数値プロパティと同じ preview / commit /
    abort の経路で書く。
- `contour` の inspector (`CONTOUR_SECTIONS`) にも同じ `HideDustRows` の block を置く。`Dust metric` の選択肢は
  プロパティの enumdef にあるものだけになるので、contour では `Size` と `Largest N by size` の 2 つ。
  `gpu_mapmesh` は `dust_*` を持たないので block は何も描かない。

## テスト

- C++ `src/tests/modules/xtal/test_mapsurf_dust.cpp`: 大きい球と小さい球の地図で、`size` と `size_rank` が小さい
  球だけを隠し、残りが大きい球の頂点そのものであること (key の同一視が壊れて大きい球が割れると気付く)。表示の
  経路で `dust_size` / `dust_metric` を変えても、描き直す前に mesh cache が有効なままで、表示する頂点数だけが
  変わること。既定値が保存されず、書いた値が読み戻せること。
- C++ `src/tests/modules/xtal/test_mapmesh_dust.cpp`: 同じ 2 つの球の地図の contour で、`size` と `size_rank` が
  小さい球の線だけを隠すこと (3 方向の線が key でつながらないと大きい球が輪に割れて気付く)。`dust_size` /
  `dust_metric` を変えても線分の cache が有効なままで、level を変えると捨てられること。
- tritium: ChX の `surface dust` が isosurf と、大きさの metric では mesh にも書き、面積の metric の mesh を断り、
  `surface zone ... maxComponents` が `size_rank` を書くこと (`reprCommands.test.ts`)。inspector の block は
  `rendererSectionParity` の snapshot (contour は選択肢が 2 つ)。
