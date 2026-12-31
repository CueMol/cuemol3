/**
 * @file plugins/pymol-console/worker/commands/editCommands.ts
 * @description `create`, `extract` and `remove`: moving atoms between objects.
 *
 * PyMOL scripts make a new object of part of a structure (`create lig, organic`,
 * `extract S2, spike and chain B+C`) and then name it in every line after, so
 * a script that skips these loses everything that follows. CueMol has no
 * single op for it, but the parts exist: `copy_node` / `paste_node` duplicate
 * the molecule (its atoms travel in the XML, so the copy is independent) and
 * `delete_atoms` cuts the copy down to the selection -- and, for `extract`,
 * cuts the selection out of the source.
 */

import { getSelHitCount } from '@renderer/worker/server/plugin-api/scene'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import type { CmdContext, CmdOutcome, PymCommand } from './types'
import { setAtomVdw } from './ballSettings'
import { duplicateObject } from './objects'
import { isDefaulted, runOp } from './helpers'
import { moleculeSelections, molecules, resolveObjects } from './names'
import type { MoleculeSelection } from './names'
import { setGroup } from './scopedSelections'

/** The molecules a selection matches at least one atom of. */
function hitMolecules(ctx: WorkerContext, sceneId: number, selection: string): MoleculeSelection[] | CmdOutcome {
  const sels = moleculeSelections(ctx, sceneId, selection)
  if (!sels.ok) return sels
  return sels.items.filter((it) => (getSelHitCount(ctx, { sceneId, molId: it.obj.uid, selStr: it.selStr }).count ?? 0) > 0)
}

/**
 * Copy the atoms `selection` matches into a new object `name`, and with
 * `extract` remove them from where they were.
 */
async function copyAtoms(
  ctx: WorkerContext,
  cc: CmdContext,
  cmd: 'create' | 'extract',
  name: string,
  selection: string,
): Promise<CmdOutcome> {
  if (!/^[A-Za-z0-9_.+-]+$/.test(name)) return { ok: false, error: `Error: "${name}" is not a usable object name` }
  const hits = hitMolecules(ctx, cc.sceneId, selection)
  if (!Array.isArray(hits)) return hits
  if (hits.length === 0) return { ok: false, error: `Error: ${cmd}: the selection matches no atom` }
  if (resolveObjects(ctx, cc.sceneId, name).some((o) => o.name === name)) {
    return { ok: false, error: `Error: ${cmd}: an object named "${name}" already exists` }
  }
  // PyMOL puts the atoms of several objects into one. CueMol's copy works on
  // one molecule, and models of one assembly share chain and residue numbers,
  // so each source gives an object of its own (`<name>_<source>`; distinct, as
  // a selection reaches another molecule by its name), and `name` becomes a
  // group of them (selections, enable / disable, delete).
  const made: number[] = []
  for (const { obj, selStr } of hits) {
    const partName = hits.length === 1 ? name : `${name}_${obj.name}`
    const copy = await duplicateObject(ctx, cc, obj, partName)
    if (!copy) return { ok: false, error: `Error: ${cmd}: could not make "${partName}"` }
    made.push(copy.uid)
    // The selection was translated for the source, so it reads the same in the copy.
    const kept = await runOp(ctx, cc, 'delete_atoms', { objId: copy.uid, selection: `not (${selStr})` })
    if (!kept.ok && selStr !== '*') return { ok: false, error: `Error: ${cmd}: could not cut "${partName}" down to the selection` }
    if (cmd === 'extract') {
      const cut = await runOp(ctx, cc, 'delete_atoms', { objId: obj.uid, selection: selStr })
      if (!cut.ok) return { ok: false, error: `Error: extract: could not remove the atoms from "${obj.name}"` }
    }
  }
  if (made.length > 1) setGroup(cc.sceneId, name, made)
  return { ok: true }
}

/** PyMOL's create / extract signature (editing.py), the arguments past selection only accepted. */
function copyCommand(cmd: 'create' | 'extract'): PymCommand {
  return {
    name: cmd,
    params: [
      { name: 'name' },
      { name: 'selection' },
      { name: 'source_state', default: '0' },
      { name: 'target_state', default: '0' },
      ...(cmd === 'create' ? [{ name: 'discrete', default: '0' }] : []),
      { name: 'zoom', default: '-1' },
      { name: 'quiet', default: '1' },
    ],
    mode: 'legacy',
    mutates: true,
    summary:
      cmd === 'create'
        ? 'Make a new object of the atoms a selection matches (one source object).'
        : 'Move the atoms a selection matches into a new object (one source object).',
    completions: [null, { source: 'selections', description: 'selection', suffix: '' }],
    run(ctx, args, cc) {
      for (const [arg, def] of [['source_state', '0'], ['target_state', '0'], ['discrete', '0']] as const) {
        if (args[arg] !== undefined && !isDefaulted(args[arg], def)) cc.warn(`${cmd}: ${arg} is ignored (not supported)`)
      }
      return copyAtoms(ctx, cc, cmd, args.name.trim(), args.selection)
    },
  }
}

const remove: PymCommand = {
  name: 'remove',
  params: [
    { name: 'selection' },
    { name: 'quiet', default: '1' },
  ],
  mode: 'strict',
  mutates: true,
  summary: 'Delete the atoms a selection matches, from every molecule.',
  completions: [{ source: 'selections', description: 'selection', suffix: '' }],
  async run(ctx, args, cc) {
    const hits = hitMolecules(ctx, cc.sceneId, args.selection)
    if (!Array.isArray(hits)) return hits
    // PyMOL removes nothing quietly when nothing matches.
    for (const { obj, selStr } of hits) {
      const res = await runOp(ctx, cc, 'delete_atoms', { objId: obj.uid, selection: selStr })
      if (!res.ok) return { ok: false, error: `Error: could not remove atoms from "${obj.name}"` }
    }
    return { ok: true }
  },
}

/** PyMOL's secondary-structure letters, as set_secondary_structure's types. */
const SS_TYPES: Readonly<Record<string, 'helix' | 'strand' | 'coil'>> = { H: 'helix', S: 'strand', L: 'coil', '': 'coil' }

/** `vdw=1.0` or `vdw=vdw*0.5`: the radius, or what to do to it; null for anything else. */
function readVdw(expression: string): number | ((r: number) => number) | null {
  const m = /^\s*vdw\s*=\s*(?:vdw\s*([-+*/])\s*)?(\d*\.?\d+(?:e[-+]?\d+)?|\d+\.)\s*;?\s*$/i.exec(expression)
  if (!m) return null
  const n = Number(m[2])
  switch (m[1]) {
    case '*': return (r) => r * n
    case '/': return n === 0 ? null : (r) => r / n
    case '+': return (r) => r + n
    case '-': return (r) => r - n
    default: return n
  }
}

/**
 * `alter selection, expression`: the assignments CueMol has an edit for --
 * `ss='H'` (set_secondary_structure) and `chain='B'` (rename_chain), one
 * constant each, and `vdw=1.0` or `vdw=vdw*0.5` (+ - * /), the radius of the
 * spheres (ballSettings.ts). An expression of anything else (`b`, `resi` from
 * a formula) is Python here, skipped with the reason.
 */
const alter: PymCommand = {
  name: 'alter',
  params: [{ name: 'selection' }, { name: 'expression' }, { name: 'quiet', default: '1' }, { name: 'space', default: '' }],
  // PyMOL reads alter as LITERAL1 (parsing.py): everything after the
  // selection is the expression, `ss='H'` included.
  mode: 'literal1',
  mutates: true,
  summary: "Change atoms' properties: ss='H|S|L', chain='X' and vdw=1.0 (or vdw=vdw*0.5) are supported.",
  completions: [{ source: 'selections', description: 'selection', suffix: ', ' }],
  async run(ctx, args, cc) {
    const vdw = readVdw(args.expression)
    if (vdw !== null) {
      const hits = hitMolecules(ctx, cc.sceneId, args.selection)
      if (!Array.isArray(hits)) return hits
      for (const { obj, selStr } of hits) {
        const res = await setAtomVdw(ctx, cc, obj.uid, selStr, vdw)
        if (!res.ok) return res
      }
      return { ok: true }
    }
    // The quotes are Python's; the argument reader may have taken them off already.
    const m = /^\s*(ss|chain)\s*=\s*(['"]?)(.*?)\2\s*$/.exec(args.expression)
    if (!m) {
      const what = /^\s*(\w+)/.exec(args.expression)?.[1] ?? args.expression.trim()
      return { ok: false, error: `Error: alter: changing "${what}" is not supported (ss, chain and vdw are)`, unsupported: true }
    }
    const [, field, , value] = m
    const hits = hitMolecules(ctx, cc.sceneId, args.selection)
    if (!Array.isArray(hits)) return hits
    for (const { obj, selStr } of hits) {
      if (field === 'ss') {
        const type = SS_TYPES[value.toUpperCase()]
        if (type === undefined) return { ok: false, error: `Error: alter: ss must be 'H', 'S' or 'L', not '${value}'` }
        const res = await runOp(ctx, cc, 'set_secondary_structure', {
          objId: obj.uid, selection: selStr, type,
        })
        if (!res.ok) return { ok: false, error: `Error: alter: could not set the secondary structure of "${obj.name}"` }
      } else {
        if (value === '') return { ok: false, error: 'Error: alter: a chain needs a name' }
        const res = await runOp(ctx, cc, 'rename_chain', { objId: obj.uid, selection: selStr, chain: value })
        if (!res.ok) return { ok: false, error: `Error: alter: could not rename the chain in "${obj.name}"` }
      }
    }
    return { ok: true }
  },
}

/** A number as C's `%02d` writes it (PyMOL's symexp names: `-1` stays `-1`). */
function pad2(n: number): string {
  return n < 0 ? String(n) : String(n).padStart(2, '0')
}

/** A symmetry mate as `get_symmetry_mates` returns it. */
interface Mate {
  op: number
  t: [number, number, number]
  matrix: string
}

/**
 * `symexp prefix, object, selection, cutoff`: each crystal symmetry mate of
 * the object with an atom within cutoff of the selection becomes an object
 * of its own, a copy of the whole object (renderers and colours too) moved
 * onto the mate.
 *
 * Named as PyMOL names them: the prefix, the operator's index and the lattice
 * translation, two digits each (`sym01000100`). The operators are numbered in
 * CueMol's space group table (CCP4's order), which need not be PyMOL's, so a
 * name can differ from the one PyMOL gives the same mate; scripts name the
 * mates by the prefix and operator (`tetramer01`), which PyMOL completes.
 */
const symexp: PymCommand = {
  name: 'symexp',
  params: [
    { name: 'prefix' },
    { name: 'object' },
    { name: 'selection' },
    { name: 'cutoff' },
    { name: 'segi', default: '0' },
    { name: 'quiet', default: '1' },
  ],
  mode: 'legacy',
  mutates: true,
  summary: 'Make objects of the crystal symmetry mates that come within cutoff of a selection.',
  completions: [null, { source: 'objects', description: 'object', suffix: ', ' }, { source: 'selections', description: 'selection', suffix: ', ' }],
  async run(ctx, args, cc) {
    if (!isDefaulted(args.segi, '0')) cc.warn('symexp: segi is ignored (not supported)')
    const prefix = args.prefix.trim()
    if (!/^[A-Za-z0-9_.+-]+$/.test(prefix)) return { ok: false, error: `Error: "${prefix}" is not a usable object name` }
    const cutoff = Number(args.cutoff)
    if (!Number.isFinite(cutoff) || cutoff <= 0) return { ok: false, error: `Error: symexp: cutoff must be a positive distance` }
    const objs = molecules(ctx, cc.sceneId, args.object.trim())
    if (objs.length !== 1) return { ok: false, error: `Error: symexp: "${args.object.trim()}" is not one molecule` }
    const obj = objs[0]
    const sels = moleculeSelections(ctx, cc.sceneId, args.selection)
    if (!sels.ok) return sels
    const item = sels.items.find((it) => it.obj.uid === obj.uid)
    if (!item) return { ok: false, error: `Error: symexp: the selection has no atom in "${obj.name}"` }

    const found = await runOp(ctx, cc, 'get_symmetry_mates', { objId: obj.uid, selection: item.selStr, cutoff })
    if (!found.ok) return found
    const mates = (found.data as { mates: Mate[] }).mates
    for (const mate of mates) {
      const name = `${prefix}${pad2(mate.op)}${mate.t.map(pad2).join('')}`
      // PyMOL replaces an object of the same name.
      for (const old of resolveObjects(ctx, cc.sceneId, name).filter((o) => o.name === name)) {
        await runOp(ctx, cc, 'delete_node', { nodeId: old.uid, nodeType: 'object' })
      }
      const copy = await duplicateObject(ctx, cc, obj, name)
      if (!copy) return { ok: false, error: `Error: symexp: could not make "${name}"` }
      const moved = await runOp(ctx, cc, 'move_atoms', { objId: copy.uid, matrix: mate.matrix })
      if (!moved.ok) return { ok: false, error: `Error: symexp: could not move "${name}": ${moved.error.replace(/^Error: /, '')}` }
    }
    cc.print(` symexp: ${mates.length} symmetry mate${mates.length === 1 ? '' : 's'} made.`)
    return { ok: true }
  },
}

export const EDIT_COMMANDS: PymCommand[] = [copyCommand('create'), copyCommand('extract'), remove, alter, symexp]
