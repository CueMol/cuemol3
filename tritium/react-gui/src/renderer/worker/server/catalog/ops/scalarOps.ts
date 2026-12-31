/**
 * @file worker/server/catalog/ops/scalarOps.ts
 * @description The radius or width a renderer draws each atom with, as ops:
 * the kind of scalar scheme, and the entries (selection and value) of the
 * paint kind. The other settings of a scheme are nested properties, which
 * `set_prop` writes (`1crn/tube1.width_scheme.lowval`).
 *
 * Entries are numbered from 1, as in `paintOps.ts`.
 */

import {
  editScalarPaint,
  listScalarPaint,
  SCALAR_SCHEME_IDS,
  setScalarScheme,
  type ScalarPaintEntry,
} from '@renderer/worker/server/services/rend/scalarScheme'
import { normalizeServiceResult } from '@renderer/worker/shared/serviceResult'
import { numbered, pickByNumber } from '@renderer/worker/shared/numbered'
import { defineOp } from '../op'
import { enumOf, integer, optional, real, rendererId, selection } from '../params'

const REND = 'Uid of a ballstick, anisou, cpk, tube or nucl renderer.'
const ENTRY_NUMBER = 'The entry\'s number in list_scalar_paint (from 1).'

export const setScalarSchemeOp = defineOp({
  name: 'set_scalar_scheme',
  description:
    'Choose what decides the sphere radius (ballstick, anisou, cpk) or the tube width (tube, nucl) of each atom, ' +
    'in angstrom. default: the numeric properties (sphr, vdwr_*, section.width and putty_*); uniform: one value; ' +
    'element: a value per element; paint: a value per selection (add_scalar_paint adds them); bfac: by B-factor; ' +
    'occ: by occupancy; dist: by the distance from the center of the molecule; atomprop: a numeric atom property. ' +
    'Returns the property the scheme is in; set_prop then sets its values, e.g. 1crn/tube1.width_scheme.lowval ' +
    '(uniform: val; element: val_C etc. and factor; bfac, occ, dist: lowval, highval, auto, curve; ' +
    'atomprop: propname, convert, factor).',
  params: {
    rendId: rendererId(REND),
    scheme: enumOf(SCALAR_SCHEME_IDS, 'The kind of scheme. It replaces the present one and its values.'),
  },
  mutates: true,
  describe: (a, n) => `Set the scalar scheme of ${n('rendId')} to ${a.scheme}`,
  expose: { tool: 'style', console: true },
  group: 'renderers',
  format: (data) => [(data as { propName: string }).propName],
  run(ctx, args, oc) {
    const res = setScalarScheme(ctx, { sceneId: oc.sceneId, rendId: args.rendId, scheme: args.scheme })
    return res.ok ? { ok: true, data: { propName: res.propName } } : normalizeServiceResult(res)
  },
})

export const listScalarPaintOp = defineOp({
  name: 'list_scalar_paint',
  description:
    'List the entries (selection and radius or width) of a renderer\'s paint scalar scheme, numbered from 1. ' +
    'An atom takes the value of the first entry that matches it, or the numeric properties when none does.',
  params: { rendId: rendererId(REND) },
  mutates: false,
  expose: { tool: 'style', console: true },
  group: 'renderers',
  format: (data) => (data as { entries: (ScalarPaintEntry & { number: number })[] }).entries.map((e) => `${e.number}  ${e.value}  ${e.selStr}`),
  run(ctx, args, oc) {
    const res = listScalarPaint(ctx, { sceneId: oc.sceneId, rendId: args.rendId })
    return res.ok ? { ok: true, data: { entries: numbered(res.entries) } } : normalizeServiceResult(res)
  },
})

export const addScalarPaint = defineOp({
  name: 'add_scalar_paint',
  description:
    'Give the atoms of a selection their own sphere radius or tube width, e.g. thicken a loop or enlarge the ' +
    'ligand atoms; the others stay as they are. A renderer on the default scheme gets a paint scheme.',
  params: {
    rendId: rendererId(REND),
    selection: selection('Which atoms. A tube takes the value of each residue\'s pivot atom (CA, P).'),
    value: real('Radius or width in angstrom, 0 or more.'),
    at: optional(integer('Insert before this entry of list_scalar_paint (from 1). Null puts it first, over the others.')),
  },
  mutates: true,
  describe: (a, n) => `Set ${a.value} for ${a.selection} in ${n('rendId')}`,
  expose: { tool: 'style', console: true },
  group: 'renderers',
  format: () => [],
  run(ctx, args, oc) {
    return normalizeServiceResult(editScalarPaint(ctx, {
      sceneId: oc.sceneId, rendId: args.rendId,
      edit: { kind: 'add', idx: (args.at ?? 1) - 1, selStr: args.selection, value: args.value },
    }))
  },
})

export const setScalarPaint = defineOp({
  name: 'set_scalar_paint',
  description: 'Change the selection or the value of one entry of a paint scalar scheme.',
  params: {
    rendId: rendererId(REND),
    number: integer(ENTRY_NUMBER),
    selection: optional(selection('New selection. Null keeps it.')),
    value: optional(real('New radius or width in angstrom. Null keeps it.')),
  },
  mutates: true,
  describe: (a, n) => `Change scalar entry ${a.number} of ${n('rendId')}`,
  expose: { tool: 'style', console: true },
  group: 'renderers',
  format: () => [],
  run(ctx, args, oc) {
    const at = { sceneId: oc.sceneId, rendId: args.rendId }
    const list = listScalarPaint(ctx, at)
    if (!list.ok) return normalizeServiceResult(list)
    const entry = pickByNumber(list.entries, args.number, 'entry', 'list_scalar_paint')
    if (typeof entry === 'string') return { ok: false, error: entry }
    return normalizeServiceResult(editScalarPaint(ctx, {
      ...at,
      edit: { kind: 'update', idx: args.number - 1, selStr: args.selection ?? entry.selStr, value: args.value ?? entry.value },
    }))
  },
})

export const removeScalarPaint = defineOp({
  name: 'remove_scalar_paint',
  description: 'Remove one entry of a paint scalar scheme.',
  params: { rendId: rendererId(REND), number: integer(ENTRY_NUMBER) },
  mutates: true,
  describe: (a, n) => `Remove scalar entry ${a.number} of ${n('rendId')}`,
  expose: { tool: 'style', console: true },
  group: 'renderers',
  format: () => [],
  run(ctx, args, oc) {
    return normalizeServiceResult(editScalarPaint(ctx, { sceneId: oc.sceneId, rendId: args.rendId, edit: { kind: 'remove', idxs: [args.number - 1] } }))
  },
})

export const SCALAR_OPS = [setScalarSchemeOp, listScalarPaintOp, addScalarPaint, setScalarPaint, removeScalarPaint]
