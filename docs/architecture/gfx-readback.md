# GPU からの読み戻し (頼む、受け取る)

GPU が描いたものを CPU に読み戻すのは 2 か所: GPU pick (cursor の周りの ID) と、画像の書き出し (描いた画像全体)。
どちらも **「頼む」と「受け取る」の 2 段**で、間で待つのは C++ ではなく呼ぶ側 (tritium では TS) である。

## なぜ 2 段か

- WebGPU の読み戻しは非同期だけ。
- C++ が call stack に乗っている間は worker の event loop が回らないので、C++ の関数の中では待てない。
- そこで C++ は「頼んで戻る」「受け取って続きをする」の 2 つの入口を持ち、呼ぶ側がその間で待つ。
  読み戻しがその場で揃う backend (desktop OpenGL、WebGL2) では、2 つを続けて呼べば今までと同じになる。

## 口

| 層 | 頼む | 受け取る |
|---|---|---|
| `gfx::RenderTarget` | `requestReadColor(idx, x, y, w, h)`、`requestReadColorUInt(...)`: ticket を返す (0 = 読めない) | `takeReadColor(ticket, ncomp, buf)`、`takeReadColorUInt(ticket, buf)`: まだ届いていなければ false |
| `qsys::View` (pick) | `hitTestRequest(x, y)` | `hitTestResult(req)` |
| `qsys::View` (off-screen の画像) | `requestReadPixels()` | `takeReadPixels(ticket, buf, ncomp)` |
| `render::ImgSceneExporter` | `beginWrite()`: off-screen の view に描いて、画像全体を頼む | `endWrite()`: 受け取って encode し (PNG、DPI の `pHYs` を含む)、off-screen の view を片付ける |
| peer (`GfxPeer`) | `requestReadPixels` / `requestReadPixelsUInt` | `takeReadPixels` / `takeReadPixelsUInt` (届いていなければ null) |
| `ViewHost` (TS) | | `readbacksSettled()`: 頼んだ読み戻しが受け取れるようになったら解決する Promise。WebGL2 ではすぐ解決する |

- 受け取りは 1 回だけ。受け取られない依頼は古い順に捨てる (pick は 8 個、画像は 1 枚を超えた分)。
- 画素は下の行から、行の詰め物なし (`takeReadColor`)。以前の desktop の読み戻しは行を 4 byte の境界に
  そろえていたが、画像全体を 1 回で読むようにしたので、詰め物の無い形にそろえた。
- `hitTest()` と `write()` は 2 つを続けて呼ぶだけの形で残してある。UXP、矩形と投げ縄の選択、
  `ImgSceneExporter` 以外の exporter はこれを使う。

## tritium での待ち方

- pick: `services/helpers/pickAt.ts` (`hitTestRequest` -> `await ctx.svc.readbacksSettled()` -> `hitTestResult`)。
  待つ間にほかの service が走りうるので、hover は view ごとの最新の依頼でなくなっていたら答えを捨てる
  ([gpu-id-picking.md](gpu-id-picking.md) の 3.2.1)。
- 画像の書き出し: `services/scene/exportImage.ts` の `exportScene` が、`beginWrite` と `endWrite` を持つ
  exporter (png) では間で待つ。`endWrite` は `finally` で必ず呼ぶ (off-screen の view を片付けるため)。
  そのため `exportScene` と、それを使う op (`export_scene`、`export_image`、agent 用の view の画像) は
  Promise を返す。
- 以前の書き出しは、画像を 1 行ずつ読み戻していた (高さの数だけ bridge を越えていた)。今は 1 回。

## 確かめ方

- 画像の比較の `export` の case (tritium、UXP) が、書き出した file を変更の前後で比べる。
- `naviHoverService.test.ts`: 待っている間に後の依頼が来た hover は答えを捨てる。
- UXP の検査の `hits.txt`: desktop の hit test の結果 ([gfx-picture-check.md](gfx-picture-check.md))。
