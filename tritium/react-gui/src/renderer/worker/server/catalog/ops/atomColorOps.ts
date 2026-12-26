/**
 * @file worker/server/catalog/ops/atomColorOps.ts
 * @description Ops that give atoms their own colour: a molecule's coloring
 * set to a PerAtomColoring table (C++ `importers::PerAtomColoring`), which
 * its renderers read through `$molcol`.
 *
 * PyMOL keeps a colour per atom, shared by every representation; the console
 * dialects write it through these ops (they are not tools or native console
 * commands). Each call builds a new table -- from the molecule's current one,
 * or the first time from its current colouring -- and sets it as the
 * molecule's `coloring` property, so the change is one property edit for
 * undo and redraw, and the old table is left as it was.
 */

import type { MolCoord } from '@cuemol/core/src/wrappers/MolCoord'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver'
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel'
import { makeColor } from '@renderer/worker/server/services/helpers/makeColor'
import { getObjectColoringClassName } from '@renderer/worker/server/services/coloring/colorTargets'
import { getSelHitCount } from '@renderer/worker/server/services/select/getSelHitCount'
import { NO_OBJECT } from '../errors'
import { defineOp } from '../op'
import type { OpContext, OpOutcome } from '../op'
import { boolean, color, enumOf, objectId, optional, real, selection, string } from '../params'
import { asMolCoordOrNull } from '@renderer/worker/server/services/helpers/wrapperCast'

/** The C++ class name of the per-atom table. */
export const PER_ATOM_COLORING = 'PerAtomColoring'

/** The scripting methods of a PerAtomColoring (PerAtomColoring.qif). */
interface PerAtomColoringObj {
  initFrom(mol: MolCoord): void
  copyFrom(mol: MolCoord, src: PerAtomColoringObj): void
  paint(mol: MolCoord, sel: unknown, col: unknown): void
  paintBy(mol: MolCoord, sel: unknown, what: string, min: number, max: number, colors: string, perChain: boolean): void
  getColorCode(mol: MolCoord, sel: unknown): number
}

/**
 * A new table for the molecule: a copy of its current one, or the first time
 * one made from its current colouring (non-carbons of the CueMol default
 * paint left to their element colours).
 */
export function newAtomTable(ctx: WorkerContext, mol: MolCoord): PerAtomColoringObj {
  const table = ctx.svc.createObj(PER_ATOM_COLORING) as unknown as PerAtomColoringObj
  if (getObjectColoringClassName(mol) === PER_ATOM_COLORING) {
    table.copyFrom(mol, (mol as unknown as { coloring: PerAtomColoringObj }).coloring)
  } else {
    table.initFrom(mol)
  }
  return table
}

/** Set a table as the molecule's own colouring (a property edit: undo and redraw). */
export function setAtomTable(mol: MolCoord, table: PerAtomColoringObj): void {
  ;(mol as unknown as { coloring: unknown }).coloring = table
}

/** The molecule and the compiled selection, or why not. */
function target(
  ctx: WorkerContext,
  oc: OpContext,
  objId: number,
  selStr: string,
): { ok: true; mol: MolCoord; sel: unknown } | { ok: false; error: string } {
  const scene = getSceneOrNull(ctx, oc.sceneId)
  if (!scene) return { ok: false, error: 'The scene could not be read.' }
  const mol = asMolCoordOrNull(scene.getObject(objId))
  if (!mol) return { ok: false, error: NO_OBJECT }
  const expr = selStr.trim() === '' ? '*' : selStr
  const sel = makeSel(ctx, expr, oc.sceneId)
  if (!sel) return { ok: false, error: 'That selection could not be read. Check it with count_selection.' }
  const hits = getSelHitCount(ctx, { sceneId: oc.sceneId, molId: objId, selStr: expr }).count
  if (hits === null) return { ok: false, error: 'That selection could not be read. Check it with count_selection.' }
  return { ok: true, mol, sel }
}

const setAtomColors = defineOp({
  name: 'set_atom_colors',
  description:
    "Give the selected atoms of a molecule their own colour, shared by every renderer that follows the molecule's colouring ($molcol).",
  params: {
    objId: objectId('The molecule.', 'MolCoord'),
    selection: selection('Which atoms. Empty for all.'),
    color: optional(color('Colour as hex ("#FF0000") or a CueMol colour name; null only makes the table (from the current colouring) when the molecule has none.')),
  },
  mutates: true,
  describe: (a, n) => `Colour ${a.selection || 'all'} of ${n('objId')} ${a.color ?? 'per atom'}`,
  expose: { tool: false, console: false },
  group: 'coloring',
  run(ctx, args, oc): OpOutcome {
    const t = target(ctx, oc, args.objId, args.selection)
    if (!t.ok) return t
    // No colour: only make sure the molecule has a table.
    if (args.color === null && getObjectColoringClassName(t.mol) === PER_ATOM_COLORING) return { ok: true }
    const table = newAtomTable(ctx, t.mol)
    if (args.color !== null) {
      const col = makeColor(ctx, args.color, oc.sceneId)
      if (!col) return { ok: false, error: `Unknown colour "${args.color}".` }
      table.paint(t.mol, t.sel, col)
    }
    setAtomTable(t.mol, table)
    return { ok: true }
  },
})

const setAtomColorsBy = defineOp({
  name: 'set_atom_colors_by',
  description:
    'Colour the selected atoms of a molecule by a value, spreading a list of colours (RGB interpolation) ' +
    'from minimum to maximum: B-factor (b), occupancy (q), residue order (resi) or atom order (count).',
  params: {
    objId: objectId('The molecule.', 'MolCoord'),
    selection: selection('Which atoms. Empty for all.'),
    by: enumOf(['b', 'q', 'resi', 'count'] as const, 'The value coloured by.'),
    colors: string('Colours from low to high, comma-separated (hex or CueMol names).'),
    minimum: optional(real('For b / q: the value of the first colour; null for the atoms\' own lowest.')),
    maximum: optional(real('For b / q: the value of the last colour; null for the atoms\' own highest.')),
    perChain: optional(boolean('For resi / count: start the order again in each chain.')),
  },
  mutates: true,
  describe: (a, n) => `Colour ${a.selection || 'all'} of ${n('objId')} by ${a.by}`,
  expose: { tool: false, console: false },
  group: 'coloring',
  run(ctx, args, oc): OpOutcome {
    const t = target(ctx, oc, args.objId, args.selection)
    if (!t.ok) return t
    const table = newAtomTable(ctx, t.mol)
    table.paintBy(t.mol, t.sel, args.by, args.minimum ?? Number.NaN, args.maximum ?? Number.NaN, args.colors, args.perChain ?? false)
    setAtomTable(t.mol, table)
    return { ok: true }
  },
})

const getAtomColor = defineOp({
  name: 'get_atom_color',
  description: "The colour the molecule's own colouring gives the first atom a selection matches (#RRGGBB), or null when it matches none.",
  params: {
    objId: objectId('The molecule.', 'MolCoord'),
    selection: selection('Which atom: the first one matched.'),
  },
  mutates: false,
  describe: (a, n) => `Read the colour of ${a.selection} in ${n('objId')}`,
  expose: { tool: false, console: false },
  group: 'coloring',
  run(ctx, args, oc): OpOutcome {
    const t = target(ctx, oc, args.objId, args.selection)
    if (!t.ok) return t
    // A table made from the current colouring when the molecule has none yet (not set on it).
    const code = newAtomTable(ctx, t.mol).getColorCode(t.mol, t.sel)
    const color = code < 0 ? null : `#${code.toString(16).padStart(6, '0').toUpperCase()}`
    return { ok: true, data: { color } }
  },
})

export const ATOM_COLOR_OPS = [setAtomColors, setAtomColorsBy, getAtomColor]
