/**
 * @file hooks/react/useRealtimeDragProp.ts
 * @description Wiring helper that connects a `DragNumericField` to an object
 * property, with an optional realtime (live-while-dragging) feedback mode.
 *
 * It owns the field's local `draft` and the drag lifecycle, and returns the
 * props to spread onto `DragNumericField`. The actual object writes are left to
 * the caller via three callbacks so the same hook serves both the inspector
 * (`setGenericProp`) and the density-map panel (`setMapRendererProp`):
 *   - `onPreview(value)` -- live-apply WITHOUT undo (called every drag frame
 *     when `realtime`); the 3D view redraws but nothing is recorded for undo.
 *   - `onCommit(original, value)` -- push a single undo step on release; the
 *     worker restores `original` first so the recorded step is
 *     `original -> value` rather than `lastPreview -> value`.
 *   - `onAbort(original)` -- restore the object to `original` (a realtime drag
 *     was cancelled). Not called without `realtime`: nothing was previewed, so
 *     the object is still at `original` and a write would be a round trip that
 *     changes nothing.
 *
 * While idle, the field tracks the committed value (so external changes -- undo,
 * scripts -- sync in). While dragging, the committed value is ignored so a
 * debounced refetch that reflects an in-flight preview cannot reset the draft.
 *
 * The frozen starting state and the pacing of the previews are
 * `useDragTransaction`'s.
 *
 * @module hooks/useRealtimeDragProp
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useDragTransaction } from './useDragTransaction'

export interface UseRealtimeDragPropOptions {
    /** Committed object value in display units; the field resyncs to it when idle. */
    committed: number
    /**
     * The prop's default flag at drag start, frozen alongside `committed`. The
     * commit / abort restore needs the pre-drag default state because a preview
     * frame permanently flips the prop to non-default; passing it through lets
     * the worker restore via `resetProp` (flag + value) instead of a bare value
     * write, so undo correctly reverts the default state too.
     */
    committedIsDefault?: boolean
    /** Enable live preview during a drag (still one undo step on release). */
    realtime?: boolean
    /**
     * Bump to re-mirror `committed` into the field while idle. A rejected
     * commit leaves `committed` numerically unchanged, so without this the
     * field would keep showing the value the object never took.
     */
    resyncKey?: unknown
    /** Live-apply a value to the object without undo (called every drag frame). */
    onPreview: (value: number) => void | Promise<unknown>
    /**
     * Commit a single undo step. `original` is the pre-interaction value and
     * `wasDefault` its pre-interaction default flag. `previewed` is true when
     * the drag sent a preview: a caller that skips the write for
     * `value === original` must still put the object back then, because the
     * preview of that last frame may have been coalesced away behind a slow
     * one, leaving the object on an earlier frame with its default flag
     * flipped.
     */
    onCommit: (original: number, value: number, wasDefault: boolean, previewed: boolean) => void
    /** Restore the object to `original` (and its `wasDefault` state) on cancel. */
    onAbort?: (original: number, wasDefault: boolean) => void
}

export interface RealtimeDragProps {
    value: number
    realtime: boolean
    onChange: (value: number) => void
    onDragStart: () => void
    onRelease: (value: number) => void
    onDragCancel: () => void
}

/**
 * Build the `DragNumericField` props for an object property with optional
 * realtime feedback. See the file header for the callback contract.
 */
export function useRealtimeDragProp(
    opts: UseRealtimeDragPropOptions,
): RealtimeDragProps {
    const { committed, realtime = false, resyncKey } = opts

    const [draft, setDraft] = useState(committed)

    // Latest values and callbacks, so the returned handlers stay stable and
    // always reach current behavior.
    const latest = useRef(opts)
    latest.current = opts
    const drag = useDragTransaction<{ value: number; wasDefault: boolean }>()
    /** The object's state now, which a drag starting here has to restore. */
    const current = useCallback(
        () => ({ value: latest.current.committed, wasDefault: latest.current.committedIsDefault ?? false }),
        [],
    )

    // While idle, mirror the committed value into the draft. While dragging,
    // leave the draft alone (a debounced refetch may reflect a preview).
    useEffect(() => {
        if (!drag.active) setDraft(committed)
    }, [committed, resyncKey, drag])

    const onChange = useCallback((v: number) => {
        setDraft(v)
        const { realtime: live, onPreview } = latest.current
        if (live) drag.preview(() => onPreview(v))
    }, [drag])

    const onDragStart = useCallback(() => drag.begin(current()), [drag, current])

    const onRelease = useCallback((v: number) => {
        // An arrow / text commit has no drag: the object is still at the
        // committed value.
        const { original, previewed } = drag.end() ?? { original: current(), previewed: false }
        latest.current.onCommit(original.value, v, original.wasDefault, previewed)
    }, [drag, current])

    const onDragCancel = useCallback(() => {
        const ended = drag.end()
        const original = ended?.original ?? current()
        setDraft(original.value)
        // Only an announced realtime drag moved the object; anything else never
        // left `original`, so there is nothing to restore.
        if (ended && latest.current.realtime) latest.current.onAbort?.(original.value, original.wasDefault)
    }, [drag, current])

    return { value: draft, realtime, onChange, onDragStart, onRelease, onDragCancel }
}
