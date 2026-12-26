/**
 * @file features/density/densityMap/MapZoneRows.tsx
 * @description The Density map pane's rows for a map near a molecule, the
 * ChimeraX way: Near (the molecule, and a button for its selected atoms),
 * Zone (draw only the map within a distance of the atoms, `volume zone`)
 * and Atom color (colour the surface by the nearest atom within a distance,
 * `color zone`).
 *
 * The rows write through `setMapZone` / `setMapAtomColor`; what they show comes
 * from the renderer (`MapRendererState.zone` / `colorZone`), so a zone set in
 * the Inspector's "Limit display by" or from the console shows here too.
 */

import React, { useEffect, useState } from 'react'
import { FieldGridRow, FormButton, SelectField, SwitchField } from '@renderer/h3-kit/form'
import { DragRow } from './DragRow'
import { useShowErrorAlert } from '@renderer/dialogs/ErrorAlertDialogProvider'
import type { AsyncCueMol } from '@renderer/worker/client/AsyncCueMol'
import type { MapRendererState } from '@renderer/worker/server/services/map/map.service'

void React // classic JSX runtime (vitest)

/** ChimeraX `volume zone` range (A). */
export const ZONE_RANGE = 3
/** ChimeraX `color zone` distance (A). */
export const COLOR_ZONE_RANGE = 2

/** How an all-atom selection reads back (`*`, or empty). */
const ALL_ATOMS: ReadonlySet<string> = new Set(['', '*'])

export interface MapZoneRowsProps {
    cm: AsyncCueMol | null
    sceneId: number | undefined
    rendId: number | undefined
    state: MapRendererState | null
    /** The scene's molecule names. */
    molNames: readonly string[]
    disabled?: boolean
}

/**
 * Near / Zone / Atom color rows. Renders nothing until the scene has a
 * molecule and the renderer reports a zone.
 */
export const MapZoneRows: React.FC<MapZoneRowsProps> = ({ cm, sceneId, rendId, state, molNames, disabled }) => {
    const showErrorAlert = useShowErrorAlert()
    const zone = state?.zone ?? null
    const colorZone = state?.colorZone ?? null
    const zoneOn = !!zone && zone.molName !== ''
    const colorOn = !!colorZone && colorZone.on

    // The molecule the rows act on: the one in use, else the one picked, else the first.
    const [picked, setPicked] = useState('')
    useEffect(() => { setPicked('') }, [rendId])
    const inUse = zoneOn ? zone.molName : colorOn ? colorZone.molName : ''
    const molName = inUse || (molNames.includes(picked) ? picked : molNames[0] ?? '')

    if (!zone || molNames.length === 0 || sceneId === undefined || rendId === undefined || !cm) return null

    const run = async (call: Promise<{ ok: boolean; error?: string }>, title: string): Promise<void> => {
        const res = await call.catch((e: unknown) => ({ ok: false, error: String(e) }))
        if (!res.ok) await showErrorAlert({ title, message: res.error ?? 'unknown error' })
    }
    const setZone = (args: { molName: string | null; selection?: string | null; fromMolSelection?: boolean; range?: number | null }): void => {
        void run(cm.invokeService('setMapZone', { sceneId, rendId, ...args }), 'Zone')
    }
    const setColorZone = (args: { molName: string | null; selection?: string | null; range?: number | null }): void => {
        void run(cm.invokeService('setMapAtomColor', { sceneId, rendId, ...args }), 'Atom color')
    }

    const zoneStartRange = zone.rangeIsDefault ? ZONE_RANGE : null
    const colorStartRange = colorZone && colorZone.range > 0 ? null : COLOR_ZONE_RANGE

    const onPickMol = (name: string): void => {
        setPicked(name)
        // The atoms belong to the molecule: another molecule starts with all of its atoms.
        if (zoneOn) setZone({ molName: name, selection: '' })
        if (colorOn) setColorZone({ molName: name, selection: '' })
    }

    return (
        <>
            <FieldGridRow label="Near">
                <div className="denmap-row denmap-inline-row">
                    <SelectField
                        value={molName}
                        onChange={onPickMol}
                        disabled={disabled || molNames.length < 2}
                        aria-label="Molecule"
                    >
                        {molNames.map((n) => (
                            <option key={n} value={n}>{n}</option>
                        ))}
                    </SelectField>
                    <FormButton
                        onClick={() => setZone({ molName, fromMolSelection: true, range: zoneOn ? null : zoneStartRange })}
                        disabled={disabled}
                        title={`Draw the map only near the atoms selected in ${molName}`}
                    >
                        Selected
                    </FormButton>
                </div>
            </FieldGridRow>
            <DragRow
                label="Zone"
                labelAddon={
                    <SwitchField
                        checked={zoneOn}
                        onChange={(on) => setZone(on
                            ? { molName, selection: null, range: zoneStartRange }
                            : { molName: null })}
                        disabled={disabled}
                    />
                }
                // Off, it shows the distance switching on starts at.
                value={zoneOn ? zone.range : zoneStartRange ?? zone.range}
                min={0.5}
                max={Infinity}
                step={0.5}
                unit="Å"
                hint={zoneOn && !ALL_ATOMS.has(zone.selection) ? `near ${zone.selection}` : undefined}
                onWrite={(v) => setZone({ molName: zoneOn ? zone.molName : molName, range: v })}
                disabled={disabled || !zoneOn}
            />
            {colorZone ? (
                <DragRow
                    label="Atom color"
                    labelAddon={
                        <SwitchField
                            checked={colorOn}
                            onChange={(on) => setColorZone(on
                                ? { molName, selection: null, range: colorStartRange }
                                : { molName: null })}
                            disabled={disabled}
                        />
                    }
                    value={colorOn ? colorZone.range : colorStartRange ?? colorZone.range}
                    min={0}
                    max={Infinity}
                    step={0.5}
                    unit="Å"
                    onWrite={(v) => setColorZone({ molName: colorOn ? colorZone.molName : molName, range: v })}
                    disabled={disabled || !colorOn}
                />
            ) : null}
        </>
    )
}
