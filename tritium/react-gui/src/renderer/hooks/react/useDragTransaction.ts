/**
 * @file hooks/react/useDragTransaction.ts
 * @description The part of "preview while dragging, record one undo step on
 * release, put it back on Escape" that does not depend on what is dragged:
 *
 *   - `begin` freezes the state the undo step or the abort has to restore. A
 *     refetch during the drag reports the previewed state, so it cannot be
 *     read later.
 *   - `preview` keeps one write in flight. Frames that come meanwhile replace
 *     each other, and only the latest follows. This bounds the worker traffic
 *     to the worker's own pace whatever the mouse rate.
 *   - `end` drops the waiting frame, so none can land after the commit or the
 *     abort the caller sends next.
 *
 * Writing the commit / abort, and what the control shows meanwhile, stay with
 * the caller.
 *
 * @module hooks/useDragTransaction
 */

import { useRef } from 'react'

/** What a drag leaves behind for its commit or abort. */
export interface EndedDrag<O> {
    original: O
    /** A preview was sent, so the object may have left `original`. */
    previewed: boolean
}

export interface DragTransaction<O> {
    begin(original: O): void
    /**
     * Send one frame, or hold it while the last one is in flight. `send` is
     * kept with the frame, so a held one still goes to the target it was for.
     * Ignored when no drag is running.
     */
    preview(send: () => unknown): void
    /** End the drag; null when none was running (a click, a typed value). */
    end(): EndedDrag<O> | null
    readonly active: boolean
}

/** Plain (non-hook) transaction. */
export function createDragTransaction<O>(): DragTransaction<O> {
    let drag: EndedDrag<O> | null = null
    let inFlight = false
    let pending: (() => unknown) | null = null

    const run = (send: () => unknown): void => {
        inFlight = true
        const done = (): void => {
            inFlight = false
            const next = pending
            pending = null
            if (next) run(next)
        }
        // A failed frame must not stop the ones after it.
        void Promise.resolve(send()).then(done, done)
    }

    return {
        begin(original) {
            pending = null
            drag = { original, previewed: false }
        },
        preview(send) {
            if (!drag) return
            drag.previewed = true
            if (inFlight) pending = send
            else run(send)
        },
        end() {
            pending = null
            const ended = drag
            drag = null
            return ended
        },
        get active() {
            return drag !== null
        },
    }
}

/** A transaction whose identity is stable for the component's lifetime. */
export function useDragTransaction<O>(): DragTransaction<O> {
    const ref = useRef<DragTransaction<O> | null>(null)
    if (ref.current === null) ref.current = createDragTransaction<O>()
    return ref.current
}
