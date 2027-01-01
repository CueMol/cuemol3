/**
 * @file features/density/DensityMapPane.tsx
 * @description Side-panel surface that ports UXP `panel.densitymap`
 * (`uxp_gui/cuemol2/base/content/densitymap-panel.{xul,js}`).
 *
 * Contents:
 *   - Renderer dropdown listing every map renderer in the active scene
 *     (UXP filter: contour | isosurf | gpu_mapmesh | gpu_mapvol),
 *     labelled `<objName>/<rendName>`.
 *   - Dropdown menu (toolbar button) with the "Solid color" item.
 *   - Redraw button (`redrawMapCenter`), Cell button (reuses
 *     `showUnitCellRenderer` from the symmetry panel) and Full button
 *     (`showFullMapRegion`, ChimeraX "Show Full Region"; not in UXP). Full is for a
 *     cryo-EM map: a periodic crystal map has no whole to show.
 *   - Solid color swatch + a "Solid color" item in the dropdown menu.
 *   - Transparency / Extent sliders and the Level entry.
 *   - The Level row is a typed entry with a unit menu beside it, above the
 *     map's density histogram, which shows the level as a draggable marker
 *     (ChimeraX volume viewer style; not in UXP). The units are per map kind
 *     (`levelControl.ts`): sigma or absolute on a crystallographic map;
 *     absolute, top percent of grid points or enclosed mass on a cryo-EM
 *     map. The menu changes the unit of the typed entry and of the labels at
 *     the histogram's ends, not the level. Sigma / percent against absolute
 *     is the renderer's `use_abslevel` (saved with the scene); mass is a
 *     choice of this pane, kept per renderer while the app runs. The strip
 *     itself is always in absolute density and its marker writes `level`,
 *     previewing into the renderer while dragged; the typed entry follows
 *     through the refetched state -- C++ owns every conversion.
 *
 * @remarks Coloring here is deliberately the *simple* half only: the solid
 * color. Everything richer -- switching to multi-gradient, editing the
 * gradient stops, the MOLFANC / potential schemes an isosurf map renderer
 * supports -- lives in the Coloring panel (`ColorPane`), so the two panels do
 * not offer overlapping editors for the same property. Deviation from UXP
 * `densitymap-panel`, which carried its own Solid / Multi-gradient radio pair
 * and opened the modal gradient editor from here.
 *
 * Consequences for the widgets below: the swatch is disabled whenever
 * `colormode !== "solid"` (it would write a color the renderer does not draw),
 * while the "Solid color" menu item stays enabled so this panel can always
 * bring a map back to solid without a detour through the Coloring panel.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    Button,
    HTMLSelect,
    Menu,
    MenuItem,
    Popover,
} from '@blueprintjs/core'
import { AppIcon } from '@renderer/h3-kit/primitives'
import { PaneSectionHeader } from '@renderer/shell/PaneSectionHeader'
import { DragRow, type MapPropWriteOpts } from '@renderer/features/density/densityMap/DragRow'
import { useDensityMapPanel } from './useDensityMapPanel'
import {
    LEVEL_UNIT_LABELS,
    LEVEL_UNIT_TITLES,
    formatLevel,
    isPaneOnlyUnit,
    levelControlFor,
    levelUnitOf,
    levelUnitsFor,
    type LevelUnit,
} from './levelControl'
import { useConvertedLevels } from './useConvertedLevels'
import { FieldGrid, FieldSection, SelectField, SliderField, SwitchField } from '@renderer/h3-kit/form'
import { HIDE_DUST_DEFAULT_SIZE } from '@renderer/features/inspector/rows'
import { LevelHistogramField } from '@renderer/h3-kit/gradient'
import { useLevelHistogram } from './useLevelHistogram'
import type {
    MapRendererEntry,
    MapRendererPropName,
} from '@renderer/worker/server/services/map/map.service'
import {
    SEM_OBJECT,
    SEM_RENDERER,
    SEM_SCENE,
    SEM_ANY,
} from '@renderer/event'
import { useCueMolEventListener } from '@renderer/hooks/cuemol/useCueMolEventListener'
import { CueColorField, ColorPickerProvider } from '@renderer/h3-kit/colorpicker'
import { useDragTransaction } from '@renderer/hooks/react/useDragTransaction'
import { fireService } from '@renderer/utils/fireService'
import { useCueMol } from '@renderer/hooks/cuemol/useCueMol'
import { useActiveScene } from '@renderer/state/workspace'

/**
 * Empty icon-column spacer for the unchecked radio rows of the level-mode
 * menu, so checked and unchecked labels align (the check icon is 16px).
 */
const CHECK_SPACER = <span style={{ display: 'inline-block', width: 16 }} aria-hidden />

/**
 * Drag settings of the Dust row by `dust_metric`. The field has no upper
 * bound (`max={Infinity}`): a finite one would also clamp typed values and
 * cut a larger value set from the console or the inspector on the next touch,
 * so the drag runs at the fixed `step` rate instead of filling a range. The
 * rank metrics count pieces, so they step and show whole numbers.
 */
const DUST_DRAG: Record<string, { step: number; unit?: string; decimals?: number; fineSnap?: number }> = {
    size: { step: 0.5, unit: 'Å' },
    area: { step: 5, unit: 'Å²' },
    volume: { step: 50, unit: 'Å³' },
    size_rank: { step: 1, decimals: 0, fineSnap: 1 },
    area_rank: { step: 1, decimals: 0, fineSnap: 1 },
    volume_rank: { step: 1, decimals: 0, fineSnap: 1 },
}

/** Range of the B-factor drag (angstrom^2) on either side of 0 (= no filter). */
const FILTER_B_RANGE = 200

/**
 * Caption of the Filter section: what the B-factor does, in real-space terms
 * (empty while the filter is off).
 * exp(-B s^2 / 4) is a Gaussian of sigma^2 = B / (8 pi^2).
 */
function filterHint(filter: { bfactor: number; dmin: number; dminAuto: number; hasFloat: boolean }): string {
    if (!filter.hasFloat) return 'needs float data'
    if (filter.bfactor === 0) return ''
    if (filter.bfactor > 0) {
        const sigma = Math.sqrt(filter.bfactor / (8 * Math.PI * Math.PI))
        return `blur, σ ${sigma.toFixed(2)} Å`
    }
    // a sharpening is cut at the resolution limit (0 = the automatic one)
    const limit = filter.dmin > 0 ? filter.dmin : filter.dminAuto
    return `sharpen to ${limit.toFixed(2)} Å${filter.dmin > 0 ? '' : ' (auto)'}`
}

/** Stored-value write options threaded to `setMapRendererProp`. */interface DensityMapPaneProps {
    collapsed?: boolean
    onToggleCollapse?: () => void
}

export const DensityMapPane: React.FC<DensityMapPaneProps> = ({ collapsed, onToggleCollapse }) => {
    const { cm } = useCueMol()
    const { activeSceneId, activeMolViewId } = useActiveScene()

    // --- Renderer enumeration ---
    const [items, setItems] = useState<MapRendererEntry[]>([])
    const [selectedRendId, setSelectedRendId] = useState<number | undefined>(undefined)
    const sceneIdRef = useRef(activeSceneId)
    sceneIdRef.current = activeSceneId
    const listToken = useRef(0)

    const fetchList = useCallback(() => {
        const sid = sceneIdRef.current
        if (!cm || sid === undefined) {
            setItems([])
            return
        }
        const token = ++listToken.current
        cm.invokeService('listMapRenderers', { sceneId: sid })
            .then((res) => {
                if (token !== listToken.current) return
                setItems(res?.items ?? [])
            })
            .catch((err: unknown) => {
                if (token !== listToken.current) return
                console.warn('listMapRenderers failed:', err)
                setItems([])
            })
    }, [cm])

    useEffect(() => { fetchList() }, [cm, activeSceneId, fetchList])

    useCueMolEventListener({
        cm,
        enabled: activeSceneId !== undefined,
        category: '',
        srcMask: SEM_OBJECT | SEM_RENDERER,
        evtMask: SEM_ANY,
        scopeId: activeSceneId ?? -1,
        handler: fetchList,
        debounceMs: 30,
    })
    useCueMolEventListener({
        cm,
        enabled: activeSceneId !== undefined,
        category: '',
        srcMask: SEM_SCENE,
        evtMask: SEM_ANY,
        scopeId: activeSceneId ?? -1,
        handler: fetchList,
        debounceMs: 30,
    })

    // Auto-default the selection when the list churns.
    useEffect(() => {
        const valid =
            selectedRendId !== undefined &&
            items.some((it) => it.rendId === selectedRendId)
        if (valid) return
        const next = items.length > 0 ? items[0].rendId : undefined
        if (next !== selectedRendId) setSelectedRendId(next)
        // Only react to items churn; selectedRendId / setter is stable.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [items])

    const selectedEntry = useMemo(
        () => items.find((it) => it.rendId === selectedRendId),
        [items, selectedRendId],
    )

    // --- Renderer state (sliders, color, mode) ---
    const { state } = useDensityMapPanel({
        cm,
        sceneId: activeSceneId,
        rendId: selectedRendId,
    })

    // --- Mutations ---
    const setProp = useCallback(
        (
            propName: MapRendererPropName,
            value: number | boolean | string,
            opts?: MapPropWriteOpts,
        ) => {
            if (!cm || activeSceneId === undefined || selectedRendId === undefined) return
            // The promise goes back to the drag rows, which hold the next
            // preview until this one is done.
            return cm.invokeService('setMapRendererProp', {
                sceneId: activeSceneId,
                rendId: selectedRendId,
                propName,
                value,
                mode: opts?.mode,
                originalValue: opts?.originalValue,
                originalWasDefault: opts?.originalWasDefault,
            }).catch((err: unknown) => {
                console.warn('setMapRendererProp failed:', err)
            })
        },
        [cm, activeSceneId, selectedRendId],
    )

    // --- Filter (a property of the map object, not of the renderer) ---
    const filter = state?.filter ?? null
    const filterObjId = filter?.objId
    // True from the first preview of a drag to its commit / abort: the level
    // histogram waits for the end (see useLevelHistogram).
    const [filterBusy, setFilterBusy] = useState(false)
    const setFilterProp = useCallback(
        (propName: 'filter_bfactor' | 'filter_dmin', value: number, opts?: MapPropWriteOpts) => {
            if (!cm || activeSceneId === undefined || filterObjId === undefined) return
            setFilterBusy(opts?.mode === 'preview')
            return cm.invokeService('setGenericProp', {
                sceneId: activeSceneId,
                nodeId: filterObjId,
                nodeType: 'object',
                propName,
                op: 'set',
                valueType: 'real',
                value,
                mode: opts?.mode,
                originalValue: opts?.originalValue,
                originalWasDefault: opts?.originalWasDefault,
            }).then((res) => {
                if (!res.ok && res.error) console.warn(`${propName}: ${res.error}`)
            }).catch((err: unknown) => {
                console.warn('setGenericProp failed:', err)
            })
        },
        [cm, activeSceneId, filterObjId],
    )
    useEffect(() => { setFilterBusy(false) }, [selectedRendId])

    // The Filter switch. A filter is "on" whenever its B-factor is not 0;
    // the switch can also be on with B still 0, which only unlocks the rows
    // (a UI state: there is nothing to store until a value is dragged in).
    // Turning it off writes B = 0 and remembers the value, so turning it on
    // again brings the same filter back.
    const [filterUnlocked, setFilterUnlocked] = useState(false)
    const lastFilterB = useRef(new Map<number, number>())
    useEffect(() => { setFilterUnlocked(false) }, [selectedRendId])
    const filterOn = filter !== null && (filter.bfactor !== 0 || filterUnlocked)
    const onFilterSwitch = useCallback(
        (on: boolean) => {
            if (!filter) return
            if (on) {
                setFilterUnlocked(true)
                const last = lastFilterB.current.get(filter.objId)
                if (last !== undefined && last !== 0 && filter.bfactor === 0) void setFilterProp('filter_bfactor', last)
                return
            }
            setFilterUnlocked(false)
            if (filter.bfactor !== 0) {
                lastFilterB.current.set(filter.objId, filter.bfactor)
                void setFilterProp('filter_bfactor', 0)
            }
        },
        [filter, setFilterProp],
    )

    const onRedraw = useCallback(() => {
        if (!cm
            || activeSceneId === undefined
            || activeMolViewId === undefined
            || selectedRendId === undefined) return
        fireService(cm, 'redrawMapCenter', {
            sceneId: activeSceneId,
            rendId: selectedRendId,
            viewId: activeMolViewId,
        })
    }, [cm, activeSceneId, activeMolViewId, selectedRendId])

    const onShowCell = useCallback(() => {
        if (!cm || activeSceneId === undefined || !selectedEntry) return
        fireService(cm, 'showUnitCellRenderer', {
            sceneId: activeSceneId,
            objId: selectedEntry.objId,
        })
    }, [cm, activeSceneId, selectedEntry])

    /** Show the whole map: full region, no limit to nearby atoms, the view on the map's box. */
    const onShowFull = useCallback(() => {
        if (!cm || activeSceneId === undefined || activeMolViewId === undefined || selectedRendId === undefined) return
        fireService(cm, 'showFullMapRegion', {
            sceneId: activeSceneId,
            rendId: selectedRendId,
            viewId: activeMolViewId,
            animate: true,
        })
    }, [cm, activeSceneId, activeMolViewId, selectedRendId])

    // Only the plain solid color is editable from this panel; every other
    // colormode is owned by the Coloring panel (see the file header).
    const isSolid = state?.colormode === 'solid'

    /**
     * "Solid color": bring the renderer back to the one mode this panel can
     * edit. A plain `colormode` write (not `setRendererColoring`) because the
     * map renderers without a `coloring` property (contour / gpu_*) would
     * throw on the `resetProp("coloring")` that path performs. No-op when the
     * renderer is already solid.
     */
    const onPickSolidColor = useCallback(() => {
        if (!state || isSolid) return
        void setProp('colormode', 'solid')
    }, [state, isSolid, setProp])

    const disabled = state == null

    // --- Level field: its unit, and the range / step / write that go with it ---
    // Renderers shown in a unit the renderer has no setting for (a mass,
    // sigma on a cryo-EM map): a choice of this pane, on top of the
    // renderer's own `use_abslevel`.
    const [paneUnits, setPaneUnits] = useState<ReadonlyMap<number, LevelUnit>>(new Map())
    const levelUnits = useMemo(() => levelUnitsFor(state), [state])
    const levelUnit = levelUnitOf(state, selectedRendId === undefined ? undefined : paneUnits.get(selectedRendId))
    const levelCtl = useMemo(() => levelControlFor(state, levelUnit), [state, levelUnit])

    const onPickLevelUnit = useCallback(
        (unit: LevelUnit) => {
            if (!state || selectedRendId === undefined) return
            const paneOnly = isPaneOnlyUnit(state, unit)
            setPaneUnits((prev) => {
                if (prev.get(selectedRendId) === (paneOnly ? unit : undefined)) return prev
                const next = new Map(prev)
                if (paneOnly) next.set(selectedRendId, unit)
                else next.delete(selectedRendId)
                return next
            })
            if (!paneOnly && state.useAbsLevel !== (unit === 'abs')) void setProp('use_abslevel', unit === 'abs')
        },
        [state, selectedRendId, setProp],
    )

    const onLevelTyped = useCallback(
        (v: number) => {
            const w = levelCtl.write(v)
            if (w.kind === 'prop') void setProp(w.prop, w.value)
            else if (cm && activeSceneId !== undefined && selectedRendId !== undefined) {
                fireService(cm, 'setMapLevelByVolume', { sceneId: activeSceneId, rendId: selectedRendId, volume: w.volume })
            }
        },
        [levelCtl, setProp, cm, activeSceneId, selectedRendId],
    )

    // --- Level histogram (absolute units; writes `level`) ---
    const [levelDragging, setLevelDragging] = useState(false)
    const levelHisto = useLevelHistogram({
        cm,
        sceneId: activeSceneId,
        rendId: selectedRendId,
        state,
        dragging: levelDragging,
        filterBusy,
    })
    // The strip's ends in the unit of the field.
    const convertedLevels = useConvertedLevels(
        cm,
        activeSceneId,
        selectedRendId,
        levelHisto.domain,
        levelUnit === 'percent' || levelUnit === 'mass',
        filter ? `${filter.bfactor}:${filter.dmin}` : '',
    )
    const formatEnd = useCallback(
        (v: number) => formatLevel(v, levelUnit, state, convertedLevels),
        [levelUnit, state, convertedLevels],
    )

    // Holds the default flag the undo step has to put back, as it was when the
    // gesture started (a preview frame already clears it).
    const levelDrag = useDragTransaction<boolean>()
    const siglevelIsDefault = state?.defaults.siglevel ?? false
    const onLevelDragStart = useCallback(() => {
        levelDrag.begin(siglevelIsDefault)
        setLevelDragging(true)
    }, [levelDrag, siglevelIsDefault])
    const onLevelPreview = useCallback(
        (v: number) => levelDrag.preview(() => setProp('level', v, { mode: 'preview' })),
        [levelDrag, setProp],
    )
    const onLevelCommit = useCallback(
        (v: number, original: number) => {
            // A click commits without a drag: its default flag is the live one.
            const wasDefault = levelDrag.end()?.original ?? siglevelIsDefault
            setLevelDragging(false)
            void setProp('level', v, { mode: 'commit', originalValue: original, originalWasDefault: wasDefault })
        },
        [levelDrag, setProp, siglevelIsDefault],
    )
    const onLevelAbort = useCallback(
        (original: number) => {
            const wasDefault = levelDrag.end()?.original ?? siglevelIsDefault
            setLevelDragging(false)
            void setProp('level', original, { mode: 'abort', originalWasDefault: wasDefault })
        },
        [levelDrag, setProp, siglevelIsDefault],
    )

    const modeMenu = (
        <Menu>
            <MenuItem
                icon={
                    isSolid ? (
                        <AppIcon name="ui.check" aria-hidden />
                    ) : (
                        CHECK_SPACER
                    )
                }
                text="Solid color"
                onClick={onPickSolidColor}
            />
        </Menu>
    )

    return (
        <ColorPickerProvider cm={cm} sceneId={activeSceneId}>
        <div className="sp-pane">
            <PaneSectionHeader
                title="Density map"
                icon="ui.layers"
                collapsed={collapsed}
                onToggleCollapse={onToggleCollapse}
            />
            {!collapsed && (
                <div className="sp-pane-scroll denmap-pane-body">
                    {/* Renderer selector + mode menu */}
                    <div className="denmap-row">
                        <HTMLSelect
                            value={selectedRendId ?? ''}
                            onChange={(e) => {
                                const v = Number(e.currentTarget.value)
                                setSelectedRendId(Number.isFinite(v) ? v : undefined)
                            }}
                            fill
                            disabled={items.length === 0}
                            className="selection-mol-select h3-form-select"
                        >
                            {items.length === 0 ? (
                                <option value="">(no map renderers)</option>
                            ) : (
                                items.map((it) => (
                                    <option key={it.rendId} value={it.rendId}>
                                        {(it.objName || `Obj ${it.objId}`)
                                            + '/'
                                            + (it.rendName || `Rend ${it.rendId}`)}
                                    </option>
                                ))
                            )}
                        </HTMLSelect>
                        <Popover content={modeMenu} placement="bottom-end" disabled={disabled}>
                            <Button
                                small
                                className="h3-form-dropdown-caret"
                                rightIcon={<span className="h3-form-caret" aria-hidden />}
                                disabled={disabled}
                                aria-label="Renderer options"
                            />
                        </Popover>
                    </div>

                    {/* Action row: the buttons split the pane width. */}
                    <div className="denmap-row denmap-button-row">
                        <Button small onClick={onRedraw} disabled={disabled}>
                            Redraw
                        </Button>
                        <Button small onClick={onShowCell} disabled={disabled}>
                            Cell
                        </Button>
                        <Button small onClick={onShowFull} disabled={disabled || state?.mapType !== 'em'} title="Draw the whole map, not only near atoms, and fit the view to it (cryo-EM maps)">
                            Full
                        </Button>
                    </div>

                    {/* Solid-color row. The swatch stays in place but goes
                      * inactive outside solid colormode -- the renderer would
                      * not draw the color it writes. */}
                    <div className="denmap-row">
                        <CueColorField
                            value={state?.color ?? ''}
                            onCommit={(v) => setProp('color', v)}
                            disabled={disabled || !isSolid}
                        />
                    </div>

                    {/* Numeric rows */}
                    <FieldGrid>
                        <DragRow
                            label="Transp"
                            value={state?.alpha ?? 0}
                            min={0}
                            max={1}
                            step={0.1}
                            realtime
                            committedIsDefault={state?.defaults.alpha}
                            onWrite={(v, opts) => setProp('alpha', v, opts)}
                            disabled={disabled}
                        />
                        {/* Extent only shapes the box region; in the full
                          * region (cryo-EM maps) the whole map is marched. */}
                        <DragRow
                            label="Extent"
                            value={state?.extent ?? 0}
                            min={0}
                            max={state?.maxExtent ?? 100}
                            step={1}
                            unit="Å"
                            committedIsDefault={state?.defaults.extent}
                            onWrite={(v, opts) => setProp('extent', v, opts)}
                            disabled={disabled || state?.regionResolved === 'full'}
                        />
                        <LevelHistogramField
                            label="Level"
                            valueField={
                                // Number box with up / down steppers: one click
                                // moves the level by a step; a typed value (or
                                // one set by the marker) keeps a finer digit.
                                // The unit menu takes the place of a unit suffix.
                                <>
                                    <SliderField
                                        label="Level"
                                        hideLabel
                                        slider={false}
                                        fill
                                        value={levelCtl.value}
                                        onCommit={onLevelTyped}
                                        min={levelCtl.min}
                                        max={levelCtl.max}
                                        step={levelCtl.step}
                                        precision={levelCtl.precision}
                                        disabled={disabled}
                                    />
                                    <span className="denmap-level-unit" title={LEVEL_UNIT_TITLES[levelUnit]}>
                                        <SelectField
                                            value={levelUnit}
                                            onChange={(v) => onPickLevelUnit(v as LevelUnit)}
                                            fill={false}
                                            disabled={disabled}
                                            aria-label="Level unit"
                                        >
                                            {levelUnits.map((u) => (
                                                <option key={u} value={u} title={LEVEL_UNIT_TITLES[u]}>
                                                    {LEVEL_UNIT_LABELS[u]}
                                                </option>
                                            ))}
                                        </SelectField>
                                    </span>
                                </>
                            }
                            format={formatEnd}
                            value={state?.level ?? 0}
                            histogram={levelHisto.histogram}
                            domain={levelHisto.domain ?? { min: 0, max: 1 }}
                            disabled={disabled || levelHisto.domain === null}
                            onDragStart={onLevelDragStart}
                            onPreview={onLevelPreview}
                            onCommit={onLevelCommit}
                            onAbort={onLevelAbort}
                            onDomainChange={levelHisto.setDomain}
                            onWidthChange={levelHisto.setWidthPx}
                            onFit={levelHisto.fit}
                        />
                        {/* Hide dust (isosurf and contour): tuned together with the
                          * level, so it sits right under it. One row: a switch
                          * over dust_size (0 is off; on writes the ChimeraX
                          * default size), then the size, edited only while on.
                          * The metric is switched in the renderer's inspector. */}
                        {state?.dust ? (
                            <DragRow
                                label="Dust"
                                labelAddon={
                                    <SwitchField
                                        checked={state.dust.size > 0}
                                        onChange={(on) => setProp('dust_size', on ? HIDE_DUST_DEFAULT_SIZE : 0)}
                                        disabled={disabled}
                                    />
                                }
                                value={state.dust.size}
                                min={0}
                                max={Infinity}
                                {...(DUST_DRAG[state.dust.metric] ?? DUST_DRAG.size)}
                                realtime
                                committedIsDefault={state.defaults.dust_size}
                                onWrite={(v, opts) => setProp('dust_size', v, opts)}
                                disabled={disabled || state.dust.size <= 0}
                            />
                        ) : null}
                    </FieldGrid>

                    {/* Filter: Gaussian blur (B > 0) / sharpening (B < 0) in
                      * reciprocal space. A property of the map object, so it
                      * changes every renderer of the map (the selector above
                      * already names the map). The switch turns it off
                      * (B = 0) and unlocks the rows; the caption says what
                      * the current B does. */}
                    {filter ? (
                        <FieldSection
                            title="Filter"
                            titleLeading={
                                <SwitchField
                                    checked={filterOn}
                                    onChange={onFilterSwitch}
                                    disabled={disabled || !filter.hasFloat}
                                />
                            }
                            titleNote={filterHint(filter) || undefined}
                        >
                            <FieldGrid>
                                <DragRow
                                    label="B-factor"
                                    value={filter.bfactor}
                                    min={-FILTER_B_RANGE}
                                    max={FILTER_B_RANGE}
                                    step={5}
                                    fineSnap={1}
                                    decimals={0}
                                    unit="Å²"
                                    realtime
                                    committedIsDefault={filter.bfactorIsDefault}
                                    onWrite={(v, opts) => setFilterProp('filter_bfactor', v, opts)}
                                    disabled={disabled || !filter.hasFloat || !filterOn}
                                />
                                {/* Resolution limit of the sharpening: 0
                                  * stands for the automatic limit. */}
                                <DragRow
                                    label="Res. limit"
                                    value={filter.dmin}
                                    min={0}
                                    max={20}
                                    step={0.1}
                                    decimals={2}
                                    unit="Å"
                                    committedIsDefault={filter.dminIsDefault}
                                    onWrite={(v, opts) => setFilterProp('filter_dmin', v, opts)}
                                    disabled={disabled || !filter.hasFloat || !filterOn || !(filter.bfactor < 0)}
                                />
                            </FieldGrid>
                        </FieldSection>
                    ) : null}
                </div>
            )}
        </div>
        </ColorPickerProvider>
    )
}
