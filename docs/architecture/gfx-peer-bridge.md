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

## resource の持ち主は peer

- addon は JS の peer 1 つにつき 1 つの `ElecGfxPeer` (`tritium/core/cxx_src/ElecGfxPeer.hpp`) を持つ。
  同じ peer に結ばれた view はすべて同じ `ElecGfxPeer` を共有する (`ElecGfxPeer::forObject`)。
- **buffer・texture・render target・shader は、view ではなく peer に属する。** 各 resource (`Ec*`) は作られたときの
  peer を持ち続け、消えるときにそこへ返す。以前は「作った view を id で探し、いなければ GL の object を
  消さずに残す」形で、view が先に閉じた resource は漏れていた。
- 理由: peer は 1 つの canvas に全 view・全 scene の絵を描いていて、GPU の object はその canvas (GL の context) の
  ものである。どの view が作ったかは持ち主と関係が無い。
- JS の環境が片付けられたあと (worker の終了時) は peer を呼べない。その時点で残っている scene の resource は
  あとから破棄されるので、resource は `ElecGfxPeer::live()` で「まだ呼べるか」を確かめてから返す。

### shader program の寿命

- C++ の `ShaderObjMgr` は shader object を **scene ごと**に持つ (`name@sceneID`)。JS 側は program を
  **名前だけ**で持ち、全 scene が共有する。
- そこで `ElecGfxPeer` が program を名前ごとに数える。shader object が作られる (既にある program を
  使い回す場合も含む) と 1 つ増え、消えると 1 つ減り、**最後の 1 つが消えたときに JS 側の program を消す**。
  tab を 1 つ閉じても、ほかの tab が使っている program は残る。
- JS 側の `deleteShader` は、program と一緒に program ごとの uniform buffer も消し、名前を忘れる
  (次に同じ名前を頼まれたら compile し直す)。

## 呼び出し

- `ElecGfxPeer::peerFn(PeerFn)` が method を返す。**名前で探すのは peer ごとに最初の 1 回だけ**で、
  あとは持っている関数を使う。以前は呼び出しのたびに名前で探していた。
  描画の多い scene で、1 frame の CPU の費用が約 2 割下がった (`gfx_shots_tritium --timing` で 0.82 -> 0.65 ms 前後)。
- peer に無い method を引いたら、その旨を報告して「何もしない関数」を代わりに持つ (呼ぶ側に分岐を作らない)。

## 失敗の扱い

- **JS 側が投げた例外は、release build でも application log に出す** (`ElecGfxPeer::reportError`)。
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
- **block の更新の約束は「次の描画から使う値を渡す」**。描画は、その時点の 3 つの block の値を使う
  (`ShaderObject::updateMatricesUBO` / `updateFogUBO` / `updateDrawParamsUBO`)。GLSL の block の構造は 3 つとも
  そのままで、「pass の間変わらないもの」と「描画ごとのもの」には分けていない (light と material は renderer ごと、
  射影行列は断面の蓋 `gfx::ClipCapPrim`・view の中心の印 `CenterMarkDrawObj`・UI の重ね描きで、どれも pass の途中で変わる)。
- **同じ値は送らない。** `GpuPrim` は描画のたびに 3 つとも更新を呼ぶが、`ElecGfxPeer::blockChanged` が peer ごとに
  「最後に送った中身」を覚えていて、同じなら bridge を越えない。共有の 2 つは peer に 1 つずつ、program ごとの
  ものは program の名前ごと。program の buffer が作り直されうるとき (`initDrawParamsUBO`) と、program が
  消えたときは忘れる。小さい renderer が約 50 個の scene で、1 frame の CPU の費用が約 0.47 ms から約 0.30 ms に
  下がった (`gfx_shots_tritium --timing`)。
- 送らない描画があるので、program の buffer を binding 2 に結ぶのは更新のときではなく **`enableShader` のとき**
  (`ShaderStore.enableShader`)。更新のときに結ぶ形のままだと、送らなかった描画が直前の program の buffer を読む。
- desktop OpenGL (`OglProgramObject`) は今までどおり毎回上書きする (buffer が program ごとにあり、更新が
  binding も兼ねている)。
- WebGPU backend は、値が変わったときだけ buffer の新しい領域を切って描画に offset を付ける。同じ値を
  送らないので、領域の数は値の変化の数で済む (試作では、送り直しのため約 50 回の描画で 146 個になっていた)。

## 初期化と能力

- **`ViewHost.bindCanvas` は Promise を返す。** WebGL2 はその場で使えるが、WebGPU は device を非同期で受け取る。
  `WorkerService.bindCanvas` は終わるまで待ち、その間に届いた canvas 宛ての呼び出し (`addView`、`activateView`、
  `removeView`、`resized`) を取っておいて、終わってから届いた順に実行する。renderer は `bindCanvas` の返事を
  待たずに次を送るので、取っておかないと host の準備ができる前に view を描こうとする。
- **backend にできることは、最初に 1 回聞く** (`GfxPeer.getCaps()`、`ElecView::attach` が呼んで `ElecViewCap` に入れる)。
  今ある項目は 2 つで、`qsys::ViewCap` から読む。
  - `hasFloatColorTarget()`: float の色の target (jitter の積算、AO の法線、veil の合成)。WebGL2 では
    `EXT_color_buffer_float` の有無。無ければ jitter は積算なし、AO は切る。
  - `hasCompute()`: compute shader。WebGL2 と desktop OpenGL では無い。
- 以前は「target を作ってみて、失敗したら無い」と判断していた。WebGPU では作成の失敗があとから届くので、
  作る前に分かっていないと fallback を選べない。作成の結果の確認 (`nullptr`) は、ほかの理由の失敗に備えて残してある。

## device の喪失 (WebGL の context の喪失)

GPU の process の再起動や driver の reset で、WebGL の context は失われる。以前は何もしておらず、view は
描けないままになっていた。今は復帰して描き直す。同じ仕組みを WebGPU の device の喪失にも使う。

- **peer が「device の世代」を数える** (`ElecGfxPeer::epoch()`)。device を失って新しいものになるたびに 1 進む。
- **addon の resource は、作られたときの世代を覚えている。** 使われるときに peer の世代と比べ、違っていたら
  自分を作り直す。全部の resource を訪ねて回る code は無く、使われないものは作り直されない。

  | resource | 作り直す場所 | 何から作り直すか |
  |---|---|---|
  | 頂点の buffer (`EcBufferRep`) | `draw` | 持ち続けている ArrayBuffer (頂点と index) と、描画のたびに渡される layout |
  | label の texture (`EcTexRep`) | `bind` | 持ち続けている画素 |
  | 表の texture (`EcDataTexture`、SMAA の表) | `bind` | 作ったときの byte 列 (このために持ち続ける) |
  | 座標の texture (`EcFloatDataTexture`) | `bind`、upload | staging の buffer (持ち主は座標が変わったときしか送らないので、ここで送り直す) |
  | render target (`EcRenderTarget`) | pass の開始、texture としての bind、読み戻し | 大きさと flags。中身は失われる |
  | program (`EcShaderObject`) | `enable` | source の file、block の buffer の大きさ、名前で設定した整数の uniform (sampler の slot) |

- 失われた世代の resource は、破棄のときに peer へ削除を頼まない (peer はもう持っていない)。
- **view には `View::deviceRestored()` が届く。** target の中身に頼っていたものを忘れる: pick の pass、hover の mask、
  `presentLast` が再表示する frame、jitter の積算、焼いた ambient probe。そのうえで 1 frame 描き直す。
  peer の uniform の block の覚え書きも消える (`ElecGfxPeer::deviceLost`)。描画の状態は、addon が今の値を送り直す。
- worker 側 (`GfxManager`): `webglcontextlost` で `preventDefault` して描画の loop を止める (止めないと、存在しない
  object を作る呼び出しが続く)。`webglcontextrestored` で 4 つの store の表を空にし (`forgetAll`)、context の
  最初の設定をやり直し (`_initContext`)、全 view に `deviceRestored` を呼んで、描いていた view を再開する。
- 確かめ方: 画像の比較の `device_loss` の case。`WEBGL_lose_context` で context を失わせて復帰させ
  (worker の診断用の service `simulateDeviceLoss`。UI からは呼ばない)、**失う前の絵と復帰後の絵が同じ**ことを見る。
  scene は resource の種類をひととおり使う (mesh、impostor、線と座標の texture、label、半透明、Fast GI の probe、SMAA の表)。
- 計画では「全部の `GpuPrim` を invalidate して作り直す」としていた。`GpuPrim` や renderer を訪ねて回るには、
  すべての持ち主 (renderer の cache、view の重ね描き、pipeline) に入口が要る。GPU の object を持っているのは
  backend の resource なので、そこで作り直す形にした。libcuemol2 の描画の code は変えていない。

## 分かっていて残しているもの

- desktop OpenGL (UXP) には device の喪失の処理は無い (`View::deviceRestored` は呼ばれない)。
- resource の id は C++ の pointer から作った文字列 (`buf_%p`) のまま。
