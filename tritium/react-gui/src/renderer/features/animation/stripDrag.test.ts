/**
 * @file features/animation/stripDrag.test.ts
 * @description The bounds and the grid of a strip drag. (That a drag writes
 * once on release and holds the dropped span is `animationPanel.test.tsx`.)
 */

import { describe, expect, it } from "vitest";
import { stripDragCommit, stripDragDelta, stripDragPreview } from "./stripDrag";
import type { StripDragOrigin } from "./stripDrag";

const A: StripDragOrigin = { startMs: 0, endMs: 1000, absStartMs: 0, absEndMs: 1000, timeRefName: "" };
/** Released after `dxPx`: the relative span written. */
function dropped(el: StripDragOrigin, mode: "move" | "resize-left" | "resize-right", pxPerMs: number, dxPx: number, free = false) {
  const d = stripDragDelta(el, mode, pxPerMs, dxPx, free);
  const { startMs, endMs } = stripDragCommit(el, mode, d);
  return [startMs, endMs];
}

describe("strip drag", () => {
  it("snaps to a tenth of the ruler tick; Alt drags freely in whole milliseconds", () => {
    // At 0.14 px/ms, 100 px is 714.28... ms and the ruler tick is 1000 ms: a 100 ms grid.
    expect(dropped(A, "move", 0.14, 100)).toEqual([700, 1700]);
    expect(dropped(A, "move", 0.14, 100, true)).toEqual([714, 1714]);
    // A right resize snaps the length, and only the end moves.
    const B = { ...A, absStartMs: 30, absEndMs: 1030 };
    const d = stripDragDelta(B, "resize-right", 0.14, 100, false);
    expect(stripDragPreview(B, "resize-right", d)).toEqual({ absStartMs: 30, absEndMs: 1730 });
  });

  it("keeps the start on the axis and the end at or after the start", () => {
    expect(dropped(A, "resize-left", 0.1, -100)).toEqual([0, 1000]);
    expect(dropped(A, "resize-left", 0.1, 200)).toEqual([1000, 1000]);
    expect(dropped(A, "resize-right", 0.1, -300)).toEqual([0, 0]);
    expect(dropped({ ...A, absStartMs: 500, absEndMs: 1500, startMs: 500, endMs: 1500 }, "move", 0.1, -300)).toEqual([0, 1000]);
  });

  it("does not take a chained element before its reference's end", () => {
    // Chained after an element that ends at 1000, with relative start 200.
    // A relative time is measured from the reference's END, so it stops at 0
    // even though the absolute start could still go left.
    const chained = { startMs: 200, endMs: 1200, absStartMs: 1200, absEndMs: 2200, timeRefName: "A" };
    expect(dropped(chained, "move", 0.1, -300)).toEqual([0, 1000]);
    expect(dropped(chained, "resize-left", 0.1, -300)).toEqual([0, 1200]);
  });
})
