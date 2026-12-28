/**
 * @file h3-kit/colorpicker/RgbHsbPanel.tsx
 * @description RGB / HSB slider panel for the colour picker popover.
 *
 * Ports the UXP slider deck (`colpicker.js` setupRGB / setupHSB +
 * colorSlider): three labelled rows, each a gradient `ColorSlider` plus a
 * `NumericInput` spinner. The panel owns its working colour as RGB (RGB
 * mode) or HSB (HSB mode) -- like UXP's separate `mHSBValue` -- so dragging
 * a hue slider through a grey does not lose the hue to a round-trip. It is
 * seeded once from `initialRgb` when the popover content mounts; edits are
 * computed locally with `colorMath` (no IPC) and reported upward with both
 * the colour string and the resolved RGB (for instant swatch preview).
 */

import React, { useState } from 'react'
import { NumericInput } from '@blueprintjs/core'
import { ColorSlider } from './ColorSlider'
import { useNumericDraft } from '../form/useNumericDraft'
import { hsbToRgb, packToHex, packToHsbString, rgbToHsb, type Hsb, type Rgb } from './colorMath'

export type SliderMode = 'rgb' | 'hsb'

interface RgbHsbPanelProps {
    mode: SliderMode
    /** Colour to seed the panel with (resolved RGB 0-255). */
    initialRgb: Rgb
    /**
     * Reports an edit: the CueMol colour string, its resolved RGB, and
     * whether the gesture has completed (false during a slider drag and
     * while a number is being typed).
     */
    onChange: (colorStr: string, rgb: Rgb, completed: boolean) => void
    /**
     * A typed number was given up. The panel cannot name the colour to go
     * back to: it knows `$molcol` or `red` only as an RGB.
     */
    onCancel: () => void
}

interface RowSpec {
    label: string
    min: number
    max: number
    value: number
    gradient: string
}

function rgbRows(rgb: Rgb): RowSpec[] {
    const [r, g, b] = rgb
    return [
        {
            label: 'R',
            min: 0,
            max: 255,
            value: r,
            gradient: `linear-gradient(to right, ${packToHex([0, g, b])}, ${packToHex([255, g, b])})`,
        },
        {
            label: 'G',
            min: 0,
            max: 255,
            value: g,
            gradient: `linear-gradient(to right, ${packToHex([r, 0, b])}, ${packToHex([r, 255, b])})`,
        },
        {
            label: 'B',
            min: 0,
            max: 255,
            value: b,
            gradient: `linear-gradient(to right, ${packToHex([r, g, 0])}, ${packToHex([r, g, 255])})`,
        },
    ]
}

function hsbRows(hsb: Hsb): RowSpec[] {
    const [h, s, v] = hsb
    const hueStops = [0, 60, 120, 180, 240, 300, 360]
        .map((deg) => packToHex(hsbToRgb([deg, s, v])))
        .join(', ')
    return [
        {
            label: 'H',
            min: 0,
            max: 360,
            value: h,
            gradient: `linear-gradient(to right, ${hueStops})`,
        },
        {
            label: 'S',
            min: 0,
            max: 100,
            value: s,
            gradient: `linear-gradient(to right, ${packToHex(hsbToRgb([h, 0, v]))}, ${packToHex(hsbToRgb([h, 100, v]))})`,
        },
        {
            label: 'B',
            min: 0,
            max: 100,
            value: v,
            gradient: `linear-gradient(to right, ${packToHex(hsbToRgb([h, s, 0]))}, ${packToHex(hsbToRgb([h, s, 100]))})`,
        },
    ]
}

/** One channel: gradient slider plus number box. */
const ChannelRow: React.FC<{
    row: RowSpec
    onEdit: (value: number, completed: boolean) => void
    onCancel: (start: number) => void
}> = ({ row, onEdit, onCancel }) => {
    const { inputProps, type } = useNumericDraft({
        text: String(row.value),
        min: row.min,
        max: row.max,
        live: { value: row.value, onChange: (v) => onEdit(v, false), onRevert: onCancel },
        onCommit: (v) => onEdit(v, true),
    })
    return (
        <div className="h3-color-slider-row">
            <span className="h3-color-slider-label">{row.label}</span>
            <ColorSlider
                min={row.min}
                max={row.max}
                value={row.value}
                gradient={row.gradient}
                onChange={onEdit}
            />
            <NumericInput
                small
                className="h3-color-slider-spinner"
                min={row.min}
                max={row.max}
                value={inputProps.value}
                onValueChange={(_v, text) => type(text)}
                // A stepper click is a whole edit; the text it left is committed.
                onButtonClick={inputProps.onBlur}
                onBlur={inputProps.onBlur}
                onKeyDown={inputProps.onKeyDown}
            />
        </div>
    )
}

/**
 * RGB/HSB slider panel: three gradient sliders + numeric spinners.
 */
export const RgbHsbPanel: React.FC<RgbHsbPanelProps> = ({ mode, initialRgb, onChange, onCancel }) => {
    // Working colour in the mode's native space, seeded once on mount.
    const [rgb, setRgb] = useState<Rgb>(initialRgb)
    const [hsb, setHsb] = useState<Hsb>(() => rgbToHsb(initialRgb))

    const rows = mode === 'rgb' ? rgbRows(rgb) : hsbRows(hsb)

    const withChannel = (index: number, next: number): Rgb => {
        const out: Rgb = [...(mode === 'rgb' ? rgb : hsb)]
        out[index] = next
        if (mode === 'rgb') setRgb(out)
        else setHsb(out)
        return out
    }
    const edit = (index: number, next: number, completed: boolean): void => {
        const out = withChannel(index, next)
        if (mode === 'rgb') onChange(packToHex(out), out, completed)
        else onChange(packToHsbString(out), hsbToRgb(out), completed)
    }

    return (
        <div className="h3-color-slider-panel">
            {rows.map((row, i) => (
                <ChannelRow
                    // Both modes have a "B"; an edit must not cross over.
                    key={`${mode}-${row.label}`}
                    row={row}
                    onEdit={(v, completed) => edit(i, v, completed)}
                    onCancel={(start) => {
                        withChannel(i, start)
                        onCancel()
                    }}
                />
            ))}
        </div>
    )
}
