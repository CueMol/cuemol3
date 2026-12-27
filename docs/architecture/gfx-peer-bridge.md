# addon と WebGL2 の間の bridge (graphics peer)

tritium の 3D 表示は、libcuemol2 の描画 (`gfx::DisplayContext` と `GpuPrim`) を addon
(`tritium/core/cxx_src` の `Elec*` / `Ec*`) が JS の **peer** に取り次ぎ、peer が worker の中で WebGL2 を
呼ぶことで出ている。このページは、その取り次ぎの約束を書く。

描画の backend を WebGPU に載せ替えられる形に直す refactoring
([計画](../plans/261227-webgpu-ready-gfx-refactoring-plan.md)) の 2 段目として整えた。

## 形

- peer は view に結び付けた JS の object で (`cuemol.bindPeer(view, peer)`)、実体は worker の `GfxManager`
  (`tritium/react-gui/src/renderer/worker/server/gfx_manager.ts`)。canvas に 1 つ。
- addon は peer の method を **同期で、1 回の GL 相当の操作につき 1 回**呼ぶ。command buffer は無い。
  C++ と WebGL2 は同じ worker thread で動く。
- 頂点の data は、C++ が V8 の ArrayBuffer に直接書いたものを渡す
  (`tritium/docs/architecture/buffer-alloc-routing.md`)。
- resource (buffer、texture、framebuffer、shader) は C++ が作った文字列の名前で指す。

## 約束は 2 つの一覧で持つ

| 側 | 一覧 | 役割 |
|---|---|---|
| C++ | `tritium/core/cxx_src/PeerApi.hpp` の `ELEC_PEER_API` | addon が呼ぶ method の名前。名前を書くのはここだけで、呼ぶ側は `PeerFn::drawBuffer` のように列挙で指す |
| TS | `worker/server/gfx/GfxPeer.ts` の `GfxPeer` interface | 同じ method の引数と戻り値。`GfxManager implements GfxPeer` |

- 2 つの一覧が同じ集合であることは `gfxManagerContract.test.ts` が見る (両方の file を文字列として読む)。
  名前で呼ぶので、compile では結び付かない。
- method を足すときは、`PeerApi.hpp` に 1 行、`GfxPeer` に 1 行、`GfxManager` に実装。
  どれかが欠けると、テストか `tsc` が落ちる。
- **別の backend (WebGPU) を作るときは、`GfxPeer` をもう 1 つ実装する**のが入口になる。

## 呼び出し

- `ElecView::peerFn(PeerFn)` が method を返す。**名前で探すのは view ごとに最初の 1 回だけ**で、
  あとは持っている関数を使う (`attach()` で peer が替わったら捨てる)。以前は呼び出しのたびに名前で探していた。
  描画の多い scene で、1 frame の CPU の費用が約 2 割下がった (`gfx_shots_tritium --timing` で 0.82 -> 0.65 ms 前後)。
- peer に無い method を引いたら、その旨を報告して「何もしない関数」を代わりに持つ (呼ぶ側に分岐を作らない)。

## 失敗の扱い

- **JS 側が投げた例外は、release build でも application log に出す** (`ElecView::reportPeerError`)。
  以前は debug build だけの出力で、release では痕跡が残らなかった。同じ失敗は毎 frame 繰り返すので、
  最初の 20 回と、以後 1000 回ごとに出す。
- 例外のあとも、呼んだ側は今までどおり続ける (その呼び出しだけが抜けた frame になる)。
  **その frame の残りの呼び出しを止めることはしていない**: 作成や削除を飛ばすと、C++ が「作った」と
  思っている resource が JS 側に無い、という食い違いが残り、次の frame 以降も壊れるため。
- **shader の compile / link の失敗は呼んだ側に返る。** `ElecDisplayContext::createShaderObject` は
  `nullptr` を返し、`GpuPrim` は「shader を読めない」として何も描かない (どの `GpuPrim` も `nullptr` を見ている)。
  以前は失敗した shader が non-null で返り、使うたびに失敗していた。理由は JS 側が `console.error` に出す。

## uniform buffer

- 共有の 2 つ (行列 = binding 0、fog と light = binding 1) と、program ごとの描画の parameter (binding 2)。
- program ごとの buffer は **program に 1 つ**。`GpuPrim` は初期化のたびに `initDrawParamsUBO` を呼ぶが、
  同じ大きさなら既にあるものを使う (以前は呼ばれるたびに新しい buffer を作り、古いものを消していなかった)。

## 分かっていて残しているもの

- shader は JS 側で消されない。C++ の `ShaderObjMgr` は scene ごとに shader object を持ち、JS の
  `ShaderStore` は名前だけで全 scene が共有するので、C++ の destructor から単純に消すと、tab を 1 つ閉じた
  ときに残りの tab の shader まで消える。`EcShaderObject` が view を生の pointer で持つ点と合わせて、
  resource の持ち主を canvas 単位にまとめる段 (計画の R2) で直す。
- GL の context を失ったときの処理は無い (計画の R7)。
