/**
 * @file dialogs/CutSurfByPlaneDialog.tsx
 * @description Modal that cuts by the current view's front slab plane. It
 * began as the port of the UXP `tools/surf-cutbyplane` dialog (the molecular
 * surface cutter) and now offers three methods:
 *
 *   - Clip renderer (default): fix the plane on a renderer or a renderer
 *     group (`clipRendererByPlane`). Nothing is rewritten, any renderer type
 *     can be cut, and the cut can be removed again. The cross section is the
 *     renderer's clip cap, whatever the scene's slab cap switch says.
 *   - Cut surface: the UXP tool. Rewrites a molecular surface object
 *     (`cutSurfByPlane`): target surface, cross-section type, section mesh
 *     density.
 *   - Remove clip: take the plane off a clipped renderer (`unclipRenderer`).
 *
 * Each commit is one undo step; the worker derives the plane from the view.
 * The caller passes `{ sceneId, viewId, initialTargetId? }`. The last-picked
 * surface and renderer persist within the session; `initialTargetId` (the
 * renderer or group selected in the scene tree when the command ran) picks
 * that renderer instead. It is an argument because the dialog is drawn above
 * the provider that owns the tree selection, so it cannot read it itself.
 *
 * See docs/architecture/renderer-clip-plane.md.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useCueMol } from '@renderer/hooks/cuemol/useCueMol'
import { useMolEditCommit } from '@renderer/hooks/cuemol/useMolEditCommit'
import { useStaleGuard } from '@renderer/hooks/react/useStaleGuard'
import { Field, FieldSection, NumericField, SegmentField, SelectField } from '@renderer/h3-kit/form'
import { DialogShell } from './DialogShell'
import { ObjectSelect, objectFilters } from '@renderer/h3-kit/ObjectSelect'
import type { CutSurfMode } from '@renderer/worker/server/services/molops/cutSurfByPlane'
import type {
    ClipCapChoice,
    ClipTargetEntry,
} from '@renderer/worker/server/services/molops/clipRendererByPlane'

export interface CutSurfByPlaneDialogResult {
    ok: boolean
    /** Populated when ok=false. */
    error?: string
}

interface Props {
    visible: boolean
    sceneId: number
    viewId: number
    /** Renderer or group to start on; the last pick when absent or not listed. */
    initialTargetId?: number
    onConfirm: (result: CutSurfByPlaneDialogResult) => void
    onCancel: () => void
}

/** What OK does. */
type CutMethod = 'clip' | 'cut' | 'unclip'

const METHOD_OPTIONS: { value: CutMethod; label: string }[] = [
    { value: 'clip', label: 'Clip renderer' },
    { value: 'cut', label: 'Cut surface' },
    { value: 'unclip', label: 'Remove clip' },
]

const DEFAULT_DENSITY = 5.0

const MODE_OPTIONS: { value: CutSurfMode; label: string }[] = [
    { value: 'full', label: 'Complete' },
    { value: 'separate', label: 'Separately' },
    { value: 'sect', label: 'Section only' },
    { value: 'body', label: 'No section' },
]

/** The cross-section choice of a clip: a `clip_cap_mode`, or leave it as it is. */
type CapChoice = 'keep' | ClipCapChoice

/**
 * The cap modes each renderer type takes, in the order its inspector row
 * lists them (features/inspector/schema/shared/clipCap.ts). A type that is
 * not here draws no cap.
 */
const CAP_MODES: Record<string, { value: ClipCapChoice; label: string }[]> = (() => {
    const surface = [
        { value: 'solid' as const, label: 'Solid color' },
        { value: 'surface' as const, label: 'Same as surface' },
        { value: 'off' as const, label: 'No section' },
    ]
    const atoms = [
        { value: 'surface' as const, label: 'Atom colors' },
        { value: 'solid' as const, label: 'Solid color' },
        { value: 'off' as const, label: 'No section' },
    ]
    const tube = [
        { value: 'solid' as const, label: 'Solid color' },
        { value: 'off' as const, label: 'No section' },
    ]
    return {
        isosurf: surface, dsurface: surface, molsurf: surface,
        cpk: atoms, ballstick: atoms, tracestick: atoms,
        tube, ribbon: tube, cartoon: tube, nucl: tube,
    }
})()

/** Dropdown label of a clip target. */
function targetLabel(t: ClipTargetEntry): string {
    const name = t.name || t.typeName
    return t.isGroup ? `${name} (group)` : `${name} (${t.typeName})`
}

export function CutSurfByPlaneDialog({
    visible, sceneId, viewId, initialTargetId, onConfirm, onCancel,
}: Props): React.JSX.Element {
    const { cm } = useCueMol()
    // Read when the list arrives, without refetching on its change.
    const initialTargetRef = useRef(initialTargetId)
    initialTargetRef.current = initialTargetId

    const [method, setMethod] = useState<CutMethod>('clip')

    // Cut surface
    const [objId, setObjId] = useState<number | undefined>(undefined)
    const [mode, setMode] = useState<CutSurfMode>('full')
    const [density, setDensity] = useState<number>(DEFAULT_DENSITY)

    // Clip renderer / Remove clip
    const [targets, setTargets] = useState<ClipTargetEntry[]>([])
    const [targetId, setTargetId] = useState<number | undefined>(undefined)
    const [cap, setCap] = useState<CapChoice>('keep')

    // The renderers of the scene, read on each open. The initial target is
    // applied together with the fresh list: the list kept from the last open
    // may not have it yet, and the effect below would move the pick to the
    // first entry.
    const guard = useStaleGuard()
    useEffect(() => {
        if (!visible || !cm) return
        const token = guard.next()
        cm.invokeService('listClipTargets', { sceneId })
            .then((res) => {
                if (!guard.isCurrent(token)) return
                const fresh = res?.ok ? res.targets : []
                setTargets(fresh)
                const initial = initialTargetRef.current
                if (initial !== undefined && fresh.some((t) => t.id === initial)) setTargetId(initial)
            })
            .catch(() => {
                if (guard.isCurrent(token)) setTargets([])
            })
    }, [visible, cm, sceneId, guard])

    // Remove clip offers the clipped renderers only.
    const shown = useMemo(
        () => (method === 'unclip' ? targets.filter((t) => t.clipped) : targets),
        [method, targets],
    )
    const target = shown.find((t) => t.id === targetId)

    // Keep the pick valid as the list or the method changes.
    useEffect(() => {
        if (shown.length === 0) return
        if (!shown.some((t) => t.id === targetId)) setTargetId(shown[0].id)
    }, [shown, targetId])

    // A group's members may take different cap modes, so a group keeps each
    // member's own setting.
    const capModes = target && !target.isGroup ? CAP_MODES[target.typeName] : undefined
    const capValue: CapChoice = capModes?.some((m) => m.value === cap) ? cap : 'keep'

    const { submitting, errorMsg, run: handleOk } =
        useMolEditCommit({
            cm,
            visible,
            onReset: () => {
                setMode('full')
                setDensity(DEFAULT_DENSITY)
                setCap('keep')
            },
            buildCommit: () => {
                const onSuccess = (): void => onConfirm({ ok: true })
                if (method === 'cut') {
                    if (objId === undefined) return null
                    return {
                        invoke: () => cm!.invokeService('cutSurfByPlane', {
                            sceneId, viewId, objId, mode, density,
                        }),
                        onSuccess,
                        fallbackError: 'Failed to cut surface',
                    }
                }
                if (!target) return null
                if (method === 'unclip') {
                    return {
                        invoke: () => cm!.invokeService('unclipRenderer', {
                            sceneId, rendIds: target.rendIds,
                        }),
                        onSuccess,
                        fallbackError: 'Failed to remove the clip plane',
                    }
                }
                return {
                    invoke: () => cm!.invokeService('clipRendererByPlane', {
                        sceneId,
                        viewId,
                        rendIds: target.rendIds,
                        ...(capValue !== 'keep' ? { cap: capValue } : {}),
                    }),
                    onSuccess,
                    fallbackError: 'Failed to clip the renderer',
                }
            },
        })

    // One <optgroup> per object, in scene order.
    const groups = useMemo(() => {
        const byObj = new Map<number, { objName: string; entries: ClipTargetEntry[] }>()
        for (const t of shown) {
            const g = byObj.get(t.objId) ?? { objName: t.objName, entries: [] }
            g.entries.push(t)
            byObj.set(t.objId, g)
        }
        return Array.from(byObj.values())
    }, [shown])

    const rendererField = (
        <Field label="Target renderer">
            <SelectField
                value={target?.id ?? ''}
                onChange={(v) => setTargetId(v === '' ? undefined : Number(v))}
                disabled={submitting || shown.length === 0}
                aria-label="Target renderer"
            >
                {shown.length === 0 && (
                    <option value="">
                        {method === 'unclip' ? '(no clipped renderers)' : '(no renderers)'}
                    </option>
                )}
                {groups.map((g, gi) => (
                    <optgroup key={gi} label={g.objName || '(unnamed)'}>
                        {g.entries.map((t) => (
                            <option key={t.id} value={t.id}>{targetLabel(t)}</option>
                        ))}
                    </optgroup>
                ))}
            </SelectField>
        </Field>
    )

    return (
        <DialogShell
            visible={visible}
            title="Cut by slab plane"
            width="lg"
            onCancel={onCancel}
            onOk={handleOk}
            okDisabled={method === 'cut' ? objId === undefined : target === undefined}
            submitting={submitting}
            errorMsg={errorMsg}
        >
            <FieldSection title="Method">
                <SegmentField
                    value={method}
                    onValueChange={setMethod}
                    options={METHOD_OPTIONS}
                    disabled={submitting}
                />
            </FieldSection>
            {method === 'cut' && (
                <FieldSection title="Surface">
                    <Field label="Target surface">
                        <ObjectSelect
                            cm={cm}
                            sceneId={sceneId}
                            label="Target surface"
                            filter={objectFilters.molSurf}
                            selectedId={objId}
                            onChange={setObjId}
                            emptyText="(no surfaces)"
                            fallbackName={(m) => `Surf ${m.uid}`}
                            hideLabel
                        />
                    </Field>
                    <Field label="Cross section">
                        <SelectField
                            value={mode}
                            onChange={(v) => setMode(v as CutSurfMode)}
                            disabled={submitting}
                        >
                            {MODE_OPTIONS.map((o) => (
                                <option key={o.value} value={o.value}>
                                    {o.label}
                                </option>
                            ))}
                        </SelectField>
                    </Field>
                    <Field label="Section mesh density (/A)">
                        <NumericField
                            value={density}
                            onChange={setDensity}
                            min={0.1}
                            max={50}
                            step={0.5}
                            slider={false}
                            disabled={submitting}
                        />
                    </Field>
                </FieldSection>
            )}
            {method === 'clip' && (
                <FieldSection title="Renderer">
                    {rendererField}
                    {capModes && (
                        <Field label="Cross section">
                            <SelectField
                                value={capValue}
                                onChange={(v) => setCap(v as CapChoice)}
                                disabled={submitting}
                            >
                                <option value="keep">Renderer setting</option>
                                {capModes.map((o) => (
                                    <option key={o.value} value={o.value}>
                                        {o.label}
                                    </option>
                                ))}
                            </SelectField>
                        </Field>
                    )}
                </FieldSection>
            )}
            {method === 'unclip' && (
                <FieldSection title="Renderer">
                    {rendererField}
                </FieldSection>
            )}
        </DialogShell>
    )
}
