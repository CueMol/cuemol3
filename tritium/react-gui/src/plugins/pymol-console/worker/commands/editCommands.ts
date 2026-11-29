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

import { getSelHitCount } from '@renderer/worker/server/services/select/getSelHitCount'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import type { CmdContext, CmdOutcome, PymCommand } from './types'
import { isDefaulted, moleculeSelections, molecules, resolveObjects, runOp } from './helpers'
import type { MoleculeSelection } from './helpers'
import { paintsOf, recordPaint } from './paintHistory'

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
  if (hits.length > 1) {
    // PyMOL merges atoms of several objects into one; CueMol's copy works on one molecule.
    const names = hits.map((h) => h.obj.name).join(', ')
    return { ok: false, error: `Error: ${cmd}: the selection covers more than one object (${names}); name one` }
  }
  if (resolveObjects(ctx, cc.sceneId, name).some((o) => o.name === name)) {
    return { ok: false, error: `Error: ${cmd}: an object named "${name}" already exists` }
  }
  const { obj, selStr } = hits[0]

  const copied = await runOp(ctx, cc, 'copy_node', { nodeId: obj.uid, nodeType: 'object' })
  const data = copied.ok ? (copied.data as { form?: string; xml?: string } | undefined) : undefined
  if (!data?.xml) return { ok: false, error: `Error: ${cmd}: could not copy "${obj.name}"` }
  const before = new Set(molecules(ctx, cc.sceneId).map((m) => m.uid))
  const pasted = await runOp(ctx, cc, 'paste_node', {
    kind: 'object',
    form: data.form ?? 'single',
    xml: data.xml,
    target: null,
    targetType: null,
    before: null,
  })
  const copy = molecules(ctx, cc.sceneId).find((m) => !before.has(m.uid))
  if (!pasted.ok || !copy) return { ok: false, error: `Error: ${cmd}: could not make "${name}"` }

  // The atoms keep their colours, for representations shown on the copy later.
  for (const e of paintsOf(cc.sceneId, obj.uid)) recordPaint(cc.sceneId, copy.uid, e)

  const renamed = await runOp(ctx, cc, 'rename_node', { nodeId: copy.uid, nodeType: 'object', name })
  if (!renamed.ok) return { ok: false, error: `Error: ${cmd}: could not name the new object "${name}"` }
  // The selection was translated for the source, so it reads the same in the copy.
  const kept = await runOp(ctx, cc, 'delete_atoms', { objId: copy.uid, selection: `not (${selStr})` })
  if (!kept.ok && selStr !== '*') return { ok: false, error: `Error: ${cmd}: could not cut "${name}" down to the selection` }
  if (cmd === 'extract') {
    const cut = await runOp(ctx, cc, 'delete_atoms', { objId: obj.uid, selection: selStr })
    if (!cut.ok) return { ok: false, error: `Error: extract: could not remove the atoms from "${obj.name}"` }
  }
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
const SS_TYPES: Readonly<Record<string, string>> = { H: 'helix', S: 'strand', L: 'coil', '': 'coil' }

/**
 * `alter selection, expression`: the assignments CueMol has an edit for --
 * `ss='H'` (set_secondary_structure) and `chain='B'` (rename_chain), one
 * constant each. An expression of anything else (`vdw`, `b`, `resi` from a
 * formula) is Python here, skipped with the reason.
 */
const alter: PymCommand = {
  name: 'alter',
  params: [{ name: 'selection' }, { name: 'expression' }, { name: 'quiet', default: '1' }, { name: 'space', default: '' }],
  // PyMOL reads alter as LITERAL1 (parsing.py): everything after the
  // selection is the expression, `ss='H'` included.
  mode: 'literal1',
  mutates: true,
  summary: "Change atoms' properties: ss='H|S|L' and chain='X' are supported.",
  completions: [{ source: 'selections', description: 'selection', suffix: ', ' }],
  async run(ctx, args, cc) {
    // The quotes are Python's; the argument reader may have taken them off already.
    const m = /^\s*(ss|chain)\s*=\s*(['"]?)(.*?)\2\s*$/.exec(args.expression)
    if (!m) {
      const what = /^\s*(\w+)/.exec(args.expression)?.[1] ?? args.expression.trim()
      return { ok: false, error: `Error: alter: changing "${what}" is not supported (ss and chain are)`, unsupported: true }
    }
    const [, field, , value] = m
    const hits = hitMolecules(ctx, cc.sceneId, args.selection)
    if (!Array.isArray(hits)) return hits
    for (const { obj, selStr } of hits) {
      if (field === 'ss') {
        const type = SS_TYPES[value.toUpperCase()]
        if (type === undefined) return { ok: false, error: `Error: alter: ss must be 'H', 'S' or 'L', not '${value}'` }
        const res = await runOp(ctx, cc, 'set_secondary_structure', {
          objId: obj.uid, selection: selStr, type, ignoreBulge: null, helixGapAngle: null,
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

export const EDIT_COMMANDS: PymCommand[] = [copyCommand('create'), copyCommand('extract'), remove, alter]
