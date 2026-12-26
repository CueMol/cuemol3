/**
 * @file plugins/chimerax-console/worker/commands/analysisCommands.ts
 * @description `distance` (with `delete`, `~distance`), `align` and
 * `matchmaker` (`mmaker`).
 *
 * `distance` measures between exactly two atoms (`measure_geometry`) and
 * draws the measurement into the first atom's molecule, on its
 * `chx:distance` renderer. ChimeraX's report for more atoms (the minimum,
 * average and maximum over the pairs) is not made. `color`, `radius` (the
 * cylinder's radius, CueMol's `width`) and `dashes 0` (a solid line) are
 * set on that renderer, so they apply to every console distance of the
 * molecule; a positive `dashes` count is not kept: CueMol's dashes have a
 * fixed length, so their number depends on the line's length.
 *
 * `align` fits atoms onto others pair by pair in order: `superpose` with
 * LSQ, the RMSD worked out from the atoms after the move. `matchmaker`
 * pairs residues by a sequence alignment in ChimeraX and drops the far
 * pairs over several rounds; CueMol has no such fit, so it superposes by
 * US-align, a structural alignment, which can pair residues differently --
 * a warning says so every time.
 */

import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import type { CmdOutcome } from '@plugins/console/worker/dialect-api'
import { ColorArg, FloatArg, IntArg, SpecArg, StringArg } from '../cli/argTypes'
import { splitColorArg } from '../colors'
import { chxCommand } from '../cli/command'
import type { ChxCommand } from '../cli/command'
import { forEachAtom, targetsOf } from '../targets'
import { ownedOn } from '../display'
import { runOp } from '../runOp'
import type { AtomView, Target } from '../targets'
import { isMolecule, numberedObjects } from '../models'
import { unsupported, warnIgnored } from './warn'

/** The interaction renderer `distance` draws into. */
const DISTANCE = 'chx:distance'

/** An atom with the molecule it is in. */
interface FoundAtom {
  target: Target
  atom: AtomView
}

/** The atoms of a specification, stopping after `limit`. */
function atomsOf(ctx: WorkerContext, sceneId: number, targets: readonly Target[], limit: number): FoundAtom[] {
  const out: FoundAtom[] = []
  for (const target of targets) {
    forEachAtom(ctx, sceneId, target.obj.uid, target.sel, (atom) => {
      out.push({ target, atom })
      return out.length < limit
    })
    if (out.length >= limit) break
  }
  return out
}

/** An atom as ChimeraX names it in a report: `/A ALA 10 CA`, with `#1` first when there are several models. */
function atomLabel(f: FoundAtom, withModel: boolean): string {
  const a = f.atom
  return `${withModel ? `#${f.target.obj.model}` : ''}/${a.chainName} ${a.residName} ${a.residIndex} ${a.name}`
}

/** An atom as an interaction renderer lists it (C++ `MolAtom::formatMsg`, without the alt loc). */
function intrAtomName(a: AtomView): string {
  return `${a.chainName} ${a.residName} ${a.residIndex} ${a.name}`
}

const DISTANCE_IGNORED = ['symmetry', 'signed', 'monitor']

/** The look of the distance renderer `color` / `radius` / `dashes` set, as renderer properties. */
function distanceLook(args: Record<string, string>, warn: (msg: string) => void): [string, string][] {
  const out: [string, string][] = []
  if (args.color) out.push(['color', splitColorArg(args.color).hex])
  if (args.radius) out.push(['width', args.radius])
  if (args.dashes) {
    // No positive stipple length draws a solid line (AtomIntrRenderer::checkStipple).
    if (Number(args.dashes) <= 0) out.push(['stipple0', '-1'], ['stipple1', '-1'])
    else {
      warn('distance: a dashes count is not supported yet (CueMol\'s dashes have a fixed length); drawn dashed')
      out.push(['stipple0', '1'], ['stipple1', '1'])
    }
  }
  if (out.length > 0) warn('distance: color, radius and dashes apply to every console distance of the model (one renderer draws them)')
  return out
}

const distance = chxCommand({
  words: ['distance'],
  args: [
    { name: 'objects', type: SpecArg, role: 'required' },
    { name: 'decimalPlaces', type: IntArg, role: 'keyword', default: '3' },
    { name: 'color', type: ColorArg, role: 'keyword' },
    { name: 'radius', type: FloatArg, role: 'keyword' },
    { name: 'dashes', type: IntArg, role: 'keyword' },
    ...DISTANCE_IGNORED.map((name) => ({ name, type: StringArg, role: 'keyword' as const, ignored: true })),
  ],
  mutates: true,
  summary: 'Measure and draw the distance between two atoms.',
  async run(ctx, args, cc) {
    warnIgnored(cc, 'distance', args, DISTANCE_IGNORED)
    const found = targetsOf(ctx, cc.sceneId, args.objects)
    if (!found.ok) return found
    const atoms = atomsOf(ctx, cc.sceneId, found.targets, 3)
    if (atoms.length !== 2) {
      return { ok: false, error: `Error: distance: "${args.objects}" must be exactly two atoms (it is ${atoms.length === 3 ? 'more' : atoms.length})` }
    }
    const [a, b] = atoms
    const res = await runOp(ctx, cc, 'measure_geometry', {
      objId: a.target.obj.uid,
      atoms: atoms.map((f) => ({ chain: f.atom.chainName, resid: f.atom.residIndex, atomName: f.atom.name })),
      draw: true,
      label: DISTANCE,
      // By uid: two models can have the same name.
      atomObjects: a.target.obj.uid === b.target.obj.uid ? null : `#${b.target.obj.uid}`,
    })
    if (!res.ok) return res
    const rend = ownedOn(ctx, cc.sceneId, a.target.obj.uid).get(DISTANCE)
    if (rend !== undefined) {
      for (const [prop, v] of distanceLook(args, (m) => cc.warn(m))) {
        const set = await runOp(ctx, cc, 'set_node_prop', { nodeType: 'renderer', nodeId: rend, prop, value: v })
        if (!set.ok) return set
      }
    }
    const value = (res.data as { exactValue: number }).exactValue
    const many = numberedObjects(ctx, cc.sceneId).filter(isMolecule).length > 1
    cc.print(`Distance between ${atomLabel(a, many)} and ${atomLabel(b, many)}: ${value.toFixed(Number(args.decimalPlaces))}Å`)
    return { ok: true }
  },
})

/**
 * `distance delete` / `~distance`: with no atoms, every console distance;
 * with two atoms, the distance between them.
 */
function distanceDeleteCommand(words: string[]): ChxCommand {
  return chxCommand({
    words,
    args: [{ name: 'objects', type: SpecArg, role: 'optional' }],
    mutates: true,
    summary: 'Delete distances (all of them when no atoms are given).',
    async run(ctx, args, cc): Promise<CmdOutcome> {
      const mols = numberedObjects(ctx, cc.sceneId).filter(isMolecule)
      if (args.objects.trim() === '') {
        for (const m of mols) {
          const id = ownedOn(ctx, cc.sceneId, m.uid).get(DISTANCE)
          if (id === undefined) continue
          const res = await runOp(ctx, cc, 'delete_node', { nodeId: id, nodeType: 'renderer' })
          if (!res.ok) return res
        }
        return { ok: true }
      }
      const found = targetsOf(ctx, cc.sceneId, args.objects)
      if (!found.ok) return found
      const atoms = atomsOf(ctx, cc.sceneId, found.targets, 3)
      if (atoms.length !== 2) return { ok: false, error: `Error: ~distance: "${args.objects}" must be exactly two atoms` }
      const pair = new Set(atoms.map((f) => intrAtomName(f.atom)))
      const id = ownedOn(ctx, cc.sceneId, atoms[0].target.obj.uid).get(DISTANCE)
      const listed = id === undefined ? null : await runOp(ctx, cc, 'list_interactions', { rendId: id })
      if (id === undefined || !listed || !listed.ok) return { ok: false, error: 'Error: ~distance: there is no distance between those atoms' }
      const entries = (listed.data as { entries: { number: number; mode: string; atoms: string[] }[] }).entries
      const hit = entries.find((e) => e.mode === 'distance' && e.atoms.length === 2 && e.atoms.every((s) => pair.has(s.replace(/:.$/, ''))))
      if (!hit) return { ok: false, error: 'Error: ~distance: there is no distance between those atoms' }
      return runOp(ctx, cc, 'remove_interaction', { rendId: id, number: hit.number })
    },
  })
}

/** The one molecule a specification is in, or why it is not one. */
function oneMolecule(targets: readonly Target[], what: string, spec: string): { ok: true; target: Target } | { ok: false; error: string } {
  if (targets.length === 1) return { ok: true, target: targets[0] }
  return { ok: false, error: `Error: ${what}: "${spec}" must be in one model (it is in ${targets.length})` }
}

/** The root mean square distance between paired positions. */
export function rmsd(a: readonly AtomView['pos'][], b: readonly AtomView['pos'][]): number {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += (a[i].x - b[i].x) ** 2 + (a[i].y - b[i].y) ** 2 + (a[i].z - b[i].z) ** 2
  return Math.sqrt(sum / a.length)
}

/** The positions of a target's atoms, in order. */
function positions(ctx: WorkerContext, sceneId: number, t: Target): AtomView['pos'][] {
  const out: AtomView['pos'][] = []
  forEachAtom(ctx, sceneId, t.obj.uid, t.sel, (a) => {
    out.push({ x: a.pos.x, y: a.pos.y, z: a.pos.z })
  })
  return out
}

const ALIGN_REFUSED = ['each', 'matchChainIds', 'matchNumbering', 'matchAtomNames', 'cutoffDistance', 'reportMatrix']

const align = chxCommand({
  words: ['align'],
  args: [
    { name: 'atoms', type: SpecArg, role: 'required' },
    { name: 'toAtoms', type: SpecArg, role: 'keyword' },
    { name: 'move', type: StringArg, role: 'keyword' },
    ...ALIGN_REFUSED.map((name) => ({ name, type: StringArg, role: 'keyword' as const })),
  ],
  mutates: true,
  summary: 'Move a model so that atoms fit onto others, pair by pair in order (least squares).',
  async run(ctx, args, cc) {
    const refused = ALIGN_REFUSED.find((k) => args[k] !== '')
    if (refused) return unsupported(`Error: align: ${refused} is not supported`)
    if (args.move !== '' && !'structures'.startsWith(args.move)) return { ok: false, error: 'Error: align: only move structures is supported' }
    if (args.toAtoms === '') return { ok: false, error: 'Error: align: give the atoms to fit onto with toAtoms' }
    const mov = targetsOf(ctx, cc.sceneId, args.atoms)
    if (!mov.ok) return mov
    const ref = targetsOf(ctx, cc.sceneId, args.toAtoms)
    if (!ref.ok) return ref
    const m = oneMolecule(mov.targets, 'align', args.atoms)
    if (!m.ok) return m
    const r = oneMolecule(ref.targets, 'align', args.toAtoms)
    if (!r.ok) return r
    if (m.target.obj.uid === r.target.obj.uid) return { ok: false, error: 'Error: align: the two sets of atoms are in the same model' }
    const n = positions(ctx, cc.sceneId, m.target).length
    const nRef = positions(ctx, cc.sceneId, r.target).length
    if (n !== nRef) return { ok: false, error: `Error: align: different numbers of atoms (${n} and ${nRef})` }
    if (n < 3) return { ok: false, error: `Error: align: fitting needs at least 3 atom pairs (got ${n})` }
    const res = await runOp(ctx, cc, 'superpose', {
      movId: m.target.obj.uid, refId: r.target.obj.uid, movSel: m.target.sel, refSel: r.target.sel,
      algo: 'LSQ', pivot: null, keepAsProperty: null,
    })
    if (!res.ok) return res
    const value = rmsd(positions(ctx, cc.sceneId, m.target), positions(ctx, cc.sceneId, r.target))
    cc.print(`RMSD between ${n} atom pairs is ${value.toFixed(3)} angstroms`)
    return { ok: true }
  },
})

const MATCHMAKER_IGNORED = ['pairing', 'alg', 'matrix', 'cutoffDistance', 'showAlignment', 'bring', 'gapOpen', 'gapExtend', 'ssFraction', 'computeSS', 'keepComputedSS', 'verbose']

/** `matchmaker` / `mmaker`: superpose each model of `atoms` onto `to` by US-align. */
function matchmakerCommand(word: string): ChxCommand {
  return chxCommand({
    words: [word],
    args: [
      { name: 'atoms', type: SpecArg, role: 'required' },
      { name: 'to', type: SpecArg, role: 'keyword' },
      ...MATCHMAKER_IGNORED.map((name) => ({ name, type: StringArg, role: 'keyword' as const, ignored: true })),
    ],
    mutates: true,
    summary: 'Superpose models onto a reference (by US-align structural alignment).',
    async run(ctx, args, cc) {
      warnIgnored(cc, word, args, MATCHMAKER_IGNORED)
      if (args.to === '') return { ok: false, error: `Error: ${word}: give the reference with to` }
      const ref = targetsOf(ctx, cc.sceneId, args.to)
      if (!ref.ok) return ref
      const r = oneMolecule(ref.targets, word, args.to)
      if (!r.ok) return r
      const mov = targetsOf(ctx, cc.sceneId, args.atoms)
      if (!mov.ok) return mov
      const movers = mov.targets.filter((t) => t.obj.uid !== r.target.obj.uid)
      if (movers.length === 0) return { ok: false, error: `Error: ${word}: no model to move apart from the reference` }
      for (const t of movers) {
        cc.warn(`${word}: #${t.obj.model} is superposed by US-align (a structural alignment), not ChimeraX's sequence alignment; the fit can differ`)
        const res = await runOp(ctx, cc, 'superpose', {
          movId: t.obj.uid, refId: r.target.obj.uid, movSel: t.sel, refSel: r.target.sel,
          algo: 'USalign', pivot: null, keepAsProperty: null,
        })
        if (!res.ok) return res
        cc.print(`Matched ${t.obj.name} #${t.obj.model} to ${r.target.obj.name} #${r.target.obj.model}`)
      }
      return { ok: true }
    },
  })
}

const DSSP_IGNORED = ['energyCutoff', 'minHelixLen', 'minStrandLen', 'report']

/**
 * `dssp [atoms]`: compute the secondary structure of the proteins reached
 * again from their coordinates (`set_secondary_structure`, CueMol's own
 * DSSP-like assignment, for each whole molecule as ChimeraX does for each
 * structure). ChimeraX's cut-offs are not CueMol's settings: warned.
 */
const dssp = chxCommand({
  words: ['dssp'],
  args: [
    { name: 'atoms', type: SpecArg, role: 'optional' },
    ...DSSP_IGNORED.map((name) => ({ name, type: StringArg, role: 'keyword' as const, ignored: true })),
  ],
  mutates: true,
  summary: 'Compute the secondary structure of proteins from their coordinates.',
  async run(ctx, args, cc) {
    warnIgnored(cc, 'dssp', args, DSSP_IGNORED)
    const found = targetsOf(ctx, cc.sceneId, args.atoms)
    if (!found.ok) return found
    for (const t of found.targets) {
      const res = await runOp(ctx, cc, 'set_secondary_structure', { objId: t.obj.uid, selection: null, type: null, ignoreBulge: null, helixGapAngle: null })
      if (!res.ok) return res
    }
    return { ok: true }
  },
})

export const ANALYSIS_COMMANDS: Record<string, ChxCommand> = {
  dssp,
  distance,
  distanceDelete: distanceDeleteCommand(['distance', 'delete']),
  undistance: distanceDeleteCommand(['~distance']),
  align,
  matchmaker: matchmakerCommand('matchmaker'),
  mmaker: matchmakerCommand('mmaker'),
}
