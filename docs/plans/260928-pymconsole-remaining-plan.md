# console PyMOL dialect の残り (後日の候補)

Status: **未着手 / 後日**。PyMOL dialect にまだ無いコマンドと、既存コマンドの改善の候補一覧。
着手するときは項目ごとに計画を起こす。実装済みの仕様は
[console PyMOL dialect](../architecture/console-pymol-dialect.md)。
関連: [調査報告](pymconsole-research-260529.md) §Tier 2。

実際の script での頻度は、PyMOL の tutorial と図の script 33 本 (1081 項目) を流して open-source PyMOL 3.1.0 と
比べた検証 (repo `CueMol/pym-compare`、最後の run `c2`: OK 82.5%、PARTIAL 7.6%、SKIPPED 7.2%、ERROR 2.6%) で
分かっている。そこで残ったものは §5。

判断の原則はこれまでと同じ: PyMOL と**意味が一致するものだけ**を移す。計算やアルゴリズムは TS に書かず、
既存の service か C++ (必要なら `MolCoord` などに機能として足し、GUI からも使えるようにする) に置く。

## 1. MD trajectory 系 (次の候補、後日)

調査報告の Tier 2 では「MD trajectory ブランチの統合待ち」で後回しにしたもの。mdtools
(`src/modules/mdtools/`、GUI は `plugins/mdtools/`) が develop に入ったので着手できる。

| PyMOL | 状況 | 見込み |
|---|---|---|
| `intra_fit` | 未実装 | frame ごとの重ね合わせ。C++ 側に同等機能があるか要調査 |
| `smooth` | 未実装 | frame の移動平均。同上 |
| `join_states` | 未実装 | CueMol の trajectory / multi-model の持ち方との対応を要調査 |
| `mset` / `mdo` / `mappend` | 未実装 | movie の frame 指定。AnimMgr の timeline との対応を要調査 |
| `alter_state` | 未実装 | frame ごとの座標書き換え。trajectory の座標は frame data 由来で編集不可 (`MolCoord::isCoordEditable`) なので対象になるか要検討 |

## 2. picking・編集モード依存

`edit` / `drag` / `mask` / `protect` / `invert` / `remove_picked` / `unpick`。GUI の picking
(`docs/architecture/gpu-id-picking.md`) とコンソールの状態をどう結ぶかの設計が先に要る。

## 3. 重量級アルゴリズム

`h_add` / `protonate` / `map_new` / `set_symmetry`。CueMol に同等の C++ 機能があるかで可否が決まる。
CE アルゴリズムも無い (`cealign` は今は US-align で重ねる)。`usalign` / `tmalign` は、C++ の
US-align (`MolAnlManager.superposeUSalign1` / `superposeUSalignJSON`) を使えば足せる (`align` / `super` は既に
US-align で動く。`../architecture/usalign-superpose.md`)。psico 互換で TM-score を表示する形が候補。

## 4. 既存コマンドの小さな改善

- `state` / `animate` などの引数は受け付けて無視している (warn は出す)。
- `save` の `.cif` / `.pse`: 今は理由付きで拒否。mmCIF writer が C++ に無い。`.pse` は PyMOL 固有形式。
- trajectory の `mplay`: 再生ループが renderer 側にあり、worker から回すには mdtools 側の設計変更が要る。
- `spectrum` の selection 単位の部分着色: paint の residue ごとのエントリで偽装すると大量のエントリになる。

## 5. script の検証 (`CueMol/pym-compare` の run `c2`) で残ったもの

OK でなかった 185 行を原因ごとにまとめたもの (全行は pym-compare の `out_c2/replay-c2.md`)。行数の多い順。

| 原因 | 結果 | 行 | 見込み |
|---|---|---:|---|
| `set` / `unset` の、CueMol に対応の無い設定 (`ray_trace_mode`、`specular` など) | SKIPPED | 46 | 多くは見た目の調整。意味のあるものは個別に別名を足す |
| `scene` が色を保存しない (視点と表示は保つ) | PARTIAL | 39 | 色まで含めた表示状態の保存が要る (CueMol 側の機能) |
| `set_view` の中心が画面の中心からずれた視点 (回転の中心が違う) | PARTIAL | 13 | view に回転中心のずれを持たせる機能が要る |
| `set_color` で組み込みの色名 (`oxygen` など) を定義し直す | PARTIAL | 11 | `color` は組み込みの値を使い続ける |
| selection の語: `segi`、`flag`、`color`、`text_type`、`first`、`bm.` `fc.` `pc.` `nt.` | ERROR | 約 15 | CueMol に対応する原子の性質が無いものは断る方針。`bm.` などの省略形は語だけの問題 |
| `alter` の `ss` / `chain` 以外 (`vdw` など) | SKIPPED | 6 | `vdw` は [261230-atom-scalar-scheme-plan.md](261230-atom-scalar-scheme-plan.md) の §3 の 2 |
| `cartoon <type>` を一部の残基に (`loop`、`oval`、`skip` など) | SKIPPED | 6 | CueMol の cartoon は分子ごとに 1 つの形 |
| `h_add`、`get_area` | SKIPPED | 7 | C++ の機能が要る (§3) |
| 分子をまたぐ `distance` / `isomesh` の carve が先頭の分子だけ | PARTIAL | 5 | |
| `set` を selection に (`transparency`、`label_color` など) が object 全体になる | PARTIAL | 5 | CueMol は renderer ごとの値 |
| Python に依る行 (`stored.*`、`iterate`、`from pymol import`、`cmd.*` の代入) | ERROR / SKIPPED | 約 8 | 断る方針 |
| `map_new`、`map_trim`、`translate`、`fragment`、`save x.aln`、`util.protein_vacuum_esp` | SKIPPED / ERROR | 各 1 | |

## 対象外 (方針)

- 直前の selection 名の省略 (暗黙コンテキスト): PyMOL でも曖昧で、誤操作の元になる。
- PyMOL dialect で native の生成コマンドを再利用すること (引数と文言が PyMOL 固有のため。
  [op catalog](../architecture/op-catalog.md))。
- PyMOL の `volume` / `isodot`。
