/**
 * @file features/inspector/schema/shared/vdwRadii.ts
 * @description The per-element van der Waals radius rows.
 *
 * UXP's `propeditor-radii-common` "Atom radii" groupbox, shared by every
 * renderer that sizes atoms by element: CPK draws spheres of these radii, the
 * direct-surface renderers roll a probe over them.
 *
 * They differ only in whether the value previews while dragging -- a sphere
 * radius is cheap to redraw, a surface is not -- so `realtime` is the
 * parameter.
 */

import type { NumRowDef } from '@renderer/features/inspector/schema/types'

/** Element order of the UXP "Atom radii" tab. */
const ELEMENTS: { el: string; label: string }[] = [
  { el: 'C', label: 'Carbon' },
  { el: 'N', label: 'Nitrogen' },
  { el: 'O', label: 'Oxygen' },
  { el: 'S', label: 'Sulfur' },
  { el: 'P', label: 'Phosphorus' },
  { el: 'H', label: 'Hydrogen' },
  { el: 'X', label: 'Others' },
]

/**
 * The seven radius rows, of the properties `<prefix>C`, `<prefix>N`, ... UXP bounds: 0 to 3 A by 0.05, shown to 2
 * decimals.
 */
export function vdwRadiiRows(opts: { realtime: boolean; prefix?: string }): NumRowDef[] {
  return ELEMENTS.map(({ el, label }) => ({
    kind: 'num',
    key: `${opts.prefix ?? 'vdwr_'}${el}`,
    label,
    min: 0,
    max: 3,
    step: 0.05,
    fineSnap: 0.01,
    coarseSnap: 0.5,
    decimals: 2,
    unit: 'Å',
    realtime: opts.realtime,
  }))
}
