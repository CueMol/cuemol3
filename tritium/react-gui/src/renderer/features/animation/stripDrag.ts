/**
 * @file features/animation/stripDrag.ts
 * @description The arithmetic of dragging a timeline strip: how far a pointer
 * travel moves or resizes it, the span to draw meanwhile, and the relative
 * span to write on release. No state and no timers (`useStripDrag` has those).
 *
 * The relative delta equals the absolute delta because the chain reference is
 * fixed during the drag; chained-after elements re-resolve only on commit.
 */

import type { AnimElement } from "@renderer/types";
import type { AnimStripEditMode } from "@renderer/features/animation/anim/AnimStrip";
import { snapMs, snapStepMs } from "@renderer/features/animation/anim/timelineGeometry";

/** The times of the element as the drag began. */
export type StripDragOrigin = Pick<AnimElement, "startMs" | "endMs" | "absStartMs" | "absEndMs" | "timeRefName">;

/**
 * The time delta of a drag that has travelled `dxPx`.
 *
 * The dragged edge snaps to a grid a tenth of the ruler tick (finer when
 * zoomed in): the absolute start for a move / left resize, the length for a
 * right resize. `free` (Alt / Option held) drags without the grid.
 *
 * @returns milliseconds to add to the dragged edge (both edges for a move)
 */
export function stripDragDelta(
  el: StripDragOrigin,
  mode: AnimStripEditMode,
  pxPerMs: number,
  dxPx: number,
  free: boolean,
): number {
  const { absStartMs: absStart, absEndMs: absEnd } = el;
  // Lower bound on the delta. The absolute start stays >= 0, and a CHAINED
  // element's relative start does too: a relative time is an offset from the
  // reference's end, so a negative one would place the element before the
  // element it chains after finishes -- not a supported state (it resolves
  // to an absolute time that can fall before zero). The relative bound is
  // the binding one whenever the reference does not itself start at 0.
  const minDelta = -Math.min(absStart, el.timeRefName ? el.startMs : Infinity);
  const spanMs = absEnd - absStart;

  let raw = dxPx / pxPerMs;
  if (!free) {
    const step = snapStepMs(pxPerMs);
    raw =
      mode === "resize-right"
        ? snapMs(spanMs + raw, step) - spanMs
        : snapMs(absStart + raw, step) - absStart;
  }
  if (mode === "move") return Math.max(raw, minDelta);
  if (mode === "resize-left") return Math.max(Math.min(raw, spanMs), minDelta); // start in [0, end]
  return Math.max(raw, -spanMs); // resize-right: end stays >= start
}

/** The absolute span to draw for a drag at `delta`. */
export function stripDragPreview(
  el: StripDragOrigin,
  mode: AnimStripEditMode,
  delta: number,
): { absStartMs: number; absEndMs: number } {
  return {
    absStartMs: mode === "resize-right" ? el.absStartMs : el.absStartMs + delta,
    absEndMs: mode === "resize-left" ? el.absEndMs : el.absEndMs + delta,
  };
}

/**
 * The relative span to write for a drag released at `delta`, in whole
 * milliseconds: the bounds are already applied, so a floored relative start
 * rounds to exactly 0, and the refetch can be matched against what was written.
 */
export function stripDragCommit(
  el: StripDragOrigin,
  mode: AnimStripEditMode,
  delta: number,
): { startMs: number; endMs: number } {
  return {
    startMs: Math.round(mode === "resize-right" ? el.startMs : el.startMs + delta),
    endMs: Math.round(mode === "resize-left" ? el.endMs : el.endMs + delta),
  };
}
