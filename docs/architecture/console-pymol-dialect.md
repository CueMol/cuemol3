# Console の PyMOL dialect

console plugin の PyMOL dialect (prompt `PyM>`) の仕様。PyMOL のコマンド言語に**部分互換**の
コマンドを、PyMOL の名前・引数・選択式で受け付ける。完全互換は目標にしない。
runtime (1 submit = 1 txn、Stop、script、log)、引数パーサ、補完、help は native dialect と共有で、
それは [op-catalog.md](op-catalog.md) §5 と [console-completion.md](console-completion.md)、
[console-help-markdown.md](console-help-markdown.md) に書いてある。ここには PyMOL dialect にしか
ない部分を書く。PyMOL 200 コマンドとの対応表は
[調査報告 §4](../plans/pymconsole-research-260529.md)、まだ無いコマンドの候補は
[残りの候補](../plans/260928-pymconsole-remaining-plan.md)。

## 1. 位置づけ

- built-in plugin `pymol-console` (表示名「PyM console」、既定オン) として、console plugin に dialect を足す
  ([op-catalog.md](op-catalog.md) §5)。オフにすると console の切り替えと `tritium_cli` から消える。外すときは
  `plugins/pymol-console/` と `plugins/index.ts` の 1 行を消す。
- パーサとコマンドは **TS で Web Worker に置く**。embedded Python は使わない (C++ に PyMOL 用の
  入口は無く、cuetty / pymod とは共有しない)。Python を要するものは理由付きで断る:
  `/` で始まる行 (`commaSyntax` の `pythonRefusal`)、`@x.py` / `@x.pym` (`refuseScript`)、`run x.py`、`log_open x.py`。
- 各コマンドは PyMOL の文法を読み、scene への書き込みを op catalog の op で行う薄い adapter で、計算は op の
  先の service か C++ に置く (下の「op の使い方」)。
  PyMOL 固有の解釈 (引数の文法、PyMOL の名前と文言、selection 翻訳) はこの plugin の中に閉じる。console の内部は
  `@plugins/console/worker/dialect-api` からしか使わず、console はこの plugin を import しない。
- PyMOL と**意味が一致するものだけ**を移す。近いもので代用して違う結果を出すより、理由を言って断る。

### op の使い方

- 書き込みは `helpers.ts` の `runOp(ctx, cc, name, args)` で op を呼ぶ (console の `runOp`、tag `pym`。
  ChimeraX dialect と同じ入口)。agent・MCP・native console と同じ定義を通るので、引数と selection の検査、
  action log への記録、undo の label が揃う。worker service を直接呼ぶのは読み取りだけ
  (renderer の作成可否、property の現在値、selection の原子数、object と renderer の一覧など)。
- PyMOL の文言を保つため、読み取りでできる事前検査 (`cannot show`、`unknown setting`、`is read only`、
  `has no default`、`matched no atoms`) は op の前に dialect が行う。op が失敗したときは
  `Error: could not ...` か、op の error に `Error: ` を付けて出す。
- 値は dialect が PyMOL の書き方から変換して、op の文字列の引数にする (`set` の真偽値の反転、
  transparency -> alpha、`[r, g, b]` -> `#rrggbb`)。`unset` の `reset_prop` には、記録が別の session でも
  同じ node を指すよう、名前で書いた path (`catalog/refs.ts` の `recordedPropPath`) を渡す。
- 対応: `show` / `hide` / `as` -> `create_renderer` + `set_renderer_styles`、`set_renderer_selection`、
  `set_visible`。`color` -> `set_atom_colors`、`spectrum` -> `set_atom_colors_by` (どちらも dialect 専用の op、下の「原子の色」)。`set_color` -> `define_color`
  (style set `pym`)。`set` / `bg_color` -> `set_node_prop`、`unset` -> `reset_prop`。`select` ->
  `set_mol_selection` + `define_selection` (scene の最初の書き込める style set、無ければ `default`)。
  `label` -> `set_atom_labels`。`enable` / `disable` -> `set_visible`。`delete` / `set_name` ->
  `delete_node` / `rename_node` / `remove_selection`。load の後の改名は `rename_node`。`ray` / `png ray=1`
  -> `render_image`。
- `load` -> `load_file` (見つけた reader を `reader` で渡し、読み直しの sniff をさせない)、URL は `fetch_url`、
  `.qsc` / `.pse` は `cc.openScene`。`fetch` -> `fetch_pdb` (assembly は `fetch_url`)、`fetch_map`、`fetch_emdb`、
  chain 指定は `delete_atoms`。renderer の名前 (`pym:` か `pym:<rep>`) と `zoom=0` は `rendererName` /
  `centerView` で渡す。
- `save` -> `save_object` (`selection`、`format` に writer 名、`link: false`。部分の書き出しで object の参照元が
  変わらない)、`save_scene`、`export_scene`。`png` -> `export_scene`。
- `isomesh` / `isosurface` -> `create_renderer` (`mapCenterPolicy: setMapCenter`)、`recenter_map`、
  `set_map_contour`、carve は `set_node_prop` (`bndry_*`)。`isolevel` -> `set_map_contour`。
- `angle` / `dihedral` と `distance mode=4` -> `measure_selections` (別 object の 1 原子どうしは
  `measure_geometry` の `atomObjects`)。`distance` の既定と mode 0 / 3 (全原子の組、cutoff があればその以内) は
  組の数が多すぎなければ組を求めて 1 本ずつ `measure_geometry` (別 object の原子は `atomObjects`。CueMol の
  相互作用解析は極性原子と炭素しか見ないため、O と H の組を落とす)、mode 2 と大きな組は 2 つの selection が
  一致する分子の組ごとに (分子内 / 分子間) `analyze_interactions`。`align` / `super` / `pair_fit` -> `superpose` (RMSD の表示は読み取り)。
- 視点: `zoom` / `center` / `orient` / `reset` / `set_view` -> `set_view` (`zoom` 系は複数 object をまとめた
  fit を `services/view/framing.ts` で求める。object の選択は変えない。`set_view` は投影方式を
  `set_projection` でも戻す)、`turn` -> `rotate_view`、`move` -> `pan_view`、`view` -> `save_camera` /
  `apply_camera` / `delete_camera`、`scene` -> 同じ op を `withVisibility: true` で。
- movie: `frame` / `rewind` -> `set_frame` (範囲外は dialect が丸めて warn)、`mplay` / `mstop` / `rewind` ->
  `animate`。
- この規則は eslint (`eslint.config.mjs`) が検査する。`plugins/pymol-console/worker/` から import できる
  worker service は、読み取りに使うものの許可リストだけ。

### `ConsoleDialect` の PyMOL 固有の値 (`plugins/pymol-console/worker/index.ts`、meta は `shared/meta.ts`)

| 項目 | 値 |
|---|---|
| `txnPrefix` | `pym: ` (undo の label は `pym: <入力行>`) |
| `syntax` | `commaSyntax({ rule: 'pymol', fileFallback: true, ... })` (`parser/commaSyntax.ts`)。`rule: 'pymol'`: 位置引数は名前付きも数えた全体の番号に入る、重複は後勝ち、コマンドごとの `mode: 'legacy'` (`select foo=chain A` を名前と式に読む)。`fileFallback`: 補完候補が無い位置ではファイル名を出す。`/` の行は `pythonRefusal` で断る |
| `refuseScript` | `.py` / `.pym` を断る (別の dialect の script、`.qax` は runtime が共通の文言で断る) |
| 履歴 | dialect ごと。PyMOL は旧 pymconsole の key (`cuemol.pymconsole.history`) を引き継ぐ |
| `unsupportedCommand` | PyMOL にあって console に無いコマンドの行は warn して skip する (下の「PyMOL にあって CueMol に無いもの」) |

### PyMOL にあって CueMol に無いもの (skip して続ける)

既存の `.pml` を `@file.pml` / `run file.pml` で流したとき、CueMol に無いものの 1 行で script 全体が止まらないよう、
PyMOL にある名前は `Warning: <理由>; skipped` を出して skip し、次の行へ進む (runtime の `unsupported`。ChX と同じ
仕組み、[op-catalog.md](op-catalog.md) §5)。PyMOL にも無い名前は綴りの誤りとして、今までどおり `Error:` で止める。

- 判定の一覧は `worker/pymolNames.ts`: open-source PyMOL 3.1.0 の `cmd.keyword` のコマンド名 (`_` で始まるものを除く)
  と `pymol.setting.get_name_list()` の設定名から生成した静的な一覧。PyMOL の版を上げたときは同じ方法で作り直す。
- コマンド: console に無いコマンド (`mset`、`cealign` など) を skip する。Python の文 (`for`、`import`
  など) と、ブロックを開く語 (`python`、`skip`、`embed`、`abort`) は一覧から外して `Error:` のままにする。最初の
  行だけを skip すると、ブロックの中身がコマンドとして流れるため。
- `set` / `get` / `unset`: 表現ごとの設定 (`repSettings.ts`)、別名、CueMol の property 名の順に探して見つからず、
  PyMOL の設定名であれば skip する (`ray_trace_mode` など)。
- 理由付きで断っていたもののうち、PyMOL では正しい行で、止める必要の無いものも skip にする: CueMol が描かない
  表現 (`show mesh` / `dots` / `volume` / `slice` / `cell` / `ellipsoids` など)、`save` の `.pse` / `.cif`、
  `movie.screw`。引数の誤り (distance の mode、fetch の type、分子をまたぐ計測) は `Error:` のまま。
- console のコマンド名の一意な前方一致は、完全一致が無いときに効く。PyMOL にあって console に無い名前が console の
  別のコマンドの前方一致になると skip されずにそのコマンドが動くが、該当は `del` (-> `delete`。PyMOL では Python の
  文) だけ。

### 構成

`plugins/pymol-console/` の `worker/` の下に `index.ts` (`PYMOL_DIALECT`)、`dialect.service.ts` (起動時の登録)、`sources.ts` (補完の候補源)、`sel/` (selection 翻訳、§2)、
`commands/` (`registry.ts` の `PYM_COMMANDS` と `help`、共通の補助 (`helpers.ts`: 引数の変換と `runOp`。他の補助を import しない / `names.ts`: 名前 -> uid、glob
(照合は native と共通の `catalog/refs.ts` の `globToRegExp`)、`moleculeSelections` / `shown.ts`: `OWNED = 'pym:'` と
表示状態、side chain helper / `colours.ts` / `objects.ts`)・`namedSelections.ts`・`pymolColors.ts`、領域ごとの `*Commands.ts` (§3))。

PyMOL の引数は spec にそのまま書き写し (PyMOL に無い引数は足さない)、CueMol で効かない引数
(`state` / `animate` / `discrete` / `quiet` など) も受け取る。既定以外の値を渡されたときだけ
`<cmd>: <arg> is ignored` と warn する。これで PyMOL のスクリプトが引数の数や位置で失敗しない。

## 2. selection の翻訳 (`sel/`)

`tokenize.ts` (空白区切り、括弧は単独の語) -> `parse.ts` (再帰下降) -> `emit.ts` (**全項を括弧で包んだ**
CueMol 式)。`-` / `+` の意味は語の切れ方で決まる: 単独の語なら演算子 (差 / 和)、語の中なら範囲と列挙
(`resi 1-10` -> `resi 1:10`、`name CA+CB` -> `name CA,CB`、`resi -5--1` は負の残基番号の範囲)。

演算子の優先順位は PyMOL `layer3/Selector.cpp` のまま: selector > `not` > `and` / `-` > `or` / `+` >
`around` / `expand` > `byres`。CueMol の `parser_sel.yxx` も同じ順序だが、括弧で包むので両者の結合規則の
差には依存しない。

**対応する語**:

| 種類 | 語 | CueMol 側 |
|---|---|---|
| 値を取る | `name` `elem` `resn` `resi` `chain` `alt` `id` `index` `ss` `model` (と略記 `n.` `e.` `r.` `i.` `c.` `m.` など) | `id` -> `aid` (CueMol は PDB の通し番号を持たないので読み込み順。1 から振られたファイルなら同じ)、`index` -> `aid` から 1 引いた値、範囲は `a:b`。`model x+y` は object 名の項の `or`、`ss H/S/L` -> `helix` / `sheet` / `coil`、`ss ''` (引用符は外す) -> `(coil) or not ((protein) or (nucleic))` (二次構造の無い原子: loop と polymer 以外) |
| 値の `*` | `name C*`、`resn TY*` | CueMol は名前の `*` を文字として扱う (`O5*`) ので、値全体に一致する大文字小文字を区別しない正規表現にする: `C*` -> `/(?i)^C.*$/` |
| slash 記法 | `/obj/segi/chain/resn`resi/name`、先頭の `/` が無ければ右から (`A/25/CA` は chain / 残基 / name、`25/CA` は残基 / name) | 欄ごとの項の `and`。空の欄は条件なし、残基の欄は `resn`resi`、数字 (と `-`) で始まれば `resi`、他は `resn`。object の欄は名前の項 (下の「名前の扱い」)。segi の欄は chain の欄もあれば無視し (mmCIF の label_asym_id と auth chain が並ぶ形)、segi だけなら断る |
| 比較 | `b` / `q` と `<` `>` `=` `==` `<=` `>=` `!=` | `bfac` / `occ`。`<=` `>=` `!=` は `not (bfac > v)` / `not (bfac < v)` / `not (bfac = v)` |
| マクロ | `all` `*` `none` `protein` `nucleic` `polymer(.protein/.nucleic)` `water` `solvent` `hydro(gens)` `hetatm` `organic` `inorganic` `metals` `backbone` `sidechain` `guide` | 既存の global alias (`protein` `water` `ligand` `hydrogen` ...) か、その場で式に展開 (`polymer`、`backbone` など)。`hetatm` は `ligand`、`organic` / `inorganic` は `ligand` のうち炭素を含む / 含まない残基 (`byres (elem C)`)、`metals` は PyMOL の金属元素の `elem` リスト |
| 演算子 | `and` `&` `or` `\|` `+` `not` `!` `-` `byres` `br.` `around` `a.` `expand` `x.` `extend` `xt.` `neighbor` `nbr.` `bound_to` `bto.`、1 語の `&!` | そのまま。`&!` は `and not`、語に付いた `!` (`!resi 63`) は `not`。`neighbor X` -> `(X) neighbor 1`、`bound_to X` -> `(X) or ((X) neighbor 1)`、`X extend n` -> `(X) extend n` (CueMol の `SelOpNode::chkBondNode`: 結合をたどる。neighbor は X を含まず、extend は含む)。距離の演算子の後の `and` / `or` は、PyMOL と同じくその結果を左辺に続ける (`active around 3.5 and resn FMT`)。並べた名前は和 (`nucleotide sidechains`) |
| 2 集合 | `s1 within D of s2` / `near_to` / `beyond` | `(s1) and ((s2) expand D)` / `(s1) and ((s2) around D)` / `(s1) and not ((s2) expand D)`。距離の基準 (s2、`around` / `expand` の左辺) は他の分子の原子も含む: 分子ごとに `(s2) around D ["分子名"]` を `or` で足す (`polymer within 5 of lig` で lig が別 object でも効く)。基準が原子を持たない分子の項は足さない (項ごとに C++ の selection cache の entry が 1 つ要るため) |
| 名前 | object 名、named selection 名、`%name` | 下記 |
| 分子が答えるもの | `rep sticks+lines`、`byobject X` / `bo. X` | 翻訳する分子ごとに解く (`MoleculeContext`)。`rep X` は console の `pym:X` の表示範囲 (`readShown`。cartoon は `pym:nucltube` / `pym:nucl` も、`nonbonded` は `pym:lines`) の `or`。renderer が無いか非表示なら `none`。labels / mesh など原子ごとに持たない表現は断る。`byobject X` は X がその分子の原子に当たれば `all`、当たらなければ `none` |

行末のコメント (空白の後の `#` から行末まで) は読まない (`select nz, resn lys and name NZ # amines`)。

キーワードは PyMOL と同じく一意な前方一致 (3 文字以上: `poly` `org` `solv` `het`) と点付きの略記 (`pol.` `org.`
`sol.` `ino.` `bb.` `sc.`) でも読む。比較は 1 語 (`b<20`) や値が付いた演算子 (`q <0.50`) でも読む。値の `\*` は文字
としての `*`。名前も、その名前のものが無ければ一意な前方一致で object / named selection を引く (`pykF_Mut` で
`pykF_Muts`。`names.ts` の `completeName`)。

マクロは翻訳時の展開で、StyleManager に alias を登録しない (worker の状態が scene と `.qsc` に入り、
ユーザー定義名に shadow されるため)。

**名前の扱い** (`names.ts` の `moleculeSelections`): PyMOL は scene 全体で評価し object 名も項になるが、
CueMol は分子ごとに評価し裸の語を named selection と読む。そこで分子ごとに翻訳し直し、object 名は
その分子で `all`、他の分子で `none` にする。対象の分子は、式の構造から「一致しうる分子」を求めて決める
(`selectionScope`: `and` は積、`or` は和、`within` / `-` は左辺、`not` と距離の演算子はどの分子でも。
`1abc and chain A` は 1abc だけ、`chain A or lig` と `not lig` は全分子)。
object 名は PyMOL と同じく大文字小文字を区別せずに照合する (`2ACY` で `2acy`。`resolveObjects` も、完全一致が
無いときは大文字小文字を無視した一致を使う)。
`1k4c_*` のように `*` / `?` を含む語が object 名に一致すれば、object 名の glob として同じく `all` / `none` にする。
object でない名前は named selection の参照のまま渡す。

**PyMOL で書けない名前** (`helpers.ts` の `pymolName` / `namesIt`): CueMol の object 名は空白や引用符を
含められるが、PyMOL の文法にはそれを書く方法が無い (`disable "my obj"` も `count_atoms 'lig "A"'` も読めない)。
そこで、PyMOL が読み込み時に付ける名前でも指せるようにしている。`pymolName` は PyMOL の
`ObjectMakeValidName` (layer1/PyMOLObject.cpp) の移植で、英数字と `+ - . ^ _` 以外の文字の並びを 1 つの `_` に
し、両端のものは落とす (`lig "A"` は `lig_A`、`my obj` は `my_obj`)。`resolveObjects`、`resolveRenderers`、
選択式の中の object 名、`set_name` の古い名前がこの綴りを受け付け (glob も)、`get_names` と Tab の補完は
この綴りを返す。CueMol 側の名前は変えない。2 つの object が同じ綴りになる場合は両方に一致する。

**object を名指しする名前** (`scopedSelections.ts`): `select na_ions, LeuT1 and resi 751+752` の名前は、
CueMol の named selection (どの分子でも同じ 1 つの式) では表せない。そこで console が worker の中に
「scene -> 名前 -> 分子 uid -> CueMol の式」として持ち、以後の式でその名前は、持っている分子では
その式、他の分子では `none` に翻訳する (object 名と同じく、式がその名前を含めば対象はその分子だけ)。
この名前を含む `select` もまた object を名指しする名前になる。object を名指ししない `select` で
同じ名前を定義し直すと表から消え、`delete` (glob / `all` を含む) も消す。表は scene に保存されず、
scene の named selection の一覧 (補完、`get_names`) にも出ない。

**断る語** (caret 行で位置を示すエラー。黙って違う原子を選ぶより断る):

- 演算子: `in` `like` `first` `last` `bysegi` `bychain` `bymolecule` `gap` (`bycalpha X` は
  `(byres (X)) and (name CA)` に書く)
- 性質: `segi` / `s.` `x` `y` `z` `flag` / `f`
  `color` `rank` `partial_charge` `formal_charge`
- マクロ: `donors` `acceptors` `visible` `enabled` `bonded` `masked` `protected`
  `center` `origin`
- 左辺の無い `within`、距離の無い `around`、`of` の無い `within`

補完の selection キーワードは翻訳器の表から導出する (`selectionKeywords()`)。断る語は候補に出ない。

## 3. コマンド

### 複数分子の規則

1 分子しか扱えないコマンド (`save` / `align` 系 / map の carve) は `resolveMolSelection` で対象を決める:
式が名指しした分子。2 つ名指ししたら断る。名指しが無ければ式が原子に一致する分子 (1 つならそれ、複数なら
最初のものを使い `using "<名前>" only` と warn。`all` は分子が 1 つのときだけ)。`distance` は原子の組ごとに
測るので分子をまたいでよい。重心で測る計測 (`angle` / `dihedral` / `distance mode=4`) は、全 selection が
一致する分子があればその中で重心どうし、無ければ各 selection が 1 原子のときに限り object をまたいで測る。
`zoom` / `center` / `orient` は複数分子をまとめて扱う (view の節)。

### ファイル (`fileCommands.ts` / `saveCommands.ts`)

- `load filename [, object, state, format, ...]`: 位置引数の順は PyMOL の `importing.py` と同じ
  (`quiet` が 7 番目、`zoom` が 9 番目)。`format` は CueMol の reader 名か PyMOL の形式名
  (`cif` `ent` `ccp4` `map` `mrc` `xplor` `mol` `top`) で、拡張子と content sniff を飛ばす。受け付ける値は
  登録済み reader を実行時に読む。structure-factor CIF は PyMOL に名前が無いので `format=mmcifmap`。
  `.qsc` / `.pse` は scene として開き (`psefile` reader、txn の外)、`.pml` はスクリプトとして実行、
  URL (`http(s)://`) は拡張子で reader を選んでダウンロードする。object 名は `1crn.pdb.gz` -> `1crn`。
- load / fetch が作る renderer: 分子は PyMOL 風 preset `DefaultPymRendPreset` (現行 PyMOL の
  `auto_show_classified` に合わせた分類表示。中身は op-catalog.md の「renderer 未指定の load」)、それ以外は
  互換 renderer の先頭 (map なら `contour`)。preset の子の prefix を `pym:` にし、読込後に
  `adoptPresetRenderers` が rep 名へ rename する (`pym:ribbon` -> `pym:cartoon`、`pym:ballstick` -> `pym:sticks`、
  `pym:cpk` -> `pym:spheres`、`pym:simple` -> `pym:lines`、`pym:tube` -> `pym:nucltube`。`pym:nucl` はそのまま、
  group 名は `pym:`)。直後の `hide sticks` / `as` / `color` や `stick_radius` などがそのまま効く。`pym:nucltube`
  (核酸の backbone の筒) と `pym:nucl` (梯子の横木) は `cartoon` の相方で (PyMOL の cartoon は核酸も描く。描き方は
  [pymol-state-mapping.md](pymol-state-mapping.md) の表)、`show` / `hide` / `as cartoon` は両方にも同じ合成をかける
  (`repCommands.ts` の `COMPANIONS`。command が相方を新規に作ることはない)。show / as で足す範囲は相方が
  `nucleic`、`pym:cartoon` が `not (nucleic)` に限る (限らないと `show cartoon` で nucl がタンパク質を、ribbon が
  核酸を描き、互いに重なる)。`pym:nucl` の paint は `showMolColour` が `elem P -> 塩基の炭素の色` を足す。
  `zoom=0` なら中心を動かさない。
- 複数 model (state) のファイル: PyMOL は全 model を 1 object の state として持ち、最初の state を描く。
  CueMol の分子は座標を 1 組しか持たないので、load / fetch は最初の model だけを読む (見た目は同じ)。
  `load` / `fetch` の `multiplex=1` と `split_states` だけが model ごとの object を作る (`modelStates.ts`)。
  ファイルを reader の `loadModel` (model n の chain は `0n_<chain>`) で一時 object に読み直し、model ごとに
  複製して (`duplicateObject`)、その model の chain 以外を `delete_atoms` で消し、chain 名をファイルのもの
  (`A`) に `rename_chain` で戻す。その後で原子の色の表を作る (`adoptPresetRenderers`)。読み直すため、console は
  load / fetch した object の読み込み元 (path か URL と reader) を覚える (`noteSource`。worker の中だけ、
  scene には保存しない)。PDB と mmCIF だけ。名前は PyMOL と同じ: `multiplex=1` は `<object>_0001` .. で、
  全体の object は作らない。`split_states object [, first, last, prefix]` は `<object>_0001` (prefix を
  与えれば `<prefix>0001`) で、元の object は残す。同名の object は置き換える。
- `fetch code [, name, ..., type, async, ...]`: RCSB から。`type` は `cif` (既定) / `pdb` / `pdb1..`
  (生物学的集合体) / `2fofc` / `fofc` (Get PDB と同じ `streamLoadDensityMap`。構造因子の無い entry の 404 は
  理由付き。PyMOL の map object と同じく、取得した map には contour を付けない。描くのは `isomesh`)。複数 code 可。`1abcA` / `1abc_A` は読込後に他の chain を消し、object 名は `1abcA`、chain が
  無ければ `no such chain` (PyMOL と同じ)。ダウンロードは Stop で中断できる。
  `EMD-3489` / `emd_3489` は `type` に関係なく EMDB の cryo-EM map (PyMOL と同じ)。object 名は入力したコードの
  まま、数字だけは `type=emd` のときに限り `emd_3489`。取得元は wwPDB、level は EMDB の推奨値
  ([get-pdb-emdb](get-pdb-emdb.md))。EMDB に無いコードは `EMDB has no entry EMD-<n>`。
- `save filename [, selection, state, format, ...]`: `.pdb` / `.sdf` / `.mol` / `.pqr` は 1 分子
  (selection は writer の `sel`)。`convToLink` を立てないので object の参照先は変わらない。一致 0 原子は
  書かずに断る。`.qsc` は scene 保存で txn の外 (undo 履歴を消し scene 名を変えるため)。`.png` / `.pov` /
  `.stl` は view を書き出す。`.cif` (mmCIF writer が無い) と `.pse` (PyMOL 固有形式) は理由付きで断る。
- `delete` / `set_name`: object -> renderer (isomesh や計測) -> named selection の順に名前を探す。
  `delete` は glob と `all` を取り、`delete all` は named selection も消し、空の scene でも成功する。
- `cd` / `pwd` / `ls`、`run file.pml` (= `@file.pml`)。

### 原子の編集 (`editCommands.ts`)

- `create name, selection` / `extract name, selection`: selection の原子で新しい object を作る (`extract` は元の
  object から取り除く)。CueMol に 1 つの op は無いので、`copy_node` / `paste_node` で分子を複製し (原子は XML に
  入るので独立した分子になる。`helpers.ts` の `duplicateObject`)、`rename_node` で名前を付け、`delete_atoms` で
  selection 以外を消す。`extract` は元の分子から selection を `delete_atoms` で消す。複製は renderer も引き継ぐ。
  selection が複数の object にまたがるとき、PyMOL は 1 つの object にまとめるが、CueMol の分子は chain と残基
  番号で原子を区別するので (同じ集合体の model どうしは衝突する) まとめず、元の object ごとに
  `<name>_<元の object 名>` を作り、`name` をそれらの group にする (下記 `group`)。名前を重ねないのは、距離の
  演算子が他の分子を名前で指す (`around D ["分子名"]`) ため (同名だと C++ は最初の 1 つしか見ない)。名前が既に
  あれば断る。`source_state` / `target_state` / `discrete` は warn。
- `symexp prefix, object, selection, cutoff`: 結晶の対称コピーのうち、selection の原子から cutoff 以内に原子が
  あるものを、それぞれ object の複製 (renderer と色も) にして対称の位置へ動かす。探すのは C++
  `SymOpDB::findMatesJSON` (op `get_symmetry_mates`): 空間群の各操作で分子の重心を元の分子の近くへ戻す格子
  並進を求め、その前後 1 cell も試す。動かすのは op `move_atoms` (`MolCoord::xformByMat`、undo 可)。名前は
  PyMOL と同じく prefix + 操作の番号 + 格子並進を各 2 桁 (`%02d`、負は `-1`) で並べる (`sym01000100`)。
  操作の番号は CueMol の空間群表 (CCP4 の順) なので、同じコピーでも PyMOL と名前が違うことがある。スクリプトは
  prefix と操作の番号 (`tetramer01`) で呼び、PyMOL もこれを一意な前方一致として補う。同名の object は置き換える。
- `remove selection`: 一致する原子を、一致した分子ごとに `delete_atoms` で消す。
- `alter selection, expression` (PyMOL と同じ LITERAL1 で、selection の後ろ全体が式): 定数の代入のうち
  `ss='H|S|L'` -> `set_secondary_structure` (helix / strand / coil) と `chain='X'` -> `rename_chain` と、
  `vdw=` (下の「球の大きさ」)。ほかの式 (`b=`、`q=`、`resi` の計算) は CueMol に書き換える op が無いので理由付きで skip。
- `pseudoatom object [, selection, ..., label, pos]` (`pseudoatomCommands.ts`): 1 原子の PDB を一時ファイルに書いて
  `load` で新しい object にし、表現は隠す (label の置き場、または重心として計測に使う)。位置は `pos=[x,y,z]`、
  無ければ selection の原子の重心、それも無ければ view の中心 (PyMOL の順)。`label=` があれば label を付ける。
  同名の object がある (原子の追加) なら断る。

### object と表示 (`objectCommands.ts` / `repCommands.ts`)

- `enable` / `disable name [name ...]` (空白区切りの複数可): object の `visible`。object が無ければ renderer、それも無ければ named
  selection (その原子を各分子の選択にする / 外す)。
- `get_names [type, enabled_only, selection]`: `objects` 系 / `selections` 系 / `all`。`enabled_only=1` は
  scene tree で非表示の object を除く (named selection は表示状態を持たないので絞らない)。
- **代表 renderer 規約**: object x 表現ごとに `pym:<rep>` の renderer 1 つ。表現は `lines` (`simple`)
  `sticks` (`ballstick` + Stick style、PyMOL の stick に合わせ ball なし) `spheres` (`cpk`) `cartoon`
  (`ribbon`。PyMOL の cartoon の helix / sheet 形状は CueMol の ribbon にあたる) `ribbon` (`tracestick`。
  PyMOL の ribbon は CA を直線でつなぐ trace) `surface` (`dsurface`) `nonbonded` `nb_spheres` と `labels`。`pym:` の付かない renderer
  (GUI で作ったもの) には触れない。
  - selection が object 名でなく計測や isomesh の renderer 名なら、`labels` はその `showlabel`、それ以外の表現は
    renderer の表示 (`hide labels, dist`、`hide everything, dist`)
  - `show rep, sel`: 既存の sel との和 (`(old) or (new)`)。無ければ作る
  - `hide rep, sel`: 差 (`(old) and not (new)`)。`hide rep` (selection 無し / `all`) は sel を `none` に
    空けて非表示 (後の `show rep, sel` で隠した原子が戻らない)
  - `as rep, sel` / `show_as`: sel が object 全体なら置き換え、その object の他の `pym:` renderer を隠す。一部なら
    PyMOL と同じく「その原子で全部を hide してから show」: 他の `pym:` renderer から sel を引き、rep に足す
  - `lines` と `nonbonded` は同じ `pym:lines` (`simple`) を共有する。`simple` は結合の無い原子を点で描くので、
    `lines` は結合のある原子、`nonbonded` は結合の無い原子 (水とイオン) に式を絞ってから和・差を取り、どちらも
    renderer 全体を隠さない (`hide nonbonded` で水だけ消え、`as lines` で水が戻らない)。`nb_spheres` も結合の
    無い原子に絞る。CueMol の `(X) neighbor 1` は X 自身を含まないので、「何かに結合している」は C / O / H /
    それ以外の 4 群の neighbor の和で表し、水と hetero 基だけを見る (C は結合ありとみなす。`NONBONDED`)
  - 引数無しは PyMOL の `_showhide` と同じ: `hide` = everything、`show` = `wire`。第 1 引数が `all` か
    `(` / `/` を含めば selection と読む。表現名は一意な前方一致 (`stick` `cart`)・空白区切りの複数指定・
    `everything` / `wire` / `licorice` を受け付ける
  - `surface` (`pym:surface`) だけは表示する原子を `sel` ではなく `showsel` で持つ。`sel` (表面を計算する原子) は
    作るときに `(protein or nucleic)` に固定し、show / hide / as / `hide surface` 全体 / `scene` の退避と復元は
    `showsel` を編集する (`helpers.ts` の `shownProp` / `writeShown`)。PyMOL は分子全体から計算した表面の一部の
    表示を外すだけなので、`hide surface, sel` で形は変わらない。PyMOL の表面は溶媒・リガンド・イオンを計算に
    入れない (手元の PyMOL で、全原子と polymer だけの表面が同じ画像になることを確認)
  - `dots` は `dsurface` を点で描く (`surftype=vdw`、`drawmode=point`。PyMOL の等間隔の点ではなく表面メッシュの
    頂点)。`mesh` `volume` `slice` `cell` `ellipsoids` は理由付きで断る (map は `isomesh` を使う)
- `cartoon type [, selection]`: `tube` と `putty` は `pym:cartoon` を tube renderer に描き直す (`set_renderer_type`。
  putty は `putty_mode=scale1`、`putty_tgt=bfac` で B-factor の太さ。どちらも `width_scheme` を reset する)。`automatic` は ribbon に戻す。分子ごとに
  覚え、後の `show cartoon` もその形で作る。CueMol は形を renderer 単位で持つので分子の cartoon 全体に効き、
  一部の selection なら warn。領域ごとの形 (`loop` `rectangle` `oval` `arrow` `dumbbell` `skip`) は skip。
- `group name, members`: CueMol は object をまとめないので scene tree の object はそのままにし、名前を console が
  持つ。selection の中では members の全原子 (object を名指しする名前として `*`)、`enable` / `disable` は members を
  表示 / 非表示にし、`delete` は members を消す (`scopedSelections.ts` の `setGroup`)。members は空白区切りの名前と
  glob で、`group` の時点の object。`action=add` は足す。
  ほかの action (`open` / `close` / `ungroup` など) は skip。
- `show` / `hide` / `as` は分子が 1 つも無ければ何もしない (PyMOL と同じくエラーにしない)。
- `preset.pretty` / `preset.publication` / `preset.ligand_sites` / `preset.ball_and_stick` (`presetCommands.ts`): PyMOL の `preset.py` と同じ
  show / 色 / set の並びを、この console のコマンド行の script として実行する (`cc.runScript`)。rainbow を
  先に塗り、リガンドの色を上に塗る。`ligand_sites` は
  ribbon・リガンドの周りの残基の lines・リガンドの sticks・極性の接触だけの簡略版。
- **原子の色** (`PerAtomColoring`、C++ `importers`): PyMOL の色は原子のもので、どの表現も同じ色を描く。ここでは
  分子 (MolCoord) の `coloring` を原子ごとの色の表 `PerAtomColoring` にし、`pym:` renderer はどれも
  `* -> $molcol` だけの paint coloring にする (`$molcol` は `gfx::MolColorRef`、原子の色を分子の coloring から読む)。
  - `load` / `fetch` の直後に、分子の今の色から表を作って切り替え、preset の renderer (`pym:nucl` も) を
    `* -> $molcol` にする (`adoptPresetRenderers`)。CueMol3 既定の分子の coloring (二次構造の paint) からは炭素と
    P だけを写し、他の原子は表に入れない。表に無い原子は元素の色 (`CPKColoring` の既定)、炭素は表の `col_C`
    で描くので、見た目は CueMol3 の既定のまま (元素色は今まで renderer の `DefaultCPKColoring` が付けていた)。
    RainbowColoring などからは全原子を写す (`start` / `end` で囲んで読む)。console が作る `pym:` renderer も
    作った時点で表を持たない分子なら作り (`ensureAtomColours`、GUI で開いた分子)、`* -> $molcol` にする。
  - 書き込みは op `set_atom_colors` (object、selection、色。色が null なら表を作るだけ) と `set_atom_colors_by`
    (`b` / `q` / `resi` (残基の順) / `count` (原子の順) を色の列に RGB 補間で写す。`minimum` / `maximum`、
    `perChain`)。どちらも `expose: { tool: false, console: false }` で、dialect の `runOp` からだけ呼ぶ。今の表
    (または今の色) から新しい表を作って書き、分子の `coloring` property に置き換えるので、undo と再描画は
    property の変更として起き、元の表は変わらない。
  - 表はメモリ上は原子 id で引き、保存 (`writeTo2`) では原子を名前で書く (chain・残基番号・原子名・altloc。
    全原子が同じ色の残基は連続する残基の範囲にまとめる)。QDF は読み直すと原子 id を振り直すため。読んだ表は
    最初に使うときに分子の原子へ解決する。`create` / `extract` の複製は QDF を通るので色も付いていく。
- `color color, selection`: 色は PyMOL の色名表 (`pymolColors.ts`、`layer1/Color.cpp` 由来、`greyNN` は計算)。
  表にある名前は、scene の style にまだその名前が無ければ、op を流す前に表の値で scene local の style set
  `pym` に定義し (`runOp` の `definePymolColour`)、名前のまま C++ に渡す。global style の CSS 名 (`green` など、
  PyMOL と値が違う) より scene の定義が先に引かれるので PyMOL の色になり、`set_color` で定義し直した名前
  (`oxygen` など) もその値で塗られる。表を全部最初から定義しないのは、style が膨れるのを避けるため。
  定義済みかは毎回 scene の style を見て決めるので、`.qsc` を開き直しても `set_color` の定義を上書きしない。
  塗った後で定義し直しても、塗った原子の色は変わらない (`PerAtomColoring` は塗るときに色を解決する。PyMOL
  とは違う)。表に無い名前は `ColCompiler` に渡す。分子ごとに selection の原子の色を
  書く (`set_atom_colors`)。表現がまだ無くても後で出す表現が同じ色になる (`color red, lig` の後の
  `show sticks, lig` が赤い)。一致する原子が無い分子は塗らない (PyMOL と同じくエラーにしない)。
  selection が object 名でなく renderer の名前 (計測の `hbond_a`、isomesh の `mesh1`、glob 可) なら、その
  renderer の `color` を設定する (PyMOL では計測や mesh も object で、色はその object のもの)。

### selection (`selectCommands.ts`)

- `select name, expr` (`select expr` は `sele`): 式を named selection (`saveSelDef`、scene の書き込み
  可能な style set) に保存し、各分子の選択にも当てる。CueMol の named selection は**式の別名**で、使う
  たびに分子ごとに評価し直す (固定の原子集合ではない)。`help` の冒頭でもそう言う。object 名を含む式は
  分子を指せないので、表示だけして保存しない (warn)。`enable` / `merge` / `state` は無視。
- 保存する式が自分の名前を参照するとき (`select water, solvent` は `solvent` が CueMol の macro `water` に
  翻訳されるので `water = water` になる、`select sele, sele and chain A` も同じ)、その参照を今の意味
  (scene の定義か CueMol の macro。無ければ `none`) に置き換えてから保存する (`inlineOwnName`)。PyMOL は
  selection を作った時点で評価するので、意味も PyMOL と同じになる。翻訳はどの参照も `(name)` と括弧で
  囲むので、`chain A` の `A` のような値は置き換えない。
- 他の名前を経由する循環 (`foo` -> `bar` -> `foo`) は残るが、C++ (`SelRefNode::isSelected`) が評価中の
  名前の stack で検出して、その部分を空として扱う (以前は再帰がスタックを使い切ってアプリが落ちた)。
  PyMOL ならその時点の原子になるので、意味は違う。
- `indicate` (名前を付けずに選択)、`deselect`、`count_atoms` (分子ごとに数える)、`get_chains`。

### 計測 (`measureCommands.ts`)

- `distance name, sel1, sel2`: PyMOL と同じく、2 つの selection の**原子の全ての組**を、分子をまたぐ組も含めて
  1 本ずつ測る (`cutoff` があればその以内、無ければ距離の上限なし。PyMOL で 3 原子と 24 原子なら 72 本、最長
  69 A)。label は最大 100 本。組が 1 つなら距離の値を、そうでなければ組の数を表示する。`mode=0` / `3` は既定と
  同じ、`mode=2` (極性、既定 3.6 A) は `analyzeInteractions`、`mode=4` は重心どうしを 1 本 (下)。`mode=1` /
  `5`-`8` は断る。
- `angle` / `dihedral` と `distance mode=4`: **各 selection を重心 1 点**として label を 1 本 (C++
  `AtomIntrElem::AI_SEL`、`AtomIntrRenderer` の `appendAngle` / `appendTorsion` / `getValue`)。PyMOL の
  全組み合わせ (`dihedral` は絞りが無く、100 原子の selection 4 つで 1 億本) は移さない。値は C++ の `getValue`
  を表示する。重心の計測は 1 分子の中だけ (複数の分子に当たれば最初の分子で測って warn)。`angle` /
  `dihedral` の `mode` は warn して無視。
- label は小数 1 桁 (PyMOL の既定。`label_distance_digits` / `label_digits` で変わる) で、マウスの計測と同じ
  label set (`helpers/atomintr`) に入る。
- selection が原子に 1 つも当たらない計測は、PyMOL と同じく何も測らずに続ける (warn。PyMOL は空の計測 object を
  作る)。
- 名前の無い `distance sel1, sel2`: PyMOL と同じく、最初の引数が `(` で始まるか空白か `/` を含めば selection と
  読み、残りを 1 つずつずらす (`shiftUnnamedDistance`、PyMOL の querying.py `distance`)。

### map (`mapCommands.ts`)

- `isomesh` -> `contour`、`isosurface` -> `isosurf`。PyMOL では別 object だが、ここでは map object 上の
  名前付き renderer で、level は `siglevel` (結晶学 map は sigma、cryo-EM map は上位 % 。
  [cryo-em-map-mode.md](cryo-em-map-mode.md))。同名の renderer があれば作り直さず level を変える。
- `selection` / `carve` / `buffer` は `MapRenderer` の mol boundary (`bndry_molname` / `bndry_sel` /
  `bndry_rng`) に写す。range が 1 つで 2 役なので `carve` 優先、無ければ `buffer` (独立には指定できない)。
  selection が無ければ view の中心まわりの箱。
- `isolevel name, level`: 同名の map renderer の level を変える (level 無しは読む)。

### 色 (`colorCommands.ts`)

- `set_color name, [r, g, b]` (PyMOL と同じ `legacy` mode なので `set_color dblue= [0, 0, 1]` も読む): scene local の style set `pym` (無ければ作る) に色を定義する。0..1 か
  0..255 (どれかが 1 を超えたら)、`#rrggbb` / `0xrrggbb`。以後 `color name, sel` で使える。PyMOL の組み込みの
  名前 (`oxygen` など) も同じ set に定義し直すので、`util.cba*` / `color atomic` の元素の色にも効く。
- `spectrum expr [, palette, selection, minimum, maximum]`: selection の原子の色を値で塗る (`set_atom_colors_by`)。
  palette は名前 (`blue_red`、PyMOL の名前付き palette `rainbow` などは `viewing.py` の `palette_colors_dict` の色)
  か色の並び (`blue red`) で、PyMOL の `spectrumany` と同じく色を範囲に等間隔に並べて RGB で補間する。`b` / `q`
  の範囲は `minimum` / `maximum`、無ければ塗る分子全部の原子の値の min〜max (float32 の精度に丸める)。`count`
  は selection の中の原子の順、`resi` は残基の順。`pc` は断る。selection の外の原子と、後の `color` で塗った
  原子以外はそのまま (PyMOL と同じ)。
- `color atomic, sel`: 元素ごとに PyMOL の元素の色で塗る (`ATOMIC_COLORS`、C・N・O・S・H・P と主な金属・
  ハロゲン。元素ごとに 1 つの paint)。`color` の本体は `paintSelection` で、下の `util.*` も使う。
- `util.cbag` / `cbac` / `cbam` / `cbay` / `cbas` / `cbaw` / `cbab` / `cbao` / `cbap` / `cbak`、`util.cnc`、`util.cbc`
  (`utilCommands.ts`): PyMOL の `util.py` と同じ `color` の組み合わせ。`cba*` は炭素以外を `atomic`、炭素をそれぞれの
  色、`cnc` は炭素以外だけ `atomic`、`cbc` は chain ごとに PyMOL の色の周期 (`_color_cycle`) で塗る。
- `util.rainbow` / `util.chainbow`: `rainbow` palette を残基の順で (`chainbow` は chain ごとに青から赤)。`util.color_objs`: object ごとに `_color_cycle` の色。`util.performance` は受け付けて
  何もしない (warn)。
- `bg_color color`。

### 重ね合わせ (`fitCommands.ts`)

- `align` / `super mobile, target`: どちらも US-align (`superposeMol`。配列アライメントは無い)。調整の引数は
  受け取って warn、`transform=0` は動かさず RMSD だけ。RMSD・整列残基数・TM-score は `superposeUSalignJSON`。
- `pair_fit mobile, target`: LSQ。原子数が違えば数を示して断る。RMSD は `calcRMSD`。
- `cealign target, mobile` (CE の引数の順): CE は無いので `super` と同じ US-align で重ねる。CE の引数は warn。
- US-align が重ねられないリガンドだけの selection (`align /1cf3///FAD, /1fcd///FAD`) は、両方に 1 つずつある同じ
  名前の原子を同じ順で組にして LSQ で重ね、PyMOL の align と同じ外れ値除去 (`cycles` 回まで、RMSD の `cutoff` 倍
  より離れた組を除いて重ね直す) をする。組は原子 id (`aid`) で渡す (名前の `'` や `*` を引用しないため)。
  印字する RMSD と原子数は PyMOL と一致する。

### view (`viewCommands.ts`)

camera の操作は undo しない ([ADR-0025](../migration/adr/ADR-0025-view-panel.md))。`view` の store / clear だけは camera を作る / 消すので scene の編集。

- `zoom [selection, buffer]` / `center [selection]`: object 名ならその object (map は描いている範囲)、
  それ以外は selection として、一致する全分子の原子をまとめて fit する (`services/view/framing.ts` の
  `framingOf`。ChX `view` と共有。C++ `fitView` と同じ計算: 箱を各辺 20% 広げ、軸は最低 4 A)。`all` は全
  object。`buffer` は各辺に足す。`center` は中心だけ動かす。分子の選択は書き換えない。slab は PyMOL と同じく
  対象を包む球の直径 (広げる前の箱の対角線、`Framing.diameter`) にする。奥行きの箱に合わせると、`orient` で
  正面を向いた平たいリガンドの周りが切り落とされる。
- `orient [selection]`: 対象の全分子の原子の 2 次モーメントの固有ベクトルを画面軸に合わせ (C++
  `MolCoord::orientView` と同じ計算を TS で: `principalAxes`)、`set_view rotation` の後に fit する。
- `reset` (回転を戻して fit)、`turn` / `move axis, value` (`turn` は PyMOL が camera を回すので `rotate_view` に
  逆向きの角度を渡す)、`refresh`、`rebuild` (CueMol は自分で作り直すので再描画だけ)。
- `view key [, action]`: store / recall / clear (前方一致の略記可) を名前付き camera で。
- `scene key, action [, message]`: store / update / recall / next / previous / clear / rename を、表示中の object と
  renderer も覚える camera (`save_camera` / `apply_camera` の `withVisibility: true`) で。各 `pym:` renderer の
  selection も worker の session 内に覚え、recall で書き戻す (`hide` は renderer の selection を空けるので、表示状態
  だけ戻すと何も描かれない)。覚えた後に作った `pym:` renderer は recall で隠す。PyMOL の scene が持つ色と
  表現の設定は覚えないので store で warn する。key の `new` は `001` からの連番、`auto` は今の scene。並び順と
  message は worker の session 内に持ち、recall で message を表示する。
- `zoom` / `center` / `orient` に計測の renderer 名を渡すと、測っている原子 (`getDefsJSON` の `chain resn resi name`
  を `A.121.OD1` の式にする) に fit する (PyMOL の distance object の zoom と同じ。`focus_nodes` は計測の分子全体に
  fit する)。isomesh の renderer 名は、それが描くものに fit する (`focus_nodes`)。
- `get_view` / `set_view`: PyMOL の 18 要素と CueMol の quaternion + center + distance + slab + zoom の
  相互変換 (`viewMatrix.ts`、純関数)。PyMOL の origin の画面軸からのずれは center に畳む (見た目は同じで、
  回転の中心が変わる)。front / back clip は中心対称の slab に広げる。perspective は
  `zoom = 2 d tan(fov / 2)`。

### label (`labelCommands.ts` / `labelExpr.ts`)

- `label selection, expression`: 分子ごとの `pym:labels` (`*namelabel`) に付ける。作ったときに PyMOL の既定の
  見た目 (14 px、原子の中心、背景の反対の色) を書く ([pymol-state-mapping.md](pymol-state-mapping.md) の
  「ラベルと計測の既定」。計測も同じ)。PyMOL の式は C++ の
  label 書式 (`molstr/LabelFormat`、`{resn}{resi}` / `{bfac:.2f}`) に書き換えるだけで、値は C++ が評価する。
  分かる形は属性名、引用文字列、`+`、`str(x)`、`%` 書式 (`"%s-%s" % (resn, resi)`)。`{...}` を含む文字列は
  CueMol の書式としてそのまま渡す。それ以外は理由付きで断る。空の式は label を外す。1 回 2000 原子まで。
- label は `set_atom_labels` op を通し、分子ごとに 1 つの `set_atom_labels` として記録する。label の追加・削除・書式の変更は C++ が undo に載せる
  (renderer の作成も)。label の書式は `.qsc` に保存される。
- `show labels` は label renderer を表示し、`hide labels [, sel]` はその原子の label を外す (隠すだけだと、後の
  `label` が renderer を表示したときに古い label も戻る)。selection 無し / `all` の `show` / `hide labels` は
  計測 (`atomintr`) の値の表示 (`showlabel`) も切り替える。

### 設定 (`settingCommands.ts` / `repSettings.ts`)

- `set name, value [, selection]` / `get` / `unset`: 設定名は PyMOL と同じく古い別名 (`ray_shadows`) と一意な
  前方一致 (`cartoon_discrete_color`) でも読む。対象は scene (既定、`(all)` も)、object、renderer 名 (`pym:sticks`、
  isomesh)、`view`。それ以外の selection (`i. 1-100`、`name OG`) は、一致する原子を含む object ごとに設定して
  warn (CueMol は表現単位でしか持たない)。負の `label_size` (Å 単位) は skip。`unset` も同じ名前の読み方をする。property の C++ 型を `getGenericProps` で引いてから値を読む (真偽値、整数、実数、enum、
  色は PyMOL の色名と `[r, g, b]`)。`unset` は既定値のある property だけ。表に無い名前は CueMol の property 名
  として試す。PyMOL の設定名の別名は意味が一致するものだけ:

  | PyMOL | CueMol |
  |---|---|
  | `bg_rgb` | scene `bgcolor` |
  | `orthoscopic` | view `perspective` (反転) |
  | `stick_radius` | `pym:sticks` の `bondw` と `sphr` |
  | `stick_transparency` / `sphere_transparency` / `cartoon_transparency` / `transparency` | `pym:sticks` / `pym:spheres` / `pym:cartoon` (と `pym:nucltube`、`pym:nucl`) / `pym:surface` の `alpha` (= 1 - transparency) |
  | `line_width` | `pym:lines` の `width` |
  | `solvent_radius` | `pym:surface` の `proberad` |
  | `label_size` / `label_color` | `pym:labels` の `font_size` (正の値だけ) / `color` |
  | `label_position` | `pym:labels` の `dispx` / `dispy`。PyMOL は Å、CueMol は画面の pixel なので、設定した時点の view の縮尺 (高さ / zoom) で換算する (後の zoom には追従しない)。z は無視。y は向きが逆 |
  | `label_outline_color` | `pym:labels` の `outline_color` と `outline_width` 1 (`-1` / `default` は幅 0) |
  | `label_font_id` | `pym:labels` の `font_name` / `font_weight` / `font_style` (5-8 sans、9-10 と 15-16 serif、11-14 mono、bold / oblique) |
  | `valence` | `pym:sticks` の `valbond_mode` (`type1` / `off`。PyMOL の既定の on に合わせ、sticks は作るときから `type1`。lines は既定で多重結合を描く) |
  | `cartoon_color` / `stick_color` / `sphere_color` / `surface_color` / `line_color` | `pym:cartoon` (と `pym:nucltube`、`pym:nucl`) / `pym:sticks` / `pym:spheres` / `pym:surface` / `pym:lines` の paint の先頭に `* -> 色`。`-1` / `default` / `unset` で `* -> $molcol` だけに戻す |
  | `cartoon_highlight_color` | `pym:cartoon` の `helix_backcol` / `sheet_sidecol` と `helix_usebackcol` / `sheet_usesidecol` (-1 で切る) |
  | `cartoon_discrete_colors` | `pym:cartoon` (と `pym:nucltube`、`pym:nucl`) の `smoothcolor` (反転) |
  | `cartoon_tube_radius` | `pym:nucltube` の `section.width` (核酸の backbone の筒) |
  | `surface_type` | `pym:surface` の `drawmode` (0 fill / 1 point / 2 line) |

- 表現ごとの設定 (表の `bg_rgb` / `orthoscopic` 以外) は object を指定すればその object の `pym:<rep>` に、指定しなければ全ての
  `pym:<rep>` に書き、さらに scene ごとに覚えて後から作る `pym:<rep>` にも当てる (PyMOL のスクリプトは
  設定を先に書くため)。覚えた値は session の間だけで、ファイルに残るのは renderer の property。
  値の変換が要るものは `RepSetting.write` で書く。
- **球の大きさ** (`ballSettings.ts`。水素の球が小さい ball & stick のため。仕組みは
  [atom-scalar-scheme.md](atom-scalar-scheme.md)):
  - `sphere_scale` は `pym:spheres` の `vdwr_*` を vdW 半径の倍率で書く。selection を付けると、その原子だけの値になる
    (`vdwr_scheme` の `PaintScalar` に、選択と元素の組ごとに 1 行)。表示の前に設定した値も object ごとに覚え、`pym:spheres`
    を作るときに当てる。全体の値は selection の値を上書きしない (PyMOL と同じ)。`unset sphere_scale` は、PyMOL と違い
    selection の値も外す。
  - `alter 選択, vdw=1.0` と `vdw=vdw*0.5` (`+` `-` `*` `/` と定数) は、`pym:spheres` の原子ごとの半径になる。球の半径は
    PyMOL と同じ vdw x `sphere_scale` で、どちらを先に書いても同じ (`sphereRows`)。表面、`dots`、`stick_ball` の球には
    効かない (原子ごとの半径を受け取れない)。
  - `stick_ball` / `stick_ball_ratio` / `stick_h_scale` は `pym:sticks` の `sphr_scheme` (`ElemScalar`)。半径は PyMOL と同じ
    `stick_radius` x 比 (負の比なら x vdW 半径)、水素はさらに x `stick_h_scale` (既定 0.4)。
  - PyMOL は水素への結合も `stick_h_scale` で細くするが、CueMol の結合の太さは renderer に 1 つなので変えられない。球が
    結合より細くならないよう、結合の太さを下限にする。`stick_h_scale` を設定すると、球だけに効くと warn。
  - 1 つの renderer の球と棒は色を分けられないので、`stick_ball_color` は対象外 (`preset.ball_and_stick` の mode 2 の棒は、
    PyMOL の白ではなく原子の色になる)。
- 絵全体の設定 (`sceneSettings.ts`。scene ごとに覚え、後から作る renderer と計測にも当てる):
  `ray_trace_mode` 1-3 / `ray_trace_color` -> 輪郭を描ける全 renderer の `egtype=edges` (幅は今の zoom で 1 pixel)
  / `egcolor` (ChX の silhouettes と同じ。PyMOL は ray のときだけ描くが、CueMol は常に描く)、`dash_width` /
  `dash_color` -> 計測 renderer (`atomintr`) の `width` / `color`、`dash_gap 0` -> 実線 (`stipple0` -1)、
  `label_digits` / `label_distance_digits` -> 計測の `digits`、`ray_opaque_background 0` -> `png` を透明背景で。
  CueMol の固定の動作と同じ値 (`depth_cue 1`、`fog 1`、`ray_trace_fog 1`、`ray_shadow 0`) は黙って受け、逆の値は
  理由付きで skip。
- `cartoon_side_chain_helper` (`helpers.ts`): on の object では、`pym:sticks` / `pym:lines` が cartoon の残基の
  主鎖を描かない (側鎖だけが cartoon から出る)。renderer の `sel` を `(表示する原子) and not ((C) and not
  (bysidech (C)))` (C は `pym:cartoon` の `sel`) で書く。CueMol の `bysidech` は CA と PRO の N を側鎖に含むので、
  側鎖は cartoon の CA から出る。`sel` の文字列は書いたまま残るので、読むとき (`readShown`) はこの形を外して
  show / hide が組み立てた「表示する原子」に戻し、書くとき (`writeShown`) に付け直す。cartoon を show / hide /
  as で変えたとき、設定を変えたときは、その object の sticks / lines を書き直す (`refreshSideChainHelper`)。
  値は scene ごとの global と object ごとのもので、session の間だけ (他の表現ごとの設定と同じ)。核酸 (`pym:nucltube` / `pym:nucl`)
  には効かない。
- `set_bond name, value, sel1, sel2`: stick / line の設定だけ。CueMol は結合ごとに値を持たないので、sel1 の
  原子を含む object 全体に設定する (`all` なら scene の既定)。狭い selection なら warn。

### movie (`movieCommands.ts`)

- `mplay` / `mstop` / `rewind`: scene の animation timeline (AnimMgr)。`mstop` は pause (位置を保つ)。
  MD trajectory の再生ループは Trajectory tab (renderer 側) にあるので `mplay` では動かせず、そう返す。
- `movie.add_roll` / `add_rock` / `add_nutate`、`movie.roll` / `rock` / `nutate` / `tdroll`、`rock`
  (`motionCommands.ts`): animation element (SimpleSpin / RockSpin) にして timeline の末尾に足す。`mstop` は
  console が始めた `rock` の loop も元に戻す。[rock-spin-anim.md](rock-spin-anim.md)
- `frame n` / `count_states`: MorphMol と trajectory の `frame` / `nframe` を直接読み書きする
  (mdtools plugin を import しない)。PyMOL の state は 1 から、CueMol の frame は 0 から。範囲外は丸めて warn。
- `load_traj` (`trajCommands.ts`) と、`load` に渡した trajectory ファイル: MD Tools の op `add_traj_block` に
  変換する。`state` 1 で置き換え、0 で追加。[md-trajectory-console-ops.md](md-trajectory-console-ops.md) §4

### 画像、script、その他 (`miscCommands.ts` / `rayCommands.ts`)

- `png filename [, width, height, dpi, ray]`: 幅か高さの片方だけなら view の縦横比を保つ。`in` / `cm` は
  dpi が要る。`ray=1` はその場で ray tracing (`render_image` op の job。Stop で中断)。selection の強調表示は
  画像に描かない (`export_scene` の `selection: false`)。PyMOL の selection の点は画面の補助で、png に写らない。
- `ray [width, height]`: GI の ray tracing して一時ファイルに置き、undo 位置と camera を署名として覚える。直後の
  `png` (サイズ指定なし) は署名が同じならその画像を書き、変わっていれば普通の view を書く。
- `@file.pml` / `run file.pml`: 同じ submission (= 1 undo txn) の中で実行、ネストは 8 段まで (runtime)。
- `log_open [file, mode]` / `log_close` / `log text`: 打った**入力行**を `.pml` に記録する (log 系の
  コマンド自身と `_ ` 付きの行、script 内の行は記録しない)。
- `reinitialize` (`reinit`): `delete all` と同じ (object と named selection を消す)。`what` が `everything` 以外
  (`settings` など) は skip。
- dotted なコマンドの Python の呼び出しの形 (`util.cbag('ligand')`、`util.cbc(selection="chain A")`) は、
  console にあるコマンドなら同じ引数のコマンド行として読む (`callForm.ts`、dialect の `split`)。文字列の引用符は
  外し、キーワード引数は名前を残す。console に無いものは今まで通り (Python として断る / 未知のコマンド)。
  `cmd.<name>(...)` は Python API からのそのコマンドの呼び出しなので、`<name>` のコマンド行として読む。
- `undo` / `redo` (runtime が txn の外で実行)、`quit` / `exit` (両 dialect 共通、op-catalog.md §5)、
  `help [command]` (コマンド表と、named selection が式の別名である注意)。

## 4. 制約と範囲外

- 複数分子にまたがる selection は先頭の分子だけ (上記「複数分子の規則」)。全体を収める fit は C++ に無い。
- `state` / `animate` など CueMol に対応の無い引数は受け取って warn するだけ。
- PyMOL の `volume` / `isodot`、`cealign` / `usalign`、picking・編集モードに依存するコマンド、MD trajectory の
  `mplay`、暗黙コンテキスト (直前の selection 名の省略) は無い。
- Python (`/` で始まる行、`.py` / `.pym`) は動かない。
- PyMOL にあって CueMol に無いコマンド・設定・表現は、warn して skip する (§1「PyMOL にあって CueMol に無いもの」)。
- 候補と見込みは [残りの候補](../plans/260928-pymconsole-remaining-plan.md)。

## 5. テスト

- `parser/parse.test.ts`、`runtime/runCommand.test.ts` (両 dialect 共用のパーサと runtime)
- `plugins/pymol-console/worker/commands/editCommands.test.ts`: `create` / `extract` の op の順と selection、
  複数 object の selection は object ごとに別名の object を作る、`symexp` のコピーの名前と移動
- `plugins/pymol-console/worker/commands/sideChainHelper.test.ts`: `cartoon_side_chain_helper` の `sel` の書き方と
  読み戻し、cartoon の変更への追随
- `plugins/pymol-console/worker/commands/modelStates.test.ts`: `split_states` の読み直し、model ごとの複製、
  chain の削除と名前の戻し
- `plugins/pymol-console/worker/callForm.test.ts`: dotted なコマンドの呼び出しの形
- `plugins/pymol-console/worker/commands/selectCommands.test.ts`: 自分の名前を参照する `select` を今の意味に置き換える
- `plugins/pymol-console/worker/pymolNames.test.ts`: PyMOL にあって無いコマンド・設定は skip、綴りの誤りとブロックの語は止める
- `plugins/pymol-console/worker/sel/translate.test.ts`: `-` / `+` の 2 つの意味、優先順位、マクロ、2 集合演算子、断る語
- `plugins/pymol-console/worker/commands/`: `repCommands.test.ts` (和 / 差、GUI の renderer に触れない、式の中の object 名)、
  `repSettings.test.ts`、`fileCommands.test.ts` (format、load の renderer、delete の探索順)、
  `saveCommands.test.ts` (部分保存と `convToLink`)、`measureCommands.test.ts`、`mapCommands.test.ts` (carve)、
  `colorCommands.test.ts`、`labelExpr.test.ts`、`viewMatrix.test.ts` (往復)、`pymolArgs.test.ts`
  (PyMOL の位置引数の順)、`pymolModes.test.ts` (fetch type と EMDB コード、distance mode、object 名)
- C++: `src/tests/modules/molstr/test_namelabel.cpp` (label 書式)、`test_selscope_fitview.cpp` (`orientView`、循環する名前付き selection が落ちないこと)
