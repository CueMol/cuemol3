# ChimeraX にあって CueMol3 に無い機能の調査

ChimeraX にあって CueMol3 に無い (または一部しか無い) 機能のうち、実用上あった方が良いものを挙げた調査の記録。
どれも未実装で、着手するものは個別の plan に切り出す。優先度 (A / B / C) は調査時の判断で、確定した順番ではない。

関連:
- [261107-chx-tutorial-survey-plan.md](261107-chx-tutorial-survey-plan.md): ChX console に tutorial のコマンドを
  流した調査。こちらは「コマンドが通るか」、この文書は「機能そのものがあるか」を見る。
- 個別の plan が既にあるもの: [clip と断面の蓋](261108-clip-planes-and-caps-plan.md)、
  [電顕 map の機能](261108-em-map-features-plan.md)、[会合体の対称](261108-assembly-symmetry-plan.md)、
  [水素結合の検出](261108-hbonds-geometric-detection-plan.md)、[AlphaFold の PAE](261112-chx-alphafold-pae-plan.md)。

---

## 1. 調べ方 (2026-11-29)

- **ChimeraX 側**: ソース (`~/ext/ChimeraX`) の `docs/user/tools/` (ツール約 70 個) と `src/bundles/`、公式の
  change log (1.9 から 1.12)、下の「資料」の論文と tutorial。
- **CueMol 側**: op の一覧、renderer、`docs/` を検索して有無を確かめた。
- **限界**: 網羅的な検証ではない。「無い」とした項目には見落としがありうるので、着手する前にその機能の有無を
  もう一度確かめる。

## 2. A: 効果が大きいと考えるもの

| 機能 | ChimeraX | CueMol3 の今 | あると良い理由 |
|---|---|---|---|
| 画面に固定した文字・凡例・スケールバー・矢印 | `2dlabels`、`key`、Scale Bar、2D Labels and Arrows (1.11) | 無い (ラベルは原子に付く 3D のものだけ) | 論文の図の仕上げに毎回使う。色分けの凡例が無いと、別のソフトで後から足すことになる |
| 表示状態つきの Scenes | Scenes (1.11): 視点と表示・色をまとめて保存し、補間する | 名前つきカメラは視点だけを保存 | 図のパネルごとの状態を 1 つの session に持てる。動画の素材にもなる |
| clash / contact の検出 (VDW の重なり) | `clashes`、`contacts`、`interfaces` | 極性原子間の距離だけで拾う `analyze_interactions` | 結合部位や界面の解析の基本。水素結合の改善 (既存 plan) と一緒に作れる |
| 溶媒露出面積・埋没面積 | `measure sasa`、`measure buriedarea`、残基属性 `area` | 無い (表面を作る計算はあるが、面積の値を取り出せない) | 界面の残基の特定や、露出度での色分け・選択に使う |
| 側鎖の置換 (rotamer) | `swapaa`、Rotamers | 無い | 変異体の図や、変異の影響の目視に使う。tutorial の調査では「断る」に入れていた |
| 地図の Gaussian フィルタと演算 | `volume gaussian`、`volume subtract` など (Map Filter) | 無い | cryo-EM の地図を低分解能で見やすくする定番。差分マップにも要る |
| モデルを地図に当てはめる | `fitmap`、Fit in Map | 無い (重ね合わせは構造どうしだけ) | cryo-EM では必須に近い。tutorial 17 本中 8 本で使用。既存 plan (電顕 map の機能) の関連項目 |
| 地図の断面 (slice) 表示 | `volume style image`、Orthoplanes | 無い (断層像の地図は何も写らない) | トモグラムや、密度の断面の確認に使う |
| 非対称な clip 面と断面の蓋 | `clip`、Side View | 中心に対称な slab が 1 つだけ (既存 plan あり) | 膜タンパク質やウイルス殻の内部を見せる図で使う |

## 3. B: 中くらいのもの

| 機能 | ChimeraX | CueMol3 の今 |
|---|---|---|
| 疎水性ポテンシャル (MLP) で表面を塗る | `mlp` | 無い。tutorial 6 本で使用 |
| Coulomb の静電ポテンシャル (外部ソフト不要) | `coulombic` | APBS 経由だけ (APBS の導入が要る) |
| 水素の付加・部分電荷 | `addh`、`addcharge` | 無い。Coulomb、clash、水素結合の精度の前提になる |
| 生物学的な会合体 | `sym assembly` | 既存 plan あり (未実装) |
| 配列ビューアの拡張 (アラインメント表示、保存度での色分け) | Sequence Viewer | chain ごとの残基の表と選択の連動だけ |
| 配列ベースの重ね合わせ | `matchmaker` | 構造ベース (SSM、US-align、LSQ)。`mmaker` は RMSD を報告しない |
| ユーザー定義の属性と、属性での色分け・選択 | `defattr`、`color byattribute`、Render by Attribute | B-factor などの既存の値だけ |
| altloc の切り替え UI | Altloc Explorer | 選択の `alt` キーワードと inspector での表示だけ |
| 質量中心・軸・面・重心の object | `define axis/plane/centroid`、`measure center` | 無い。helix 間の角度の測定などに使う |
| マーカーの手置き | Marker Placement | 無い。地図上の位置の印や、経路の長さの測定に使う |
| 地図の測定 | Measure Volume and Area、Measure and Color Blobs、Map Statistics | level のヒストグラムだけ |
| 地図の一部を消す | Map Eraser | zone (原子の近くだけ残す) と、小さな破片を隠す dust (`../architecture/map-surface-dust.md`) |
| 地図の等値面を近くの原子の色で塗る | `color zone` | C++ にはあるが、画像の書き出しで例外になる不具合がある |
| MD の解析プロット | RMSD などのプロット | 再生だけ |
| glTF / OBJ での書き出し | `save .glb/.obj` | png、pov、stl、mqo。glTF は Blender や Web、3D プリントで使う |
| 結晶中の接触 | Crystal Contacts | 対称分子の表示はあるが、接触の一覧は無い |

## 4. C: 価値はあるが重い、または用途が限られるもの

- **構造予測と検索の起動**: AlphaFold / ESMFold / Boltz の実行、BLAST、Foldseek。外部サービスや計算環境に依存する。
  AlphaFold の PAE の表示は既存 plan にある。
- **ドッキング結果のブラウザ** (ViewDock): SDF の reader はあるが、化合物を順に見る UI が無い。
- **検証系**: Check Waters、Ramachandran、clashscore。精密化のソフト側で足りることが多い。
- **地図の分割** (Segger、Segmentations) と**エネルギー最小化** (Minimize Structure、1.11)。
- **ペプチド・核酸を配列から組み立てる** (Build Structure)、**SMILES から 3D**。
- **糖鎖の SNFG 記号**、**crosslink や金属配位の表示**。
- **VR、DICOM、会議機能**: 対象外でよい。

## 5. 既にあるもの (確認だけ)

距離・角度・二面角の測定、morph、動画 (mp4)、ANISOU の楕円体、DSSP、B-factor の putty、核酸の slab / ladder、
AO・輪郭線、結晶の対称と unit cell、PDB / EMDB / AlphaFold DB / PubChem の取得、undo つきの session。

## 6. 最初の候補

どれも CueMol 単体で完結し、図作りに直接効く。

1. **画面固定の文字・凡例・スケールバー**。
2. **clash / contact と SASA**。水素結合の plan と同じ基盤で作れる。
3. **地図の Gaussian フィルタ**。

## 7. 資料

- ChimeraX ChangeLog: https://www.rbvi.ucsf.edu/trac/ChimeraX/wiki/ChangeLog
- UCSF ChimeraX News: https://www.cgl.ucsf.edu/chimerax/news.html
- UCSF ChimeraX: Structure visualization for researchers, educators, and developers (PMC7737788):
  https://pmc.ncbi.nlm.nih.gov/articles/PMC7737788
- UCSF ChimeraX: Tools for structure building and analysis (PMC10588335):
  https://pmc.ncbi.nlm.nih.gov/articles/PMC10588335
- ChimeraX tutorial, Vorländer 2025:
  https://www.rbvi.ucsf.edu/chimerax/data/vorlander-jan2025/ChimeraX_tutorial.html
