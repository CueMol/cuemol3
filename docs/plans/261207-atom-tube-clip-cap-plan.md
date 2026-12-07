# tube 系の slab の蓋の書き出し (umbreon、POV-Ray)

Status: **一部が未実装**。tube 系 (`tube`、`ribbon`、`cartoon`、`nucl`) の slab の蓋を、ray trace の画像にも出す。
画面の蓋は実装済み ([slab-tube-cap](../architecture/slab-tube-cap.md))。球・棒の蓋は画面も umbreon も実装済み
([slab-atom-cap](../architecture/slab-atom-cap.md))。

関連:
- [slab-surface-cap](../architecture/slab-surface-cap.md): 表面の蓋と、umbreon の立体の蓋
  (`Scene::clipCapMesh` / `groupClipCap`、偶奇で数える)。
- [261206-slab-surface-cap-plan](261206-slab-surface-cap-plan.md): 表面の蓋の残り (POV-Ray を含む)。
- レビュー: `docs/reviews/261207-atom-tube-clip-cap-plan-review.md`。

---

## 1. 今の状態

- 書き出し (file の context) では `TubeGpuSupport::tubeGpuPrepare` が false を返し、tube 系は immediate の描画
  (Direct) で三角形を DC に渡す。GPU の mesh は無いことがあり、あっても色は画面用。
- umbreon の立体の蓋は偶奇で数える。tube 系の mesh は閉じた部品が重なる (`cartoon` の要素など) ので、偶奇では
  重なりが穴になる。mesh は閉じていて外向きにそろっている (画面で巻き数を使えるのと同じ理由、
  [slab-tube-cap](../architecture/slab-tube-cap.md))。
- `nucl` の塩基の棒は、書き出しでは球・棒として DC に渡る。

## 2. umbreon

- `clipCapMesh` の数え方に巻き数を足す: 交点ごとに `dot(Ng, rd)` の符号で ±1 し、0 でない group を蓋にする。
  `ClipCapStyle` に `winding` (偶奇か巻き数か) を持たせ、表面は偶奇のまま。
- 塗りは今の `Solid` (1 色) だけで足りる (tube 系の蓋は 1 色)。
- テスト: 重なった 2 つの閉じた立方体が、巻き数では 1 つの蓋になること (1 件)。

## 3. cuemol2 の書き出し

- 書き出しでは GPU の mesh を使わない。`UmbreonDisplayContext` の section の三角形 (`RendIntData` に immediate で
  描かれたもの) を、そのまま数える立体にする: renderer は file の `display()` の初めに印を付け
  (`setClipCapSection(code)` のような 1 つの virtual、仮の名前)、DC が section の三角形を `clipCapMesh` に写し、
  `setClipCapColor` と巻き数の印を付ける。
- `nucl` の塩基の棒は `setClipCapPrims(true, code)` (球・棒の蓋、1 色)。
- 条件は画面と同じ (`tubeGpuIsCapOn()`: 端が `none` でない、`segend_fade` が off)。wireframe の書き出しは無い。
- テスト: `test_umbreon_export.cpp` に、印を付けた section の三角形が巻き数の蓋として umbreon に渡ること (1 件)。

## 4. 段階

umbreon の PR を先にマージしてから、cuemol2 の PR で `UMBREON_GIT_REF` を動かす。

1. **tube 系の蓋、umbreon** (§2、§3)。
2. **後で (要るものだけ)**: POV-Ray。

## 5. 決めたこと

2026-12-07:
- tube 系の蓋は `clip_cap_color` の 1 色だけ (近くの頂点・残基の色は、費用に見合わないのでやめた)。
- `nucl` の環の板は側面を足して閉じる (案 A)。
