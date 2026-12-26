/**
 * @file features/animation/useStripDrag.ts
 * @description Dragging a timeline strip to move or resize it: the span drawn
 * while the pointer is down, and the one write on release.
 *
 * Nothing is written during the drag; the preview is local arithmetic
 * (`stripDrag.ts`). After release the dropped span is HELD until the refetched
 * timeline carries the edit -- otherwise the strip would jump back to its old
 * place for the length of the worker round trip plus the SEM_ANIM debounce,
 * and only then move to where it was dropped.
 *
 * @remarks `useAnimTimingDrag` (the Inspector's numeric drag) writes its
 * preview to the worker as it goes, so the two do not share a shape.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { AnimElement } from "@renderer/types";
import type { AnimStripEditMode } from "@renderer/features/animation/anim/AnimStrip";
import { stripDragCommit, stripDragDelta, stripDragPreview } from "./stripDrag";

/** Min pixel travel before a strip mousedown counts as a drag (vs a click). */
const DRAG_THRESHOLD_PX = 3;
/**
 * How long a committed strip preview is held after its write when no refetch
 * carries the very span that was written (C++ clamped it differently). The
 * refetch is one debounce plus one round trip, so this is generous.
 */
const HOLD_MAX_MS = 1000;

/** Span a strip is drawn at instead of its fetched one: live while dragging, then held. */
export interface StripDragPreview {
  uid: number;
  absStartMs: number;
  absEndMs: number;
  /** The drag kind, for the live readout badge. */
  mode: AnimStripEditMode;
  /** The edit is in flight; drop this once fresh data carries it. */
  committed?: boolean;
  /** The RELATIVE span that was written; the refetch that shows it ends the hold. */
  committedRel?: { startMs: number; endMs: number };
}

interface UseStripDragArgs {
  /** The scene the timeline is of; a switch drops any preview. */
  sceneId: number | undefined;
  /** The fetched timeline, to tell when it carries a dropped span. */
  elements: readonly AnimElement[];
  pxPerMs: number;
  /** Writes an element's relative span; false when the write was refused. */
  setElementTime: (uid: number, startMs: number, endMs: number) => Promise<boolean>;
}

interface UseStripDragResult {
  /** Non-null while a strip is dragged or its drop is held. */
  dragPreview: StripDragPreview | null;
  /**
   * Begin a move / resize drag on a strip. A bare click (no movement) is left
   * to the strip's onClick to select.
   */
  handleStripEditDown: (el: AnimElement, mode: AnimStripEditMode, e: React.MouseEvent) => void;
}

export function useStripDrag({ sceneId, elements, pxPerMs, setElementTime }: UseStripDragArgs): UseStripDragResult {
  const [dragPreview, setDragPreview] = useState<StripDragPreview | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setDragPreview(null);
  }, [sceneId]);

  useEffect(
    () => () => {
      if (holdTimerRef.current !== null) clearTimeout(holdTimerRef.current);
    },
    [],
  );

  // Release a held (committed) drag preview once a fetched timeline carries
  // the span that was written -- then the two agree and the handover is
  // invisible. A refetch that some unrelated event triggered first still
  // shows the old span, and dropping the hold on it snapped the strip back.
  useEffect(() => {
    setDragPreview((p) => {
      if (!p?.committed) return p;
      const el = elements.find((e) => e.uid === p.uid);
      if (!el || !p.committedRel) return null;
      const carried = el.startMs === p.committedRel.startMs && el.endMs === p.committedRel.endMs;
      return carried ? null : p;
    });
  }, [elements]);

  const handleStripEditDown = useCallback(
    (el: AnimElement, mode: AnimStripEditMode, e: React.MouseEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      // Pin the cursor for the whole gesture: snapping leaves the pointer off
      // the narrow grip, where the lane's own cursor would show through.
      document.documentElement.dataset.animDrag = mode === "move" ? "move" : "resize";
      let moved = false;
      const deltaAt = (ev: MouseEvent): number => stripDragDelta(el, mode, pxPerMs, ev.clientX - startX, ev.altKey);

      const onMove = (ev: MouseEvent) => {
        if (!moved && Math.abs(ev.clientX - startX) > DRAG_THRESHOLD_PX) moved = true;
        if (!moved) return;
        setDragPreview({ uid: el.uid, mode, ...stripDragPreview(el, mode, deltaAt(ev)) });
      };

      const onUp = (ev: MouseEvent) => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        delete document.documentElement.dataset.animDrag;
        if (!moved) {
          setDragPreview(null);
          return; // click selects via onClick
        }
        // Keep drawing the dropped span until a refetch carries this very
        // edit; the effect above ends the hold.
        const committedRel = stripDragCommit(el, mode, deltaAt(ev));
        setDragPreview((p) => (p ? { ...p, committed: true, committedRel } : p));
        void setElementTime(el.uid, committedRel.startMs, committedRel.endMs).then((ok) => {
          // The write failed, so no SEM_ANIM event and no refetch is coming --
          // release the preview or the strip would be stuck at a span the C++
          // side never took.
          if (!ok) {
            setDragPreview(null);
            return;
          }
          // A span C++ took differently (it collapses start > end) never
          // matches; do not hold the strip forever waiting for it.
          if (holdTimerRef.current !== null) clearTimeout(holdTimerRef.current);
          holdTimerRef.current = setTimeout(() => {
            holdTimerRef.current = null;
            setDragPreview((p) => (p?.committed && p.uid === el.uid ? null : p));
          }, HOLD_MAX_MS);
        });
      };

      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    },
    [pxPerMs, setElementTime],
  );

  return { dragPreview, handleStripEditDown };
}
