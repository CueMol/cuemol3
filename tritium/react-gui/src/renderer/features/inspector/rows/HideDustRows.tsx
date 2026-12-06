/**
 * @file features/inspector/rows/HideDustRows.tsx
 * @description The "Hide dust" block of the isosurf and contour renderers
 * (the contour's `dust_metric` enum has the two metrics by size only, and
 * the metric row offers what the enum has).
 *
 * A block rather than rows because its switch is not a property: dust is on
 * while `dust_size` is above 0 (the C++ "off" value). Turning it on writes
 * ChimeraX's default size (`HIDE_DUST_DEFAULT_SIZE`), turning it off resets
 * `dust_size` to its default 0; the size and the metric are edited only while
 * it is on.
 */

import React from 'react'
import { PropertyField, SwitchField } from '@renderer/h3-kit/form'
import { NumInputRow } from './NumInputRow'
import { MappedEnumRow } from './MappedEnumRow'
import type { CustomRowProps } from '@renderer/features/inspector/schema/types'

/** The size written when dust is switched on (ChimeraX `surface dust` default). */
export const HIDE_DUST_DEFAULT_SIZE = 5

/** Display labels of the `dust_metric` enum (raw C++ ids stay the values). */
const DUST_METRIC_LABELS: Record<string, string> = {
  size: 'Size',
  area: 'Area',
  volume: 'Volume',
  size_rank: 'Largest N by size',
  area_rank: 'Largest N by area',
  volume_rank: 'Largest N by volume',
}
const DUST_METRIC_ORDER = ['size', 'area', 'volume', 'size_rank', 'area_rank', 'volume_rank']

/** The unit of `dust_size` under a metric (the rank metrics count pieces). */
const DUST_UNITS: Record<string, string> = { size: 'Å', area: 'Å²', volume: 'Å³' }

export const HideDustRows: React.FC<CustomRowProps> = ({ ctx, onSet, onReset, disabled }) => {
  const size = ctx.get('dust_size')
  const metric = ctx.get('dust_metric')
  if (!size || !metric) return null

  const on = Number(size.value) > 0
  const metricId = String(metric.value)

  const toggle = (next: boolean): void => {
    if (next) onSet(size.key, size.type, HIDE_DUST_DEFAULT_SIZE)
    else onReset(size.key)
  }

  return (
    <>
      <PropertyField label="Hide dust" inline>
        <SwitchField checked={on} onChange={toggle} disabled={disabled || size.readonly} />
      </PropertyField>
      <NumInputRow
        // the row keeps a local draft: remount it when the committed value moves
        key={`dust-size-${String(size.value)}`}
        entry={size}
        label="Dust size"
        onSet={onSet}
        onReset={onReset}
        // The upper bound only has to stay out of the way: the field clamps
        // typed values to it, and a volume in A^3 grows fast.
        min={0}
        max={1e9}
        step={metricId.endsWith('_rank') ? 1 : 0.5}
        unit={DUST_UNITS[metricId]}
        disabled={disabled || !on}
      />
      <MappedEnumRow
        entry={metric}
        label="Dust metric"
        labels={DUST_METRIC_LABELS}
        options={DUST_METRIC_ORDER}
        onSet={onSet}
        onReset={onReset}
        disabled={disabled || !on}
      />
    </>
  )
}
