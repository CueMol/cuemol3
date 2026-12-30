# 1 行でのインストール (`install.sh`)

Status: **未実装 (着手前)**。[headless CLI の計画](261211-headless-cli-plan.md) から分けた。
headless とは独立で、先に作れる (macOS は今の GUI アプリ、Linux は今の cuetty の tarball を入れる。
headless の tarball は後から足すだけ)。

`curl --proto '=https' --tlsv1.2 -fsSL https://cuemol.org/install.sh | bash` で、何も入っていない Mac と
Linux の計算ノードに root なしで入れられるようにする。1 つのスクリプトが `uname -s` で分かれる。

関連: [cuetty の Linux 持ち運び版](../architecture/cuetty-linux-portable.md) (tarball の配置)、
[local API server と `tritium_cli`](../architecture/local-api-server.md) §5.3 (アプリの中の wrapper)。

## 1. URL と配り方

`cuemol.org/install.sh` -> docs のサイト (`cuemol3_docs`) の `install.sh` -> **版を明示した** release の
`install.sh`、の 3 段にする。`releases/latest` は使わない。

1. **`cuemol.org`** は Xserver (nginx の後ろの Apache) で、`cuemol.org` も `www.cuemol.org` も全ての
   パスを `https://cuemol.github.io/cuemol3_docs/` (トップページ) へ 301 で飛ばしている。パスを
   引き継がないので、今 `/install.sh` を取ると 200 でトップページの HTML が返り、`curl -f` でも
   止まらずに bash へ流れる。`.htaccess` の全体転送の**前**に、既存の規則と同じ module で次を 1 行足す
   (302: 行き先をキャッシュに固定させない)。サイト側の作業はこの 1 回だけ。既存の規則と、この行が
   全体転送より前で、両方の host で効くかは、サーバの設定を見て確かめる。

   ```apache
   RewriteRule ^install\.sh$ https://cuemol.github.io/cuemol3_docs/install.sh [R=302,L]
   ```

2. **`cuemol3_docs` の `install.sh`** は数行の入口で、配る版の tag を 1 行で持つ。GitHub Pages は
   静的な file しか返せない (転送を書けない) ので、転送ではなくスクリプトにする。入口は
   `cuemol3_docs` だけに置く (この repository に写しを持たない。数行で、2 か所に置くと一致を確かめる
   手順が要る)。することは:
   - 版を決める: `CUEMOL_VERSION` があればそれ、無ければ自分が持つ tag。
   - `https://github.com/CueMol/cuemol3/releases/download/<tag>/install.sh` を**一時 file に落とす**
     (パイプで bash に流さない。404 のとき空の入力を実行して成功に見えるため)。落とせなければ
     「この版には install.sh が無い (<最初に添付した版> 以降を指定する)」と出して非 0 で終わる。
   - 落とせたら、版を `CUEMOL_VERSION` に入れて実行する。
   - 本体と同じく、全体を関数に入れて末尾で呼ぶ。

   `cuemol3_docs` は MkDocs (Material + i18n、`docs/ja`・`docs/en`) で、今は
   `https://cuemol.github.io/cuemol3_docs/install.sh` が 404。どこに置けばサイトの最上位にそのまま
   出るか (`docs/` の直下か、build の後に足すか) と、docs 側の検査 (`check.yml`) に掛からないかを、
   最初に確かめる。

3. **release の `install.sh`** が本体 (§2)。この repository の `build_scripts/install.sh` を、各 release に
   添付したもの。

**版の文字列**: tag は `v` 付き (`v3.0.11.592`)、アセット名は `v` 無し
(`CueMol3-3.0.11.592-macOS-arm64-Installer.dmg`、`cuetty-3.0.11.592-linux-x64.tar.gz`)。
`CUEMOL_VERSION` は `v` の有無のどちらも受け、入口も本体も、URL の tag には `v` を付け、アセット名には
付けない。

**更新の手順**: release の後、docs を手で更新するときに、入口の tag の 1 行も一緒に書き換える。
書き換えるのは、**その release に、配っている全 OS のアセット (dmg、tarball、それぞれの `.sha256`) と
`install.sh` が揃ったのを見てから**。どれかの OS の build が落ちた release では入口を進めない
(直した次の release を待つ)。

**入口が指す版は、最新でなくてよい**。`install.sh` の役目は「動く版を 1 つ入れること」で、最新に
保つのは入れた後の updater の役目にする: mac はアプリの updater が上げる (CLI から updater を動かす
`tritium_cli autoupdate` は
[261103-tritium-cli-autoupdate-plan.md](261103-tritium-cli-autoupdate-plan.md))。CLI だけの環境
(Linux の tarball) には今 updater が無く、`install.sh` の再実行が更新の手段になる。CUI 版の自動更新が
できれば同じ形になる (この計画では扱わない)。だから、入口の書き換えが release より遅れることや、
build の落ちた release を飛ばすことは、問題として扱わない。

**この形で消える問題**:

- release を作る job は 2 つの workflow (`build2.yml` の `release_build`、`build_linux.yml` の
  deb / AppImage の添付と `cuetty_portable_release`) にあり、どちらが先に終わるかは決まっていない。
  `releases/latest` を指すと、先に終わった job が release を作った時点で新しい版に切り替わり、残りの
  アセットや `install.sh` が 404 になる時間ができる。入口が tag を明示し、揃ってから人が書き換える
  ので、利用者は揃っていない release を見ない。
- 入口の更新を忘れても、前の版が入り続けるだけで壊れない。
- 本体はいつも入れる版と同じ release のものなので、スクリプトとアセットの版が必ず揃う
  (`CUEMOL_VERSION` で前の版を指定したときも、その版の本体が動く。`install.sh` を添付し始めた版より
  前は指定できない)。
- 版を調べるための通信 (`releases/latest` の転送先を読む、REST API) が要らない。計算ノードは同じ NAT の
  後ろに並び、API の未認証の回数制限に当たりやすい。

## 2. スクリプト

**共通**:

- 版は `CUEMOL_VERSION` で受け取る (入口が必ず渡す)。本体を直接実行して `CUEMOL_VERSION` が無い
  ときは、指定の仕方を出して止まる。`releases/latest` も REST API も見ない。
- 落としたアセットは、展開や mount の**前に**、同じ release の `<asset>.sha256` と照合する (§3)。
  `.sha256` はアセットごとに付ける (macOS と Linux のアセットは別の workflow が添付するので、1 つの
  `SHA256SUMS` にまとめられない)。`sha256sum` / `shasum -a 256` のどちらも無ければ、照合を飛ばさずに
  止まる。
- `CUEMOL_INSTALL_FROM=<file>` (§5。手元の dmg / tarball を入れる、テスト用の入口) のときは、落とさず
  照合もしない (手元の file に `.sha256` は無い)。版は `CUEMOL_VERSION` があればそれ、無ければ file 名
  から取る。
- `bash` の stdin がスクリプト自体なので、対話の入力を読まない (確認を求めない)。全体を関数に入れて
  末尾で呼ぶ (途中で接続が切れても、途中までの行が実行されない)。
- `tritium_cli` のリンクは `${CUEMOL_BIN_DIR:-$HOME/.local/bin}` に張る (無ければ作る)。PATH に無ければ足し方を
  表示するだけで、rc ファイルは書き換えない。
- アセットが 404 のときは「この版には <OS> 版が無い。`CUEMOL_VERSION` で別の版を指定する」と出して
  止まる。入口が指す版では起きない (§1 の更新の手順)。起きるのは、`CUEMOL_VERSION` で、その OS の
  build が落ちた版や配布が始まる前の版を指定したとき。

**macOS** (GUI 版をそのまま入れる):

1. arm64 でなければ止める (Rosetta の下の shell でも `sysctl -n hw.optional.arm64` で本体を見る)。
2. `CueMol3-<version>-macOS-arm64-Installer.dmg` を落として照合し、`hdiutil attach -nobrowse -readonly
   -noautoopen` で mount する。置き先は `CUEMOL_APP_DIR` があればそこ、なければ `/Applications` が
   書ければそこ (admin の利用者は sudo なしで書ける)、書けなければ `~/Applications`。どちらも
   `appLocator.ts` が探す場所。
3. 置き方 (新規も更新も同じ): 置き先と同じディレクトリの一時名 (`CueMol3.app.new.$$`) に `ditto` で
   写し、古い `CueMol3.app` を消してから `mv` で入れ替え、detach する。途中で失敗したら一時名を消す。
   既存の `CueMol3.app` の上に直接 `ditto` しない (上書きの merge になり、新しい版で消えた file が
   残って、署名の seal と合わなくなる恐れがある)。
   - 動いている CueMol3 があれば、置き換えずに「終了してからやり直す」と出して止める (`tritium_cli` も
     アプリの実行ファイルで動くので、CLI の session も含めて見る)。
   - 以後の更新はアプリの updater に任せる。
4. `CueMol3.app/Contents/Resources/cli/tritium_cli` へのリンクを張る (wrapper は symlink を辿って
   アプリを探す)。
5. Gatekeeper: アプリは ad-hoc 署名だけで公証していない。curl で落としたファイルには quarantine 属性が
   付かないので、確認なしで起動できる見込み (実機で確かめる)。ブラウザで dmg を落とした場合と挙動が
   違うことを README に書く (公証は別の課題で、この計画では扱わない)。スクリプトから quarantine
   属性を外す操作はしない。

**Linux**:

1. 環境を調べ、合わなければ理由を出して止める: Linux x86_64、glibc 2.28 以上、x86-64-v3
   (`/proc/cpuinfo` の avx2 / bmi2 / fma / movbe)。
2. `<name>-<version>-linux-x64.tar.gz` を落として照合し、
   `${CUEMOL_INSTALL_DIR:-$HOME/.local/share/cuemol}/<version>/` に展開する。展開は一時ディレクトリで
   済ませ、最上位が期待した名前のディレクトリ 1 つであることを見てから rename する (途中で止まった版を
   完成品と見なさない)。
3. `cuetty` (headless の tarball ができたら `tritium_cli` も) のリンクを張る。
4. 再実行は更新になる (リンクを新しい版へ張り替える)。古い版は消さず、消し方を表示する。
   uninstall は「2 つのディレクトリを消す」と README に書くだけにする。

## 3. セキュリティ

他の OSS の `curl | bash` インストーラ (rustup、Homebrew、Deno など) と同じ水準にする: **HTTPS と
配布元への信頼に頼り、チェックサムは同じ配布元のものと照合する**。

- 案内するコマンドは rustup と同じ `curl --proto '=https' --tlsv1.2 -fsSL ...` にする (転送で http に
  落とされない)。入口と本体が中で使う curl も同じ指定にする。
- `<asset>.sha256` との照合が検出するのは、通信や保存の途中の**破損**。改ざんは検出しない (release の
  アセットを差し替えられる人は `.sha256` も差し替えられる)。配布元 (`cuemol.org` のサーバ、
  `cuemol3_docs`、`cuemol3` の release) のどれかを書き換えられる人は、利用者の機械でコードを
  動かせる。これは `curl | bash` という入れ方の前提で、README にそのまま書く。
- 期待するハッシュを入口 (別の repository) に固定する案は採らない。release のたびの手作業が増え、
  入口と本体の間の契約も増える割に、守れるのは「release の側だけが書き換えられた場合」に限られる。
- 中を見てから入れたい人向けに、README に `cuemol.org` を通らない入り方を載せる: release の
  `install.sh` を直接落として読み、`CUEMOL_VERSION=<tag> bash install.sh` で実行する。
- 配布元を守るのは運用: `cuemol3_docs` と `cuemol3` の既定の branch の保護、Xserver のアカウントの
  2 要素認証、ドメインの更新を切らさないこと。

**スクリプトの作り** (どのインストーラでも守る基本。計算ノードは多人数が同じ機械を使う):

- `set -euo pipefail`。一時ディレクトリは `mktemp -d` で作り、`trap` で消す (`/tmp` の決まった名前を
  使うと、他の利用者に symlink を仕込まれる)。
- `CUEMOL_VERSION` は URL に入るので、版の形 (数字と点、先頭の `v` は任意) だけを通す。環境変数を
  `eval` しない。`CUEMOL_INSTALL_FROM` (§5) は手元の path だけを受け、URL は受けない。
- tar は `--no-same-owner` で展開する。
- リンクを張る先に同名の file があり、それが自分の張った symlink でなければ、上書きせずに止まる。
- `sudo` を使わない。root での実行は拒否しない (container の中で入れる使い方では root が普通で、
  CI の確認も container の root で走る。他のインストーラも拒否しない)。

## 4. 保守

- 本体は `build_scripts/install.sh` の 1 ファイル。版の数字を持たず、リリースのたびの編集は要らない。
  直すのは、アセット名・中の配置・動作環境の下限 (glibc、CPU、macOS の arch) を変えたときと、
  配る実行ファイルが増えたとき (headless の tarball) だけ。
- 契約は 4 つ: dmg の名前 `CueMol3-<version>-macOS-arm64-Installer.dmg` (`mac.artifactName`) と
  その中の `CueMol3.app/Contents/Resources/cli/tritium_cli`、Linux の
  `<name>-<version>-linux-x64.tar.gz` とその最上位の `<name>-<version>-linux-x64/bin/`。これを変える PR は
  `install.sh` も同時に直す (`src/main/artifactNaming.test.ts` が dmg の名前を pin しているので、そこに
  `install.sh` を見る 1 件を足すと、名前だけ変えて忘れることを防げる)。
- 契約を変えても、前の版は入れられる (前の版の本体が前の名前を知っている)。入口が本体に頼むのは
  「`CUEMOL_VERSION` を読むこと」だけで、これは変えない。

## 5. リリースと CI

- **`install.sh` の添付**: `build2.yml` の `release_build` で添付する。入口が指すのは揃った後の release
  なので、どの job が添付しても順序の問題は無い。
  - `artifacts/` には入れない。`release_build` の「Check artifacts are present」は `artifacts/` の
    file 数が 0 なら公開を止める (アセットなしの release を防ぐ既存の安全装置)。`install.sh` を
    入れると常に 1 以上になり、効かなくなる。Release の step の `files:` に、checkout した
    `install.sh` の path (`_release_notes/build_scripts/install.sh`。checkout が `path: _release_notes`) を
    1 行足す。
  - `release_build` の checkout は `docs/release_notes` だけの sparse checkout (cone mode で
    ディレクトリ単位)。`build_scripts` ディレクトリを対象に足す。
- **`.sha256` の添付**: `install.sh` が使う 2 つにだけ付ける。dmg の分は `release_build` で作り
  (mac の build job は今 `*.dmg` だけを upload している)、tarball の分は `cuetty_portable_release` で
  作る。deb / AppImage など、`install.sh` が使わないアセットには付けない。
- **軽い確認 (全 branch)**: `shellcheck` だけ。
- **実物での確認 (develop の full build)**: tarball と dmg は develop / tag / `workflow_dispatch` でしか
  作られない (`build_linux.yml` の `cuetty_portable`、`build2.yml` の `BUILD_MODE == 'full'`)。
  PR の間に見たいときは `workflow_dispatch` で流す。`CUEMOL_INSTALL_FROM=<file>` は、ネットワークを
  使わず手元の file を入れる、テスト用の入口 (§2)。
  - Linux: `cuetty_portable_check` (素の rockylinux:8 と ubuntu:22.04) で、作った tarball を
    `CUEMOL_INSTALL_FROM` で入れ、リンク経由で今の確認 script を流す。
  - macOS: mac の build job で、作った dmg を `CUEMOL_INSTALL_FROM=<dmg>` と一時的な `CUEMOL_APP_DIR` で
    入れ、リンク経由で `tritium_cli --version` を流す (mount、置き場所、リンクの確認)。
- **release の後の手順** (release skill の公開後の確認と `docs/release_notes/README.md` に足す):
  1. 両方の workflow が終わり、release に dmg、tarball、それぞれの `.sha256`、`install.sh` が載って
     いるのを見る。
  2. `CUEMOL_VERSION=<tag>` で release の `install.sh` を直接流す (入口を書き換える前の確認)。
  3. `cuemol3_docs` の入口の tag を書き換える (docs の更新と一緒に)。
  4. `curl --proto '=https' --tlsv1.2 -fsSL https://cuemol.org/install.sh | bash` を 1 回流す
     (転送と入口を実物で見る唯一の機会)。

## 6. 決めること

- 入口の tag の書き換えを手作業のままにするか、release skill から `cuemol3_docs` へ PR を出す所まで
  自動にするか。まず手作業で始める。
