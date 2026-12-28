# 3D 表示の絵と frame の手順を守る検査

描画の code (libcuemol2 の `src/gfx`・`src/qsys`、addon の bridge、worker の WebGL2 層、shader) を
変えたときに、**絵が変わっていないこと**を確かめる手段。描画の backend を WebGPU に載せ替えられる形に
直す refactoring ([計画](../plans/261227-webgpu-ready-gfx-refactoring-plan.md)) の最初の段として作った。

これができる前は、描画の変更で絵が変わっても目視でしか気付けなかった。

## 検査

| 検査 | 何を見るか | 走らせ方 |
|---|---|---|
| 画像の比較 | 実物の GPU で描いた絵が、変更の前後で同じか | `task gfx_shots_tritium -- --out <dir> [--baseline <dir>]` |
| frame の手順の記録 | 1 frame の「pass (target と clear)、program、描画、depth の copy」の順 | `task run_gtest FILTER=FramePipelineTrace` |
| 画像の比較 (desktop OpenGL) | UXP 版の画面の view を撮った絵が、変更の前後で同じか | `task gfx_shots_uxp -- --out <dir> [--baseline <dir>]` |
| 速度 | view を回している間の、1 frame の CPU の費用 (pass ごと) | `task gfx_shots_tritium -- --out <dir> --timing [--baseline <dir>]` |

### 画像の比較 (`tritium/react-gui/e2e/gfxShots.mjs`、`gfxCases.mjs`)

build 済みのアプリを Playwright で起動し、case ごとに console (`tritium_cli`) で表示を作って、
view の canvas を PNG に保存する。`--baseline` を付けると、前の実行の絵と画素ごとに比べる。

- **使い方**: 変更の前に `--out before` で撮り、変更して build し直してから
  `--out after --baseline before` で比べる。終了 code は 0 = 同じ、1 = 違う、2 = 実行の失敗。
- **基準の絵は repository に入れない。** 絵は GPU と driver で変わるので、同じ機械の前後だけを比べる。
  CI では回さない。
- **同じ機械では完全に一致する** (2 回の実行で全画素の差が 0)。許容は「channel の差 2 まで、
  それを超える画素が全体の 0.05% まで」で、変えるときは `--tolerance` / `--max-ratio`。
- 絵が落ち着くまで待つ: AA の jitter と AO は scene が止まってからも数 frame 描き足すので、
  2 回続けて同じ絵になるまで撮り直す。落ち着かなかった case は `did not settle` と出し、
  最後の 2 枚を残す (`<name>.png` と `<name>_unsettled.png`)。
- 色空間は sRGB に固定する (`--force-color-profile=srgb`)。固定しないと、画面を撮った絵は display の色空間
  (最近の Mac では P3) に変換されていて、濃い色がどれも view の描いた値からずれる
  (同じ scene の書き出しと比べて 20% の画素が違って見えた。固定すると輪郭を除いて一致する)。
- アプリは使い捨ての profile で起動し (`CUEMOL_FRESH_PREFS`)、接続先も実行ごとの file にするので
  (`CUEMOL_LOCAL_API_INFO`)、起動中の CueMol に影響しない。大きさは `--force-device-scale-factor=1` で
  display に依らない。
- **検査のアプリは粗く見える。** 既定では 1 CSS pixel = 1 device pixel で描くので、Retina の display では 2 倍に
  引き伸ばしたように見える (絵の大きさを display に依らず同じにするため。普段のアプリは display の倍率で描く)。
  `--native-scale` を付けると display の倍率で描く。HiDPI の経路 (倍率を掛けた canvas の大きさ、線の太さ、label) を
  確かめたいときに使う。その絵は display に依るので、基準も同じ display で撮ったものと比べる。
- `hover` の case は、hover が絵の落ち着くまで残っていなければ、hover からやり直す (4 回まで)。scene を作った
  直後は、周囲光の probe の焼き込みによる再描画などで hover が外れることがある。
- 検査の window は、実際の mouse を無視する (`setIgnoreMouseEvents`)。window は画面に出ているので、
  作業中の pointer が上を通ると hover や click として届き、検査の hover を上書きしてしまう
  (script 自身の mouse の操作は OS を通らないので届く)。
- `--serve` は起動したまま待つ。scene の定義を足すとき、console の行を手で試すのに使う。

scene は**機能ごとではなく描画の経路ごと**に 1 つ置く (`gfxCases.mjs`)。足すときも同じ基準で、
既にある経路を別の値で繰り返さない。

| case | 通る経路 |
|---|---|
| `lines` | 座標の texture を読む線。AO も AA も無い frame (pass の列を通らない) |
| `impostors` | 球と棒の impostor (fragment の depth)、Fast GI、FXAA。既定の frame |
| `cartoon_edges` | 三角形の mesh と edge の pass、GTAO、SMAA |
| `surfaces` | display list 経由の mesh (molsurf) と direct surface、白い背景 |
| `map` | map の isosurface と contour の線 (入力は script が作る小さい CCP4 map) |
| `veils` | 半透明の renderer を veil として合成 |
| `slab_caps` | slab が球・tube・表面を切った切り口の蓋 (stencil) |
| `labels_selection` | 文字の label と選択の表示 |
| `hover` | pick 用の buffer の読み戻しと、それで描く hover の表示 |
| `device_loss` | GPU の device を失わせて復帰させ、失う前と同じ絵に戻ること (基準との比較ではなく、同じ実行の中で比べる) |
| `shader_reuse` | ある program を使う最後の scene を閉じたあと、別の scene が同じ program を頼む (消して compile し直す) |
| `export` | off-screen の view と、PNG file への読み戻し (file も絵として比べる) |

**実機の mouse pointer が検査用の window の上にあると、`hover` の case が失敗する。** window は pointer の
event を無視する設定にしてあるが、page の layout が変わると (hover の label が出ると)、Chromium が実機の
pointer の位置へ mouse move を自分に送り、hover がそこへ移る。script は起動時に pointer の位置を調べ、
window が重なっていたら画面の隅へ動かす。それでも重なるときは、その旨を出す。

### desktop OpenGL の画像の比較 (`build_scripts/gfx_shots_uxp.py`)

tritium の検査は WebGL2 しか通らない。desktop の OpenGL backend (`src/sysdep`) は描画の code と shader を
共有しているのに、自動の検査ではどこからも描かれていなかった。これは UXP 版のアプリを使って補う。

```sh
cd build_scripts && task build_libcuemol2 && task build_uxpgui
task gfx_shots_uxp -- --out <dir> [--baseline <dir>]
```

UXP は、起動時に渡した `.js` をアプリの中で実行する。検査は script を作って UXP に渡し、script が
scene を読み、renderer (球、ball-and-stick、tube、線) を作り、case ごとに scene の設定を変える。
script の進み具合は `<dir>/script.log` に出る。

**画面の view を撮る (4 case)。** アプリの window を macOS の `screencapture` で撮り、3D view の部分を切り出す。
利用者が見ている絵そのもので、画面の最後の段 (FXAA、SMAA の 3 pass、jitter の積算、画面への出力、中心の印) を通る。
case は `screen_fxaa`、`screen_gtao_smaa`、`screen_fastgi_jitter`、`screen_veil`。
- script は case を用意すると `ready <名前>` と書いて待つ。driver は絵が落ち着くまで (2 回続けて同じに
  なるまで) window を撮り、切り出して、合図の file を置く。script はそれを見て次の case に進む。
- view の位置は自動で見つける: 背景を黒にした絵と白にした絵を撮り、変わった画素の範囲を view とする。
- terminal に「画面収録」の権限が要る (無いと view が見つからず、その旨を出して失敗する)。
- 絵は window の大きさと display の倍率に依る (この機械では 2394x1198)。基準と view の大きさが違えば比べられない。
- `screencapture` はときどき window を取り損ねる (終了 code 1)。取り直す。
- 検査が失敗しても、UXP は必ず終了させる。残っていると、次に起動した UXP が引数をその instance に渡して
  すぐ終わり、script が実行されない。
- hover と pick は通らない (UXP に hover の表示は無く、pick は mouse の操作が要る)。

**書き出した絵 (1 case)。** `export`: 画像の書き出し (off-screen の view、640x480) で PNG にする。
書き出しは製品の機能で、画面とは別の経路 (独自の supersampling) を持つので、それが壊れていないことを
1 枚で見る。画面と同じ内容を書き出しでも重ねて持つことはしていない。

絵のほかに、**hit test の結果**も比べる: view の中央の半分に置いた 9 x 9 の点で `view.hitTest` を呼び、
返った JSON を `hits.txt` に書いて、基準のものと行ごとに比べる。pick は絵に出ないので、これが無いと
desktop の hit test を変えたときに気付けない。

画面を撮る部分 (`screencapture`) は、**画面が lock されている間は動かない** (「could not create image from window」で
止まる)。`--no-screen` を付けると画面の絵を飛ばし、書き出しの絵と hit test だけを比べる。

どちらも、同じ機械では完全に一致する (2 回の実行で全画素の差が 0)。macOS だけで、基準の絵は機械ごと、
repository には入れない。CI では回さない。UXP を一から build するのは重いが、build 済みの作業 directory
(`uxp_gui/obj-*`) があれば、libcuemol2 を変えたあとの `task build_uxpgui` は 20 秒ほどで済む。

**書き出した絵は、画面の絵と同じではない。** 書き出しの比較が示すのは「共有している描画の code が、
変更の前後で同じ絵を出す」ことで、「画面が正しい」ことではない。だから画面の view を撮る case を主にしている。
どのくらい違うかは tritium で測った (同じ scene を同じ大きさで、画面の canvas と `export_image` の両方に取り、
post-AA と jitter を切って比べた):
- 輪郭は違う。書き出しは独自に supersampling していて (`OffScreenView` の `m_nSuperSample`)、縁が滑らかになる。
  線は全体が縁なので、ほぼ全画素が違う。画素の位置のずれ (1 画素の平行移動) は無い。
- 輪郭から離れた画素は、差が最大でも 9 / 255。8 を超える画素は 0.02% 以下。ただし 3 から 9 の小さな差は
  AO なしで 8%、GTAO で 18%、Fast GI で 23% の画素にある。

### frame の手順の記録 (`src/tests/qsys/test_frame_pipeline_trace.cpp`)

何も描かない `DisplayContext` が、`FrameRenderPipeline::render()` と画面の pass (`presentLast()`) から頼まれたことを順に書き留める。
4 種類の frame (AA だけ、GTAO + SMAA、jitter の 1 枚目と 2 枚目、veil) の列を、文字列として pin している。

- frame の表し方 (状態の呼び出し、pass の区切り) を変える変更では、**列は意図して変わる**。差分を読んで、
  順序や回数が変わっていないことを確かめてから文字列を更新する。
- frame を変えないつもりの変更では、列は変わらないはず。

### 速度 (`--timing`)

scene の property `renderTiming` を立てると、`FrameRenderPipeline` が 30 frame ごとに pass ごとの
CPU の時間を log に出す。`--timing` は、小さい renderer を約 50 個持つ scene を mouse で 12 秒回し、
その報告の中央値を `timing.json` に書く (`--baseline` があれば差を出す)。

- 測っているのは**描画 1 回あたりの費用** (bridge の呼び出しと状態の切り替え) で、geometry を作る費用ではない。
  分子は小さい (1CRN)。大きい構造での費用は `bench/perf-harness` branch の計測
  (`tritium/docs/architecture/renderer-update-cost.md`) による。
- 同じ機械で 3 回測ったぶれは約 2.5% (Apple M2 で total 0.80 から 0.82 ms)。5% を超える差が出たら原因を調べる。

## 作っている間に見つかった不具合

AO を切ると、view が止まらずに描き続けていた。`FrameRenderPipeline` が probe の状態 (baked / pending) を
`prepareProbes()` の中でしか戻しておらず、AO の無い frame はそこを通らないので、最後に AO を使った frame の
「baked」が残り、`GUIView` が毎 frame jitter の積算をやり直していた。絵が jitter の分だけ揺れ続け、
GPU も休まなかった。`render()` の最初で毎 frame 戻すようにした。画像の比較で `lines` が
「落ち着かない」と出たことで分かった。

## ほかの refactoring で変えないもの

gfx の refactoring ([計画](../plans/261227-webgpu-ready-gfx-refactoring-plan.md)) と CI が、場所や名前で頼っているもの。

- 場所と呼び出し方: `src/tests/qsys/test_frame_pipeline_trace.cpp`、`src/tests/gfx/test_uniformblock.cpp`、
  `tritium/react-gui/e2e/gfxShots.mjs`・`gfxCases.mjs`、`build_scripts/gfx_shots_uxp.py`・`check_shader_wgsl.py`、
  task の `run_gtest` (`FILTER=`)・`gfx_shots_tritium`・`gfx_shots_uxp`・`check_shader_wgsl`
- `worker/server/gfxManagerContract.test.ts` と `gfxManagerDrawState.test.ts` は gfx 側に任せる
- `src/tests/modules/xtal/test_mapsurf_pin.cpp` の suite 名とテスト名。`test_xtal_mc_serial` が
  `--gtest_filter=MapSurfPin.*` で別に走らせ、並列と直列の出力の一致を見ている
- `src/tests/modules/importers/test_load_object_command_guess.cpp` の `"mmcif" || "mmcifmap"` は片方に絞らない
  (候補の順が Itanium ABI と MSVC ABI で入れ替わる)
