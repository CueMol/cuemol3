/**
 * @file features/density/densityMap/DragRow.tsx
 * @description A labelled drag-number row for a map renderer property.
 *
 * The map panel writes properties by name rather than through the inspector's
 * `GenericPropEntry` plumbing, so it cannot use the inspector's `NumRow`: that
 * one takes an entry and reports back through it. This row takes the value and
 * a writer, and threads the same realtime lifecycle (preview per frame, one
 * commit on release, rollback on abort) through `useRealtimeDragProp`.
 */

import React from 'react';
import { useRealtimeDragProp } from '@renderer/hooks/react/useRealtimeDragProp';
import { FieldGridRow, DragNumericField } from '@renderer/h3-kit/form';

void React; // classic JSX runtime (vitest)

export interface MapPropWriteOpts {
    mode?: 'preview' | 'commit' | 'abort'
    originalValue?: number
    originalWasDefault?: boolean
}

/**
 * Labeled drag-to-snap numeric row for the density-map panel. Holds a local
 * draft in displayed units (stored * scale) for live feedback and commits the
 * stored value on drag end / Enter so a drag is one undo step (via
 * `useRealtimeDragProp`).
 *
 * With `realtime`, the renderer updates live during the drag: the worker
 * previews each frame without undo and commits a single step on release.
 * `onWrite` mirrors `setMapRendererProp`'s contract (stored value + optional
 * mode / originalValue).
 */
export const DragRow: React.FC<{
    label: string
    value: number
    min: number
    max: number
    step: number
    unit?: string
    scale?: number
    /** Display precision (passed to `DragNumericField`). */
    decimals?: number
    /** Shift-drag granularity (passed to `DragNumericField`). */
    fineSnap?: number
    /** Control right after the label (e.g. a switch that turns the value on). */
    labelAddon?: React.ReactNode
    /** Caption under the field (e.g. the same value in the other unit). */
    hint?: string
    disabled?: boolean
    realtime?: boolean
    /** The prop's default flag (flag-based), frozen at drag start for restore. */
    committedIsDefault?: boolean
    /**
     * Returns the worker call's promise so previews are coalesced to the
     * worker's own pace (`useRealtimeDragProp`); a `void` writer would let
     * every drag frame queue up behind a slow property.
     */
    onWrite: (stored: number, opts?: MapPropWriteOpts) => void | Promise<unknown>
}> = ({
    label,
    value,
    min,
    max,
    step,
    unit,
    scale = 1,
    decimals,
    fineSnap,
    labelAddon,
    hint,
    disabled,
    realtime,
    committedIsDefault,
    onWrite,
}) => {
    const dragProps = useRealtimeDragProp({
        committed: value * scale,
        committedIsDefault,
        realtime,
        onPreview: (v) => onWrite(v / scale, { mode: 'preview' }),
        onCommit: (original, v, wasDefault, previewed) => {
            const stored = v / scale
            if (stored === original / scale) {
                // Back on the starting value: nothing to commit, but a
                // previewed object may still sit on an earlier frame.
                if (previewed) void onWrite(stored, { mode: 'abort', originalWasDefault: wasDefault })
                return
            }
            // Realtime: restore the pre-drag value (and default flag) before the
            // single undo step. Non-realtime: plain commit (current behavior).
            if (realtime)
                void onWrite(stored, {
                    mode: 'commit',
                    originalValue: original / scale,
                    originalWasDefault: wasDefault,
                })
            else void onWrite(stored)
        },
        onAbort: (original, wasDefault) =>
            onWrite(original / scale, { mode: 'abort', originalWasDefault: wasDefault }),
    })
    return (
        <FieldGridRow label={label} labelAddon={labelAddon}>
            <DragNumericField
                {...dragProps}
                min={min}
                max={max}
                step={step}
                decimals={decimals}
                fineSnap={fineSnap}
                unit={unit}
                disabled={disabled}
            />
            {hint ? <span className="type-caption">{hint}</span> : null}
        </FieldGridRow>
    )
}
