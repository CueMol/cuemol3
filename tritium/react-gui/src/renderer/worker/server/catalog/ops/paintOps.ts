/**
 * @file worker/server/catalog/ops/paintOps.ts
 * @description The paint entries of a colouring, the gradient nodes and electrostatic
 * surface colouring, as ops (`editOps.ts` lists them in `EDIT_OPS`).
 *
 * Each runs the service its dialog, context menu or panel commits through,
 * so a command leaves the same undo steps as the GUI.
 * Lists are numbered from 1, as the console's other lists are.
 */

import { getRendererColoringState } from '@renderer/worker/server/services/coloring/deckState'
import type { ColoringTargetKind, PaintEntryDto } from '@renderer/worker/server/services/coloring/types'
import { parseMultiGradNodes, setMultiGradNodes } from '@renderer/worker/server/services/coloring/multiGrad'
import { addPaintEntry, movePaintEntry, removePaintEntry, updatePaintEntry } from '@renderer/worker/server/services/coloring/paintCrud'
import { setRendererColoring } from '@renderer/worker/server/services/coloring/applyColoring'
import { setRendererElepotProp } from '@renderer/worker/server/services/coloring/elepotWriter'
import { normalizeServiceResult } from '@renderer/worker/shared/serviceResult'
import { numbered, pickByNumber } from '@renderer/worker/shared/numbered'
import { MOVE_DEST_PARAMS, moveTarget, moveText } from '../moveDest'
import { NO_OBJECT, NO_RENDERER } from '../errors'
import { defineOp } from '../op'
import { coloringTarget, enumOf, integer, nodeId, optional, real, rendererId, selection, string } from '../params'

// --- Paint entries ---

/** The renderer's paint entries, or why it has none. */
/** A colouring op's target, as the colouring services take it. */
interface PaintAt {
  sceneId: number
  rendId: number
  targetKind: ColoringTargetKind
}

const paintAt = (sceneId: number, args: { nodeId: number; nodeType: ColoringTargetKind }): PaintAt => ({
  sceneId,
  rendId: args.nodeId,
  targetKind: args.nodeType,
})

function paintEntries(ctx: Parameters<typeof getRendererColoringState>[0], at: PaintAt): { entries: PaintEntryDto[] } | { error: string } {
  const state = getRendererColoringState(ctx, at)
  if (!state.ok) return { error: at.targetKind === 'object' ? NO_OBJECT : NO_RENDERER }
  if (state.className !== 'PaintColoring') return { error: `That ${at.targetKind} is not coloured by paint; add_paint makes it so.` }
  return { entries: state.paintEntries }
}

export const listPaint = defineOp({
  name: 'list_paint',
  description: 'List the paint entries (selection and colour) of a renderer or an object, numbered from 1. An atom takes the colour of the first entry that matches it.',
  params: coloringTarget('whose paint to list'),
  mutates: false,
  expose: { tool: 'coloring', console: true },
  group: 'coloring',
  format: (data) => (data as { entries: { number: number; selStr: string; colorValue: string }[] }).entries.map((e) => `${e.number}  ${e.colorValue}  ${e.selStr}`),
  run(ctx, args, oc) {
    const p = paintEntries(ctx, paintAt(oc.sceneId, args))
    if ('error' in p) return { ok: false, error: p.error }
    return { ok: true, data: { entries: numbered(p.entries.map(({ selStr, colorValue }) => ({ selStr, colorValue }))) } }
  },
})

const PAINT_NUMBER = 'The entry\'s number in list_paint (from 1).'

/** Resolve a paint entry number to its zero-based index, or fail. */
function paintIndex(ctx: Parameters<typeof getRendererColoringState>[0], at: PaintAt, n: number): { entry: PaintEntryDto; count: number } | { error: string } {
  const p = paintEntries(ctx, at)
  if ('error' in p) return p
  const e = pickByNumber(p.entries, n, 'paint entry', 'list_paint')
  return typeof e === 'string' ? { error: e } : { entry: e, count: p.entries.length }
}

export const updatePaint = defineOp({
  name: 'set_paint',
  description: 'Change the selection or the colour of one paint entry.',
  params: {
    ...coloringTarget('the entry belongs to'),
    number: integer(PAINT_NUMBER),
    selection: optional(selection('New selection. Null keeps it.')),
    color: optional(string('New colour. Null keeps it.')),
  },
  mutates: true,
  describe: (a, n) => `Change paint entry ${a.number} of ${n('nodeId')}`,
  expose: { tool: 'coloring', console: true },
  group: 'coloring',
  format: () => [],
  run(ctx, args, oc) {
    const target = paintAt(oc.sceneId, args)
    const at = paintIndex(ctx, target, args.number)
    if ('error' in at) return { ok: false, error: at.error }
    return normalizeServiceResult(updatePaintEntry(ctx, {
        ...target, idx: at.entry.idx,
        selStr: args.selection ?? at.entry.selStr,
        colorValue: args.color ?? at.entry.colorValue,
      }))
  },
})

export const addPaintAt = defineOp({
  name: 'add_paint_at',
  description:
    'Insert one paint entry at a position (the paint deck\'s Add and Paste). Unlike add_paint, it ' +
    'leaves the object\'s current selection as it is.',
  params: {
    ...coloringTarget('to paint'),
    selection: selection('Which atoms the entry colours.'),
    color: string('Colour of the entry.'),
    at: optional(integer('Insert before this entry of list_paint (from 1). Null appends at the end.')),
  },
  mutates: true,
  describe: (a, n) => `Insert paint ${a.selection} ${a.color} in ${n('nodeId')}`,
  expose: { tool: 'coloring', console: true },
  group: 'coloring',
  format: () => [],
  run(ctx, args, oc) {
    const target = paintAt(oc.sceneId, args)
    const p = paintEntries(ctx, target)
    if ('error' in p) return { ok: false, error: p.error }
    const count = p.entries.length
    if (args.at !== null && (args.at < 1 || args.at > count + 1)) {
      return { ok: false, error: `at must be from 1 to ${count + 1} (list_paint has ${count}).` }
    }
    return normalizeServiceResult(addPaintEntry(ctx, { ...target, idx: args.at === null ? count : args.at - 1, selStr: args.selection, colorValue: args.color }))
  },
})

export const setMultiGradNodesOp = defineOp({
  name: 'set_multigrad_nodes',
  description:
    'Set a whole multi-colour gradient: each node a value and the colour at it, as ' +
    '"value colour; value colour; ...". Either the gradient of a map or surface renderer coloured by ' +
    'multigrad (the default), or, with gradient "coloring", that of a B-factor coloring (bfac mode; on a ' +
    'renderer, or with nodeType "object" on an object), whose values are B-factors (pLDDT for an ' +
    'AlphaFold model). An empty nodes clears the gradient (a B-factor coloring then uses its two colours).',
  params: {
    rendId: nodeId('Uid of the renderer, or of the object when nodeType is "object".', 'nodeType'),
    nodes: string('The nodes, e.g. "-1 blue; 0 white; 1 red". Empty clears the gradient.'),
    nodeType: optional(enumOf(['renderer', 'object'], 'What rendId refers to. Null is a renderer.')),
    gradient: optional(enumOf(['renderer', 'coloring'], 'Which gradient: the renderer\'s own (map / surface colouring), or its B-factor coloring\'s. Null is the renderer\'s own.')),
  },
  mutates: true,
  describe: (_a, n) => `Set the gradient of ${n('rendId')}`,
  expose: { tool: 'coloring', console: true },
  group: 'coloring',
  format: () => [],
  run(ctx, args, oc) {
    const nodes = parseMultiGradNodes(args.nodes)
    if ('error' in nodes) return { ok: false, error: `nodes: ${nodes.error}` }
    const res = setMultiGradNodes(ctx, {
      sceneId: oc.sceneId, rendId: args.rendId, nodes,
      targetKind: args.nodeType ?? 'renderer', gradient: args.gradient ?? 'renderer',
    })
    return res.ok ? { ok: true } : { ok: false, error: `The gradient could not be set: ${res.error}` }
  },
})

export const removePaint = defineOp({
  name: 'remove_paint',
  description: 'Remove one paint entry.',
  params: { ...coloringTarget('the entry belongs to'), number: integer(PAINT_NUMBER) },
  mutates: true,
  describe: (a, n) => `Remove paint entry ${a.number} of ${n('nodeId')}`,
  expose: { tool: 'coloring', console: true },
  group: 'coloring',
  format: () => [],
  run(ctx, args, oc) {
    const target = paintAt(oc.sceneId, args)
    const at = paintIndex(ctx, target, args.number)
    if ('error' in at) return { ok: false, error: at.error }
    return normalizeServiceResult(removePaintEntry(ctx, { ...target, idx: at.entry.idx }))
  },
})

export const movePaint = defineOp({
  name: 'move_paint',
  description: 'Move a paint entry to another number in the list (an atom takes the colour of the first entry that matches it).',
  params: {
    ...coloringTarget('the entry belongs to'),
    number: integer(PAINT_NUMBER),
    ...MOVE_DEST_PARAMS,
  },
  mutates: true,
  describe: (a, n) => `Move paint entry ${a.number} ${moveText(a)} on ${n('nodeId')}`,
  expose: { tool: 'coloring', console: true },
  group: 'coloring',
  format: () => [],
  run(ctx, args, oc) {
    const target = paintAt(oc.sceneId, args)
    const at = paintIndex(ctx, target, args.number)
    if ('error' in at) return { ok: false, error: at.error }
    const to = moveTarget(args, args.number - 1, at.count, 'list_paint')
    if (typeof to === 'string') return { ok: false, error: to }
    return normalizeServiceResult(movePaintEntry(ctx, { ...target, fromIdx: at.entry.idx, toIdx: to }))
  },
})

export const colorByElepot = defineOp({
  name: 'set_elepot_coloring',
  description:
    'Colour a molecular surface renderer by an electrostatic potential map (made by ' +
    'calc_elepot): red for negative, blue for positive, white between, as in the Coloring panel.',
  params: {
    rendId: rendererId('Uid of the surface renderer.'),
    map: optional(string('Name of the potential map object. Null uses the one already set, or the first in the scene.')),
    low: optional(real('Potential (kT/e) drawn in the low colour. Null keeps it.')),
    high: optional(real('Potential (kT/e) drawn in the high colour. Null keeps it.')),
  },
  mutates: true,
  describe: (_a, n) => `Colour ${n('rendId')} by potential`,
  expose: { tool: 'tools', console: true },
  group: 'coloring',
  format: () => [],
  run(ctx, args, oc) {
    const base = { sceneId: oc.sceneId, rendId: args.rendId }
    if (!setRendererColoring(ctx, { ...base, coloringId: 'paint-type-elepot' }).ok) {
      return { ok: false, error: 'Only a molecular surface renderer (molsurf, dsurface) can be coloured by potential.' }
    }
    const writes: [string, string | number][] = []
    if (args.map !== null) writes.push(['elepot', args.map])
    if (args.low !== null) writes.push(['lowpar', args.low])
    if (args.high !== null) writes.push(['highpar', args.high])
    for (const [propName, propValue] of writes) {
      if (!setRendererElepotProp(ctx, { ...base, propName, propValue }).ok) {
        return { ok: false, error: `${propName} could not be set.` }
      }
    }
    return { ok: true }
  },
})
