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
| [261120-renderer-material-plan.md](261120-renderer-material-plan.md) | renderer の material の残り: material の検索のキャッシュ、色ごとの material | **未着手 / 必要になったら**。material を光に掛ける仕組み・金属度・環境の映り込み・toon・陶器は実装済み (`../architecture/renderer-material.md`) |
| [260908-tritium-plugin-system-plan.md](260908-tritium-plugin-system-plan.md) | tritium の plugin システム (JS/TS + C++ 両レーン)。VSCode 拡張機構の調査、C++ 登録機構の seam、packaging と配置、Phase 0/A/A'/B/C | **Phase 0 のみ実装済み** (react 側の in-tree plugin host。`../architecture/tritium_plugin/`)。実行時ロード (Phase A)、C++ レーン (Phase A')、schema 駆動 UI / sideload (Phase B)、重い native の分離 (Phase C) は未実装 |
| [umbreon-process-isolation-plan.md](umbreon-process-isolation-plan.md) | umbreon GI(OIDN) の大確保が Chromium PartitionAlloc で crash する件と、恒久対策としての process 分離 (mmap zero-copy) | **未実装 / 当面着手しない**。§2 の原因究明は確定した調査結果。着手条件は crash が実害になったとき |
| [260925-molcoord-atom-vector-plan.md](260925-molcoord-atom-vector-plan.md) | `MolCoord` の原子プール (`std::map<int, MolAtomPtr>` + 検索用の索引 vector) を、所有も持つ vector に置き換える案。互換 `AtomIter`、見込み (メモリ 5-6% 減) と着手時の確認事項 | **未実装 / 今後の課題**。GRO 読み込み高速化 (`perf/gro-load`) では索引の併設までで止めた |
| [pymconsole-research-260529.md](pymconsole-research-260529.md) | PyMOL コマンド言語に部分互換な「PyM console」導入の調査報告 (着手前の調査記録) | §4 の写像総表は 260928 の候補の出どころとして有効。§0 の embedded Python パーサ / C++ 新 API は不採用 (TS 実装)。実装済みの仕様は `../architecture/console-pymol-dialect.md` |
| [261011-op-console-backlog-plan.md](261011-op-console-backlog-plan.md) | op / console / MCP の未実装項目の一覧: マクロの残り・バッチ実行・録画ボタン・記録の対応表の拡充、op になっていない service、MCP の resource / introspection、console 本体の残り | **未実装 (候補の一覧)**。実装済みの仕様は `../architecture/op-catalog.md` ほか |
| [260928-pymconsole-remaining-plan.md](260928-pymconsole-remaining-plan.md) | console の PyMOL dialect に残ったコマンドの候補: MD trajectory 系 (`intra_fit`・`smooth`・`join_states` など)、picking 依存、重量級アルゴリズム、既存コマンドの小改善、script の検証 (`CueMol/pym-compare`) で残ったものの頻度 | **未着手 / 後日**。実装済みの仕様は `../architecture/console-pymol-dialect.md` |
| [261017-tube-gpu-mesh-plan.md](261017-tube-gpu-mesh-plan.md) | tube 系 renderer の GPU mesh 化の残り: VBO 転送量のさらなる削減 (4b / 4c、計測次第)、再生中だけ詳細度を落とす案 (4d、方針判断が要る) | **tube / ribbon / cartoon / nucl の GPU mesh と座標更新の高速化は実装済み** (`../architecture/tube-gpu-mesh.md`)。残りは未着手 |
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
| [261103-chimerax-console-plan.md](261103-chimerax-console-plan.md) | ChX console (console の ChimeraX dialect) の残り: lighting・windowsize・clip (CueMol 側の機能追加が先に要る)、backbone を隠す規則と非表示の原子の style 保持 (表示状態を別に持つ必要がある)、`fit_view` op | **未実装** (既存機能で作れるコマンドは実装済み。`../architecture/console-chimerax-dialect.md`) |
| [261017-tube-raycast-memo-plan.md](261017-tube-raycast-memo-plan.md) | tube / cartoon の GPU raycast (impostor) の設計メモ: dev201608 の rctube の経緯、掃引パラメータの 1D 求根 + 断面 SDF 案、文献調査 | **検討メモ**。着手前に CPU で試作して安定性を確かめる |
| [261111-chx-nucl-base-none-plan.md](261111-chx-nucl-base-none-plan.md) | ChX console の `nucleotides` を、inspector の nucl Base type の None (`basepair` + `base_size = 0`) に合わせる: `baseMode` で None を `atoms` と判定し、slab / ladder にするとき太さを既定値に戻す | **未実装** (None 自体は実装済み。`../architecture/tube-gpu-mesh.md`) |
| [261108-chx-surface-per-chain-speed-plan.md](261108-chx-surface-per-chain-speed-plan.md) | ChX の `surface` が chain ごとに流す処理を軽くする (色は chain ごとに 1 色、作った直後の `showsel` の空書きをやめる) | **未実装** (plugin で完結) |
| [261108-clip-planes-and-caps-plan.md](261108-clip-planes-and-caps-plan.md) | ChimeraX と同等の clipping plane (near / far / front / back、renderer ごとの切り替え) と、切った表面の断面の蓋。シェーダーの `discard`、蓋は [261206](261206-slab-surface-cap-plan.md) の stencil の方法、外部レンダラー (umbreon の front / back) | **未実装 / 着手の条件あり** (libcuemol2 の変更) |
| [261206-slab-surface-cap-plan.md](261206-slab-surface-cap-plan.md) | slab の手前の面で切れた表面の蓋の残り: 開いた mesh の手当ての残り (`isosurf` の dust と数える用の箱の蓋、表示される箱の蓋と負の level)、表面と同じ塗り方の蓋の残り (回転の間の費用)、POV-Ray の蓋 | **一部が未実装**。stencil で数える描き方、`isosurf` / `dsurface` / `molsurf` の 1 色の蓋・表面と同じ塗り方の蓋、透明な表面、`dsurface` の pick、GUI、ChX の `surface cap`、umbreon の蓋は実装済み (`../architecture/slab-surface-cap.md`)。[261108](261108-clip-planes-and-caps-plan.md) (向きの自由な clip 面) の蓋もこの方法で、こちらが先 |
| [261207-atom-tube-clip-cap-plan.md](261207-atom-tube-clip-cap-plan.md) | tube 系 (`tube` / `ribbon` / `cartoon` / `nucl`) の slab の蓋の書き出し: umbreon の巻き数の数え方と、section の三角形を数える立体にする書き出し、POV-Ray | **一部が未実装**。tube 系の画面の蓋 (`../architecture/slab-tube-cap.md`) と、`cpk` / `ballstick` / `tracestick` の蓋 (画面と umbreon、`../architecture/slab-atom-cap.md`) は実装済み |

## 実装済み (旧ルールで残っているもの)

以前は実装済みの plan を履歴として残していた。以下はその名残で、触るときに仕様を architecture 側へ移してから削除する。

| ファイル | 内容 | 実装の所在 |
|---|---|---|
| [261010-ui-layout-inspect-plan.md](261010-ui-layout-inspect-plan.md) | Playwright `_electron` による UI レイアウトの自己検証ツール (実装中に Claude が使う。pin した表示との比較による回帰テストはしない) | `tritium/react-gui/e2e/`、`src/renderer/shell/E2eBridge.tsx`、`task inspect_tritium_ui`。仕様は `../architecture/ui-layout-inspect.md` |
| [261005-hover-highlight-retention-plan.md](261005-hover-highlight-retention-plan.md) | 3D view の hover highlight / チップをボタン押下 (クリック) では消さず、押下点から 2px 以上のドラッグ (C++ の drag start 判定と同じ) でのみ消す | `tritium/react-gui/src/renderer/features/molview/useHoverInfoHandler.ts` |
| [260917-camera-pane-plan.md](260917-camera-pane-plan.md) | 名前付き camera を scene tree の枝から独立した Camera pane に移し、View activity view (Camera pane + View pane) を新設。並べ替えを Camera の `ui_order` (nopersist) で持ち qsc の要素順として保存、新規作成時の既存名は上書き、save/apply の with show/hide 版をツールバーに | `tritium/react-gui/src/renderer/features/camera/` と `src/qsys/Camera.{hpp,cpp,qif}` / `Scene.cpp`。[`../architecture/camera-pane.md`](../architecture/camera-pane.md) |
| [260913-mdtools-plugin-plan.md](260913-mdtools-plugin-plan.md) | mdtools (MD trajectory) の GUI -- 開くフロー・Trajectory bottom tab・worker service -- を built-in plugin `mdtools` (既定オフ) へ切り出し。C++ module は常時ロードのままで GUI だけを gate する割り切り、morph service の分離、メニュー anchor の付け替え | `tritium/react-gui/src/plugins/mdtools/`。[`../architecture/md-trajectory-open-dialog.md`](../architecture/md-trajectory-open-dialog.md) |
| [260913-ai-agent-ai-sdk-plan.md](260913-ai-agent-ai-sdk-plan.md) | AI agent plugin の LLM 層を Vercel AI SDK (`ai` v7) へ載せ替え、OpenAI と Anthropic を `provider:model` で切り替え可能に。あわせて prompt history (↑/↓ でのシェル風呼び出し) を追加 | `tritium/react-gui/src/plugins/agent/` の `shared/modelSpec.ts` / `worker/modelProvider.ts` / `renderer/promptHistory.ts` ほか |
| [260912-ai-agent-plugin-plan.md](260912-ai-agent-plugin-plan.md) | 上記を tritium の plugin 機構に載せ替えた再計画。agent の内部設計はそのまま、置き場所と core への到達経路を plugin 化し、必要な受け皿 (push channel レーン / plugin prefs / settings 寄与点 / 汎用 secrets IPC / undo-redo lock) を汎用の plugin API として足す | `tritium/react-gui/src/plugins/agent/`。[`../architecture/ai-agent-plugin.md`](../architecture/ai-agent-plugin.md) |
| [260911-ai-agent-prompt-panel-plan.md](260911-ai-agent-prompt-panel-plan.md) | AI agent prompt panel の最初の計画 (core 直書き版)。調査結果と設計判断はここが初出 | **260912 に置き換え**。agent の内部設計は有効だが、配置は plugin 化された |
| [anim-panel-timeline-plan.md](anim-panel-timeline-plan.md) | AnimationPanel を Blender 風タイムラインへ再構築する移行計画 (`docs/migration/` から移設) | ADR-0029 (anim panel migration complete)。`features/animation/` |
| [260602-inspector-reset-ui-plan-prompt.md](260602-inspector-reset-ui-plan-prompt.md) | Inspector の per-property reset UI (計画作成の依頼書) | `features/inspector/` の `onResetValue` / `onResetAll` |
| [260717-cpk-coord-texture-direct-update-plan.md](260717-cpk-coord-texture-direct-update-plan.md) | CPK renderer の座標テクスチャ direct update (Phase 1) と MD trajectory (Phase 2) の位置づけ | Phase 1: PR #441 |
| [260718-compiler-warnings-cleanup-plan.md](260718-compiler-warnings-cleanup-plan.md) | libcuemol2 のコンパイラ警告の整理・削減 | PR #440 |
| [260718-line-cyl-coord-texture-direct-update-phase3-plan.md](260718-line-cyl-coord-texture-direct-update-phase3-plan.md) | 線・円柱系レンダラの座標テクスチャ direct update (Phase 3) | PR #443 |
| [260718-md-trajectory-phase2-plan.md](260718-md-trajectory-phase2-plan.md) | MD trajectory (DCD) の realtime 表示 (Phase 2) | `src/modules/mdtools/`、`Trajectory` / `DCDTrajReader` |
| [260719-md-trajectory-bottom-pane-plan.md](260719-md-trajectory-bottom-pane-plan.md) | MD trajectory bottom pane の undo/redo (Phase D) | PR #448 ほか。`../architecture/md-trajectory-bottom-pane.md` (Phase D-1 まで実装済み) |
| [260720-animmgr-state-restore-plan.md](260720-animmgr-state-restore-plan.md) | AnimMgr のアニメ前プロパティ保存/復元 (movie rendering の前提) | ADR-0040 decision (3) |
| [260720-movie-rendering-plan.md](260720-movie-rendering-plan.md) | Rendering window の Still/Animation モード (movie rendering) | ADR-0040 decision (1) |
| [amber_reader_planning_instructions.md](amber_reader_planning_instructions.md) | AMBER トポロジ/座標リーダー (計画作成の指示書) | `AmberPrmtopReader` / `AmberNetCDFReader` |
| [create_buffer_260521.md](create_buffer_260521.md) | WebGL2 の GPU buffer 生成から C++ -> V8 memcpy を除く | commit `1a25c878` (GpuPrim buffer alloc を DisplayContext 経由に) |
| [gro_reader_planning_brief.md](gro_reader_planning_brief.md) | GROMACS `.gro` リーダー (計画作成の指示書) | `GROFileReader` |
| [IMPLEMENT_SelectionBuilder.md](IMPLEMENT_SelectionBuilder.md) | Selection Builder (selection syntax 補助 UI) の実装指示書 | `h3-kit/selection/`、`__test__/SelectionBuilder.test.tsx` |
| [raytrace-rendering-ui-plan.md](raytrace-rendering-ui-plan.md) | レイトレーシングレンダリング UI (案 C) の実装計画 (着手前ドラフト) | 最終形は独立した Rendering window。ADR-0017 / ADR-0035 |
| [rendering-ui-plan.md](rendering-ui-plan.md) | 上記計画を作らせるための指示書 | 同上 |
| [selection-builder-plan-instruction.md](selection-builder-plan-instruction.md) | Selection Builder の計画作成の指示書 | 同上 (`IMPLEMENT_SelectionBuilder.md` の前段) |
| [specs-260427-async-core-wrapper-md-load-sequential-moon.md](specs-260427-async-core-wrapper-md-load-sequential-moon.md) | core 呼び出しの再設計 (worker-side service modules) | `renderer/worker/server/services/` |
| [viewport-tools-phase1-2.md](viewport-tools-phase1-2.md) | Viewport tool system (Phase 1 & 2) | `contexts/ActiveToolContext.tsx`、`__test__/viewportTools.test.ts` |
