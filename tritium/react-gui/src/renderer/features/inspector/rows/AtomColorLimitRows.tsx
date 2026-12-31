/**
 * @file features/inspector/rows/AtomColorLimitRows.tsx
 * @description The "Color only near atoms" block of the isosurf renderer,
 * shown while the surface is coloured by a molecule.
 *
 * A block rather than rows because its switch is not a property: the limit is
 * on while `colormol_range` is above 0 (0 is C++'s "no limit"). Turning it on
 * writes ChimeraX's default distance, turning it off resets the property.
 * While it is off the distance shows what switching on starts at, not the 0.
 */

import React from 'react'
import { PropertyField, SwitchField } from '@renderer/h3-kit/form'
import { NumRow } from './NumRow'
import type { CustomRowProps } from '@renderer/features/inspector/schema/types'

/** The distance written when the limit is switched on (ChimeraX `color zone` default, angstrom). */
const DEFAULT_DISTANCE = 2

export const AtomColorLimitRows: React.FC<CustomRowProps> = ({ ctx, onSet, onReset, disabled }) => {
  const range = ctx.get('colormol_range')
  if (!range || ctx.value('colormode') !== 'molecule') return null

  const on = Number(range.value) > 0
  const toggle = (next: boolean): void => {
    if (next) onSet(range.key, range.type, DEFAULT_DISTANCE)
    else onReset(range.key)
  }

  return (
    <>
      <PropertyField label="Color only near atoms" inline>
        <SwitchField checked={on} onChange={toggle} disabled={disabled || range.readonly} />
      </PropertyField>
      <NumRow
        entry={on ? range : { ...range, value: DEFAULT_DISTANCE }}
        label="Color distance"
        onSet={onSet}
        onReset={onReset}
        // Above 0: the switch turns the limit off, not the bottom of the drag.
        min={0.1}
        max={10}
        step={0.1}
        decimals={1}
        unit="Å"
        disabled={disabled || !on}
      />
    </>
  )
}
