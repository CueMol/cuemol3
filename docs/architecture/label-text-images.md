# ラベルの文字画像 (RGBA、縁取り・影・背景の箱、書式)

名前ラベル (`*namelabel`、`NameLabelRenderer`) と計測の数字 (`atomintr`、`AtomIntrRenderer`) の文字は、
JS の Canvas 2D で描いた画像を、画面に向いた板として描く。このページはその画像の作り方と描き方、
効果 (縁取り・ドロップシャドウ・背景の箱)、名前ラベルの書式をまとめる。

## 経路

1. `LabelCacheImpl::draw` (`src/gfx/LabelCacheImpl.cpp`) が、文字列ごとの画像を cache から出すか作る。
   作るときは `TextRenderManager` に `setupFont` と `setupStyle` (`gfx::TextStyle`) を渡して `renderText` を呼ぶ。
2. `Canvas2DTextRender2::renderText` (`src/qsys/Canvas2DTextRender2.cpp`) が `renderText` event を出し、
   `TextImgBuf` に文字・font・高さ・描き方 (色、縁取り、影、背景の箱、余白) を載せる。
3. event を受けた JS が画像を描いて `TextImgBuf` に書き戻す。
   - tritium: worker の `renderer/worker/server/textRender.ts`。**RGBA** を返す (`setDataRGBA`)。
   - UXP: `uxp_gui/cuemol2/base/content/cuemol2.js`。今までどおり **alpha だけの 8 bit** を返す。
     描き方の property は読まない。
4. `Canvas2DTextRender2::copyImage` が上下反転して `PixelBuffer` に写す。返ってきた深さ (32 / 8) で扱いを分け、
   RGBA なら余白の内側を「文字の箱」として `PixelBuffer` に記録する。8 bit なら画像全体が文字の箱。
5. `DisplayContext::drawPixels` -> `PixGpuPrim` で描く。

## 色は画像に焼く

- 文字・縁取り・影・背景の色は、C++ が描画時に色管理を通した値 (`getDevCode`) にしてから worker に渡し、
  worker が画像に描き込む。
- 描画側は画像の深さで色の扱いを決める (`PixGpuPrim::draw`):
  - 深さ 32: 色を掛けない (`u_colorBias = (1,1,1)`)。白を色管理に通すと CMYK の soft proofing で紙白になり、
    色管理が二重に掛かるため、`getDevRGBColor` も通さない。
  - 深さ 8 (UXP): 今までどおり渡された色 (renderer が `pdc->color()` で設定) を掛ける。
- 混在した文字列 (例 `Lys42 🔥`) は、Canvas の `fillText` が普通の文字を `fillStyle` で、絵文字をカラーフォントの
  色で描き分ける。後から色を掛けないので、絵文字の色はそのまま出る。絵文字の色は色管理の対象外。
  UXP (8 bit) では絵文字はラベル色の単色のシルエットになる。

## cache

- `LabelCacheImpl` は、色を含む `TextStyle` を cache の鍵にする。色や効果を変えると、次の描画で画像を作り直す
  (ラベルの登録は消さない)。renderer の setter で invalidate する必要はない。
- 鍵の `TextStyle` は `pixSclFac` を掛ける前の値で持ち、比較と更新は cache を使う経路でだけ行う。別の倍率で
  その場で描く経路 (画像の書き出しなど) が、通常の画面の cache を捨てないようにするため。
- 余白・縁取り・影・背景の px は、font の大きさと同じく `pixSclFac` を掛けて渡す (HiDPI、書き出し)。

## 余白と anchor

- 余白は C++ の `gfx::calcTextPad` (`src/gfx/TextRenderManager.cpp`) が辺ごとに計算し、`TextImgBuf` の
  `pad_left` / `pad_right` / `pad_top` / `pad_bottom` で worker に渡す。worker はラベルの揃え (anchor) を知らない
  ので、計算を C++ に置いている。
  - 縁取りの幅。
  - 影: 縁取りの外に、ぼかしの広がり `1.5 * shadow_blur` (Canvas 2D は sigma = blur / 2 で 3 sigma まで広がる) と、
    その辺の側へのずれ。`shadow_offset_y` は Canvas 2D と同じく正が下向き。
  - 背景の箱の `bg_padding`。
- worker の画像は `ceil(measureText().width) + pad_left + pad_right` x `height + pad_top + pad_bottom`。
  `tr.width` / `tr.height` を書き戻す。幅か高さが 0 (空の文字列) なら空の画像を返す。
- `PixelBuffer` は文字の箱 (`setTextBox`、反転後の左下原点で左下は (`pad_left`, `pad_bottom`)) を持ち、
  `LabelCacheImpl` は anchor を文字の箱に対する割合として `setAnchorInTextBox` で付ける。縁取りや影を足しても
  揃えの位置 (halign / valign) は変わらない。

## worker の描き方 (`textRender.ts`)

- 背景の箱を `roundRect` で先に描く。影は付けない。
- 縁取りは `strokeText` (`lineWidth = 2 * outline_width`、`lineJoin = 'round'`)、その上に `fillText`。
- 影があるときは、縁取りと文字を影無しで別の canvas に描き、本番の canvas に `shadow*` を設定して `drawImage` で
  1 回写す。stroke だけに影を付けると太い字画の影が中抜きになり、stroke と fill の両方に付けると影が二重になる。
- 光彩 (glow) は影のずれを 0 にしたもの。別の property は持たない。
- `getImageData` の値は premultiply されていない。blend も非 premultiplied なのでそのまま渡す。

## GPU への転送と描画

- テクスチャは常に RGBA。8 bit の画像は `DisplayContext::drawPixels` がテクスチャを作る直前に (255,255,255,a) に
  広げる (`expandAlphaToRGBA`)。元の `PixelBuffer` は 8 bit のまま。WebGL2 には texture swizzle が無いので、
  backend (tritium の `TextureStore.createTexture`、UXP の `OcTexRep::create`) は RGBA だけを扱う。
- shader (`pixdraw_frag.glsl`、tritium と UXP で共通): `c = texture() * vec4(u_colorBias, 1)`。
  - alpha 1/255 以下だけを捨てる (ぼかした影の裾を残す)。
  - normal は alpha 0.5 以上の画素 (文字、縁取り、背景の箱) だけが sentinel (0,0,0,1) を書く。淡い画素 (影、
    字の縁) は alpha 0 で書く。tritium (WebGL2、attachment ごとの blend の切り替えが無い) では下の分子の
    normal が残り、AO と矛盾しない。UXP (normal の blend を切っている) では (0,0,0,0) で上書きされ、その画素の
    AO は消える (以前の字の縁と同じ)。
- ラベルは depth を書かない。`NameLabelRenderer::preRender` と `AtomIntrRenderer::displayLabels` が
  `enableDepthTest(false)` で挟む。tritium の `ElecDisplayContext::enableDepthTest` は peer の `setDepthMask`
  (`gl.depthMask`) に繋がる。影や背景の箱が後から描くラベルを隠したり、AO の pass に偽の面を作ったりしない。
- `LabelCacheImpl::draw` は描く間 `setBlendModeVeil(true)` にする (色は `SRC_ALPHA, ONE_MINUS_SRC_ALPHA`、
  alpha は `ONE, ONE_MINUS_SRC_ALPHA`)。通常の blend では不透明の背景に半透明の影を描くと alpha が
  `a^2 + 1 - a` に下がり、premultiplied の canvas で背面が透ける (透明背景の PNG 書き出しでは `a^2`)。
- POV-Ray: `PovDisplayContext::drawPixels` は深さ 32 を色を掛けずにそのまま写し、8 bit は色を付けて RGBA にする。
  ただし tritium の POV 書き出しは `usePixImgs = false` なので、ラベルは出ない。

## 効果の property

`NameLabelRenderer` と `AtomIntrRenderer` に同じ property がある (`gfx::LabelEffects` にまとめて
`LabelCacheImpl::setEffects` に渡す)。既定はすべて無しで、ON にしたときにすぐ見えるよう他の値を決めてある。

| property | 既定 | 意味 |
|---|---|---|
| `outline_width` | 0 | 字形の外側に見える縁取りの幅 (px)。0 で無し |
| `outline_color` | 黒 | |
| `shadow` | false | ドロップシャドウ |
| `shadow_color` / `shadow_alpha` | 黒 / 0.5 | 影の色と不透明度 |
| `shadow_offset_x` / `shadow_offset_y` | 2 / 2 | ずれ (px)。y は正が下 |
| `shadow_blur` | 2 | ぼかし (px) |
| `bg` | false | 背景の箱 |
| `bg_color` / `bg_alpha` | 黒 / 0.7 | 箱の色と不透明度 |
| `bg_padding` / `bg_radius` | 2 / 3 | 文字の箱の周りの余白と角の丸み (px) |

- 不透明度を色と別の property にしているのは、Inspector の色の行が alpha を扱わず `#RRGGBB` で書き戻すため。
- 既定値は qif の default に加えてコンストラクタでも設定する (C++ から直接作った renderer は `resetAllProps` を
  通らない)。
- GUI: `renderer/features/inspector/schema/labels.ts` の `labelEffectSections` が Outline / Shadow / Background の
  3 セクションを作り、`namelabel.ts` と `atomintr.ts` が使う。`atomintr` では `showlabel` が off のとき無効。

## 名前ラベルの書式

- `*namelabel` の `format` (`LabelFormat`、`src/modules/molstr/LabelFormat.hpp`) は、自分の書式や文字列を
  持たないラベルに使われる。既定は組み込みの文字列と同じ `{chain} {resn}{resi} {name}{altsfx}`。
  - `{altsfx}` は代替配座の原子でだけ `:` と ID を出す (`{alt}` は ID だけ)。区切りの `:` を書式の地の文字に
    すると、代替配座の無い原子にも残るため、区切りごと出す欄にしている。
  - 書式が空 (古い scene など) のときも、組み込みの文字列で描く。既定値は `.qsc` に保存されないので、
    既存の scene の見た目は変わらない。
- GUI (Inspector の Format 行) と console の `set_prop` / `set_node_prop` で `format` を書くと、同じ undo の中で
  `NameLabelRenderer::resetLabelFormats` も呼び、各ラベルが持つ書式 (console の `label` が付ける) と文字列
  (PSE のラベル) を消す (`worker/server/services/props/write.ts`)。書式の行を変えたのに何も変わらない、
  ということが起きないようにするため。C++ の `setFormat` 自体はラベルの書式を消さない (scene の読み込みや
  style の適用でも呼ばれるため)。

## 使われていない経路

- `GUIDisplayContext::drawString` は `TextRenderManager` で文字を描いて `drawPixels` するが、実際には呼ばれない
  (`UnitCellRenderer` は display list や file 系の context に描くので基底の何もしない `drawString` に行き、
  surface の呼び出しは `SURF_BUILDER_TEST` の中)。使うなら、RGBA の画像には色を掛けないので、
  pdc の色を `setupStyle` に渡す必要がある。
- UXP の `ThebesTextRender.cpp` / `NullTextRender.cpp` は `moz.build` に入っていない。
- lwview (`QdfLWObjWriter` / `Reader`) はビルドされない。
