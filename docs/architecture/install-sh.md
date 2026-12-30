# インストールスクリプト (`build_scripts/install.sh`)

CueMol3 を、root なしで利用者の `$HOME` に入れるスクリプト。1 つの file が `uname -s` で分かれる:

- **macOS (Apple silicon)**: GUI のアプリ (`CueMol3.app`) を置き、その中の `tritium_cli` へのリンクを張る。
- **Linux (x86_64)**: 計算ノード向けの 2 つの tarball を展開し、それぞれのコマンドへのリンクを張る:
  `cuetty` (完成した scene と動画フレームのレンダリング。[cuetty-linux-portable.md](cuetty-linux-portable.md)) と
  `tritium_cli` (window の無い console。[headless-cli.md](headless-cli.md) §8)。既定は両方。

各 release に添付される。利用者は 1 行で入れる (§7):

```sh
curl --proto '=https' --tlsv1.2 -fsSL https://cuemol.org/install.sh | bash
```

release から落として自分で実行してもよい: `CUEMOL_VERSION=v3.0.12.593 bash install.sh`。
1 行のほうは、`install.sh` を添付した最初の release が出て、入口を公開してから使える (§8)。

## 1. 入れる版

- 版は `CUEMOL_VERSION` で受け取る。`v` の有無はどちらでもよい。スクリプトは版の数字を持たず、
  `releases/latest` も REST API も見ない (計算ノードは同じ NAT の後ろに並び、API の未認証の回数制限に
  当たりやすい)。無ければ、指定の仕方を出して止まる。
- tag は `v` 付き (`v3.0.12.593`)、アセット名は `v` 無し。URL の tag には `v` を付け、アセット名には
  付けない。
- 版は URL と path に入るので、数字と点だけを通す。
- **スクリプトと入れる版は同じ release のもの**という前提で書いてある (アセット名と中の配置を、その版の
  スクリプトが知っている)。

## 2. 環境変数

| 変数 | 意味 | 既定 |
|---|---|---|
| `CUEMOL_VERSION` | 入れる版 | 必須 (`CUEMOL_INSTALL_FROM` の file 名から読めるときを除く) |
| `CUEMOL_BIN_DIR` | コマンドのリンクを張る所 | `~/.local/bin` (無ければ作る) |
| `CUEMOL_APP_DIR` | macOS: `CueMol3.app` を置く所 | `/Applications` が書ければそこ、書けなければ `~/Applications` |
| `CUEMOL_INSTALL_DIR` | Linux: 版ごとのディレクトリを置く所 | `~/.local/share/cuemol` |
| `CUEMOL_COMPONENTS` | Linux: 入れるもの。`cuetty`、`tritium_cli` を空白で区切る | `cuetty tritium_cli` (両方。download は合わせて約 150 MB) |
| `CUEMOL_INSTALL_FROM` | 落とす代わりに使う、手元の dmg / tarball | (CI の確認用。照合しない。Linux では file 名の先頭 `cuetty-` / `tritium_cli-` で、その 1 つだけを入れる) |

## 3. 手順

**共通**

- 全体が 1 つの関数で、最後の行で呼ぶ (パイプで流している途中で接続が切れても、途中までの行は
  実行されない)。対話の入力は読まない。
- 落とすのは `https://github.com/CueMol/cuemol3/releases/download/v<版>/<アセット>`。curl は
  `--proto '=https' --tlsv1.2` (転送で http に落ちない)。
- 落としたアセットは、展開や mount の前に、同じ release の `<アセット>.sha256` と照合する。
  `sha256sum` も `shasum` も無ければ止まる。
- 一時ディレクトリは `mktemp -d` で作り、終了時に消す (mount したままの dmg と、置きかけの file も)。
- リンクを張る先に同名の file があり、それが symlink でなければ、上書きせずに止まる。
- `BIN_DIR` が PATH に無ければ、足し方を表示する。rc ファイルは書き換えない。
- `sudo` は使わない。root での実行は拒否しない (container の中では root が普通)。

**macOS**

1. Apple silicon でなければ止まる (`sysctl -n hw.optional.arm64`。Rosetta の下の shell でも本体を見る)。
2. 置き先の `CueMol3.app` が動いていれば止まる (`tritium_cli` もアプリの実行ファイルで動くので、
   CLI の session も含む)。
3. `CueMol3-<版>-macOS-arm64-Installer.dmg` を落として照合し、`hdiutil attach -nobrowse -readonly
   -noautoopen` で mount する。
4. 置き先と同じディレクトリの一時名に `ditto` で写し、古い `CueMol3.app` を消してから `mv` で
   入れ替える。既存のアプリの上に直接は写さない (新しい版で消えた file が残り、bundle の署名の
   seal と合わなくなる)。再実行は更新になる。
5. `CueMol3.app/Contents/Resources/cli/tritium_cli` へのリンクを張る (wrapper は symlink を辿ってアプリを
   探す)。

置き先はどちらも `tritium_cli` がアプリを探す場所 (`cli/src/appLocator.ts`)。アプリは ad-hoc 署名で
公証していない。curl で落とした file には quarantine 属性が付かないので Gatekeeper の確認が入らない
(ブラウザで dmg を落とした場合と違う)。スクリプトから quarantine 属性を外す操作はしていない。

**Linux**

1. x86_64、glibc 2.28 以上 (`getconf GNU_LIBC_VERSION`。glibc でなければそう言って止まる)、
   x86-64-v3 (`/proc/cpuinfo` の avx2 / bmi2 / fma / movbe) を確かめる。
2. `CUEMOL_COMPONENTS` の名前を全部確かめてから (知らない名前があれば、何も落とさずに止まる)、
   1 つずつ次を行う。
3. `<名前>-<版>-linux-x64.tar.gz` を落として照合する。
4. 置き先の隣の一時ディレクトリに展開し (`--no-same-owner`)、`<名前>-<版>-linux-x64/bin/<名前>` が
   あるのを見てから、`<INSTALL_DIR>/<版>/<名前>/` へ rename する (途中で止まったものを完成品と見なさない)。
5. `<名前>` へのリンクを張る。再実行は更新になり、古い版は消さずに消し方を表示する。

## 4. セキュリティ上の前提

他の `curl | bash` インストーラ (rustup、Homebrew、Deno など) と同じ水準: **HTTPS と配布元への信頼に
頼り、チェックサムは同じ配布元のものと照合する**。

- `<アセット>.sha256` との照合が検出するのは、通信や保存の途中の破損。改ざんは検出しない (release の
  アセットを差し替えられる人は `.sha256` も差し替えられる)。
- 期待するハッシュを別の場所に固定する方式は採っていない (release のたびの手作業と、スクリプトの間の
  契約が増える割に、守れるのは「release の側だけが書き換えられた場合」に限られる)。

## 5. 契約 (変えるときは `install.sh` も一緒に)

| 契約 | 決めている所 | 守るもの |
|---|---|---|
| dmg の名前 `CueMol3-<版>-macOS-arm64-Installer.dmg` | `electron-builder.yml` の `mac.artifactName` | `src/main/artifactNaming.test.ts` (名前を変えると落ちる) |
| dmg の中の `CueMol3.app/Contents/Resources/cli/tritium_cli` | `build/cliWrapper.js` | mac の build job の確認 |
| tarball の名前 `cuetty-<版>-linux-x64.tar.gz` と最上位の `cuetty-<版>-linux-x64/bin/cuetty` | `build_scripts/package_cuetty_linux.sh` | `cuetty_portable_check` の確認 |
| tarball の名前 `tritium_cli-<版>-linux-x64.tar.gz` と最上位の `tritium_cli-<版>-linux-x64/bin/tritium_cli` | `build_scripts/package_headless_linux.sh` | `headless_portable_check` の確認 |
| `<アセット>.sha256` (`<hash>  <name>` の形) | 下の workflow | 最初の tag で実物を見る |

## 6. release と CI

- **添付**: `install.sh` は `build2.yml` の `release_build` が添付する。`artifacts/` には入れず、Release の
  step の `files:` に checkout した path を足している (`artifacts/` の file 数が 0 なら公開を止める検査が
  あり、そこに入れると常に 1 以上になって効かなくなる)。そのために sparse checkout の対象に
  `build_scripts` を足してある。
- **`.sha256`**: `install.sh` が使う 3 つにだけ付ける。dmg の分は `release_build`、2 つの tarball の分は
  `build_linux.yml` の `cuetty_portable_release` と `headless_portable_release`。
- **lint**: `build_linux.yml` の `lint_install_sh` が、全 branch で `shellcheck` を掛ける。
- **実物での確認** (dmg と tarball を作る full build、つまり develop / tag / `workflow_dispatch` だけ):
  - mac の build job が、作った dmg を `CUEMOL_INSTALL_FROM` と一時の `CUEMOL_APP_DIR` で 2 回入れ
    (2 回めは更新)、リンク経由で `tritium_cli --version` を流す。
  - `cuetty_portable_check` と `headless_portable_check` (素の rockylinux:8 と ubuntu:22.04) が、それぞれ
    作った tarball を同じように 2 回入れ、リンク経由で `cuetty --help` / `tritium_cli --version` を流す。
    2 つを続けて落として入れる既定の経路は、最初の tag で実物を見る。

## 7. 1 行での配り方

`cuemol.org/install.sh` -> docs のサイトの入口 -> **版を明示した** release の `install.sh`、の 3 段。
`releases/latest` は使わない。

1. **`cuemol.org`** (Xserver の Apache)。全てのパスを docs のサイトへ 301 で飛ばす規則の前に、
   `.htaccess` に次の 1 行がある (302: 行き先をキャッシュに固定させない。`cuemol.org` と
   `www.cuemol.org` の両方に効く)。

   ```apache
   RewriteRule ^install\.sh$ https://cuemol.github.io/cuemol3_docs/install.sh [R=302,L,QSD]
   ```

2. **docs のサイトの入口** (`cuemol3_docs` の `docs/install.sh`。MkDocs は `docs/` 直下の file を
   サイトの最上位にそのまま出す)。数行のスクリプトで、配る版の tag を 1 行 (`CUEMOL_TAG`) で持つ。
   GitHub Pages は静的な file しか返せない (転送を書けない) ので、転送ではなくスクリプトにしてある。
   この repository に写しは持たない。
   - 版は `CUEMOL_VERSION` があればそれ、無ければ `CUEMOL_TAG`。
   - その release の `install.sh` を一時 file に落とす (パイプで bash に流さない。404 のとき空の入力を
     実行して成功に見えるため)。落とせなければ「この release には installer が無い」と出して非 0 で終わる。
   - 落とせたら、版を `CUEMOL_VERSION` に入れて実行する。

3. **release の `install.sh`** (この文書の本体)。

**入口の tag は人が書き換える** (`docs/release_notes/README.md` の手順 6、release skill の手順 8)。
書き換えるのは、その release に dmg、2 つの tarball、それぞれの `.sha256`、`install.sh` が揃ったのを
見てから。どれかの build が落ちた release は飛ばす。

- **この形にした理由**: release を作る job は 2 つの workflow (`build2.yml` の `release_build`、
  `build_linux.yml`) にあり、どちらが先に終わるかは決まっていない。`releases/latest` を指すと、先に
  終わった job が release を作った時点で新しい版に切り替わり、残りのアセットや `install.sh` が 404 に
  なる時間ができる。tag を明示し、揃ってから書き換えれば、利用者は揃っていない release を見ない。
  書き換えを忘れても、前の版が入り続けるだけで壊れない。
- **入口が指す版は、最新でなくてよい**。`install.sh` の役目は「動く版を 1 つ入れること」で、最新に
  保つのは入れた後の updater の役目 (mac はアプリの updater)。Linux の tarball には updater が無く、
  `install.sh` の再実行が更新の手段になる。
- 本体はいつも入れる版と同じ release のものなので、スクリプトとアセットの版が揃う (`CUEMOL_VERSION` で
  前の版を指定したときも、その版の本体が動く。`install.sh` を添付し始めた版より前は指定できない)。
- 配布元を守るのは運用: `cuemol3_docs` と `cuemol3` の既定の branch の保護、Xserver のアカウントの
  2 要素認証、ドメインの更新を切らさないこと。

## 8. 最初の release で行うこと

`install.sh` を添付した release は、まだ出ていない。それまで `https://cuemol.org/install.sh` は転送先が
404 で、`curl -f` が止まる。release への添付と `.sha256` は tag でしか走らないので、次のことは最初の
release で初めて確かめられる。手順そのものは release skill の手順 8 と、`cuemol3_docs` の skill `sync` が
持っている。

1. release に dmg、2 つの Linux tarball、それぞれの `.sha256`、`install.sh` が載っているのを見る。
2. `CUEMOL_VERSION=<tag> bash install.sh` が、落として照合して入れるのを見る (Linux では、2 つの tarball を
   続けて入れる既定の経路もここで初めて通る)。
3. 入口を公開する。入口は `cuemol3_docs` の branch `feat/install-sh-entry` (`docs/install.sh`) に書いて
   あり、main には入れていない (main への push は即デプロイ)。`CUEMOL_TAG` と `FIRST_TAG` を実際の tag に
   合わせて merge し、1 行のコマンドを 1 回流す。
4. 同じときに、docs のサイト (インストールのページ) と README に案内を載せる。
   - 1 行のコマンド、環境変数 (§2)、uninstall の仕方 (mac はアプリとリンク、Linux は 2 つのディレクトリを
     消す)。
   - macOS では Gatekeeper の確認が入らないこと (ブラウザで dmg を落とした場合と違う)。
   - `curl | bash` の前提 (§4) をそのまま書き、中を見てから入れたい人向けに、`cuemol.org` を通らない
     入り方 (release の `install.sh` を直接落として読み、`CUEMOL_VERSION=<tag> bash install.sh`) を載せる。

入口の tag の書き換えは手作業のままにする (release skill から `cuemol3_docs` へ PR を出す所までは
自動にしない)。
