/**
 * @file plugins/pymol-console/worker/commands/pseudoatomCommands.ts
 * @description `pseudoatom`: a one-atom object at a point.
 *
 * PyMOL scripts make one to hang a text label in space (`pseudoatom L1;
 * label L1, "Domain B"`), or at the centre of some atoms to measure to
 * (`pseudoatom pi_cent, b/53/cg+cz`). CueMol has no op that adds an atom,
 * but it reads a one-atom PDB as well as any other: the atom is written to a
 * temporary file and loaded as a new object, with nothing drawn but what
 * the script asks for (its label). A second pseudoatom into the same
 * object adds an atom to it.
 *
 * The point is `pos=[x, y, z]`, else the centre of the atoms `selection`
 * matches, else the centre of the view -- PyMOL's order.
 */

import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver'
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import type { CmdContext, CmdOutcome, PymCommand } from './types'
import { isDefaulted, moleculeSelections, molecules, resolveObjects, runOp, toNumber } from './helpers'
import { getSelHitCount } from '@renderer/worker/server/services/select/getSelHitCount'
import { FILE_COMMANDS } from './fileCommands'
import { REP_COMMANDS } from './repCommands'
import { LABEL_COMMANDS } from './labelCommands'

interface Vec {
  x: number
  y: number
  z: number
}

interface AtomIter {
  // A method, not `target =`: the property setter would rename the molecule.
  setTarget: (mol: unknown) => void
  sel: unknown
  first(): void
  next(): void
  hasMore(): boolean
  get(): { pos: Vec }
}

/** The centre of the atoms a selection matches, over every molecule; null when none. */
function centroid(ctx: WorkerContext, sceneId: number, selection: string): [number, number, number] | null {
  const sels = moleculeSelections(ctx, sceneId, selection)
  if (!sels.ok) return null
  const scene = getSceneOrNull(ctx, sceneId)
  let n = 0
  const sum = [0, 0, 0]
  for (const { obj, selStr } of sels.items) {
    const mol = scene?.getObject(obj.uid)
    const sel = makeSel(ctx, selStr, sceneId)
    const iter = ctx.svc.createObj('AtomIterator') as unknown as AtomIter | null
    if (!mol || !sel || !iter) continue
    iter.setTarget(mol)
    iter.sel = sel
    for (iter.first(); iter.hasMore(); iter.next()) {
      const p = iter.get().pos
      sum[0] += p.x
      sum[1] += p.y
      sum[2] += p.z
      n += 1
    }
  }
  return n === 0 ? null : [sum[0] / n, sum[1] / n, sum[2] / n]
}

/** A PDB HETATM record (fixed columns). */
export function hetatmRecord(a: { name: string; resn: string; chain: string; resi: number; pos: readonly number[]; b: number; q: number }): string {
  const col = (v: string, w: number, left = false) => (left ? v.padEnd(w) : v.padStart(w)).slice(0, w)
  const f = (v: number, w: number, d: number) => col(v.toFixed(d), w)
  const name = a.name.length < 4 ? ` ${a.name}` : a.name
  return (
    'HETATM' + col('1', 5) + ' ' + col(name, 4, true) + ' ' + col(a.resn, 3) + ' ' + col(a.chain, 1) +
    col(String(a.resi), 4) + '    ' + f(a.pos[0], 8, 3) + f(a.pos[1], 8, 3) + f(a.pos[2], 8, 3) +
    f(a.q, 6, 2) + f(a.b, 6, 2) + '          ' + col('X', 2)
  )
}

const pseudoatom: PymCommand = {
  name: 'pseudoatom',
  // PyMOL's order (creating.py pseudoatom).
  params: [
    { name: 'object', default: '' },
    { name: 'selection', default: '' },
    { name: 'name', default: 'PS1' },
    { name: 'resn', default: 'PSD' },
    { name: 'resi', default: '1' },
    { name: 'chain', default: 'P' },
    { name: 'segi', default: 'PSDO' },
    { name: 'elem', default: 'PS' },
    { name: 'vdw', default: '-1' },
    { name: 'hetatm', default: '1' },
    { name: 'b', default: '0.0' },
    { name: 'q', default: '0.0' },
    { name: 'color', default: '' },
    { name: 'label', default: '' },
    { name: 'pos', default: '' },
    { name: 'state', default: '0' },
    { name: 'mode', default: 'rms' },
    { name: 'quiet', default: '1' },
  ],
  mode: 'strict',
  mutates: true,
  summary: 'Make a one-atom object at a point (a label anchor, or the centre of some atoms).',
  completions: [null, { source: 'selections', description: 'selection', suffix: ', ' }],
  async run(ctx, args, cc): Promise<CmdOutcome> {
    let object = args.object.trim()
    if (object === '') {
      let n = 1
      while (resolveObjects(ctx, cc.sceneId, `pseudo${String(n).padStart(2, '0')}`).length > 0) n += 1
      object = `pseudo${String(n).padStart(2, '0')}`
    }
    // A second pseudoatom into the same object adds an atom to it, as in
    // PyMOL: it is loaded on its own and then moved in (merge_molecules),
    // numbered after the atoms already there so no two share a name.
    const existing = molecules(ctx, cc.sceneId).find((m) => m.name === object)
    const atomsThere = existing ? (getSelHitCount(ctx, { sceneId: cc.sceneId, molId: existing.uid, selStr: '*' }).count ?? 0) : 0

    let pos: [number, number, number] | null = null
    if (args.pos.trim() !== '') {
      const nums = args.pos.replace(/[[\]()]/g, '').split(',').map((v) => toNumber(v))
      if (nums.length !== 3 || nums.some((v) => v === null)) return { ok: false, error: `Error: pseudoatom: pos must be [x, y, z], not "${args.pos}"` }
      pos = nums as [number, number, number]
    } else if (args.selection.trim() !== '') {
      pos = centroid(ctx, cc.sceneId, args.selection)
      if (!pos) return { ok: false, error: `Error: pseudoatom: "${args.selection.trim()}" matches no atom` }
    } else {
      const v = ctx.sceMgr.getView(cc.viewId) as unknown as { center?: Vec } | null
      if (!v?.center) return { ok: false, error: 'Error: no active view' }
      pos = [v.center.x, v.center.y, v.center.z]
    }

    const record = hetatmRecord({
      name: args.name.trim() || 'PS1',
      resn: args.resn.trim() || 'PSD',
      chain: args.chain.trim().slice(0, 1) || 'P',
      resi: existing && isDefaulted(args.resi, '1') ? atomsThere + 1 : Math.trunc(toNumber(args.resi) ?? 1),
      pos,
      b: toNumber(args.b) ?? 0,
      q: toNumber(args.q) ?? 0,
    })
    const file = path.join(os.tmpdir(), `cuemol-pseudoatom-${process.pid}-${Date.now()}.pdb`)
    fs.writeFileSync(file, `${record}\nEND\n`)
    try {
      const load = FILE_COMMANDS.find((c) => c.name === 'load') as PymCommand
      // load's own message names the temporary file; PyMOL says nothing here.
      const quiet: CmdContext = Object.assign(Object.create(cc) as CmdContext, { print: () => {} })
      const loaded = await load.run(ctx, { filename: file, object: existing ? `${object}__pseudoatom` : object, state: '0', format: 'pdb', finish: '1', discrete: '-1', quiet: '1', multiplex: '', zoom: '0', partial: '0', mimic: '1', object_props: '', atom_props: '' }, quiet)
      if (!loaded.ok) return loaded
    } finally {
      fs.rmSync(file, { force: true })
    }
    if (existing) {
      const tmp = molecules(ctx, cc.sceneId).find((m) => m.name === `${object}__pseudoatom`)
      if (!tmp) return { ok: false, error: `Error: pseudoatom: could not add an atom to "${object}"` }
      const moved = await runOp(ctx, cc, 'merge_molecules', { fromId: tmp.uid, toId: existing.uid, selection: null, copy: false })
      await runOp(ctx, cc, 'delete_node', { nodeId: tmp.uid, nodeType: 'object' })
      if (!moved.ok) return { ok: false, error: `Error: pseudoatom: could not add an atom to "${object}"` }
    }
    // Nothing drawn: the point is an anchor (its label) or a centre to measure to.
    const hide = REP_COMMANDS.find((c) => c.name === 'hide') as PymCommand
    await hide.run(ctx, { representation: 'everything', selection: object, state: '0' }, cc)
    if (args.label.trim() !== '') {
      const label = LABEL_COMMANDS.find((c) => c.name === 'label') as PymCommand
      const text = /^(['"]).*\1$/.test(args.label.trim()) ? args.label.trim() : `"${args.label.trim()}"`
      const res = await label.run(ctx, { selection: object, expression: text, quiet: '1' }, cc)
      if (!res.ok) return res
    }
    return { ok: true }
  },
}

export const PSEUDOATOM_COMMANDS: PymCommand[] = [pseudoatom]
