/**
 * @file plugins/pymol-console/worker/commands/utilCommands.ts
 * @description PyMOL's colouring helpers from `util`: `util.cba*`, `util.cnc`
 * and `util.cbc`.
 *
 * They are Python functions in PyMOL (`modules/pymol/util.py`), each a few
 * `color` calls, and figure scripts lean on them: "colour by atom with green
 * carbons" is how most PyMOL figures colour a ligand. Each is the same `color`
 * calls here (`paintSelection`), with PyMOL's colours.
 */

import { getMolChains } from '@renderer/worker/server/plugin-api/scene'
import type { CmdOutcome, PymCommand } from './types'
import { isAllSelection, isDefaulted } from './helpers'
import { moleculeSelections, molecules } from './names'
import { paintSelection } from './repCommands'
import { rainbowColour } from './colorCommands'

/** The carbon colour of each `util.cba*` helper (util.py). */
const CARBON_COLORS: Readonly<Record<string, string>> = {
  cbag: 'carbon',
  cbac: 'cyan',
  cbam: 'lightmagenta',
  cbay: 'yellow',
  cbas: 'salmon',
  cbaw: 'hydrogen',
  cbab: 'slate',
  cbao: 'brightorange',
  cbap: 'purple',
  cbak: 'pink',
}

/** PyMOL's colour cycle for `util.cbc` (util.py `_color_cycle`, by name). */
const COLOR_CYCLE = [
  'carbon', 'cyan', 'lightmagenta', 'yellow', 'salmon', 'hydrogen', 'slate', 'orange', 'lime',
  'deepteal', 'hotpink', 'yelloworange', 'violetpurple', 'grey70', 'marine', 'olive', 'smudge',
  'teal', 'dirtyviolet', 'wheat', 'deepsalmon', 'lightpink', 'aquamarine', 'paleyellow',
  'limegreen', 'skyblue', 'warmpink', 'limon', 'violet', 'bluewhite', 'greencyan', 'sand', 'forest',
]

const PARAMS = [
  { name: 'selection', default: '(all)' },
  { name: 'quiet', default: '1' },
]

/** `util.cba<x> selection`: atomic colours, with the carbons in one colour. */
function cbaCommand(name: string, carbon: string): PymCommand {
  return {
    name: `util.${name}`,
    params: PARAMS,
    mode: 'strict',
    mutates: true,
    summary: `Colour by element, with ${carbon} carbons.`,
    completions: [{ source: 'selections', description: 'selection', suffix: '' }],
    async run(ctx, args, cc) {
      const s = args.selection
      const rest = await paintSelection(ctx, cc, 'atomic', `(${s}) and not elem C`)
      // A selection of carbons alone leaves nothing for the first call.
      const carbons = await paintSelection(ctx, cc, carbon, `elem C and (${s})`)
      return rest.ok || carbons.ok ? { ok: true } : carbons
    },
  }
}

const cnc: PymCommand = {
  name: 'util.cnc',
  params: PARAMS,
  mode: 'strict',
  mutates: true,
  summary: 'Colour the non-carbon atoms by element, leaving the carbons as they are.',
  completions: [{ source: 'selections', description: 'selection', suffix: '' }],
  run(ctx, args, cc) {
    return paintSelection(ctx, cc, 'atomic', `(${args.selection}) and not elem C`)
  },
}

const cbc: PymCommand = {
  name: 'util.cbc',
  params: [
    { name: 'selection', default: '(all)' },
    { name: 'first_color', default: '7' },
    { name: 'quiet', default: '1' },
    { name: 'legacy', default: '0' },
  ],
  mode: 'strict',
  mutates: true,
  summary: 'Colour each chain differently, in PyMOL\'s colour cycle.',
  completions: [{ source: 'selections', description: 'selection', suffix: '' }],
  async run(ctx, args, cc): Promise<CmdOutcome> {
    const sels = moleculeSelections(ctx, cc.sceneId, args.selection)
    if (!sels.ok) return sels
    // The chains in the order PyMOL's get_chains lists them: molecule by molecule.
    const chains: string[] = []
    for (const { obj } of sels.items) {
      const res = getMolChains(ctx, { sceneId: cc.sceneId, molId: obj.uid })
      for (const c of res.ok ? res.chains : []) if (!chains.includes(c.name)) chains.push(c.name)
    }
    let last: CmdOutcome = { ok: true }
    for (const [i, chain] of chains.entries()) {
      const colour = COLOR_CYCLE[i % COLOR_CYCLE.length]
      const name = chain === '' || chain.includes(' ') ? `"${chain}"` : chain
      last = await paintSelection(ctx, cc, colour, `chain ${name} and (${args.selection})`)
      if (!last.ok) return last
    }
    return last
  },
}

/** `util.rainbow` / `util.chainbow`: blue-to-red by residue, over the molecule or each chain. */
function rainbowCommand(name: 'rainbow' | 'chainbow'): PymCommand {
  return {
    name: `util.${name}`,
    params: name === 'rainbow'
      ? [{ name: 'selection', default: '(all)' }, { name: 'reverse', default: '0' }]
      : [{ name: 'selection', default: '(all)' }, { name: 'palette', default: 'rainbow' }, { name: 'quiet', default: '1' }],
    mode: 'strict',
    mutates: true,
    summary: name === 'rainbow' ? 'Colour blue to red along the chain.' : 'Colour each chain blue to red.',
    completions: [{ source: 'objects', description: 'object', suffix: '' }],
    run(ctx, args, cc) {
      if (args.reverse !== undefined && !isDefaulted(args.reverse, '0')) cc.warn(`util.${name}: reverse is ignored (not supported)`)
      if (args.palette !== undefined && !isDefaulted(args.palette, 'rainbow')) cc.warn(`util.${name}: palette is ignored (rainbow only)`)
      return rainbowColour(ctx, cc, args.selection, name === 'chainbow')
    },
  }
}

/** `util.color_objs selection`: each object its own colour, in PyMOL's colour cycle. */
const colorObjs: PymCommand = {
  name: 'util.color_objs',
  params: [{ name: 'selection', default: 'all' }, { name: 'quiet', default: '1' }],
  mode: 'strict',
  mutates: true,
  summary: 'Colour each object differently, in PyMOL\'s colour cycle.',
  completions: [{ source: 'selections', description: 'selection', suffix: '' }],
  async run(ctx, args, cc): Promise<CmdOutcome> {
    const whole = isAllSelection(args.selection)
    let last: CmdOutcome = { ok: true }
    for (const [i, obj] of molecules(ctx, cc.sceneId).entries()) {
      const sel = whole ? obj.name : `${obj.name} and (${args.selection})`
      last = await paintSelection(ctx, cc, COLOR_CYCLE[i % COLOR_CYCLE.length], sel)
      if (!last.ok) return last
    }
    return last
  },
}

/** `util.performance`: PyMOL's speed-versus-quality presets; CueMol has its own, so nothing changes. */
const performance: PymCommand = {
  name: 'util.performance',
  params: [{ name: 'mode', default: '0' }],
  mode: 'strict',
  mutates: false,
  summary: 'Accepted for scripts; CueMol keeps its own quality settings.',
  run(_ctx, _args, cc) {
    cc.warn('util.performance: CueMol keeps its own quality settings; nothing changed')
    return { ok: true }
  },
}

export const UTIL_COMMANDS: PymCommand[] = [
  ...Object.entries(CARBON_COLORS).map(([name, carbon]) => cbaCommand(name, carbon)),
  cnc,
  cbc,
  rainbowCommand('rainbow'),
  rainbowCommand('chainbow'),
  colorObjs,
  performance,
]
