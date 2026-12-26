# Plan Review: `umbreon/docs/plans/clip-group-plane.md` (updated)

対象: `/Users/user1/proj64/umbreon/docs/plans/clip-group-plane.md`
前回レビュー: [261225-clip-group-plane-review.md](261225-clip-group-plane-review.md)
日付: 2026-12-26

更新された plan と、対応する `umbreon` 側（段階 0〜4）・`cuemol2` 側（段階 5）の実装を照合した。

**結論として、追加の設計変更や修正を要求すべき問題は無い。**

前回レビューで挙がっていた寿命管理（`umbreon/src/umbreon/render/clip_context.hpp` の `ClipContext`）、`GeomKind::Sphere` テーブル相乗りによる全シェーディング／GI（`pt1` / `pt2` / emissive NEE / irradiance cache）／G-buffer 経路の網羅、`clipCut` 非設定による手前物体の輪郭線保護、候補ループ内での slab 蓋除外、veil（`applyHideGroups`）、および `cuemol2` 側の `ClipCapPrim::exportTargets` による単一立体出力まで、すべて整合している。

以下は修正要求ではなく、ステータス整理と §5 の目視確認時の参考としての事実のみ 2 点。

---

## 1. 段階 5 のステータス

冒頭 Status は「cuemol2 側（段階 5）が未着手」のままだが、`cuemol2` 側も PR #886（`src/modules/rendering/UmbreonDisplayContext.cpp:868-934`、[renderer-clip-plane.md](../architecture/renderer-clip-plane.md)）で段階 5 の内容どおり実装済み。

## 2. §5-1「面の蓋の縁の screen の輪郭線」の実際の挙動

§2.5・§5-1 では「蓋と自分の本体の接する線に crease が出得る」としているが、実装で蓋を `GeomKind::Sphere`（`objectId` 下位 2 bit = `1`）にしたことで、**mesh（`0`）や cylinder（`2`/`3`）と自分の蓋（`1`）の接触境界**は `umbreon/src/umbreon/edges/screen/screen_edge_classify.cpp:412-445` の同一 section 異種接触判定（`if (contact && (sameSection || !p.contactBoundary)) return 0;`）で落ち、`Crease` 判定に進まない。そのため表面・リボン・棒の切り口の縁には最初から画面表示と同じく crease 線は出ず、`crease` 有効時に線が出得るのは同一 `objectId` になる **球（`1`）と球の蓋（`1`）の境界のみ**。
