/**
 * @file plugins/pymol-console/worker/commands/selectCommands.ts
 * @description `select`, `indicate`, `deselect` and `count_atoms`.
 *
 * PyMOL and CueMol disagree about what a selection is, and the disagreement
 * cannot be hidden. In PyMOL `select sele, expr` makes a named set of atoms
 * that exists in its own right, shows as dots, and can be enabled and
 * disabled. In CueMol the same idea is split in two: a name is a stored
 * *expression* (`StyleManager`'s `sel` entries), and what is selected is each
 * molecule's own `sel` property, re-evaluated per molecule.
 *
 * So `select` does both halves -- stores the name and applies the expression,
 * so something visibly happens -- and the help says the name is an alias for
 * an expression rather than a fixed set of atoms. `count_atoms sele` on a
 * name will therefore answer per molecule, not once.
 */

import { getSelHitCount } from '@renderer/worker/server/services/select/getSelHitCount'
import { getMolChains } from '@renderer/worker/server/services/select/getMolStructure'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import type { CmdContext, CmdOutcome, PymCommand } from './types'
import { isDefaulted, moleculeSelections, molecules, resolveOneObject, runOp, setMolSelection } from './helpers'
import { selectionStyleSet } from './namedSelections'
import { setScopedSelection } from './scopedSelections'
import type { MoleculeSelection } from './helpers'

/**
 * Show a PyMOL selection on the molecules it covers, and clear it on the
 * others: `select s, 1abc and chain A` leaves nothing selected elsewhere.
 */
async function applyItems(
  ctx: WorkerContext,
  cc: CmdContext,
  items: readonly MoleculeSelection[],
): Promise<CmdOutcome> {
  const mols = molecules(ctx, cc.sceneId)
  if (mols.length === 0) return { ok: false, error: 'Error: no molecule in the scene' }
  for (const mol of mols) {
    const selStr = items.find((i) => i.obj.uid === mol.uid)?.selStr ?? ''
    if (!(await setMolSelection(ctx, cc, mol.uid, selStr))) {
      return { ok: false, error: `Error: could not apply the selection to "${mol.name}"` }
    }
  }
  return { ok: true }
}

/**
 * `expr` with every reference to `name` replaced by what that name means now.
 *
 * PyMOL evaluates a selection when it is made, so `select water, solvent` or
 * `select sele, sele and chain A` means the atoms the right-hand side covers
 * at that moment. A CueMol named selection is an expression resolved later,
 * so storing such a line as it is would make the name refer to itself: the
 * console translates `solvent` to CueMol's own `water`, which this very line
 * then redefines. The current meaning (the scene's own definition, or
 * CueMol's macro) is spelled out instead, or `none` when the name means
 * nothing yet.
 *
 * The translator puts every name reference in parentheses of its own
 * (`(water) and (chain A)`), so `(name)` is a reference and never a keyword's
 * value such as the `A` of `chain A`.
 */
export function inlineOwnName(ctx: WorkerContext, sceneId: number, name: string, expr: string): string {
  const ref = `(${name})`
  if (expr !== name && !expr.includes(ref)) return expr
  const current = ctx.styleMgr.getStrData('sel', name, sceneId)
  const meaning = current ? `(${current})` : 'none'
  return expr === name ? meaning : expr.split(ref).join(`(${meaning})`)
}

const select: PymCommand = {
  name: 'select',
  params: [
    { name: 'name' },
    { name: 'selection', default: '' },
    { name: 'enable', default: '-1' },
    { name: 'quiet', default: '1' },
    { name: 'merge', default: '0' },
    { name: 'state', default: '0' },
  ],
  // PyMOL's `select foo=chain A` is a name and an expression, not a named
  // argument.
  mode: 'legacy',
  mutates: true,
  summary: 'Name a selection expression, and show what it matches.',
  completions: [null, { source: 'selections', description: 'selection', suffix: '' }],
  async run(ctx, args, cc) {
    for (const [name, def] of [
      ['enable', '-1'],
      ['merge', '0'],
      ['state', '0'],
    ] as const) {
      if (!isDefaulted(args[name], def)) cc.warn(`select: ${name} is ignored (not supported)`)
    }
    // PyMOL's one-argument form selects into the default name `sele`.
    const hasExpr = args.selection.trim() !== ''
    const name = hasExpr ? args.name.trim() : 'sele'
    const source = hasExpr ? args.selection : args.name
    if (name === '') return { ok: false, error: 'Error: the selection needs a name' }

    const sels = moleculeSelections(ctx, cc.sceneId, source)
    if (!sels.ok) return sels

    // Applying it is the visible half: a CueMol named selection on its own
    // changes nothing on screen.
    const applied = await applyItems(ctx, cc, sels.items)
    if (!applied.ok) return applied

    // A CueMol named selection is one expression, evaluated inside whichever
    // molecule uses it, so it cannot say "in 1abc". One that names objects is
    // kept by the console, per molecule, for the lines that use it.
    if (sels.named) {
      setScopedSelection(cc.sceneId, name, new Map(sels.items.map((it) => [it.obj.uid, it.selStr])))
      cc.print(` select: "${name}" defined in ${sels.items.map((it) => it.obj.name).join(', ')}`)
      return { ok: true }
    }
    setScopedSelection(cc.sceneId, name, null)
    const expr = inlineOwnName(ctx, cc.sceneId, name, sels.items[0]?.selStr ?? '*')
    const saved = await runOp(ctx, cc, 'define_selection', {
      name,
      selection: expr,
      styleSet: selectionStyleSet(ctx, cc.sceneId),
    })
    if (!saved.ok) return { ok: false, error: `Error: could not define "${name}"` }
    cc.print(` select: "${name}" defined as ${expr}`)
    return { ok: true }
  },
}

const indicate: PymCommand = {
  name: 'indicate',
  params: [{ name: 'selection', default: 'all' }],
  mode: 'strict',
  mutates: true,
  summary: 'Show what an expression matches, without naming it.',
  completions: [{ source: 'selections', description: 'selection', suffix: '' }],
  async run(ctx, args, cc) {
    const sels = moleculeSelections(ctx, cc.sceneId, args.selection)
    if (!sels.ok) return sels
    return applyItems(ctx, cc, sels.items)
  },
}

const deselect: PymCommand = {
  name: 'deselect',
  params: [],
  mode: 'strict',
  mutates: true,
  summary: 'Clear the selection on every molecule.',
  async run(ctx, _args, cc) {
    // An empty expression is how set_mol_selection clears a molecule's selection.
    const mols = molecules(ctx, cc.sceneId)
    for (const mol of mols) {
      await setMolSelection(ctx, cc, mol.uid, '')
    }
    return { ok: true }
  },
}

const countAtoms: PymCommand = {
  name: 'count_atoms',
  // PyMOL's order (querying.py count_atoms).
  params: [
    { name: 'selection', default: '(all)' },
    { name: 'quiet', default: '1' },
    { name: 'state', default: '0' },
    { name: 'domain', default: '' },
  ],
  mode: 'strict',
  mutates: false,
  summary: 'Count the atoms an expression matches, per molecule.',
  completions: [{ source: 'selections', description: 'selection', suffix: '' }],
  run(ctx, args, cc) {
    if (!isDefaulted(args.state, '0')) cc.warn('count_atoms: state is ignored (not supported)')
    if (!isDefaulted(args.domain, '')) cc.warn('count_atoms: domain is ignored (not supported)')
    const sels = moleculeSelections(ctx, cc.sceneId, args.selection)
    if (!sels.ok) return sels

    const mols = sels.items.map((i) => i.obj)
    let total = 0
    for (const { obj: mol, selStr } of sels.items) {
      const res = getSelHitCount(ctx, {
        sceneId: cc.sceneId,
        molId: mol.uid,
        selStr,
      })
      if (res.count === null) {
        return { ok: false, error: `Error: "${args.selection}" did not compile` }
      }
      total += res.count
      // Per molecule, because a CueMol expression is evaluated against each
      // one rather than naming a single set of atoms.
      if (mols.length > 1) cc.print(` ${mol.name}: ${res.count}`)
    }
    cc.print(` count_atoms: ${total} atoms`)
    return { ok: true }
  },
}

const getChains: PymCommand = {
  name: 'get_chains',
  params: [{ name: 'selection', default: 'all' }, { name: 'state', default: '0' }],
  mode: 'strict',
  mutates: false,
  summary: 'List the chain names of an object.',
  completions: [{ source: 'objects', description: 'object', suffix: '' }],
  run(ctx, args, cc) {
    if (!isDefaulted(args.state, '0')) cc.warn('get_chains: state is ignored (not supported)')
    // PyMOL takes a selection; CueMol lists the chains of one molecule, so
    // this takes an object name.
    const wantsAll = args.selection.trim() === '' || args.selection.trim() === 'all'
    const mols = wantsAll
      ? molecules(ctx, cc.sceneId)
      : (() => {
          const found = resolveOneObject(ctx, cc.sceneId, args.selection)
          return found.ok ? [found.obj] : []
        })()
    if (mols.length === 0) {
      return { ok: false, error: `Error: no molecule named "${args.selection}"` }
    }
    for (const mol of mols) {
      const res = getMolChains(ctx, { sceneId: cc.sceneId, molId: mol.uid })
      if (!res.ok) continue
      const names = res.chains.map((c) => c.name)
      cc.print(mols.length > 1 ? ` ${mol.name}: ${names.join(' ')}` : names.join(' '))
    }
    return { ok: true }
  },
}

export const SELECT_COMMANDS: PymCommand[] = [
  select,
  indicate,
  deselect,
  countAtoms,
  getChains,
]
