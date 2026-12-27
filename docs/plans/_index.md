# Implementation plans

実装計画・計画作成の依頼書・着手前の調査記録の置き場。

**このディレクトリは「まだ実装されていないもの」だけを持つ。**
実装が済んだ仕様の説明は [`../architecture/`](../architecture/_index.md) 側に置く
(architecture は現在のコードの spec として読めることを保証する)。UXP -> tritium の
移植判断は [`../migration/adr/`](../migration/adr/_index.md)。

項目を実装したら、その仕様 (現在の挙動、設計判断の理由、計画から変えた点) を architecture 側に
書き起こしてから plan から消す。全項目が済んだ plan はファイルごと削除し、下表の行も消す
(経緯は git 履歴で追う)。一部だけ済んだ plan は残りの項目だけに書き直す。

新規ファイルの命名は `YYMMDD-<slug>-plan.md` (例: `260908-tritium-plugin-system-plan.md`)。

---

## 現役 (未実装)

| ファイル | 内容 | 状態 |
|---|---|---|
| [261227-test-refactoring-plan.md](261227-test-refactoring-plan.md) | テストの refactoring の残り: gfx の計画の後に触るもの (hit test の JSON)、まだ畳んでいない suite (umbreon、Python の ndarray、react-gui の UI 側)、POV-Ray と隠線の書き出し、テストを書いていて見つかり直していない不具合の一覧 | **一部が未実装**。層ごとの持ち分 (`CLAUDE.md` の「テスト方針」)、重複の畳み込み、C++ の契約の追加、C++ が出す JSON と TS の読み取りの突き合わせ、`recordOp` の固定は実装済み |
| [261227-webgpu-ready-gfx-refactoring-plan.md](261227-webgpu-ready-gfx-refactoring-plan.md) | 3D 表示の backend を WebGL2 から WebGPU に載せ替えられる形にする refactoring (libcuemol2 の `src/gfx`、addon の bridge、worker の WebGL2 層、shader): 画像の比較などの守り、GPU の device の分離、uniform の block 化、描画の状態を値に、pass の明示、読み戻しと初期化の非同期化。WebGPU backend と compute の実装は別の plan | **R8 (座標の規約と texture の形式) だけが未着手**。uniform の block 化、program の記述と texture の slot、変換できる source (`../architecture/gfx-shader-conventions.md`)、描画の状態の値 (`../architecture/gfx-draw-state.md`)、frame と pass (`../architecture/gfx-render-pass.md`)、uniform の block を値が変わったときだけ送ること・初期化と能力・device の喪失 (`../architecture/gfx-peer-bridge.md`)、読み戻しの 2 段 (`../architecture/gfx-readback.md`) は実装済み。WebGPU の試作は済み、結果 (`../reviews/261227-webgpu-spike-notes.md`) で R2 以降の中身を確定した。守り (`../architecture/gfx-picture-check.md`) と bridge の整理・resource の持ち主 (`../architecture/gfx-peer-bridge.md`) は実装済み |
| [261226-map-gaussian-filter-plan.md](261226-map-gaussian-filter-plan.md) | density map の Gaussian blur / sharpen の残り: float の標本を必要になったときに source の file から読む形 (`.qsc` には float32 を保存)、速度 (等値面の作り直し、FFTW の thread 版)、cache の解放、量子化の範囲、GPU (compute shader) | **一部が未実装**。float の標本、`filter_bfactor` / `filter_dmin`、Density map pane の Filter section、op `set_map_filter`、ChX の `volume gaussian` / `volume sharpen` は実装済み (`../architecture/map-gaussian-filter.md`) |
| [261120-renderer-material-plan.md](261120-renderer-material-plan.md) | renderer の material の残り: material の検索のキャッシュ、色ごとの material | **未着手 / 必要になったら**。material を光に掛ける仕組み・金属度・環境の映り込み・toon・陶器は実装済み (`../architecture/renderer-material.md`) |
| [260908-tritium-plugin-system-plan.md](260908-tritium-plugin-system-plan.md) | 1 回のビルドから機能の有無が違う版をパッケージの段階で作るための native plugin (dlopen) 化。Phase 1: 仕組み + `pybr` (Python) の plugin 化と Python 入りの版、Phase 2: legacy component (POV-Ray / LuxRender / LuxCore / MQO / WBP の書き出し)、Phase 3: JS/TS plugin の実行時ロード | **未実装**。JS/TS の内蔵 plugin の仕組みは実装済み (`../architecture/tritium_plugin/`) |
| [260925-molcoord-atom-vector-plan.md](260925-molcoord-atom-vector-plan.md) | `MolCoord` の原子プール (`std::map<int, MolAtomPtr>` + 検索用の索引 vector) を、所有も持つ vector に置き換える案。互換 `AtomIter`、見込み (メモリ 5-6% 減) と着手時の確認事項 | **未実装 / 今後の課題**。GRO 読み込み高速化 (`perf/gro-load`) では索引の併設までで止めた |
| [pymconsole-research-260529.md](pymconsole-research-260529.md) | PyMOL コマンド言語に部分互換な「PyM console」導入の調査報告 (着手前の調査記録) | §4 の写像総表は 260928 の候補の出どころとして有効。§0 の embedded Python パーサ / C++ 新 API は不採用 (TS 実装)。実装済みの仕様は `../architecture/console-pymol-dialect.md` |
| [261211-headless-cli-plan.md](261211-headless-cli-plan.md) | window を開かずに console を使う `tritium_cli --headless` (macOS が主、Linux の計算ノードも): worker の service 群を Node で動かす host (macOS はアプリの Electron を Node として使う)、window の代役、GL 依存機能の扱い、Linux の tarball 配布と `curl ... | bash` の install.sh、stdio の MCP | **未実装 (調査済み、着手前)**。spike で umbreon の render と addon の Node 動作を確かめてから進める |
| [261011-op-console-backlog-plan.md](261011-op-console-backlog-plan.md) | op / console / MCP の未実装項目の一覧: マクロの残り・バッチ実行・録画ボタン・記録の対応表の拡充、op になっていない service、MCP の resource / introspection、console 本体の残り | **未実装 (候補の一覧)**。実装済みの仕様は `../architecture/op-catalog.md` ほか |
| [260928-pymconsole-remaining-plan.md](260928-pymconsole-remaining-plan.md) | console の PyMOL dialect に残ったコマンドの候補: MD trajectory 系 (`intra_fit`・`smooth`・`join_states` など)、picking 依存、重量級アルゴリズム、既存コマンドの小改善、script の検証 (`CueMol/pym-compare`) で残ったものの頻度 | **未着手 / 後日**。実装済みの仕様は `../architecture/console-pymol-dialect.md` |
| [261017-tube-gpu-mesh-plan.md](261017-tube-gpu-mesh-plan.md) | tube 系 renderer の GPU mesh 化の残り: 再生中だけ詳細度を落とす案 (方針判断が要る)、1 本のバッファに収まらない mesh を分けて描く案 | **tube / ribbon / cartoon / nucl の GPU mesh、座標更新の高速化、上限を超える mesh を描かない判定は実装済み** (`../architecture/tube-gpu-mesh.md`)。残りは未着手 |
| [261017-tube-color-texture-plan.md](261017-tube-color-texture-plan.md) | tube 系の色を頂点色から「残基ごとの色 texture + 静的な色キー」に変え、色変更で VBO に触らないようにする案 | **未実装 / 今後実装する案**。色の更新がボトルネックになったら着手 |
| [261112-chx-alphafold-pae-plan.md](261112-chx-alphafold-pae-plan.md) | ChimeraX console: AlphaFold の PAE (取得、`alphafold pae` のドメインの色分け) | **未着手 / 後日**。値つきの palette と、AF DB の分子の pLDDT の着色 (`mol.coloring` + `$molcol`) は実装済み (`../architecture/console-chimerax-dialect.md`、`../architecture/database-fetch.md`) |
| [261027-palette-set-switch-plan.md](261027-palette-set-switch-plan.md) | 分子の既定の色分けのテーマ (`default_paint`) を GUI から選ぶ | **未実装 / 今後の課題**。テーマの定義と style での手動切り替えは実装済み (`../architecture/default-paint-palette.md`) |
| [261028-get-pdb-emdb-followups-plan.md](261028-get-pdb-emdb-followups-plan.md) | Get PDB の EMDB 対応で後回しにした項目 (subsample、検証値の表示、EMDB 単独 entry の検索、Volume Server) | **未実装 (候補の一覧)**。EMDB 対応とキーワード検索は実装済み (`../architecture/get-pdb-emdb.md`、`../architecture/get-pdb-keyword-search.md`) |
| [261103-tritium-cli-autoupdate-plan.md](261103-tritium-cli-autoupdate-plan.md) | `tritium_cli autoupdate`: app の updater を `/app/update` で駆動 (owner 付き lease、GUI の自動 restart 抑止、開始 phase ごとの引き継ぎ) | **未着手 / 後日**。subcommand 拡充 (実装済み、`../architecture/local-api-server.md` §5) から分離 |
| [261107-chx-tutorial-survey-plan.md](261107-chx-tutorial-survey-plan.md) | ChimeraX の tutorial 17 本 (845 行) を ChX console に流した調査の記録と、後で検討するもの: 新しいコマンド (`volume`・`lighting`・`hbonds`・`coulombic`・`morph`・`preset` ほか)、CueMol 側の機能追加が要るもの (`clip`・`mlp`・`fitmap`・`movie` ほか)、断る対象、dialect から op への省略可の引数の共通の対策 | **未着手 / 別途検討** |
| [261129-chx-feature-gap-survey-plan.md](261129-chx-feature-gap-survey-plan.md) | ChimeraX にあって CueMol3 に無い機能の調査記録: 優先度 A (画面固定の文字・凡例・スケールバー、表示状態つきの Scenes、clash / contact、SASA、側鎖の置換、地図の Gaussian フィルタ、`fitmap`、地図の断面表示、clip)、B、C と、最初の候補 | **未着手 (調査の記録)**。着手するものは個別の plan に切り出す |
| [261202-plot-panel-survey-plan.md](261202-plot-panel-survey-plan.md) | 解析 plot の表示の調査記録: ChimeraX の出し方 (Log / ツール窓 / Shell)、CueMol3 での案 (plot の形に合わせた置き場所: 下部パネル・molview の横・別窓、3D 表示との連動、データの持ち方、描画ライブラリの候補) | **未着手 (調査の記録)**。着手するときに実装 plan に切り出す |
| [261108-em-map-features-plan.md](261108-em-map-features-plan.md) | 電顕 map の機能: 囲む体積 (分子量) で level を決める (`volume encloseVolume`)、原子モデルから密度 map を作る (`molmap`)。関連して map 同士の演算と `fitmap` | **未実装 / 今後実装する** |
| [261108-assembly-symmetry-plan.md](261108-assembly-symmetry-plan.md) | 生物学的な会合体の対称 (mmCIF の `_pdbx_struct_oper_list` / `_pdbx_struct_assembly_gen`) を、`SymmRenderer` の複製として描く。ChX の `sym #1 assembly N` | **未実装 / 今後実装する** |
| [261108-hbonds-geometric-detection-plan.md](261108-hbonds-geometric-detection-plan.md) | 水素結合の検出を ChimeraX の `hbonds` (Mills & Dean の距離と角度の基準) を参考に改善する: libcuemol2 の検出 (原子型の供与体・受容体の印を使う)、`analyze_interactions` の判定の方法、ChX の `hbonds` / `~hbonds`、GUI の Interaction Analysis | **未実装** |
| [261103-chimerax-console-plan.md](261103-chimerax-console-plan.md) | ChX console (console の ChimeraX dialect) の残り: lighting・windowsize・clip (CueMol 側の機能追加が先に要る)、cartoon 表示中の backbone を隠す規則、`fit_view` op | **未実装** (既存機能で作れるコマンドは実装済み。`../architecture/console-chimerax-dialect.md`) |
| [261017-tube-raycast-memo-plan.md](261017-tube-raycast-memo-plan.md) | tube / cartoon の GPU raycast (impostor) の設計メモ: dev201608 の rctube の経緯、掃引パラメータの 1D 求根 + 断面 SDF 案、文献調査 | **検討メモ**。着手前に CPU で試作して安定性を確かめる |
| [261111-chx-nucl-base-none-plan.md](261111-chx-nucl-base-none-plan.md) | ChX console の `nucleotides` を、inspector の nucl Base type の None (`basepair` + `base_size = 0`) に合わせる: `baseMode` で None を `atoms` と判定し、slab / ladder にするとき太さを既定値に戻す | **未実装** (None 自体は実装済み。`../architecture/tube-gpu-mesh.md`) |
| [261108-chx-surface-per-chain-speed-plan.md](261108-chx-surface-per-chain-speed-plan.md) | ChX の `surface` が chain ごとに流す処理を軽くする (色は chain ごとに 1 色、作った直後の `showsel` の空書きをやめる) | **未実装** (plugin で完結) |
| [261108-clip-planes-and-caps-plan.md](261108-clip-planes-and-caps-plan.md) | ChimeraX と同等の clipping plane (near / far / front / back、renderer ごとの切り替え) と、切った表面の断面の蓋。シェーダーの `discard`、蓋は [261206](261206-slab-surface-cap-plan.md) の stencil の方法、外部レンダラー (umbreon の front / back) | **未実装 / 着手の条件あり** (libcuemol2 の変更) |
| [261225-renderer-clip-plane-plan.md](261225-renderer-clip-plane-plan.md) | renderer ごとの clipping plane の残り: `ballstick` の環の板の蓋、POV-Ray の書き出し、目視で未確認の項目 | **一部が未実装**。面で切ること、表面・tube 系・球・棒の蓋、op (`clip_renderer` / `remove_clip_plane`)、GUI (Tools > `Cut by slab plane...`)、umbreon の書き出しは実装済み (`../architecture/renderer-clip-plane.md`)。[261108](261108-clip-planes-and-caps-plan.md) はこの基盤を使う |
| [261206-slab-surface-cap-plan.md](261206-slab-surface-cap-plan.md) | slab の手前の面で切れた表面の蓋の残り: 開いた mesh の手当ての残り (`isosurf` の dust と数える用の箱の蓋、表示される箱の蓋と負の level)、表面と同じ塗り方の蓋の残り (回転の間の費用)、POV-Ray の蓋 | **一部が未実装**。stencil で数える描き方、`isosurf` / `dsurface` / `molsurf` の 1 色の蓋・表面と同じ塗り方の蓋、透明な表面、`dsurface` の pick、GUI、ChX の `surface cap`、umbreon の蓋は実装済み (`../architecture/slab-surface-cap.md`)。[261108](261108-clip-planes-and-caps-plan.md) (向きの自由な clip 面) の蓋もこの方法で、こちらが先 |
| [261214-remove-cgal-plan.md](261214-remove-cgal-plan.md) | CGAL への依存を外す: 最も近い原子の探索 (`AtomPosMap2`、`around` の選択) を自前のグリッドに、POV-Ray / LuxRender の edge の見え方の AABB tree を自前の BVH に、表面の切り口の制約付き Delaunay を小さい外部ライブラリと格子点に置き換え、最後に build scripts と CMake から CGAL を外す | **未実装**。4 段階 (PR を分ける)。切り口の外部ライブラリの選定が残る |
| [261215-inspector-reset-followups-plan.md](261215-inspector-reset-followups-plan.md) | inspector の reset UI の残り: 変更済みだけを表示する切り替え、section ごとの reset、戻す先の default の値の表示 | **未実装 / 必要になったら**。property ごと・全体の reset と変更済みの印は実装済み |
