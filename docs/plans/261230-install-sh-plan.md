# 1 行でのインストールの残り (`curl ... https://cuemol.org/install.sh | bash`)

Status: **一部実装済み**。インストールスクリプトの本体 (`build_scripts/install.sh`)、release への添付と
`.sha256`、CI の確認は [install-sh.md](../architecture/install-sh.md) に仕様がある。ここには、
`curl --proto '=https' --tlsv1.2 -fsSL https://cuemol.org/install.sh | bash` の 1 行で入るようにするための
残りだけを書く。どれもこの repository の外の作業を含む。

## 1. 配り方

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
   `cuemol3_docs` だけに置く (この repository に写しを持たない)。することは:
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

**入口の tag を書き換える時**: release の後、docs を手で更新するときに一緒に書き換える。書き換えるのは、
その release に、配っている全 OS のアセット (dmg、tarball、それぞれの `.sha256`) と `install.sh` が
揃ったのを見てから。どれかの OS の build が落ちた release では入口を進めない (直した次の release を待つ)。

**入口が指す版は、最新でなくてよい**。`install.sh` の役目は「動く版を 1 つ入れること」で、最新に
保つのは入れた後の updater の役目にする: mac はアプリの updater が上げる (CLI から updater を動かす
`tritium_cli autoupdate` は
[261103-tritium-cli-autoupdate-plan.md](261103-tritium-cli-autoupdate-plan.md))。CLI だけの環境
(Linux の tarball) には今 updater が無く、`install.sh` の再実行が更新の手段になる。だから、入口の
書き換えが release より遅れることや、build の落ちた release を飛ばすことは、問題として扱わない。

**この形にする理由**: release を作る job は 2 つの workflow (`build2.yml` の `release_build`、
`build_linux.yml`) にあり、どちらが先に終わるかは決まっていない。`releases/latest` を指すと、先に
終わった job が release を作った時点で新しい版に切り替わり、残りのアセットや `install.sh` が 404 になる
時間ができる。入口が tag を明示し、揃ってから人が書き換えれば、利用者は揃っていない release を見ない。
入口の更新を忘れても、前の版が入り続けるだけで壊れない。

## 2. 利用者向けの案内

- README (と docs のサイト) に 1 行のコマンドを載せる。`CUEMOL_VERSION` などの環境変数、uninstall の
  仕方 (mac はアプリとリンク、Linux は 2 つのディレクトリを消す) も書く。
- macOS では Gatekeeper の確認が入らないこと (ブラウザで dmg を落とした場合と違う) を書く。
- `curl | bash` の前提 (配布元のどこかを書き換えられる人は、利用者の機械でコードを動かせる。
  チェックサムは破損しか検出しない) をそのまま書き、中を見てから入れたい人向けに、`cuemol.org` を
  通らない入り方 (release の `install.sh` を直接落として読み、`CUEMOL_VERSION=<tag> bash install.sh`) を
  載せる。

## 3. release の手順

入口ができたら、release skill の公開後の確認と `docs/release_notes/README.md` に足す:

1. 両方の workflow が終わり、release に dmg、tarball、それぞれの `.sha256`、`install.sh` が載って
   いるのを見る。
2. `CUEMOL_VERSION=<tag>` で release の `install.sh` を直接流す (入口を書き換える前の確認)。
3. `cuemol3_docs` の入口の tag を書き換える (docs の更新と一緒に)。
4. `curl --proto '=https' --tlsv1.2 -fsSL https://cuemol.org/install.sh | bash` を 1 回流す
   (転送と入口を実物で見る唯一の機会)。

配布元を守る運用: `cuemol3_docs` と `cuemol3` の既定の branch の保護、Xserver のアカウントの
2 要素認証、ドメインの更新を切らさないこと。

## 4. 未確認の点

- **release への添付と `.sha256`** は tag でしか走らない。`install.sh` を添付した最初の release で、
  アセットが揃うこと、`CUEMOL_VERSION=<tag> bash install.sh` が落として照合して入れることを確かめる。
- **Linux の本体**は手元では動かしていない (mac は実物の dmg で確かめた)。develop の full build の
  `cuetty_portable_check` が最初の実行になる。

## 5. 後で足すもの

- headless の tarball ([261211-headless-cli-plan.md](261211-headless-cli-plan.md) §1) ができたら、
  Linux で `tritium_cli` も入れる。

## 6. 決めること

- 入口の tag の書き換えを手作業のままにするか、release skill から `cuemol3_docs` へ PR を出す所まで
  自動にするか。まず手作業で始める。
