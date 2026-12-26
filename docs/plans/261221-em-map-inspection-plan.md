# 電顕 map を確かめる操作: 全体表示の残り、sharpen / gaussian、zone の新しい map (ChimeraX 準拠)

電顕 (cryo-EM) の map を開いたあとに「map 全体を見る」「分子の周りだけに絞る」「シャープニング・ぼかしを
掛けて比べる」を、GUI (Density map pane) と console から少ない手数でできるようにする計画。
**コマンド名・既定値・挙動は ChimeraX に寄せる** (ChimeraX の操作に慣れた人がそのまま使えることを優先する)。
ChimeraX と違うところは、理由を付けて §7 に書く。

**未実装 / これから実装する**。

関連:
- [cryo-em-map-mode](../architecture/cryo-em-map-mode.md): `region_mode` (auto / box / full)、LoD、EM の level
  (`siglevel` = 格子点の上位 N%)。
- [map-surface-dust](../architecture/map-surface-dust.md): 小さな破片を隠す (`surface dust`)。実装済み。
- [console-chimerax-dialect](../architecture/console-chimerax-dialect.md) §6: `volume` / `volume zone` の今の翻訳。
- [261108-em-map-features-plan.md](261108-em-map-features-plan.md): `molmap`、map 同士の演算、`fitmap`。

---

## 1. 背景 (今の挙動)

3.0.10.586 で EMD-24223 (320³、0.91 Å/格子) を既定のまま開いて確かめた:

- ヘッダから `em` と判定され、`region_mode` の auto は `full` に解決する。map 全体を描く仕組みはある。
- level の既定は ChimeraX と同じ「格子点の上位 1%」。箱に対して粒子が小さい map では、この level が
  ミセルとマスク縁のノイズまで囲み、卵形の殻が分子を覆う。開いたときの視点 (`mapFit.ts`) もこの殻に合う。
  ChimeraX でもファイルから開けば同じ規則なので、規則そのものは変えない (level を囲む体積で決める手段は足した)。
  EMDB から取る map は今も登録者の推奨 level を使う (`get-pdb-emdb.md`、ChimeraX と同じ)。
- 分子の周りに絞る (`volume zone`) のは表示だけで、範囲の外を 0 にした新しい map は作れない。
- シャープニング・ぼかしは無い (ChX では `volume gaussian` / `volume sharpen` を断っている)。

外部の図作成スクリプト (style_template の autofigure) は、同じ目的で「モデル体積の 0.4 倍を囲む level」
「モデルの周り 10 Å の切り出し」「モデルから 3 Å より外の密度を別の map にして灰色で描く」を自前で行っている。
この計画の機能で、これらが CueMol の中でできるようになる。

## 2. ChimeraX の対応する機能 (docs/user/commands/volume.html ほか、2026-12 時点)

| 目的 | ChimeraX | 既定・要点 |
|---|---|---|
| 全体を見る | `volume #1 region all`、Volume Viewer の右クリック「Show Full Region」、Map タブの full region アイコン | 開いたときの表示は `voxelLimitForOpen` (256 Mvoxel) まで、描画は `limitVoxelCount true` / `voxelLimit` (1 Mvoxel) で step を自動で粗くする |
| 初期 level | 格子点の 1% を囲む。EMDB fetch は登録者の推奨 level | |
| 体積で level | `volume #1 encloseVolume V` / `fastEncloseVolume V` | V は 距離³。前者は等値面の体積で二分探索 (誤差 0.001、30 回まで)、後者は値の順位 (10,000 bin) による近似。表示範囲の格子点で数える |
| 分子の周り | `volume zone #1 nearAtoms <atoms> [range 3.0] [newMap false] [invert false] [minimalBounds false] [bondPointSpacing s]` / `volume unzone #1` | `newMap false` は表示だけを絞る。`newMap true` は範囲の外を 0 にした新しい map (`invert true` なら範囲の中を 0)。`invert` は `newMap true` のときだけ。`minimalBounds` は範囲を zone を囲む最小の箱にする。Map アイコンの zone は range = 格子間隔の 6 倍 |
| 表面の zone・色 | `surface zone ... distance 2.0`、`color zone ... distance 2.0 [farColor]` | `color zone` は近い原子の色を頂点に塗る |
| 破片 | `surface dust ... size 5` | CueMol 実装済み |
| ぼかし | `volume gaussian #1 [sDev 1.0] [bfactor B] [invert false]` | 実空間のガウス (σ Å)。`bfactor` は σ の代わりで B = 8π²σ²。`invert true` で高周波を持ち上げる (= sharpen) |
| シャープニング | `volume sharpen #1 [sDev 1.0] [bfactor B] [invert false]` | 周波数空間でガウスで割る。`invert true` でぼかす。B の符号で向きは決めない (常に正、向きは コマンドと `invert`) |
| 演算の結果 | 新しい map を作る。元の map は隠し、新しい map を **元と同じ threshold と色** で表示。`modelId`、`inPlace false`、`step 1`、`subregion all` | |

## 3. Phase 1 の残り

全体表示の残り ([cryo-em-map-mode](../architecture/cryo-em-map-mode.md) の GUI の節の「全体表示」に足す):

- renderer の右クリックのメニューに **Full region** (pane の Full と同じ `show_full_map`)。
- ChX: `volume #1 showOutlineBox true` を、Density map pane の **Cell** と同じ枠を出すものとして受ける (今は断っている)。

## 5. Phase 3: 新しい map を作る演算の土台と、sharpen / gaussian

### 5.1 土台: 演算の結果を新しい map object にする

- **libcuemol2**: `DensityMap` を元に、同じ格子 (原点・格子間隔・単位胞・`map_type`・object の xform) を持つ
  新しい `DensityMap` を作る関数 (`DensityMap::createDerived()` のような形)。値は float の配列から
  `setMapFloatArray` で入れ、統計量と 8 bit の量子化はそこで決まる。
- **元の値の精度**: `DensityMap` は 8 bit に量子化した値しか持たない。シャープニングは高周波を持ち上げるので、
  量子化の段差も増幅される。そこで、元の object の `source` が CCP4 / MRC のファイルで今も読めるときは、
  そのファイルを float で読み直して使う。読めない (qsc 埋め込み、ファイルが無い) ときは 8 bit の値から計算し、
  「量子化した値から計算した」と log に warn する。
- **表示**: ChimeraX と同じく、元の map を隠し、新しい map に元の renderer と同じ種類・**同じ絶対 level**・同じ色の
  renderer を作る。名前は `<元の名前>_sharp` / `<元の名前>_gauss` / `<元の名前>_zone` (重なれば番号を付ける)。
- **保存**: 新しい map はファイルを持たないので、scene 保存では QDF で埋め込む (既存の `QdfDenMapWriter` の経路)。
  演算の条件 (種類と値) は object のプロパティに残し、Inspector で読めるようにする。
- **op**: `create_filtered_map objId, kind, [sdev], [bfactor], [invert]` と `create_zone_map rendId|objId, mol, sel,
  range, [invert]`。1 回の実行 = 1 undo txn (object の追加と元の非表示)。

### 5.2 sharpen / gaussian

- **libcuemol2**: FFTW (MTZ の読み込みで既に使っている。`MapFFT.cpp`) の 3D 実数 FFT で、各周波数に
  `exp(-2π²σ²s²)` (gaussian) か その逆数 (sharpen) を掛けて戻す。s は逆格子から求めるので、直交でないセルでも正しい。
  `invert` は掛ける向きを入れ替える。σ と B は B = 8π²σ² で換算 (ChimeraX と同じ。B は常に正)。
  - 大きさ: 320³ なら float 131 MB + 複素 135 MB 程度。全格子点が `lod_budget` の 8 倍 (既定で 128 Mcell) を
    超える map は、確認のダイアログを出す (ChX からは warn して続ける)。
  - 計算は worker を止めないよう、既存の重い処理 (表面の計算) と同じく非同期で行い、進行を出す。
- **ChX**: `volume gaussian` / `volume sharpen` の `sDev` (既定 1.0)、`bfactor`、`invert`、`modelId` (無視して warn)、
  `inPlace` (断る) を受ける。`volume <演算>` の断る一覧から 2 つを外す。
- **GUI** (Density map pane): **Sharpen / Blur…** ボタンで小さなダイアログ:
  種類 (Sharpen / Blur)、B (Å²) か σ (Å) の入力 (単位の切り替え)、Create。作ったあとは元の map と新しい map を
  scene の目のアイコンで切り替えて比べる。
- PyM console には対応するコマンドが無いので足さない (op はある)。

## 6. Phase 4: zone の新しい map (`newMap true`、`invert true`)

- Phase 3 の土台で、`bndry_*` と同じ判定 (原子からの距離) で、範囲の外 (既定) か中 (`invert true`) の値を **0** に
  した新しい map を作る (ChimeraX と同じ)。
- `minimalBounds true` なら、zone を囲む最小の箱で切り出す (それ以外は元と同じ大きさ)。
- これで「モデルで説明できない密度」(`invert true`) を別の map として灰色で描ける。小さな破片は既存の dust で隠す。
- ChX: `volume zone ... newMap true [invert] [minimalBounds]` を受ける (今は断っている)。
- GUI: Zone の行に **New map** ボタン (中を残す) と **Outside** (invert) の切り替え。

## 7. ChimeraX との違い (意図したもの)

- **`modelId`** は CueMol に model 番号が無いので無視 (warn)。`inPlace` は断る。
- 1 renderer = 1 level (既存の制約。`surfaceLevels` の 2 つ目以降は warn)。

## 8. 進める順序

1. Phase 1 の残り (右クリックの Full region、`showOutlineBox`)。
2. Phase 3 (派生 map の土台 → sharpen / gaussian → ChX → pane)。
3. Phase 4 (zone の新しい map)。

各 Phase の終わりに、テスト用のインスタンスで EMD-24223 / 7N78 を開いて画像で確かめる。済んだ Phase の仕様は
architecture (`cryo-em-map-mode.md` か新しい文書) に書き起こして、この計画から消す。

## 9. テスト (最小限)

- C++
  - 点 1 つの map に gaussian を掛けると、広がりが指定の σ になること。sharpen と gaussian を同じ σ で続けると元に戻ること (1 件にまとめる)。
  - zone の新しい map: 範囲の外 (既定) / 中 (`invert`) が 0 になること (1 件)。
  - 派生 map の scene 保存 → 読み込みで値と演算の条件が戻ること (ラウンドトリップ 1 件)。
- tritium
  - ChX: `volume sharpen` / `gaussian`、`volume zone newMap true invert true` が正しい op と引数になること
    (翻訳の表のテストに行を足す)。

## 10. 未決

- sharpen の高周波の上限: ChimeraX は上限を書いていない。ノイズが目立つなら、分解能の入力で低域通過を足すか。
  実データで見てから決める。
- 派生 map を開き直したときに、元のファイルから計算し直すか (埋め込みを持たない) どうか。まずは埋め込みにする。
