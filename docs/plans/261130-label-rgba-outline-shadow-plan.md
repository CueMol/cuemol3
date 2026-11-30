# ラベル文字の RGBA 化と、縁取り・ドロップシャドウ

## 目的

- ラベル (名前ラベル、計測の数字) の文字画像を 1 チャンネル (alpha) から RGBA にする。
- それを使って、縁取り (outline) とドロップシャドウを付けられるようにする。
- RGBA にすれば、絵文字のように色を持つ文字もそのまま描ける。
- PyM コンソールの `label_outline_color` を写せるようにする (今は skip)。

1 チャンネルにしているのはメモリを惜しんだためだが、ラベルの画像は小さいので RGBA にしても負担は問題にならない。

## 今の経路 (調べた結果)

1. C++ `Canvas2DTextRender2::renderText` が `renderText` event を出し、`TextImgBuf` (text、font、width、height) を渡す。
2. tritium は worker の `textRender.ts` `renderText` で `OffscreenCanvas` に白で `fillText` し、`getImageData` の alpha だけを
   `TextImgBuf::setDataFromRGBA` で 8 bit の `PixelBuffer` (`setDepth(8)`) に入れる。UXP も `cuemol2.js` で同じことを
   `setAt` で行う。
3. `LabelCacheImpl` が文字列ごとに `PixelBuffer` を作って持つ (`NameLabelRenderer`、`AtomIntrRenderer` が使う)。
4. 描画は次の 3 か所。
   - GL: `DisplayContext::drawPixels` -> `PixGpuPrim`。`OcPixDraw.cpp` が `GL_RED` のテクスチャを作り、
     `pixdraw_frag.glsl` が `texture().r` を alpha、ラベルの色 (`u_colorBias`) を色として描く (alpha 0.1 以下は discard)。
   - POV-Ray の書き出し: `PovDisplayContext::drawPixels` が 8 bit をラベルの色で RGBA (`setDepth(32)`) に直して書く。
   - lwview: `QdfLWObjWriter` / `Reader` が `PixelBuffer` を深さ (`d`) 付きで保存・読み込みする。

ラベルの色は C++ が描画のときに付けているので、色を変えても文字を描き直さない。

## 方針

`PixelBuffer` の深さ 8 (alpha) と 32 (RGBA) の両方を描画側で受ける。8 は残す。

- UXP は今の 8 bit の経路のまま動く。
- 保存済みの lwview ファイルも読める。

tritium の worker だけが RGBA を作る。

### 1. 文字の描画 (worker、`textRender.ts`)

- `TextImgBuf` に描き方の property を足す (qif):
  - `color`: 文字の色
  - `outline_color`、`outline_width` (px。0 で無し)
  - `shadow_color`、`shadow_offset_x`、`shadow_offset_y`、`shadow_blur` (px)
  - `rgba`: RGBA で返すかどうか。C++ が立て、UXP は見ない
- `rgba` が立っていれば次のように描き、RGBA をそのまま渡す (`setDataRGBA`、`setDepth(32)`)。
  - `shadowColor` / `shadowOffsetX` / `shadowOffsetY` / `shadowBlur` を設定する。
  - 縁取りの `strokeText` を描き (`lineJoin = 'round'`)、その上に `fillText` を描く。
- 画像の大きさを、縁取りの幅、影のずれとぼかしの分だけ広げる。文字の基準点がずれた分は、`PixelBuffer` の anchor
  (`setAnchorX` / `Y`。POV でも使っている) で返す。
- `getImageData` の値は premultiply されていないので、そのまま渡し、GL 側で扱いを決める (下記 3)。

### 2. ラベルの設定 (C++)

- `LabelCacheImpl` に、文字色・縁取り・影の設定を持たせる。今の font の設定と同じく、`TextRenderManager` 経由で
  `TextImgBuf` に渡す。
- 文字の色が画像に入るので、色・縁取り・影を変えたら cache を捨てて描き直す (今の font を変えたときと同じ)。
- `NameLabelRenderer` と `AtomIntrRenderer` に property を足す: `outline_color`、`outline_width`、`shadow` (on/off)、
  `shadow_color`、`shadow_offset`、`shadow_blur`。既定は縁取り・影ともに無し (今の見た目のまま)。
- RGBA のときは、色を画像に焼くので描画時のラベルの色 (`u_colorBias`) は白にする。

### 3. 描画側 (C++)

- **GL** (`OcPixDraw.cpp`、`pixdraw_frag.glsl`):
  - 深さ 32 なら `GL_RGBA8`、8 なら今の `GL_RED` でテクスチャを作る。
  - shader を `rgb = tex.rgb * u_colorBias, a = tex.a` の 1 本にし、8 bit のテクスチャは swizzle で (1, 1, 1, r) と
    読ませる (`GL_TEXTURE_SWIZZLE_RGBA`)。
  - 影のぼかしと縁取りの縁は半透明なので、今の alpha test (0.1 以下は discard) だけでは汚くなる。ラベルが
    blend されているか確かめ、されていなければ、ラベルの pass で blend を有効にする (premultiplied で合成する)。
  - 確認が要る点: ラベルは AO / Fast GI の MRT に normal (0,0,0) を書いている。半透明の画素がこれと矛盾しないか。
- **POV-Ray** (`PovDisplayContext::drawPixels`): 深さ 32 はそのまま使い、8 だけ今のように色を付けて直す。
- **lwview**: 深さはすでに保存しているので、32 の読み書きが通るかを確かめる。

### 4. PyM コンソール / PSE

- `label_outline_color` -> `pym:labels` の `outline_color` と既定の幅 (`repSettings.ts`)。PSE importer も同じ設定を
  読む。
- `label_shadow_mode` は PyMOL の ray tracing の影の設定で、ドロップシャドウではないので写さない。
- ドロップシャドウは CueMol 独自の機能として、GUI のラベル renderer の property に出す。

### 5. 絵文字

- RGBA にすれば、`fillText` が描いた絵文字の色がそのまま残る。font の指定にフォールバック (`"Apple Color Emoji"`、
  `"Noto Color Emoji"` など) を足す必要があるかを確かめる。
- `measureText` の幅と、絵文字の高さ (行の高さを超えることがある) を確かめる。

## テスト (最小)

- C++:
  - RGBA の `PixelBuffer` を `drawPixels` に渡すと、`OcPixDraw` が 4 チャンネルのテクスチャを作る。
  - 8 bit は今までどおり描ける。
  - POV の書き出しで、32 bit のラベルの画素がそのまま出る。
- tritium:
  - `renderText` が `rgba` のとき、縁取りと影の分だけ広げた大きさと anchor を返す。
  - `rgba` でなければ今の 8 bit を返す (UXP と同じ結果)。

## 段階

1. RGBA 化だけ (縁取り・影なし、見た目は今と同じ)。
   - GL / POV / lwview で、今と同じ画像になることを pym-compare とラベルのある scene で確かめる。
   - 絵文字はこの段階で描けるようになる。
2. 縁取りと影 (`LabelCacheImpl`、renderer の property、GUI の property の行)。
3. PyM コンソール / PSE の `label_outline_color`。
