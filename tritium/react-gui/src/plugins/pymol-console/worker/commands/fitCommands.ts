/**
 * @file plugins/pymol-console/worker/commands/fitCommands.ts
 * @description `align`, `super` and `pair_fit`: moving one molecule onto another.
 *
 * CueMol's superpositions (the `superpose` op, the Superpose dialog's service)
 * that find the structural correspondence themselves are US-align (the
 * default; proteins and nucleic acids) and SSM; the third is a least-squares
 * fit of atoms paired in order. PyMOL's `align` (sequence alignment, then
 * fit) and `super` (structure-based) both map to US-align -- there is no
 * sequence aligner here -- and `pair_fit` (atoms given in matching order) is
 * the least-squares fit. `cealign` (CE) is the US-align one as well.
 *
 * The RMSD PyMOL prints comes from `superposeUSalignJSON` (US-align) or
 * `calcRMSD` after the fit (least squares).
 */

import type { MolAnlManager } from '@cuemol/core/src/wrappers/MolAnlManager'
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver'
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel'
import { getSelHitCount } from '@renderer/worker/server/services/select/getSelHitCount'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import type { SuperposeAlgo } from '@renderer/worker/shared/superposeTypes'
import type { CmdContext, CmdOutcome, PymCommand } from './types'
import { isDefaulted, resolveMolSelection, runOp, toNumber } from './helpers'
import type { MolSelection } from './helpers'

/** The molecule and native selection an RMSD call takes. */
function nativeOf(ctx: WorkerContext, sceneId: number, t: MolSelection): { mol: unknown; sel: unknown } | null {
  const mol = getSceneOrNull(ctx, sceneId)?.getObject(t.obj.uid)
  const sel = makeSel(ctx, t.selStr, sceneId)
  return mol && sel ? { mol, sel } : null
}

/** Atoms `t` covers, or null when the expression does not compile. */
function atomCount(ctx: WorkerContext, sceneId: number, t: MolSelection): number | null {
  return getSelHitCount(ctx, { sceneId, molId: t.obj.uid, selStr: t.selStr }).count
}

interface NamedAtomIter {
  // A method, not `target =`: the property setter would rename the molecule.
  setTarget: (mol: unknown) => void
  sel: unknown
  first(): void
  next(): void
  hasMore(): boolean
  get(): { id: number; name: string }
}

/** The atoms of a selection, in order: their ids and names. */
function namedAtoms(ctx: WorkerContext, sceneId: number, t: MolSelection): { id: number; name: string }[] {
  const n = nativeOf(ctx, sceneId, t)
  const iter = ctx.svc.createObj('AtomIterator') as unknown as NamedAtomIter | null
  if (!n || !iter) return []
  iter.setTarget(n.mol)
  iter.sel = n.sel
  const out: { id: number; name: string }[] = []
  for (iter.first(); iter.hasMore(); iter.next()) {
    const a = iter.get()
    out.push({ id: a.id, name: a.name })
  }
  return out
}

/**
 * The two selections cut down to the atoms whose names both have, once each
 * and in the same order -- what a least-squares fit pairs. Null when that is
 * not the case (or fewer than 3 atoms, or a selection too big to be one
 * ligand).
 */
function pairedByName(ctx: WorkerContext, sceneId: number, mob: MolSelection, ref: MolSelection): { mobIds: number[]; refIds: number[] } | null {
  const a = namedAtoms(ctx, sceneId, mob)
  const b = namedAtoms(ctx, sceneId, ref)
  if (a.length > 500 || b.length > 500) return null
  const once = (list: { name: string }[]) => new Set(list.map((x) => x.name).filter((nm, i, all) => all.indexOf(nm) === i && all.lastIndexOf(nm) === i))
  const inA = once(a)
  const inB = once(b)
  const keptA = a.filter((x) => inA.has(x.name) && inB.has(x.name))
  const keptB = b.filter((x) => inA.has(x.name) && inB.has(x.name))
  if (keptA.length < 3 || keptA.map((x) => x.name).join() !== keptB.map((x) => x.name).join()) return null
  // By atom id: ligand atom names carry primes and stars the selection syntax would have to quote.
  return { mobIds: keptA.map((x) => x.id), refIds: keptB.map((x) => x.id) }
}

/** Positions of atoms by id, in one molecule. */
function positions(ctx: WorkerContext, sceneId: number, t: MolSelection): Map<number, [number, number, number]> {
  const n = nativeOf(ctx, sceneId, t)
  const iter = ctx.svc.createObj('AtomIterator') as unknown as PosAtomIter | null
  const out = new Map<number, [number, number, number]>()
  if (!n || !iter) return out
  iter.setTarget(n.mol)
  iter.sel = n.sel
  for (iter.first(); iter.hasMore(); iter.next()) {
    const a = iter.get()
    out.set(a.id, [a.pos.x, a.pos.y, a.pos.z])
  }
  return out
}

interface PosAtomIter extends Omit<NamedAtomIter, 'get'> {
  get(): { id: number; pos: { x: number; y: number; z: number } }
}

/**
 * The name-paired least-squares fit with PyMOL's outlier rejection
 * (fitting.py align: up to `cycles` rounds, dropping pairs further apart
 * than `cutoff` times the RMSD and fitting again), so the RMSD and atom
 * count printed are the ones PyMOL prints.
 */
async function refinedFit(
  ctx: WorkerContext,
  cc: CmdContext,
  pair: { mob: MolSelection; ref: MolSelection },
  byName: { mobIds: number[]; refIds: number[] },
  cutoff: number,
  cycles: number,
): Promise<CmdOutcome> {
  const sel = (t: MolSelection, ids: number[]): MolSelection => ({ obj: t.obj, selStr: `aid ${ids.join(',')}` })
  let mobIds = byName.mobIds
  let refIds = byName.refIds
  let first: { rmsd: number; n: number } | null = null
  let rmsd = 0
  for (let cycle = 0; ; cycle++) {
    const fitted = await superpose(ctx, cc, 'LSQ', sel(pair.mob, mobIds), sel(pair.ref, refIds))
    if (!fitted.ok) return fitted
    const pm = positions(ctx, cc.sceneId, sel(pair.mob, mobIds))
    const pr = positions(ctx, cc.sceneId, sel(pair.ref, refIds))
    const d = mobIds.map((id, i) => {
      const a = pm.get(id)
      const b = pr.get(refIds[i])
      return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) : 0
    })
    rmsd = Math.sqrt(d.reduce((sum, x) => sum + x * x, 0) / Math.max(1, d.length))
    first ??= { rmsd, n: mobIds.length }
    if (cycle >= cycles) break
    const keep = d.map((x, i) => (x <= cutoff * rmsd ? i : -1)).filter((i) => i >= 0)
    if (keep.length === mobIds.length || keep.length < 3) break
    mobIds = keep.map((i) => mobIds[i])
    refIds = keep.map((i) => refIds[i])
  }
  cc.print(
    ` Executive: RMSD = ${rmsd.toFixed(3).padStart(8)} (${mobIds.length} atoms paired by name; before refinement ` +
      `${(first as { rmsd: number }).rmsd.toFixed(3)}, ${(first as { n: number }).n} atoms; "${pair.mob.obj.name}" onto "${pair.ref.obj.name}")`,
  )
  return { ok: true }
}


/** Read the mobile and target arguments into one molecule each. */
function resolvePair(
  ctx: WorkerContext,
  cc: CmdContext,
  mobile: string,
  target: string,
): { ok: true; mob: MolSelection; ref: MolSelection } | { ok: false; error: string } {
  const mob = resolveMolSelection(ctx, cc.sceneId, mobile, cc.warn)
  if (!mob.ok) return mob
  const ref = resolveMolSelection(ctx, cc.sceneId, target, cc.warn)
  if (!ref.ok) return ref
  if (mob.target.obj.uid === ref.target.obj.uid) {
    return { ok: false, error: `Error: mobile and target are the same molecule ("${mob.target.obj.name}")` }
  }
  return { ok: true, mob: mob.target, ref: ref.target }
}

/** Run the superposition (`superpose`). The mobile molecule moves; the target stays. */
async function superpose(
  ctx: WorkerContext,
  cc: CmdContext,
  algo: SuperposeAlgo,
  mob: MolSelection,
  ref: MolSelection,
): Promise<CmdOutcome> {
  const res = await runOp(ctx, cc, 'superpose', {
    movId: mob.obj.uid,
    refId: ref.obj.uid,
    movSel: mob.selStr,
    refSel: ref.selStr,
    algo,
    pivot: null,
    keepAsProperty: false,
  })
  if (!res.ok) return { ok: false, error: `Error: superposition failed: ${res.error.replace(/^Error: /, '')}` }
  return { ok: true }
}

/**
 * align / super's arguments after mobile and target, in PyMOL's order
 * (fitting.py). US-align chooses its own alignment, so only `transform` is
 * honoured; the rest are accepted, and ignored with a warning when set.
 */
function tuningParams(name: 'align' | 'super'): ReadonlyArray<readonly [string, string]> {
  return [
    ['cutoff', '2.0'],
    ['cycles', '5'],
    ['gap', name === 'align' ? '-10.0' : '-1.5'],
    ['extend', name === 'align' ? '-0.5' : '-0.7'],
    ['max_gap', '50'],
    ['object', ''],
    ['matrix', 'BLOSUM62'],
    ['mobile_state', '0'],
    ['target_state', '0'],
    ['quiet', '1'],
    ['max_skip', '0'],
    ['transform', '1'],
    ['reset', '0'],
  ]
}

/** CE's arguments after the two selections (fitting.py cealign). */
const CEALIGN_PARAMS: ReadonlyArray<readonly [string, string]> = [
  ['target_state', '1'],
  ['mobile_state', '1'],
  ['quiet', '1'],
  ['guide', '1'],
  ['d0', '3.0'],
  ['d1', '4.0'],
  ['window', '8'],
  ['gap_max', '30'],
  ['transform', '1'],
  ['object', ''],
]

/** Arguments that change nothing when given, and so earn no warning. */
const SILENT = new Set(['quiet', 'transform'])

/** `align` and `super`: both a US-align superposition here. */
function structCommand(name: 'align' | 'super'): PymCommand {
  return {
    name,
    params: [
      { name: 'mobile' },
      { name: 'target' },
      ...tuningParams(name).map(([n, d]) => ({ name: n, default: d })),
    ],
    mode: 'strict',
    mutates: true,
    summary:
      name === 'align'
        ? 'Superpose mobile onto target (US-align; there is no sequence alignment here).'
        : 'Superpose mobile onto target by structure (US-align).',
    completions: [
      { source: 'objects', description: 'object', suffix: ', ' },
      { source: 'objects', description: 'object', suffix: '' },
    ],
    async run(ctx, args, cc) {
      for (const [n, d] of tuningParams(name)) {
        if (!SILENT.has(n) && !isDefaulted(args[n], d)) cc.warn(`${name}: ${n} is ignored (US-align chooses its own)`)
      }
      const pair = resolvePair(ctx, cc, args.mobile, args.target)
      if (!pair.ok) return pair
      // transform=0: report the RMSD without moving anything.
      if (args.transform.trim() !== '0') {
        const fitted = await superpose(ctx, cc, 'USalign', pair.mob, pair.ref)
        if (!fitted.ok) {
          // US-align needs residues to align; a ligand alone (`align
          // /1cf3///FAD, /1fcd///FAD`) has none. Its atoms carry the same
          // names on both sides, so they are paired by name and fitted.
          const byName = pairedByName(ctx, cc.sceneId, pair.mob, pair.ref)
          if (!byName) return fitted
          return refinedFit(ctx, cc, pair, byName, toNumber(args.cutoff) ?? 2.0, Math.trunc(toNumber(args.cycles) ?? 5))
        }
      }

      // Reported after the move, from the same US-align correspondence.
      const mgr = ctx.svc.getService('MolAnlManager') as MolAnlManager | null
      const ref = nativeOf(ctx, cc.sceneId, pair.ref)
      const mob = nativeOf(ctx, cc.sceneId, pair.mob)
      if (mgr && ref && mob) {
        try {
          const stats = JSON.parse(
            mgr.superposeUSalignJSON(ref.mol as never, ref.sel as never, mob.mol as never, mob.sel as never, 'auto', false),
          ) as { rmsd: number; tm_ref: number; nalgn: number }
          cc.print(
            ` Executive: RMSD = ${stats.rmsd.toFixed(3).padStart(8)} (${stats.nalgn} residues, TM-score = ${stats.tm_ref.toFixed(4)},` +
              ` US-align, "${pair.mob.obj.name}" onto "${pair.ref.obj.name}")`,
          )
        } catch {
          cc.warn('the RMSD could not be computed')
        }
      }
      return { ok: true }
    },
  }
}

const pairFit: PymCommand = {
  name: 'pair_fit',
  params: [{ name: 'mobile' }, { name: 'target' }, { name: 'quiet', default: '0' }],
  mode: 'strict',
  mutates: true,
  summary: 'Least-squares fit of mobile onto target, atoms paired in order.',
  completions: [
    { source: 'selections', description: 'selection', suffix: ', ' },
    { source: 'selections', description: 'selection', suffix: '' },
  ],
  async run(ctx, args, cc) {
    const pair = resolvePair(ctx, cc, args.mobile, args.target)
    if (!pair.ok) return pair

    // The fit pairs atoms in order and throws when the counts differ; say so
    // with the numbers instead.
    const nMob = atomCount(ctx, cc.sceneId, pair.mob)
    const nRef = atomCount(ctx, cc.sceneId, pair.ref)
    if (nMob === null || nRef === null) return { ok: false, error: 'Error: a selection did not compile' }
    if (nMob === 0 || nRef === 0) return { ok: false, error: 'Error: a selection matched no atoms' }
    if (nMob !== nRef) {
      return { ok: false, error: `Error: atom counts differ (${nMob} vs ${nRef}); pair_fit needs matching atoms` }
    }

    const fitted = await superpose(ctx, cc, 'LSQ', pair.mob, pair.ref)
    if (!fitted.ok) return fitted

    const mgr = ctx.svc.getService('MolAnlManager') as MolAnlManager | null
    const ref = nativeOf(ctx, cc.sceneId, pair.ref)
    const mob = nativeOf(ctx, cc.sceneId, pair.mob)
    if (mgr && ref && mob) {
      try {
        const rmsd = mgr.calcRMSD(ref.mol as never, ref.sel as never, mob.mol as never, mob.sel as never, '')
        cc.print(` ExecutiveRMS: RMSD = ${rmsd.toFixed(3).padStart(8)} (${nMob} to ${nRef} atoms)`)
      } catch {
        cc.warn('the RMSD could not be computed')
      }
    }
    return { ok: true }
  },
}

const superCommand = structCommand('super')

/**
 * `cealign target, mobile`: PyMOL's CE structural alignment, done with the
 * same US-align superposition as `super` (CE itself is not in CueMol). The
 * argument order is CE's, target first; CE's own parameters are accepted and
 * ignored with a warning when given.
 */
const cealign: PymCommand = {
  name: 'cealign',
  params: [
    { name: 'target' },
    { name: 'mobile' },
    ...CEALIGN_PARAMS.map(([n, d]) => ({ name: n, default: d })),
  ],
  mode: 'strict',
  mutates: true,
  summary: 'Superpose mobile onto target by structure (US-align in place of CE).',
  completions: [
    { source: 'objects', description: 'object', suffix: ', ' },
    { source: 'objects', description: 'object', suffix: '' },
  ],
  run(ctx, args, cc) {
    for (const [n, d] of CEALIGN_PARAMS) {
      if (!SILENT.has(n) && !isDefaulted(args[n], d)) cc.warn(`cealign: ${n} is ignored (US-align chooses its own)`)
    }
    const passed = Object.fromEntries(tuningParams('super'))
    return superCommand.run(ctx, { ...passed, mobile: args.mobile, target: args.target, transform: args.transform }, cc)
  },
}

export const FIT_COMMANDS: PymCommand[] = [structCommand('align'), superCommand, cealign, pairFit]
