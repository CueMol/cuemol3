# Implementation plans

実装計画・計画作成の依頼書・着手前の調査記録の置き場。

**このディレクトリは「まだ実装されていないもの」だけを持つ。**
実装が済んだ仕様の説明は [`../architecture/`](../architecture/_index.md) 側に置く
(architecture は現在のコードの spec として読めることを保証する)。UXP -> tritium の
移植判断は [`../migration/adr/`](../migration/adr/_index.md)。

項目を実装したら、その仕様 (現在の挙動、設計判断の理由、計画から変えた点) を architecture 側に
書き起こしてから plan から消す。全項目が済んだ plan はファイルごと削除し、下表の行も消す
(経緯は git 履歴で追う)。

**主な実装が済んだら、細かい残りがあってもファイルを消す。** 残っていると、その plan が未着手に見えるため。
細かい残りは書き残さず、問題になったときに対応する (今も起きる不具合だけは architecture の該当ページに書く)。
まとまった作業が残るときだけ、その作業を主題にした plan に書き直し、名前も合わせる。

新規ファイルの命名は `YYMMDD-<slug>-plan.md` (例: `260908-tritium-plugin-system-plan.md`)。

---

## 現役 (未実装)

| ファイル | 内容 | 状態 |
|---|---|---|
| [261227-webgpu-backend-plan.md](261227-webgpu-backend-plan.md) | 3D 表示の WebGPU backend: 座標の規約を WGSL への変換と peer で吸収する項目、backend の実装、compute の利用 (isosurface、map の filter など) | **未着手**。そのための interface の refactoring は済み (`../architecture/gfx-*.md`) |
| [260908-tritium-plugin-system-plan.md](260908-tritium-plugin-system-plan.md) | 1 回のビルドから機能の有無が違う版をパッケージの段階で作るための native plugin (dlopen) 化。残りは CI で Python 入りの版を作って release に載せること。後続: legacy component (POV-Ray / LuxRender / LuxCore / MQO / WBP の書き出し)、plugin を app の外に置いて updater が入れ直す形、JS/TS plugin の実行時ロード | **未実装**。native plugin を読む仕組みと pybr plugin は実装済み (`../architecture/native-plugin.md`、`pybr-plugin.md`)。JS/TS の内蔵 plugin の仕組みも実装済み (`../architecture/tritium_plugin/`) |
| [270101-boost-to-std-plan.md](270101-boost-to-std-plan.md) | 配布物から Boost の shared library を外す (`find_package` の components と複写の掃除。cuetty の `program_options` だけ残る)。`std` に同じものがある header だけの Boost (`unordered_map`、`isfinite`、`BOOST_FOREACH` など) も移す | **未着手**。配布の PR は native plugin の plan のパッケージと CI の PR の後。`boost::filesystem` から `std::filesystem` への移行は済み (`../architecture/fs-path-utf8.md`) |
| [260925-molcoord-atom-vector-plan.md](260925-molcoord-atom-vector-plan.md) | `MolCoord` の原子プール (`std::map<int, MolAtomPtr>` + 検索用の索引 vector) を、所有も持つ vector に置き換える案。互換 `AtomIter`、見込み (メモリ 5-6% 減) と着手時の確認事項 | **未実装 / 今後の課題**。GRO 読み込み高速化 (`perf/gro-load`) では索引の併設までで止めた |
| [261011-macro-batch-plan.md](261011-macro-batch-plan.md) | フォルダのファイルへのマクロのバッチ実行、引数が 2 つ以上のマクロ、録画ボタン | **未着手**。op の記録と qax の再生は実装済み (`../architecture/action-log.md`) |
| [261017-tube-color-texture-plan.md](261017-tube-color-texture-plan.md) | tube 系の色を頂点色から「残基ごとの色 texture + 静的な色キー」に変え、色変更で VBO に触らないようにする案 | **未実装 / 今後実装する案**。色の更新がボトルネックになったら着手 |
| [261112-chx-alphafold-pae-plan.md](261112-chx-alphafold-pae-plan.md) | ChimeraX console: AlphaFold の PAE (取得、`alphafold pae` のドメインの色分け) | **未着手 / 後日**。値つきの palette と、AF DB の分子の pLDDT の着色 (`mol.coloring` + `$molcol`) は実装済み (`../architecture/console-chimerax-dialect.md`、`../architecture/database-fetch.md`) |
| [261103-tritium-cli-autoupdate-plan.md](261103-tritium-cli-autoupdate-plan.md) | `tritium_cli autoupdate`: app の updater を `/app/update` で駆動 (owner 付き lease、GUI の自動 restart 抑止、開始 phase ごとの引き継ぎ) | **未着手 / 後日**。subcommand 拡充 (実装済み、`../architecture/local-api-server.md` §5) から分離 |
| [261129-chx-feature-gap-survey-plan.md](261129-chx-feature-gap-survey-plan.md) | ChimeraX にあって CueMol3 に無い機能の調査記録: 優先度 A (画面固定の文字・凡例・スケールバー、表示状態つきの Scenes、clash / contact、SASA、側鎖の置換、`fitmap`、地図の断面表示、clip)、B、C と、最初の候補 | **未着手 (調査の記録)**。着手するものは個別の plan に切り出す |
| [261202-plot-panel-survey-plan.md](261202-plot-panel-survey-plan.md) | 解析 plot の表示の調査記録: ChimeraX の出し方 (Log / ツール窓 / Shell)、CueMol3 での案 (plot の形に合わせた置き場所: 下部パネル・molview の横・別窓、3D 表示との連動、データの持ち方、描画ライブラリの候補) | **未着手 (調査の記録)**。着手するときに実装 plan に切り出す |
| [261108-em-map-features-plan.md](261108-em-map-features-plan.md) | 電顕 map の機能: 原子モデルから密度 map を作る (`molmap`)、map 同士の演算、`fitmap` | **未実装 / 今後実装する** |
| [261108-assembly-symmetry-plan.md](261108-assembly-symmetry-plan.md) | 生物学的な会合体の対称 (mmCIF の `_pdbx_struct_oper_list` / `_pdbx_struct_assembly_gen`) を、`SymmRenderer` の複製として描く。ChX の `sym #1 assembly N` | **未実装 / 今後実装する** |
| [261108-hbonds-geometric-detection-plan.md](261108-hbonds-geometric-detection-plan.md) | 水素結合の検出を ChimeraX の `hbonds` (Mills & Dean の距離と角度の基準) を参考に改善する: libcuemol2 の検出 (原子型の供与体・受容体の印を使う)、`analyze_interactions` の判定の方法、ChX の `hbonds` / `~hbonds`、GUI の Interaction Analysis | **未実装** |
| [261017-tube-raycast-memo-plan.md](261017-tube-raycast-memo-plan.md) | tube / cartoon の GPU raycast (impostor) の設計メモ: dev201608 の rctube の経緯、掃引パラメータの 1D 求根 + 断面 SDF 案、文献調査 | **検討メモ**。着手前に CPU で試作して安定性を確かめる |
| [261108-chx-surface-per-chain-speed-plan.md](261108-chx-surface-per-chain-speed-plan.md) | ChX の `surface` が chain ごとに流す処理を軽くする (色は chain ごとに 1 色、作った直後の `showsel` の空書きをやめる) | **未実装** (plugin で完結) |
| [261108-clip-planes-and-caps-plan.md](261108-clip-planes-and-caps-plan.md) | scene とカメラに付いた clipping plane (ChimeraX の `clip` の near / far / front / back): 面の置き場所、全部の renderer に効かせること、複数枚の蓋、op、GUI、ChX の `clip` | **未実装 / 着手の条件あり**。renderer ごとの面の基盤 (`../architecture/renderer-clip-plane.md`) を使う |
| [261214-remove-cgal-plan.md](261214-remove-cgal-plan.md) | CGAL への依存を外す: 最も近い原子の探索 (`AtomPosMap2`、`around` の選択) を自前のグリッドに、POV-Ray / LuxRender の edge の見え方の AABB tree を自前の BVH に、表面の切り口の制約付き Delaunay を小さい外部ライブラリと格子点に置き換え、最後に build scripts と CMake から CGAL を外す | **未実装**。4 段階 (PR を分ける)。切り口の外部ライブラリの選定が残る |
