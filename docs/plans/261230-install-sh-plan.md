# 1 行でのインストールの残り (`curl ... https://cuemol.org/install.sh | bash`)

Status: **一部実装済み**。インストールスクリプトの本体、release への添付と `.sha256`、CI の確認、
`cuemol.org` の転送、release の手順は [install-sh.md](../architecture/install-sh.md) に仕様がある。
ここには、1 行のコマンドが実際に使えるようになるまでの残りだけを書く。

## 1. 入口の公開

入口のスクリプトは `cuemol3_docs` の branch `feat/install-sh-entry` (`docs/install.sh`) に書いてあり、
まだ main に入っていない。main への push は即デプロイなので、**`install.sh` を添付した最初の release が
出てから** merge する:

- その release に dmg、2 つの Linux tarball、それぞれの `.sha256`、`install.sh` が載っているのを見る。
- スクリプトの `CUEMOL_TAG` と `FIRST_TAG` (どちらも今は `v3.0.12.593`) を、実際の tag に合わせる。
- merge して、`curl --proto '=https' --tlsv1.2 -fsSL https://cuemol.org/install.sh | bash` を 1 回流す。

それまで `https://cuemol.org/install.sh` は、転送先が 404 で `curl -f` が止まる。

## 2. 利用者向けの案内

docs のサイト (インストールのページ) と README に載せる。入口の公開と同じ release で行う:

- 1 行のコマンド。`CUEMOL_VERSION`、`CUEMOL_COMPONENTS` などの環境変数。uninstall の仕方 (mac は
  アプリとリンク、Linux は 2 つのディレクトリを消す)。
- macOS では Gatekeeper の確認が入らないこと (ブラウザで dmg を落とした場合と違う)。
- `curl | bash` の前提 (配布元のどこかを書き換えられる人は、利用者の機械でコードを動かせる。
  チェックサムは破損しか検出しない) をそのまま書き、中を見てから入れたい人向けに、`cuemol.org` を
  通らない入り方 (release の `install.sh` を直接落として読み、`CUEMOL_VERSION=<tag> bash install.sh`) を
  載せる。

## 3. 未確認の点

- **release への添付と `.sha256`** は tag でしか走らない。最初の release で、アセットが揃うこと、
  `CUEMOL_VERSION=<tag> bash install.sh` が落として照合して入れることを確かめる (Linux では、2 つの
  tarball を続けて入れる既定の経路もここで初めて通る)。

## 4. 決めること

- 入口の tag の書き換えを手作業のままにするか、release skill から `cuemol3_docs` へ PR を出す所まで
  自動にするか。まず手作業で始める。
