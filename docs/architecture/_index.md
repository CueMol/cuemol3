# Architecture documents

Cross-cutting design notes for libcuemol2 (C++) and the tritium app. One
file per topic. Topics here cover contracts and invariants that span
multiple modules and that are not obvious from any single header, plus
the design records for features and infrastructure that are **not** part
of the UXP -> tritium migration.

**This directory describes what is implemented.** A document lands here
once the behaviour it describes is in the tree, so a reader may treat
every page as a spec of the current code. Design work for something not
yet built -- an implementation plan, a proposed redesign, a "we should do
this later" note -- lives in [`../plans/`](../plans/) instead and moves
here (or is written up fresh here) when it ships. A page may still record
a known issue or a pending phase of work that is implemented around,
provided the page's subject itself exists.

Migration decisions live in [`../migration/adr/`](../migration/adr/_index.md)
and are numbered `ADR-NNNN`; documents here are named after their topic
instead. If a change ports a UXP surface it belongs there; if it adds
something UXP never had, or concerns build / packaging / internal
architecture, it belongs here.

- [frame と pass](gfx-render-pass.md) (日本語) -- GPU への描画を「target と clear」を持つ pass の列にする約束: off-screen の pass を先に済ませて画面の pass を 1 つにする frame の形、depth の copy、frame の終わりの通知、蓋の stencil の clear で pass を分けない理由
- [GPU からの読み戻し](gfx-readback.md) (日本語) -- GPU pick と画像の書き出しの読み戻しを「頼む」と「受け取る」の 2 段にした約束: C++ の中では待てない理由、層ごとの口 (`RenderTarget`、`View`、`ImgSceneExporter`、peer、`ViewHost.readbacksSettled`)、tritium の service が間で待つ形
- [描画の状態](gfx-draw-state.md) (日本語) -- blend・depth・culling・蓋の stencil の段を 1 つの値 (`gfx::RenderState`) で backend に渡す。値の中身、stencil の clear を別の命令にした理由、WebGL2 では違う field の分だけ GL を呼ぶこと
- [shader の書き方の約束](gfx-shader-conventions.md) (日本語) -- GLSL を 1 回だけ書いて 3 つの backend で使うための約束:
  sampler 以外の uniform は block で渡す (全画面の pass は `gfx::UniformBlock` に名前で入れて 1 回で送り、宣言と shader の
  ずれは gtest が照合する)、WGSL に変換できる source にしておく (行列を stage の間で渡さない、全画面の pass は
  `textureLod`)、座標の規約は OpenGL のもので書く (`gl_DepthRange` を使わない、depth は window の値から計算する)、変換できることの検査 `task check_shader_wgsl`。
- [addon と WebGL2 の間の bridge (graphics peer)](gfx-peer-bridge.md) (日本語) -- libcuemol2 の描画を addon が JS の
  peer に取り次ぐ約束: C++ の名前の一覧 (`PeerApi.hpp`) と TS の `GfxPeer` interface、method は view ごとに 1 回だけ
  探す、resource は view ではなく peer に属する (shader program は名前ごとに数え、最後の 1 つで消す)、JS 側の例外は release でも
  log に出す、shader の失敗は `nullptr` で返る、program ごとの uniform buffer は 1 つ、uniform の block は値が変わったときだけ送る、`bindCanvas` は待てる形で能力 (float の target、compute) は最初に聞く、device (WebGL の context) を失ったら resource が自分を作り直す。
- [3D 表示の絵と frame の手順を守る検査](gfx-picture-check.md) (日本語) -- 描画の code を変えたときに絵が
  変わっていないことを確かめる 3 つの検査: 実物の GPU で描いた scene (描画の経路ごとに 1 つ、ほかに device の喪失からの復帰) の絵を
  変更の前後で比べる `task gfx_shots_tritium`、1 frame の pass の順を pin する gtest、view を回している間の
  pass ごとの CPU の費用。基準の絵は機械ごとで、repository には入れない。
- [アプリの自動更新 (署名なし、macOS / Windows)](auto-update.md) (日本語) -- electron-updater を使わず、
  main が GitHub Releases API (4 桁タグ) からインストーラを Node で取得して SHA-256 を照合し、
  終了後にヘルパーが置換して起動を確認する (起動しなければロールバック)。mac は DMG から `.app` を
  rename で置換、Windows は `CueMol3 Updater.exe` で昇格して NSIS を silent 実行し、install dir を退避して戻す。VS Code 風の通知と
  Settings の行の 2 経路、`@cuemol/updater` パッケージ。

- [Console の Tab 補完](console-completion.md) (日本語) -- console panel と tritium_cli で共通の
  zsh 式補完。worker が候補ごとに「選んだときの行」を返し、`@cuemol/console-kit` の
  `completion.ts` が段組みとメニューの状態遷移を持つ。ファイル名の一致規則 (dot file、
  大小無視の再試行、load の拡張子優先、cd はディレクトリだけ)。

- [Console の履歴の検索 (Ctrl-R)](console-history-search.md) (日本語) -- console panel と tritium_cli の、zsh と同じインクリメンタル検索。console-kit の状態遷移、Windows / Linux のメニューの `Ctrl-R` との分け方 (`data-own-keys`)

- [Console の help と Markdown 出力](console-help-markdown.md) (日本語) -- `format: 'markdown'` の
  entry を `@cuemol/console-kit` の `markdown.ts` (`marked` の lexer) で読み、panel は React、
  tritium_cli は ANSI で描く。help は主題 -> コマンド -> 引数の 3 段で、op のコマンドの説明は
  MCP と同じ op の description から出す。

- [Camera pane と camera の表示順 (`ui_order`)](camera-pane.md) (日本語) --
  名前付き camera を scene tree の枝から独立した Camera pane に移した記録 (Camera / View pane は
  Explorer に置き、View activity view は非表示)。Camera に `ui_order` property (nopersist) を足し、
  qsc には `<camera>` 要素の並び順として保存する (object / renderer と同じ仕組み)。
  save / apply の with show/hide 版を含むツールバー、drag での並べ替え、既存名の上書き挙動。

- [view change の animation (slerp)](view-transition-animation.md) (日本語) --
  GUI の camera 適用 / focus / center 移動を、現在の view から目標へ滑らかに移す animation にする。
  `View::setCameraAnim` を EventManager の timer で回し (AnimMgr と同じ pump)、worker の `withViewAnim` が
  既存の即時の計算を包む。opt-in の `animate`、補間中の event 種別と終了処理、settle の場所、
  `ViewInputConfig.view_anim_msec` (0 で off)。

- [Mol Struct の Properties](molstruct-inspector.md) (日本語) --
  Mol Struct pane の Properties で、1 つ選んだ chain / residue / atom を inspector に読み取り専用で出す
  (残基の二次構造、原子の座標・B-factor・occupancy など)。`MolResidue.getPropStr` を script に公開。

- [Renderer の既定名](renderer-default-name.md) (日本語) --
  名前を指定しない renderer の名前は scene 全体で一意な `<型名 or preset 接頭辞><n>`。dialog・
  `add_renderer`・load / fetch 系の op で同じ規則。記録は既定名なら null、利用者が付けた名前は残す。

- [分子ビューのクリックとダブルクリックの判定](view-mouse-clicks.md) (日本語) --
  `MouseEventHandler` のダブルクリックは 500 ms 以内・同じボタン・4 px 以内の 2 回目の単クリック。
  ダブルクリックは 1 回目を使い切る。

- [Camera inspector](camera-inspector.md) (日本語) --
  Camera pane の Property / 右クリックで camera を inspector に出す (Name、Source、読み取り専用の
  View、visibility flags)。visibility flags の dialog を inspector の Visibility section に置き換え、
  1 操作 = 1 undo step で即時反映。`Camera::visAppend` / `visRemove` が camera event を出すようにした。

- [Styles view (Style Sets / Colors / Selections pane)](styles-panel.md) (日本語) --
  style set を scene tree の枝から外し、activity bar の Styles view に set の一覧と、選んだ set の
  色・selection を編集する pane を置いた記録。一覧は名前を探す順番 (scene の set、次に global)、
  編集できるかどうかは read only フラグだけで決め、同梱の set は起動時に read only にする。
  global (`user`) の set の編集は undo しない。書き込みは pending event を積む StyleManager を通す。

- [Ball & stick trace renderer (`tracestick`)](tracestick-renderer.md) (日本語) --
  主鎖 pivot atom (CA / P) を sphere + cylinder で結ぶ `trace` の ball & stick 版。
  segment 判定は MainChainRenderer 共通、coordinate texture 経路と display-list 経路、style 一覧。
- [主鎖 renderer の接続判定 (link mode)](mainchain-link-mode.md) (日本語) -- `MainChainRenderer` の
  property `linkmode`: topology の link で切る `cn` (既定) と、CA を通る主鎖の結合を距離で見る `ca`
  (CA だけのモデルは残基番号の連続)。`isLinked` の契約、cache、短い segment、`DisoRenderer` の点線、
  PyMOL と揃えていないところ
- [tube / ribbon / cartoon / nucl の GPU mesh](tube-gpu-mesh.md) (日本語) -- `TubeMeshBuilder` (Direct / Build /
  Update) と `TubeGpuSupport`。display list を経由せず `TrigGpuPrim` を直接構築し、`atomsMoved` と
  coloring の変更は VBO の in-place 書き換えで反映する。トポロジが座標に依存しない前提と invalidation の表。
- [cartoon の平滑化 spline (Reinsch 法)](smooth-spline-reinsch.md) (日本語) -- `SmoothSpline` の係数を
  長い segment は Reinsch 法 (5 重対角、O(n))、短い segment は密な正規方程式で解く自前実装。削除した
  ALGLIB `spline1dfitpenalizedw` と同じ曲線を返す。rho から λ への正規化の閉じた式、出力 node 配置、悪条件の入力。
- [GPU ID-buffer picking と 3D view の hover 情報 / hover highlight](gpu-id-picking.md) (日本語) --
  tritium の 3D view で、renderer が描いた幾何そのものに対する hittest (整数 render target に
  renderer/要素 ID を描画して読み戻す、Mol* の pick pass 方式) と、マウス hover で左下ステータスに対象を
  出す機能の設計。新しい ID 型は作らず、GL selection 由来の name stack (`loadName` / `startHit`) と
  `HitData` を GPU 経路の正式なデータ経路に昇格させた判断、頂点整数属性 / pick shader / CPU fallback 規則、
  uxp_gui を従来経路のまま保つ gating、hover UI (`naviHover` / throttle / busy 非計上)、採らなかった案
  (色に ID を埋め込む方式)。
- [selection 式の簡単化 (構文木の同値変換)](selection-simplify.md) (日本語) -- 組み立てた selection の式
  (GUI の選択の追加・Selection Builder・console の dialect) を、C++ の構文木に同値な書き換え規則を繰り返して
  短くし、再コンパイルできる文字列に戻す (`SelSimplifier`、`SelCommand::simplify`)。規則の一覧、同一性の判定と
  書き戻しの方針、簡単にする場所、context menu の Invert / Toggle sidechain / Around を構文木で行うこと。
- [主鎖・側鎖の選択 (`bymainch` / `bysidech`)](selection-main-side-chain.md) (日本語) -- 原子名とトポロジーの
  mainch / sidech リストの完全一致で判定すること、リストの無い残基 (水など) はどちらにも選ばれないこと、
  核酸のリストに並べる原子名の表記ゆれ (チミンのメチル基、リン酸の酸素)。
- [Op catalog と console (native / PyMOL / ChimeraX dialect)](op-catalog.md) (日本語) --
  AI agent の tool と console のコマンドを生成する core の op catalog。`.qif` 型に合わせた param DSL と
  意味型 (node 名・property path・selection)、`invokeOp` / `runInTxn`、agent の toolset と
  `enable_toolsets`、console の dialect の一覧と `DialectSyntax`、runtime と native / PyMOL / ChimeraX dialect、補完と結果整形。
- [名前の文字と、scene の JSON / XML への書き出し](scene-json-names.md) (日本語) -- C++ が JSON に入れる名前や
  選択式は `escapeQuots()` を通す (scene の名前の引用符で Scene pane と Sequence pane が空になった件)、XML に
  書けない制御文字は書き出しで落とす、制御文字を含む名前は断る (`invalidNameReason`、op の `newName` の
  引数と `invokeOp`)、JSON が読めなかったときの warning。
- [Action log と qax (CueMol actions XML)](action-log.md) (日本語) -- undo 履歴の 1 項目ごとに、実際に
  実行した native の op を記録する仕組み (GUI・console・PyMOL・MCP・agent 共通)。txn helper への hook と
  C++ undo stack との reconcile、service ごとの op 対応表、`replay` op。記録を書き出して再生する XML 形式
  qax v1 のスキーマと値の書き方、`run x.qax` の 1 action = 1 txn、`open_log`、`list_actions` /
  `export_actions`。GUI の Actions view と History pane (選択・Go to step・qax 保存・コピー)、
  Inspector の step 表示、op から作る undo の表示文 (`describe`)、`actions-changed` push。
- [GUI 操作と op の対応](gui-op-coverage.md) (日本語) -- GUI の各操作がどの op (の組み合わせ) で
  表せて記録されるか、op で表せないものはどれかの一覧
- [Console の ChimeraX dialect (ChX console)](console-chimerax-dialect.md) (日本語) -- ChimeraX のコマンド言語に
  部分互換の基本コマンド。ChimeraX に倣った読み方 (登録順の前方一致、空白区切りの引数と keyword)、atom specification の
  object ごとの CueMol 式への翻訳、model 番号、`chx:` renderer の selection と paint を表示の状態とする作り、
  op catalog の op を `invokeOp` で呼ぶ規則、他の dialect との分離、制約。
- [Console の PyMOL dialect](console-pymol-dialect.md) (日本語) -- PyMOL のコマンド言語に部分互換の
  63 コマンド (TS、Python embedding なし)。PyMOL 選択式の CueMol 式への翻訳 (優先順位、`-` / `+` の 2 つの
  意味、object 名の分子ごとの展開、断る語の一覧)、object x 表現ごとの `pym:<rep>` renderer 規約、
  コマンドごとの PyMOL との違い (align / super は SSM、`.cif` / `.pse` の保存は断る、計測は重心など)、
  PyMOL 設定名の別名表、制約とテストの所在。
- [PyMOL の状態と CueMol の対応](pymol-state-mapping.md) (日本語) -- PyM コンソールと PSE importer が共通に
  従う対応表: 表現 (`pym:<rep>` renderer、surface は polymer から計算する `dsurface`)、原子の色
  (`PerAtomColoring` + `$molcol`)、設定、視点の式、pym-compare の 2 経路での比べ方。
- [react-gui 大規模リファクタリング (2026-08)](react-gui-refactoring.md)
  (日本語) -- 移行完了後の構造作り替えの設計記録。動機 (churn が 4 つのハブ
  ファイルに集中していた) と、採用した判断 (feature ディレクトリ / hook は
  所有者と同居 / context 3 分割 / `CommandRegistry` 一本化 / Inspector の
  schema 化 / service フォルダの seam は call graph で決める)、採らなかった
  案とその理由、分割で分かったこと。
- [react-gui のレイヤと import 規則](react-gui-layering.md) (日本語) --
  main / renderer / Web Worker の 3 スレッドをまたぐ import 境界、`h3-kit`
  (デザインシステム) がアプリケーションを import しない規則と barrel 経由の
  アクセス、`hooks/react` と `hooks/cuemol` の分け方、テストの配置。
  `eslint.config.mjs` が強制しており、flat config の「後のブロックが rule
  options を上書きする」落とし穴もここに記録している。
- [libcuemol2 の native plugin](native-plugin.md) (日本語) -- libcuemol2 の一部を別の shared library に
  して起動時にあれば読む仕組み: plugin は libcuemol2 の隣の `plugins/<name>/` に自己完結で置く、入口の
  3 関数と build id の照合 (本体と同じビルドのものだけを読む)、読み込みの規則 (起動時の 1 回、外さない、
  `use_pybr`)、`cuemol_add_plugin` と「`cuemol2` だけにリンクする」規則、Windows の UXP GUI のための
  ヘッダの置き方。
- [pybr plugin (埋め込みの Python)](pybr-plugin.md) (日本語) -- 埋め込みの CPython を native plugin に
  した形: `plugins/pybr/` に plugin、Python runtime (NumPy 入り)、`cuemol` package を全部入れる、
  初期化に失敗しても本体を落とさない、`PythonBridge` の class は Python が使えるときだけ登録する、
  `cuemol` package は pymod と同じもの、runtime の取得 (`task download_embed_python`) とビルド、
  cuetty / tritium / pymod / UXP ごとの扱い。
- [Python API (`cuemol` package)](python-api.md) (日本語) -- Python で解析する人のための package と同梱のスクリプト:
  層と命名 (`cuemol.internal` は TS の `CueMol` と、公開の関数は op と同じ名前)、`Atoms` が添字でなく原子 ID を持つ
  理由、値なしを NaN で表す規則、`MolCoord` の配列の method、属性による配色、属性が残る保存形式 (既定は QDF1)、
  `@cm.command` の関数が tritium の op になる仕組み、console の `run_python` / `run_python_file`、
  `~/.cuemol/scripts/` の利用者のスクリプト (読み直し、同梱スクリプトの複写)。利用者向けの手引きは
  [`docs/guide/python-scripting.md`](../guide/python-scripting.md) (English)。
- [UTF-8 の文字列と `std::filesystem::path`](fs-path-utf8.md) (日本語) -- `LString` (UTF-8) と
  `std::filesystem::path` の変換を `qlib/FsPath.hpp` の関数に集める約束: Windows では path が
  `char` の文字列を process の code page で変換するので、直接作ると非 ASCII の path が壊れる。
  UXP が読むヘッダから include しない制約、Windows の CI でだけ意味を持つテスト。
- [Boost の使い方と配布](boost-usage.md) (日本語) -- libcuemol2 とそれを load するものは Boost の
  header だけを使い、コンパイル済みの library にリンクしない。配布物に入る Boost は cuetty の
  `program_options` だけ。`std` に無くて Boost のまま使っているものの一覧、install prefix から
  libcuemol2 を名前で写す約束。
- [tritium plugin (JS/TS レーン)](tritium_plugin/_index.md) (日本語、ディレクトリ) --
  react-gui の機能を plugin 単位で足し外しできるようにした仕組みと、その書き方
  (JS/TS レーンのみ・ビルド時同梱)。C++ の側の plugin は別の仕組みで、上の
  「libcuemol2 の native plugin」にある。5 ファイル構成:
  [overview](tritium_plugin/overview.md) (設計・ディレクトリ・plugin が動くまで・
  `CmdId` と `ServiceMap` を閉じたまま残して plugin だけ文字列レーンに分けた理由・
  ESLint レイヤ規則)、
  [authoring](tritium_plugin/authoring.md) (最小の plugin を 1 本作り、worker
  service・side pane・dialog・toolbar を足していく手順とテスト)、
  [contributions](tritium_plugin/contributions.md) (manifest 全フィールドと
  寄与点のリファレンス、`alwaysEnabled` / `defaultEnabled` の使い分け)、
  [api](tritium_plugin/api.md) (`@renderer/plugin-host/api` の API リファレンス)、
  [internals](tritium_plugin/internals.md) (有効判定の解決順、native menu を持つ
  main へ channel に command id を載せて渡す経路、worker service の glob と
  名前空間化、dev-only と tree-shaking、寄与点の足しかた)。
  現状の 6 つのうち 5 つ (getpdb / sequence / catalog / agent / console) は、その
  機能専用の C++ クラスを持たないことを基準に選んでいる。残る `mdtools` (MD trajectory の
  GUI) は専用の C++ module を持つ唯一の例で、その module は native plugin には
  なっておらず本体に入っているので、常時ロードのまま GUI だけを既定オフにしてある。
- [AI Agent plugin (tritium)](ai-agent-plugin.md) (日本語) -- 自然言語の指示から
  LLM が既存の worker service を呼んでシーンを組み立てるチャット panel (built-in
  plugin、既定オフ)。worker 内で回す agent loop と「1 指示 = 1 undo txn、変更したら
  cancel でも必ず commit」という判断 (C++ の rollback は pending 編集を revert するため)、
  手書きのツールカタログ 20 本と 3 方言ある service 結果の正規化、静的な system prompt と
  毎 turn の scene snapshot を分ける prompt cache の都合、Root と pane が別 subtree である
  ことから来る module store、API キーを `safeStorage` に置く経路。この機能のために host へ
  足した汎用の受け皿 (push channel レーン / plugin prefs / settings 寄与点 / 汎用 secrets
  IPC / undo-redo lock) の一覧も。
- [C++ Scripting Bridge](cpp-scripting-bridge.md) -- metaclass macros
  (`MC_DYNCLASS` / `MC_SCRIPTABLE`), the `getClassObj` vs
  `getScrClassObj` contract, and what external script bridges (UXP
  XPCOM, tritium N-API) must do to wrap native objects.
- [Object Reader Content Sniff](objreader-content-sniff.md) -- the
  tri-state `canHandleContent` contract, the escalating byte-budget
  mechanism (64 KiB, x8 for readers the budget cut off, up to a
  ceiling), and the text / binary implementation patterns shared by
  every reader.
- [Linux (X11) sysdep and the CLI build configuration](x11-sysdep-build.md) --
  why the `Xgl*` backend no longer compiles, and why Linux now builds the
  CLI configuration (`BUILD_OPENGL_SYSDEP=FALSE`, `TTYView` factory) instead
  of stopping in `sysdep`; the `ENABLE_X11_SYSDEP` escape hatch for the port,
  and why tritium (which brings its own `ElecView`) is unaffected.
- [Fast GI (visibility bitmask AO と焼き込みプローブ)](fastgi-ambient-occlusion.md) (日本語) --
  Scene の既定の AO 方式。EEVEE Next にならった visibility bitmask の画面 AO、AO を環境光だけに掛ける光の扱い
  (HDR の scene 色、鏡面の遮蔽、照り返し)、3 A 格子の焼き込みプローブ (GPU の焼き込み、形が止まってからの焼き直し、
  時間 AA のやり直し、3 次 B-spline の読み出し)、プローブから作る key light の柔らかい影、明るさのつまみ、
  `aoMethod` の無い古い qsc を GTAO で読む互換、調整の経緯と採らなかった案。
- [renderer の半透明 (veil の後処理合成)](renderer-group-alpha.md) (日本語) -- renderer の alpha を
  umbreon と同じ方式で合成する: alpha ごとの層 (veil) を背景の深度から不透明として別に描き、`-log(1-a)` を
  足す加算の累積と `T = exp(-Σ)` で画素ごとに合成。描画の範囲の絞り込み (`Scene::DrawFilter`)、常時前面の
  ラベル、hover の再表示、プローブの焼き込みから veil を除くこと、背景を透明にした書き出しの premultiplied、検算。
- [renderer の material と光](renderer-material.md) (日本語) -- renderer の `material` で光の強さと
  ハイライトを決める。material の一覧 (磨いた / 艶消しのプラスチック、艶消し / 磨いた金属ほか)、CueMol2 と同じ名前から
  光への換算と Fast GI での換算 (環境光と拡散だけ)、三角形の画素ごとのライティング、1 を超えた明るさのトーンカーブ、
  Fast GI の合成に渡す画素ごとの material、既知の制限 (白いハイライト、toon の量子化なし)。
- [ラベルの文字画像](label-text-images.md) (日本語) -- 名前ラベルと計測の数字の文字を RGBA の画像にし、
  色・縁取り・ドロップシャドウ・背景の箱を worker の Canvas 2D で焼く (UXP は 8 bit のまま)。色管理と cache の鍵、
  余白と文字の箱に対する anchor、RGBA テクスチャと shader の閾値・depth・MRT・blend、効果の property、
  名前ラベルの書式 (`{altsfx}`、GUI から書くと各ラベルの書式も消す)。
- [GTAO Screen-Space AO](gtao-screen-space-ao.md) (日本語) -- リアルタイム
  GTAO のパイプライン、projection 由来の view-space 復元と GL 座標系、MRT
  geometry 法線、Apple Metal-GL の MRT/ブレンドのハマりどころ、tritium
  (WebGL2) / WebGPU 移植時の注意点。
- [MD Trajectory Open Dialog (tritium)](md-trajectory-open-dialog.md) (日本語) --
  MD trajectory を tritium から開く新規機能の設計。block-centric `Trajectory` を worker から
  scriptable API のみで組み立てる `loadTrajectory` service、renderer cancel = 全 transaction
  キャンセルに合わせた 2 段 deferred-load フロー、`DIALOG_PICK_PATH` の複数選択拡張、
  `OpenMdTrajDialog` の構成とスコープ (topology は gro / prmtop / psf、再生 UI 別タスク)。migration ではない。
- [MD trajectory の op (console・MCP・AI agent)](md-trajectory-console-ops.md) (日本語) --
  plugin から op catalog に op を足す `registerPluginOps` と、一覧を関数で読む理由。mdtools の
  `load_trajectory` / `add_traj_block` (`reader`・`nevery`・`loadSel`・`replace`) / `list_traj_blocks` /
  `remove_traj_block` / `move_traj_block`、param 種別 `paths`、PyMOL の `load_traj` と `load` からの振り分け、
  GUI の操作の記録。
- [MD trajectory: 落としたファイルを既存の分子に付ける (tritium / libcuemol2)](md-trajectory-attach-on-drop.md) (日本語) --
  trajectory を drop すると付け先の分子を選ぶダイアログ (`contributes.fileOpeners`)。原子数がヘッダで合う分子だけを
  候補にし、普通の分子は `Trajectory` に変換して元の座標を `structframe` block で frame 0 に残す。行列・編集・元の
  ファイル無しの分子と MorphMol を断る理由、1 txn、`ObjLoadEditInfo` の Undo -> Redo で renderer を戻す修正、
  付けた後の Trajectory タブ (`revealBottomTab`)、インスペクタの frame averaging と object ページの型名の修正。
- [MD の topology と座標のファイル (libcuemol2 / tritium)](md-topology-coordinate-files.md) (日本語) -- topology
  (`prmtop`、PSF) と座標 (restart、`.coor`) を分け、座標は 1 frame の block (`amberrst` / `namdcoortraj`) として付ける
  規則、`Trajectory` では sub-stream を使わない qsc の形、`psf` reader (`coord` 任意) と `namdcoor` の廃止、
  sub-stream のパスの保存と解決、座標の無い分子を開いたときの view と通知。
- [分子の object の判定と Trajectory](molecule-object-class.md) (日本語) -- `isMoleculeClass` で
  `Trajectory` を分子に含める規則と使う場所、原子の数を変える操作と superpose / morph で `Trajectory` を断る
  (UI の `molCoordNotTraj` と service の `refuseTrajectory`)。
- [原子の削除と merge の undo / redo (libcuemol2)](mol-atom-edit-undo.md) (日本語) --
  `deleteAtoms` / `copyAtoms` の undo / redo が記録するもの (数値 ID・原子の複製・残基の property)、
  selection を評価し直さないこと、座標の undo などが ID で原子を指すため元の ID に戻すこと
  (`AtomPool::putAt`)、altloc の連動削除の扱い、既知の制約。
- [undo / redo / rollback が失敗したとき (libcuemol2 / tritium)](undo-failure.md) (日本語) --
  失敗したら undo / redo の履歴をすべて捨てる理由 (`EditInfo` に失敗時の無変更の保証が無い)、記録を止める
  guard と例外の捕捉、rollback の失敗、worker で 1 step ずつ実行して成功数と失敗した step を GUI の alert と
  console に伝えること。
- [MD Trajectory の遅延フレーム読み込み (libcuemol2)](md-trajectory-lazy-loading.md) (日本語) --
  DCD / XTC / TRR を、開いた時点で全展開せず表示されたフレームだけ読む設計。
  `InStream` の 64bit seek が入って前提が変わった経緯、`canLazyLoad` の適用条件
  (とくに `.qsc` 復元経路を eager に落とす smart pointer 所有チェックの理由)、
  形式ごとの frame offset 索引の作り方、途中で切れたファイルの検出。
  後から入ったもの: デコード済みフレームの上限と LRU 解放 (#629)、XTC デコードの高速化 (#629)、
  読み込み時の原子の選択 `applyLoadSel` とその .qsc 保存、原子の一括削除 (#630)、
  oneTBB による次フレームの先読みとそのスレッド安全性の設計 (#631)。
- [MD Trajectory Bottom Pane (tritium)](md-trajectory-bottom-pane.md) (日本語) --
  ロード済み Trajectory を再生・シークし block セグメントを可視化する bottom pane の設計。
  Trajectory に再生エンジンが無いため JS タイマー駆動 (Animation の C++ AnimMgr との差)、
  block 列挙のための `.qif` getter 追加 (`nblock`/`getBlock`/`TrajBlock.nframe`/`start_index`)、
  event type 連番 (bitmask 不可) を踏まえた atomsMoved の扱い、△ playhead の scrub、
  Phase C (remove/reorder = C++ 新規メソッド前提) の切り分け。
- [Umbreon GI — pt2 integrator を明示 pin](umbreon-pt2-integrator.md) (日本語) --
  indirect GI integrator を libcuemol2 側から `giIntegrator = 2` に明示 pin する判断。
  当時 `UMBREON_GIT_REF=main` が浮動 ref だったため (現在は SHA で固定)、既定値追従だと umbreon が pt3 を既定に
  昇格した時点で絵が黙って変わる。UI/`.qif` には露出しない理由、GI オン時に metal 材質の
  反射が背景色から実ジオメトリに変わる影響、principled BSDF material 採用を見送った理由、
  umbreon 側 API doc が古くヘッダを SSOT とすべき点。
- [Umbreon GI 時の照明エネルギー配分](umbreon-gi-lighting-balance.md) (日本語) --
  GI 有効時に POV radiosity の配分をそのまま使うと白く平坦になる原因 (umbreon は
  ambient を材質の diffuse 係数で受ける) と、開放面の輝度を GI off に揃える parity 制約から
  決めた配分。`lightIntensity` / `flashFraction` / `ambientFraction` を POV backend と同じ
  意味の exporter property として露出し、render window では Lights グループ (全方式共通の
  Light intensity / Flash fraction) と GI lighting axis (raytrace 一致から headlight をほぼ
  無くすまでの 5 段、明るさ一定) と勾配 sky で操作する。C++ は auto フォールバックのみ。
- [umbreon の線の方式 (screen / object)](umbreon-object-edges.md) (日本語) -- `umbreon.edgeMethod`
  で screen-space と object-space の edge line を切り替える。object では renderer ごとの線色・半径
  (`eglinew`)・`raise` (= 0.25 `eglinew`)・silhouette モードを `Scene::groupObjectEdgeStyle` で渡し、
  線描画由来の円柱は輪郭を作らない。POV-Ray との比較で確かめた範囲と、POV-Ray の書き出しの
  near clip の限界。

- [umbreon group-alpha blend](umbreon-group-alpha-blend.md) -- section 透過
  (group alpha) を多重パスで合成する際の不変条件: パスの重みは単位分割
  (合計ちょうど 1) でなければならず、合計が 1 を超えたときに背景係数が**負に
  なるのが正しい**。umbreon 側でこれを 0 にクランプしていたため、blend group に
  属さない不透明 geometry が `sum(a)` 倍されて白飛びしていた (CueMol/umbreon#66)。
  blendpng の `solvebeta` + 逐次 lerp との対応、POV-Ray で再現しない理由
  (`blendTab` の alpha 量子化と `>= 0.95` 不透明扱い)、半透明 group どうしが
  重なる場合に残るオーバーシュートの限界。
- [umbreon (NPR) hatch layer editor と shading knob](umbreon-hatch-layer-editor.md) (日本語) --
  Rendering window の NPR backend で hatch style をテンプレートとして C++ から読み込み、layer
  構成 (太さ・密度・randomness) と shading (Strength / Curve) を編集してレンダーする設計。
  Rendering window は worker を持たないため main 経由の 3 チャンネルリレー、dirty のときだけ
  spec テキストを snapshot に載せる判断、form-kit による UI 構成、契約行一覧、制約と今後。
- [umbreon レンダリングが renderer プロセスの降格で数倍遅くなる](umbreon-render-qos-throttling.md)
  (日本語) -- 「一旦遅くなると設定を変えても遅いまま、再起動で直る」報告の原因と対策。
  Chromium が occluded / 最小化ウィンドウの renderer に `SetPriority(kBestEffort)`
  (macOS: task suppression policy で全スレッド PRI 4、Windows: IDLE class + EcoQoS、
  Linux: 通常 no-op) を掛け、復帰の再適用が失敗すると固着する (umbreon 側の
  スレッド/TBB バグではない)。対策は main 側の `disable-renderer-backgrounding`
  (全 OS) と、render job 中の powerSaveBlocker (システムスリープ抑止) + renderer pid
  ログ。`taskpolicy -B` は external darwinbg しか消せないため不採用。VS Code 方式
  (job 中だけ `setBackgroundThrottling(false)`) との比較と OSS アプリの実態調査も記載。
- [Windows ビルドの clang-cl 化](windows-clang-build.md) (日本語) -- libcuemol2 /
  umbreon / MeshMS / tritium core / cuetty を clang-cl + lld-link でビルドする
  (`CUEMOL_WIN_CC` で cl に切り戻せる)。deplibs も v0.2.0 から TBB / Embree (AVX2) /
  OIDN / FFTW / xz を clang-cl でビルドし、Boost 等と uxp_gui は MSVC のまま (MSVC ABI
  互換なので混在できる)。cmake-js の Ninja 化、clang で表に出た未定義動作 (`WglView`
  の範囲外ループ) の修正、検証済みの組み合わせ、umbreon で約 6〜8% 速くなった計測結果。
- [CI: ビルド不要な変更だけの push では重いビルドを飛ばす](ci-skip-docs-only.md) (日本語) --
  feature ブランチの変更が docs などだけなら、必須チェックの名前を保つためジョブは動かしたまま各ステップを
  `if:` で飛ばす。`build_scripts/ci_needs_build.sh` がブランチ全体 (merge-base) の差分で判定し、`develop` /
  タグは常にビルド、省略は output が明示的に `'false'` のときだけ。

- [tritium packaging / release-build renovation](tritium-packaging-renovation.md)
  (日本語) -- tritium を配布可能な形にするまでの設計記録。electron-builder による
  3 OS パッケージング、libcuemol2 ランタイムの staging、release-cadence gating、
  tag -> GitHub Release の配線、Electron 33->42 更新。署名 / notarization (Phase 4) は未了。
- [リリース成果物が自分の OS と役割を名乗る](release-artifact-identity.md) (日本語) --
  installer のファイル名とアイコンの規約。単一 `artifactName` テンプレートの `${arch}` が
  ターゲットごとに別表記へ展開されるため、1 リリースが 2 機種向けに 4 語の arch を出し、
  OS 名も「本体かインストーラか」も読めなかった。per-target 命名への移行と、Phosphor の
  `BoxArrowDown` を使ったインストーラ専用アイコン。バッジ案 / NSIS 同梱アイコン案の却下理由も記録。
- [Copy&Paste を OS クリップボードへ](os-clipboard-interop.md) (日本語) --
  scene ノードと paint 行の clipboard を worker 内 singleton から OS クリップボードへ移す設計。
  UXP 版 CueMol2 との相互運用と、将来 tritium を複数起動したときのインスタンス間 copy&paste が
  目的。macOS では Gecko がカスタム flavor を pasteboard に出さないという発見と、
  そこから決まった 2 フォーマット構成 (legacy native / text envelope)。
- [RockSpin: 振動する spin と、console からの camera の動き](rock-spin-anim.md) (日本語) --
  rock / nutate / wobble を `pattern` で切り替える animation element (始まりで向きが跳ばない式)、
  timeline が空のときの `__current` の保存し直し、ChimeraX (`turn ... frames` / `roll` / `rock` /
  `wobble` / `stop`) と PyMOL (`movie.*` / `rock`) の console からの対応と一時的な loop の扱い。
- [Animation element の copy / paste](anim-element-copy-paste.md) (日本語) --
  Animation panel の element を Cut / Copy / Paste で複製する。C++ の toXML / fromXML が
  AnimObj (`<motion>`) を扱い、貼った element は長さを保ったまま直前の element に chain して
  後ろに並ぶ。clipboard は text envelope だけ (CueMol2 に対応する形式が無い)。
- [Animation strip の drag 表示と snap](anim-strip-drag-readout.md) (日本語) --
  strip の移動・伸縮中に長さや時刻を浮動 badge で表示し、ruler の目盛りの 1/10 に snap する
  (Alt で解除)。badge の配置と clamp、drag 中の canvas の伸長、cursor の固定。
- [`__current` カメラ (いま見ている視点)](current-camera.md) (日本語) --
  scene 作成時から存在し、消せず、undo の対象外で、視点だけを持つ camera。読む処理 (qsc 保存・
  画像出力・render・animation 開始など) の直前に `syncCurrentCam` で更新する。C++ の
  `setCamera` / `destroyCamera` / `visAppend` の特別扱い、空の undo commit で Redo を残す変更、
  予約名の保護と action log の追随。
- [Cmd+C / X / V をフォーカス文脈で振り分ける](focus-aware-edit-shortcuts.md) (日本語) --
  同じキーがテキスト欄・scene tree・paint deck で別の意味を持つようにする routing の設計。
  Electron の clipboard role では表現できない理由 (macOS はメニューの key equivalent が
  web content より先にキーを取る)、Win/Linux の React メニューが DOM フォーカスを奪う問題、
  および「テキスト欄で Cmd+Z が scene undo を走らせる」既存バグの修正。
- [メニューショートカットの所有者を OS ごとに 1 つにする](keyboard-shortcuts.md) (日本語) --
  Windows で scene tree の Ctrl+C/V が効かなかった原因 (Blink が Ctrl+X/C/V/A を消費し、
  Win/Linux ではメニュー accelerator まで届かない) と、macOS は native menu、Win/Linux は
  renderer の keydown dispatcher (`shell/keybindings`) がショートカットを所有し両者が
  `dispatchMenuChannel` に合流する構成。隠しメニューから accelerator を外す判断、
  enabled / modal ゲートの再現、採らなかった案 (`before-input-event`、全 OS renderer 所有)。
- [ファイルを開く先 (アクティブシーン / 新しいシーン) の方針](file-open-target-policy.md) (日本語) --
  drag&drop と shell open (Finder/Explorer・コマンドライン) それぞれに「現在のシーンに追加 /
  新しいシーンを作る」を選ばせる設定。既定は UXP と同じ「現在のシーン」。UXP の実挙動を
  ソースから確認した記録 (報告された「shell open は新規シーン」は仕様ではなく未起動時の
  副作用で、OS 差は Linux/Wayland と Windows の起動直後レースのみ)、`.qsc` を対象外にした
  理由、シーン生成を option dialog の後ろへ動かしてキャンセル時の空タブを解消した経緯、
  バッチを 1 シーンに固定する uid の持ち回り、起動レース対策の awaitable getter。
- [ダイアログ option の記憶 (セッションを跨ぐ既定値)](dialog-option-persistence.md) (日本語) --
  ダイアログで最後に確定した option と選択式を localStorage (`cuemol2.ui.histories.<dialog>`) に
  記憶し、再起動後も復元する。項目ごとに check を持つヘルパー `createDialogPrefs`、保存する時点
  (成功時 / job 完了時 / OK 確定時)、計算パラメータだけを戻す Defaults ボタン、file open と New
  Renderer の記憶の分離、New Renderer の map center 適用と preset の制限。
- [ObjProxyBridge `_objSlot` ownership and lifetime](objslot-ownership.md) --
  the worker-side object bridge's slot ownership rules and when a slot may be
  released, from the renderer/worker refactoring work.
- [MeshMS SES Surface Backend](meshms-ses-backend.md) (日本語) --
  SES 生成バックエンドを外部 static lib MeshMS へ (ENABLE_MESHMS、BALL は
  フォールバックとして併存)。umbreon 1:1 のビルド配線、density → mesh_size
  変換、例外時 BALL フォールバック、RSCache を持たない判断 (常駐メモリ対
  再生成の短縮)、MeshMS 側の多成分/孤立原子対応、atom_id → MSVert::info 見送りの判断。
- [視点の fit (Focus と center view)](view-fit.md) (日本語) --
  scene tree の Focus、開いたときの center view、ChX の最初の open が視点を合わせる規則: 分子は表示中の renderer の
  原子、地図は表示中の等値面の範囲、各辺 20% の余白、zoom の下限 15 Å、center view は selection の設定後に Focus と同じ fit。
- [Cryo-EM map mode](cryo-em-map-mode.md) (日本語) --
  density map の結晶学 / cryo-EM モード分離。`DensityMap.map_type` (読込時自動判定) と
  `MapRenderer.region_mode` (box / full) の 2 層モデル、PBC 適格条件の一本化、MRC2014 ORIGIN、
  full モードの budget 由来 stride とノード整列、却下案とロードマップ
  (chunk メモリ、reader streaming、zoom 連動 refine)。
- [map renderer の `defaultcolor` (`color` の別名) と default フラグ](map-renderer-color-alias.md) (日本語) --
  nopersist の別名 `defaultcolor` と本体 `color` で default フラグと reset 先を共有する仕組み。別名だけ書くと
  qsc に色が保存されず、スタイルの `$molcol` も map renderer に入らなかった問題とその直し方、互換性。
- [slab の手前の面で切れた表面の蓋 (clip cap)](slab-surface-cap.md) (日本語) --
  `isosurf` / `dsurface` が slab の手前の面で切れた所を平らな面で塞ぐ。表面を stencil に描いて偶奇を数えて形を決め
  (mesh を切らない)、near 面のすぐ奥に 1 色の四角を塗る (`gfx::ClipCapPrim`)。scene の `clip_cap` と renderer の
  `clip_cap_mode` / `clip_cap_color`、蓋が付かない条件、Fast GI の probe を蓋で引かない処理、umbreon が同じ数え方で
  描く蓋 (`DisplayContext::drawClipCapSolid` など)、方法を選んだ理由。
- [slab の手前の面で切れた原子の球・結合の棒の蓋](slab-atom-cap.md) (日本語) --
  `cpk` / `ballstick` / `tracestick` の切り口を、impostor の shader が near 面の点の内外を式で判定して塗る (stencil 無し)。
  原子の色と 1 色、重なった原子を power distance で分ける depth の帯、蓋の pick、`ballstick` の環の板の蓋 (stencil)、
  umbreon の書き出し (`setClipCapPrims`)。
- [renderer ごとの clipping plane と、その断面の蓋](renderer-clip-plane.md) (日本語) --
  renderer に固定した面で切る (`clip_planes`、renderer の local 座標)。シェーダーの `discard` と pick・CPU の当たり判定、
  slab の蓋の仕組みを任意の面に広げた蓋 (stencil の数える条件、local 座標の格子、球・棒の depth の帯)、scene の
  `clip_cap` に依らないこと、切り取った部分を照明でも無いものとする扱い、`clip_renderer` / `remove_clip_plane`。
- [slab の手前の面で切れた tube 系の蓋](slab-tube-cap.md) (日本語) --
  `tube` / `ribbon` / `cartoon` / `nucl` の切り口を、mesh を巻き数 (表 +1、裏 -1) で stencil に数えて 1 色で塞ぐ。
  重なった部品の和集合、mesh が閉じていて外向きなことの診断、環の板の側面、`nucl` の塩基の棒の蓋、
  umbreon の書き出し (`setClipCapSection`、巻き数で数える立体の蓋)。
- [地図の等値面の小さな破片を隠す (surface dust)](map-surface-dust.md) (日本語) --
  `isosurf` と `contour` の `dust_size` / `dust_metric` (contour は線の網を同じ key でつなぎ、`size` だけで測る)。格子の辺の key で頂点を同一視して連結成分に分け、size / area / volume
  (開いた破片は中心への扇形で閉じる) で測る。mesh cache を破片の大きい順に並べて表示を先頭に絞り、`dust_size`
  の変更では marching cubes をしない。inspector の `Hide dust` block、Density map pane の `Dust` の行、ChX の
  `surface dust` / `undust` と `surface zone maxComponents`。
- [density map の Gaussian blur / sharpen (B-factor フィルタ)](map-gaussian-filter.md) (日本語) --
  map を FFT して逆空間で `exp(-B s² / 4)` を掛ける。`DensityMap` が float32 の元の標本を持ち (8 bit は保存しない
  表示用の cache)、`filter_bfactor` / `filter_dmin` で作り直す。0 埋めと実数の指数による `s²`、sharpen の
  overflow の守り、realtime commit で逆 FFT を 2 回走らせない遅延、QDF の `MAP3`、Density map pane の Filter、
  op `set_map_filter`、ChX の `volume gaussian` / `volume sharpen`。

- [Density map pane の Level ヒストグラム](density-level-histogram.md) (日本語) --
  Level の入力欄と、密度ヒストグラム上の level の縦線。操作 (ドラッグ / Shift /
  クリックで移す / ズーム・Fit)、`level` を絶対値で書く理由、入力欄と縦線が renderer の state を経路に
  追従する仕組み、multigrad と共有する部品 (`HistogramStrip` / `useRebinnedHistogram` / `helpers/mapHistogram`)。
- [Get PDB の cryo-EM (EMDB) 対応](get-pdb-emdb.md) (日本語) --
  Get PDB で PDB ID / EMDB ID を受け、RCSB GraphQL と EMDB API で entry を照会して map セクションを
  結晶 (2Fo-Fc / Fo-Fc) と cryo-EM (EMDB map) に出し分ける。map 種類の判定と推奨 contour level の
  規則 (Mol* 準拠)、照会失敗時の fallback、`streamLoadDensityMap` の em 経路 (`map_type` を renderer
  作成前に確定、推奨 level を絶対値で設定)、推奨 level が高すぎる map の既知の問題。
- [原子 -> 数値の関数オブジェクト](atom-scalar-scheme.md) (日本語) --
  `ballstick` / `cpk` の半径と `tube` の太さを原子ごとに決める `ScalarScheme` (元素ごと、選択文ごと、
  B-factor・距離・原子の property) と、`sphr` / `vdwr_*` / `putty_*` など数値の property との関係。
- [B-factor の多色グラデーション](bfac-multigradient.md) (日本語) --
  `BfacColoring` の `multi_grad` (`MultiGradient`。node が 2 つ以上なら絶対値のグラデーション、無ければ従来の 2 色)、
  2 段の入れ子の通知のための `setupParentData` の `.` 区切りの名前と `parentDataChanged()`。
- [データベースからの取得](database-fetch.md) (日本語) --
  取得元の表 (`worker/shared/dbSources.ts`: PDB / PDBe / PDBj / PDB-REDO / AlphaFold / PubChem の URL・reader・
  gzip・名前、URL の形式判定、EMDB ID の正規化)、`fetch_url` の `gzip`、ChX の `open` での使い方 (`db:id`、
  `fromDatabase` とファイルの優先順位、AlphaFold の pLDDT の色、断る取得元)。
- [Get PDB のキーワード検索](get-pdb-keyword-search.md) (日本語) --
  ID 欄にキーワードも入れ、RCSB Search API の全文検索から entry を選んで取得する。1 入力欄で ID /
  キーワードを自動判定する UI、Method の絞り込みとサーバー側の Sort、More による追加と件数表示、
  GraphQL で行を埋めて検索順に並べ直す処理、検索語も入る入力履歴。
- [Renderer identity: the `name` default and name-based group membership](renderer-group-identity.md) --
  why `name` carries a declared default that a bare `setName()` never clears
  (a locked "default" name in the inspector; the name dropped on save), why
  group membership keyed on the group's name orphans members on any rename
  path without a cascade and makes a nameless group scan every ungrouped
  renderer, and the compatible direction (run-time UID resolution, names kept
  on the wire). Records what the tritium guard covers and what it does not.
- [Surface scalar colouring: `ScalarColorSupport` and `DirectSurfRendererBase`](surface-scalar-coloring.md) --
  the potential ramp and multi-gradient colouring shared by `molsurf` and
  `dsurface`: the non-scriptable mixin that owns the scalar colouring
  properties and their evaluation, the abstract scriptable base the direct
  surface renderer derives from (one display-list path, one per-vertex
  resolver that also feeds its GPU primitive), the contracts (unresolved
  vertex = `defaultcolor`, separate per-mode target names,
  `setupParentData("multi_grad")` placement, `target` kept as an inert
  string) and the test map.
- [CueMol3 のスタイルファイルとシーンの Look (`cuemol3_style.xml` / `cuemol3_look.xml`)](cuemol3-style-file.md) (日本語) --
  追加 (`cuemol3_style.xml`) は global に、既存スタイルの上書き (`cuemol3_look.xml`) はシーンごとの style set
  として持つ。CueMol2 で作った qsc は CueMol2 の見た目のまま。qsc には `%%CONFDIR%%` 参照 (Ver 3.0) か埋め込み
  (古い版向け) で書き、Legacy mode (New Tab / Settings / Scene Properties) で Look を切り替える。
- [分子の既定の色分け (パレットのテーマ)](default-paint-palette.md) (日本語) -- 読み込んだ分子の
  PaintColoring: n 番目の分子が style で選んだテーマ (既定 Okabe-Ito) の n 番目の色を主色にし、
  核酸 / coil は NamedColor の修飾子で派生させる。使った色は scene の style set に複製して qsc に保存する。
  Paint coloring メニューの構成 (Molecule color、CueMol2 / CueMol1 の固定色、テーマの色名、style プリセット)、
  ドロップダウンを platform のメニューで出す `usePopupMenu`。
- [Surface atom colouring: `AtomColorMemo` and the shared colouring pass](surface-atom-coloring.md) --
  how `dsurface`, `molsurf` and the map isosurface colour a vertex by its
  atom (molecule colour mode and `showsel`): the molstr pieces they share
  (`ColSchmHolder::startColoring` / `endColoring` bracketing both the
  renderer's and the molecule's scheme, `AtomColorMemo` resolving
  visibility, colour and device code once per atom id,
  `AtomPosMap2::searchNearestAtoms` in parallel), the contracts (unknown
  atom = shown with no colour, colour only for shown atoms, one memo per
  pass), measurements and the test map.
- [Direct surface renderer (`dsurface`): アルゴリズム選択と detail の統一](direct-surface-renderer.md) (日本語) --
  the `surfalgor` property (`edtsurf` / `distfield` / `meshms`) that merged
  the former `dsurf2` renderer into `dsurface`: how one `detail` value is
  calibrated onto all three mesh builders (EDTSurf's voxel size is the
  reference), the MeshMS SES-only fallback rules, per-vertex atom ids
  (`MSVert::info`) including the MeshMS `atom_id` mapping and the null-atom
  guard that fixed a `showsel` crash, the `RendererFactory` type-name
  alias that keeps scenes saved as `dsurf2` loading, GPU ID-buffer picking
  (click / hover report the owning atom; fill mode only), and the memory
  budgets: the distance-field cell cap, the MeshMS vertex cap, and the
  `gfx::Mesh` colour palette (16 bytes per vertex instead of a 72-byte
  `ColorPtr` plus a 256-byte `GradientColor` each).
- [Scene app data と render 設定の scene 保存](scene-app-data.md) (日本語) --
  Rendering window の設定を `.qsc` に保存する仕組み。`Scene` の汎用 typed app-data store
  (`<appdata id= type=>`、class 未登録なら verbatim 温存) と QIF class `RenderSettings`
  (common + backend ごとの子ブロック) をスキーマにした tolerant な読み込み、qif の `default` を既定値の
  唯一の原典にして明示的に変えた値だけを保存する方針、property 変更を undo/redo と scene event
  (`sceneAppDataChanged`) に載せる `SceneAppData` 基底、入れ子 property の落とし穴と「子 wrapper 経由で
  書く」規約、属性値の改行エスケープ修正、tritium 側の書き込みトリガー (編集 / レンダー開始 /
  「Use settings」のみ) と loop guard、別の app data を足す手順。レンダー時の設定 -> umbreon exporter の
  写像は C++ `UmbreonSceneExporter::applyRenderSettings` に一本化し、tritium / cuetty / Python が共有する
  (設定の無い scene は class 既定 + camera の projection)。
- [インストールスクリプト (`build_scripts/install.sh`)](install-sh.md) (日本語) --
  root なしで mac のアプリ (と `tritium_cli` のリンク) か Linux の cuetty を入れるスクリプト。
  版の受け取り方、手順 (アプリの入れ替え方、tarball の展開)、同じ release の `.sha256` での照合と
  その限界、アセット名の契約、release への添付と CI の確認。
- [headless の console (`tritium_cli --headless`)](headless-cli.md) (日本語) --
  window もアプリも無しに、`tritium_cli` 自身のプロセスで engine を動かして console のコマンドを流す
  (script を流して保存・レイトレース)。engine の bundle (`headless.cjs`) と入口・sysconfig・addon の
  配置の契約、GUI と揃えた起動手順、window が無いことの扱い (view のサイズ、画像 export を断る、
  `.qsc` + script、`quit`)、1 プロセスであることによる Ctrl-C の制約。
- [Local API server と MCP](local-api-server.md) (日本語) --
  GUI に内蔵した 127.0.0.1 の HTTP server (bearer token、Origin / Host 検査、endpoint を
  plugin が `useLocalApiEndpoint` で開閉)。MCP endpoint (Streamable HTTP、stateless) で op
  catalog を tool として公開し、1 call = 1 undo txn、agent / console と `txnBusy()` で排他。
  status bar のアイコンと popover、client ごとの接続設定 dialog、接続情報ファイル
  `~/.cuemol/local-api.json`。console endpoint と terminal の thin client `tritium_cli`
  (native / PyMOL dialect、client が作業ディレクトリを持つ。配布物に同梱し、app が動いていなければ
  起動して接続する。npm `@cuemol/tritium-cli` としても配り、インストール済みの app を探して起動する。
  無ければ download URL を出す)。console の scene コマンド (`list_scenes` / `create_scene` / `switch_scene` / `close_scene`)。
- [ユーザーの dot directory (`~/.cuemol/`)](user-dotfiles.md) (日本語) -- 起動時に console が
  1 回だけ実行する `startup.txt` / `.qax` / `.pml` / `.cxc` (拡張子で dialect、1 ファイル = 1 undo、
  cwd はファイルのフォルダ) と、read-only で読む `styles/*.xml` (`user` > dotfile > system、予約名
  `user` と壊れたファイルは残さず skip)。`toppar/*.xml` は起動時に topology 辞書へ読み足す: unknown residue の
  共有結合を距離で決める基準の上書き (`<autobond>`、class の組と元素の組、具体度で優先)。argv のファイルと tritium_cli のコマンドを rc の後に回す
  startup gate、status bar の実行表示と Stop、`CUEMOL_HOME`。
- [US-align による構造重ね合わせ](usalign-superpose.md) (日本語) -- libcuemol2 と tritium の既定の重ね合わせ手法。
  vendored US-align (単量体 TM-align) を 1 TU に閉じ込め、pivot atom (auto: CA / C3') で残基を代表させて
  タンパク質と核酸を扱う。`MolAnlManager.superposeUSalign1` / `superposeUSalignJSON`、SSM / LSQ と共通の行列適用。
  Superpose ダイアログ (Method / Pivot atom)、catalog op、PyMOL の `align` / `super`。

- [UI レイアウト検査 (`inspect_tritium_ui`)](ui-layout-inspect.md) (日本語) --
  実装中の自己検証ツール (回帰テストではない)。Playwright `_electron` でビルド済みアプリを起動し、
  pane / dialog を開いて dark/light × 複数サイズのスクリーンショットと DOM レイアウト監査
  (文字の切れ・はみ出し・重なり・サイズ token 不一致) を出す。dev ビルド限定の `window.__cuemolE2E`
  ブリッジ (`CUEMOL_E2E=1` -> `?e2e=1`)、監査の種類と除外 (`data-audit-ignore`)。

- [前面の tab による GUI の有効・無効と、scene の解決 (GUI gate)](gui-gate.md) (日本語) --
  前面の tab の種類 (molview / Settings / なし) だけで、メニュー・ツールバー・bottom panel・ドロップの有効・無効を
  決める。項目ごとの `availability` 宣言と、`shared/guiGate.ts` の唯一の判定関数 `isAvailable`、native menu の
  Open Recent を gate の変化ごとに判定し直す仕組み、CLI / MCP / agent / shell open を直前の molview
  (`lastMolViewTabId`) に戻して実行する resolver (`makeResolveOpenTarget` に一本化)、welcome 画面。

- [時間がかかる処理の表示 (長い処理インジケータ)](long-task-indicator.md) (日本語) --
  GUI から直接呼んだ重い処理 (シーンの保存・読み込み、ファイルを開く、表面生成、MD trajectory など) が
  0.8 s を超えたら、文言・経過秒数・バーのカードをどのタブでも見える位置に出す (入力は止めない)。
  service が呼び出しごとの `ctx.reportTask` で名乗る opt-in 方式、`invokeOp` / console の `runCommand` では名乗らない理由、
  transport の `subscribeLongTasks`、保存時間の大半が xz 圧縮という計測。

- [cuetty の Linux 持ち運び版](cuetty-linux-portable.md) (日本語) -- ヘッドレスの計算ノード (RHEL 8 系を含む) で
  umbreon の静止画と動画を描く `cuetty-<version>-linux-x64.tar.gz`。manylinux_2_28 でのビルドと glibc / CPU
  (x86-64-v3) の下限、実行ファイルの位置からの設定探索、`--shard` で先頭から状態を進めて担当フレームだけ描く
  分担の仕組み、読み込み・書き込みの失敗を終了コード 1 にする規則、`CUEMOL_TBB_THREADS` によるスレッド数、CI の確認。

- [座標テクスチャの直接更新](coord-texture-direct-update.md) (日本語) -- CPK・simple・selection・trace・ball & stick・
  trace stick が原子の座標を float texture (幅 1024、RGBA32F、`texelFetch`) に置き、原子が動いたときは座標だけを
  送り直す仕組み。`gfx::FloatDataTexture` と backend ごとの実装、primitive ごとの shader、`CoordTexSupport`
  (renderer ごとの texture、AID と texel の対応、`display()` での遅延転送、`AnimMol` の配列からの直接の読み出し)、
  従来の経路に戻る条件と既知の制限。

- [libcuemol2 のコンパイラ警告の扱い](compiler-warnings-policy.md) (日本語) -- 上流をそのまま取り込んだライブラリは
  編集せずターゲットごとに警告を消し、改変したフォーク (mmdb / ssmlib / BALL) はソースごとに消して本物のバグだけ直し、
  自前コードは警告を直す (`uid_t` は `(int)` と `%d` など)。clang-tidy の範囲と、警告を CI のログで読む理由。

- [viewport のツール (Tool palette)](viewport-tools.md) (日本語) -- 状態を持たない action は上の toolbar、状態を持つ
  tool (navigate / 選択 / 測定 / 結合の編集) は viewport 横の palette に分ける。tool の定義は `TOOLS` の表だけ、
  選択中の tool は `ActiveToolContext` が 1 か所で持つ、1 文字のショートカットと入力中に効かない規則。
