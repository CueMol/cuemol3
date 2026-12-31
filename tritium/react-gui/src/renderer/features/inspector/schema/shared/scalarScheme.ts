/**
 * @file features/inspector/schema/shared/scalarScheme.ts
 * @description The rows of a renderer's scalar scheme: what decides the
 * sphere radius or tube width of each atom (C++ `ScalarScheme`).
 *
 * The scheme is a nested object, so its values are ordinary dot-path rows
 * (`width_scheme.lowval`). Which rows apply follows the kind of scheme
 * (`scalarKind`).
 *
 * A tube's `putty_*` settings are the older way to say "by B-factor". They
 * stay editable here for a scene that has them, as one more kind.
 */

import { scalarAtomPropWarning, scalarPaintBlock, scalarSchemeSelect } from '@renderer/features/inspector/rows/ScalarSchemeRows'
import { scalarKind, type ScalarKind, type ScalarSchemeRowsOptions } from './scalarKind'
import type { Predicate, PropRowDef } from '@renderer/features/inspector/schema/types'
import { vdwRadiiRows } from './vdwRadii'

const isKind = (prop: string, ...kinds: ScalarKind[]): Predicate =>
  (ctx) => {
    const kind = scalarKind(ctx, prop)
    return kind !== null && kinds.includes(kind)
  }

/**
 * The scheme gives every atom a value, so the renderer's own numeric property
 * has no effect. (`paint` and `atomprop` leave atoms to it.)
 */
export const scalarCoversAll = (prop: string): Predicate =>
  isKind(prop, 'uniform', 'element', 'bfac', 'occ', 'dist')

const AUTO_LABELS: Record<string, string> = {
  mol: 'Auto (whole molecule)',
  rend: 'Auto (drawn atoms)',
  pivot: 'Auto (drawn residues)',
  none: 'Manual',
}
const CURVE_LABELS: Record<string, string> = { linear: 'Linear', mean: 'Bent at the mean' }
const CONVERT_LABELS: Record<string, string> = { none: 'Used as it is', linear: 'Mapped to a range' }

/** The kind selector and, below it, the settings of the kind chosen. */
export function scalarSchemeRows(opts: ScalarSchemeRowsOptions): PropRowDef[] {
  const { prop, quantity, residues } = opts
  const Quantity = quantity === 'radius' ? 'Radius' : 'Width'
  const key = (child: string): string => `${prop}.${child}`
  const value = (child: string, label: string): PropRowDef => ({
    kind: 'num', key: key(child), label, min: 0, max: 3, step: 0.05, fineSnap: 0.01, coarseSnap: 0.5, decimals: 2, unit: 'Å',
  })
  const number = (child: string, label: string, min = -1e6): PropRowDef => ({
    kind: 'numInput', key: key(child), label, min, max: 1e6, step: 1,
  })
  const manual: Predicate = (ctx) => ctx.value(key('auto')) === 'none'
  const automatic: Predicate = (ctx) => !manual(ctx)

  return [
    scalarSchemeSelect(opts),
    scalarPaintBlock(prop, Quantity),
    { kind: 'group', visibleWhen: isKind(prop, 'uniform'), rows: [value('val', Quantity)] },
    {
      kind: 'group',
      visibleWhen: isKind(prop, 'element'),
      rows: [
        ...vdwRadiiRows({ realtime: false, prefix: key('val_') }),
        { kind: 'num', key: key('factor'), label: 'Scale', min: 0, max: 3, step: 0.05, fineSnap: 0.01, coarseSnap: 0.5, decimals: 2 },
      ],
    },
    {
      kind: 'group',
      visibleWhen: isKind(prop, 'atomprop'),
      rows: [
        { kind: 'text', key: key('propname'), label: 'Atom property', placeholder: 'name' },
        scalarAtomPropWarning(prop),
        { kind: 'mappedEnum', key: key('convert'), label: 'Value', labels: CONVERT_LABELS, options: ['none', 'linear'] },
        number('factor', 'Multiplied by', 0),
      ],
    },
    {
      kind: 'group',
      visibleWhen: (ctx) =>
        isKind(prop, 'bfac', 'occ', 'dist')(ctx) ||
        (isKind(prop, 'atomprop')(ctx) && ctx.value(key('convert')) === 'linear'),
      rows: [
        {
          kind: 'mappedEnum',
          key: key('auto'),
          label: 'Range',
          labels: AUTO_LABELS,
          options: residues ? ['mol', 'rend', 'pivot', 'none'] : ['mol', 'rend', 'none'],
        },
        { kind: 'group', visibleWhen: manual, rows: [number('lowpar', 'Range low'), number('highpar', 'Range high')] },
        // The mean is known only for a range taken from the atoms.
        {
          kind: 'mappedEnum',
          key: key('curve'),
          label: 'Curve',
          labels: CURVE_LABELS,
          options: ['linear', 'mean'],
          visibleWhen: automatic,
        },
        value('lowval', `Low ${quantity}`),
        {
          kind: 'group',
          visibleWhen: (ctx) => automatic(ctx) && ctx.value(key('curve')) === 'mean',
          rows: [value('midval', `${Quantity} at the mean`)],
        },
        value('highval', `High ${quantity}`),
      ],
    },
  ]
}

/** Shown under a kind that leaves some atoms to the renderer's numbers. */
export const scalarHasRest = (prop: string): Predicate => isKind(prop, 'paint', 'atomprop')

/** The putty rows show while the putty settings are what decides the width. */
export const puttyInEffect = (prop: string): Predicate => isKind(prop, 'putty')
