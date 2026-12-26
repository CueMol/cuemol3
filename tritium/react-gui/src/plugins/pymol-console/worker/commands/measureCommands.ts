/**
 * @file plugins/pymol-console/worker/commands/measureCommands.ts
 * @description `distance`, `angle` and `dihedral`.
 *
 * Both programs take a selection per point, and differ in what a selection
 * that matches many atoms means.
 *
 * PyMOL's `distance` pairs each atom of the first selection with each of the
 * second, across objects too, and draws one label per pair -- every pair by
 * default, those within `cutoff` when one is given. That is followed here:
 * the pairs are drawn one by one through measure_geometry, at most
 * MAX_CONTACT_LABELS of them, so a large selection cannot flood the scene.
 * PyMOL's mode 4 (between the centroids) is CueMol's own reading of a
 * selection (C++ `AtomIntrElem::AI_SEL`).
 *
 * `angle` and `dihedral` loop over triples and quadruples in PyMOL, with no
 * cutoff: four selections of a hundred atoms is a hundred million labels.
 * Here they take each selection as its centroid, so one command draws one
 * label whatever it matches.
 *
 * The label is drawn by `helpers/atomintr`, so one typed here and one picked
 * with the mouse land in the same label set. The number is printed too,
 * which PyMOL does only under `quiet=0` -- on a console the answer is the
 * point of asking.
 */

import { measureAtomCount } from '@renderer/worker/server/services/helpers/atomintr'
import type { MeasureMode } from '@renderer/worker/server/services/helpers/atomintr'
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver'
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel'
import { getSelHitCount } from '@renderer/worker/server/services/select/getSelHitCount'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import type { CmdContext, CmdOutcome, PymCommand } from './types'
import { isDefaulted, moleculeSelections, runOp, toNumber } from './helpers'
import type { MoleculeSelection } from './helpers'
import { applyDashLook } from './sceneSettings'

/**
 * PyMOL's defaults for the arguments that follow the selections.
 *
 * Transcribed from `modules/pymol/querying.py`; `None` becomes the empty
 * string, since every argument arrives here as text.
 */
const TRAILING_DEFAULTS: Readonly<Record<string, string>> = {
  cutoff: '',
  mode: '',
  zoom: '0',
  width: '',
  length: '',
  gap: '',
  label: '1',
  quiet: '1',
  reset: '0',
  // PyMOL's ALL_STATES, which is 0.
  state: '0',
  state1: '-3',
  state2: '-3',
  state3: '-3',
  state4: '-3',
}

/** The arguments each command takes after its selections, in PyMOL's order. */
const TRAILING_ORDER: Readonly<Record<string, readonly string[]>> = {
  distance: ['cutoff', 'mode', 'zoom', 'width', 'length', 'gap', 'label', 'quiet',
             'reset', 'state', 'state1', 'state2'],
  angle: ['mode', 'label', 'reset', 'zoom', 'state', 'quiet', 'state1', 'state2', 'state3'],
  dihedral: ['mode', 'label', 'reset', 'zoom', 'state', 'quiet'],
}

function trailingParams(name: string): { name: string; default: string }[] {
  return (TRAILING_ORDER[name] ?? []).map((arg) => ({
    name: arg,
    default: TRAILING_DEFAULTS[arg] ?? '',
  }))
}

/** What PyMOL's distance mode / cutoff ask for (querying.py distance). */
type ContactMode =
  | { kind: 'centroid' }
  | { kind: 'contacts'; maxDist: number; hbondOnly: boolean }

/** The bound of a contact search asked for without a cutoff (angstroms). */
const UNBOUNDED_SEARCH = 1000

/** How far a contact search reached, as `distance` reports it. */
function within(maxDist: number): string {
  return Number.isFinite(maxDist) ? `within ${maxDist} angstroms` : '(no cutoff)'
}

/** The most labels one contact search draws, as the GUI's analysis caps them. */
const MAX_CONTACT_LABELS = 100

/**
 * PyMOL's default and modes 0 / 3 measure every atom pair (within the cutoff
 * when one is given), mode 2 lists polar contacts, and mode 4 measures
 * between the two centroids. Modes CueMol has nothing for are refused.
 */
export function contactMode(modeArg: string, cutoffArg: string): ContactMode | { error: string } {
  const mode = modeArg.trim()
  const cutoff = cutoffArg.trim() === '' ? null : toNumber(cutoffArg)
  if (cutoffArg.trim() !== '' && (cutoff === null || cutoff <= 0)) {
    return { error: 'Error: distance: cutoff must be a positive number' }
  }
  if (mode === '4') return { kind: 'centroid' }
  // Without a cutoff PyMOL measures every pair, however far apart.
  if (mode === '' || mode === '0' || mode === '3') return { kind: 'contacts', maxDist: cutoff ?? Infinity, hbondOnly: false }
  // PyMOL's polar-contact cutoff (h_bond_cutoff_edge) is about 3.6 A.
  if (mode === '2') return { kind: 'contacts', maxDist: cutoff ?? 3.6, hbondOnly: true }
  return { error: `Error: distance: mode ${mode} is not available (0, 2, 3 or 4)` }
}

/**
 * distance as a contact search: one dashed label per atom pair between the
 * two selections within the cutoff, in one molecule or across two.
 */
async function distanceContacts(
  ctx: WorkerContext,
  cc: CmdContext,
  args: Record<string, string>,
  mode: Extract<ContactMode, { kind: 'contacts' }>,
): Promise<CmdOutcome> {
  if (args.selection1.trim() === '' || args.selection2.trim() === '') {
    return { ok: false, error: 'Error: distance needs 2 selections' }
  }
  // PyMOL measures between the two selections over the whole scene: every
  // pair of molecules they match in, inside one molecule or across two.
  const hitsOf = (raw: string): MoleculeSelection[] | CmdOutcome => {
    const sels = moleculeSelections(ctx, cc.sceneId, raw)
    if (!sels.ok) return sels
    return sels.items.filter((it) => (getSelHitCount(ctx, { sceneId: cc.sceneId, molId: it.obj.uid, selStr: it.selStr }).count ?? 0) > 0)
  }
  const ones = hitsOf(args.selection1)
  if (!Array.isArray(ones)) return ones
  const twos = hitsOf(args.selection2)
  if (!Array.isArray(twos)) return twos
  // PyMOL makes an empty measurement and goes on.
  if (ones.length === 0 || twos.length === 0) {
    cc.warn('distance: a selection matches no atom; nothing measured')
    return { ok: true }
  }
  const same = args.selection1.trim() === args.selection2.trim()
  const label = args.name.trim() !== '' ? args.name.trim() : 'measure'

  // PyMOL's mode 0 / 3 is every pair of atoms within the cutoff, whatever
  // they are; CueMol's interaction search looks at polar atoms and carbons
  // only, so it found nothing between an O and an H. For selections of a
  // size where every pair can be checked, the pairs are found here and drawn
  // one by one.
  if (!mode.hbondOnly) {
    const a = ones.flatMap((it) => atomsOf(ctx, cc.sceneId, it))
    const b = twos.flatMap((it) => atomsOf(ctx, cc.sceneId, it))
    if (a.length * b.length <= MAX_PAIRS_CHECKED) {
      const d2 = mode.maxDist * mode.maxDist
      let count = 0
      let value = 0
      for (const [i, p] of a.entries()) {
        for (const [j, q] of b.entries()) {
          if (same ? j <= i : p.objUid === q.objUid && p.key === q.key) continue
          const dx = p.pos.x - q.pos.x
          const dy = p.pos.y - q.pos.y
          const dz = p.pos.z - q.pos.z
          if (dx * dx + dy * dy + dz * dz > d2 || count >= MAX_CONTACT_LABELS) continue
          const res = await runOp(ctx, cc, 'measure_geometry', {
            objId: p.objUid,
            atoms: [p.spec, q.spec],
            draw: true,
            label,
            atomObjects: p.objUid === q.objUid ? null : `#${q.objUid}`,
          })
          if (!res.ok) continue
          count += 1
          value = (res.data as { exactValue?: number } | undefined)?.exactValue ?? 0
        }
      }
      await applyDashLook(ctx, cc)
      // One pair is the common case of naming two atoms: the number is the answer.
      if (count === 1) cc.print(` distance: ${value.toFixed(2)} angstroms`)
      else cc.print(` distance: ${count} contacts ${within(mode.maxDist)}`)
      return { ok: true }
    }
  }
  let count = 0
  for (const one of ones) {
    for (const two of twos) {
      // `all, all` would measure each pair of molecules twice.
      if (same && two.obj.uid < one.obj.uid) continue
      const across = one.obj.uid !== two.obj.uid
      const res = await runOp(ctx, cc, 'analyze_interactions', {
        objId: one.obj.uid,
        selection: one.selStr,
        // The search needs a bound; this one is wider than any molecule.
        maxDist: Number.isFinite(mode.maxDist) ? mode.maxDist : UNBOUNDED_SEARCH,
        // C++ `hbond` (polar only) is the op's includeCarbon off.
        includeCarbon: !mode.hbondOnly,
        minDist: 0,
        maxLabels: MAX_CONTACT_LABELS,
        labelSet: label,
        obj2Id: across ? two.obj.uid : null,
        selection2: two.selStr,
      })
      // A pair of molecules with nothing between them is no error.
      if (!res.ok) {
        if (/no interaction/i.test(res.error)) continue
        return { ok: false, error: `Error: distance: ${res.error.replace(/^Error: /, '')}` }
      }
      count += (res.data as { count?: number } | undefined)?.count ?? 0
    }
  }
  await applyDashLook(ctx, cc)
  cc.print(` distance: ${count} contacts ${within(mode.maxDist)}${mode.hbondOnly ? ' (polar)' : ''}`)
  return { ok: true }
}

/** One atom as measure_geometry names it. */
interface AtomSpec {
  chain: string
  resid: string
  atomName: string
}

interface AtomIter {
  // A method, not `target =`: the property setter would rename the molecule.
  setTarget: (mol: unknown) => void
  sel: unknown
  first(): void
  next(): void
  hasMore(): boolean
  get(): { chainName: string; residIndex: number; name: string; pos: { x: number; y: number; z: number } }
}

/** Pairs checked one by one at most, for distance mode 0 / 3 (`distanceContacts`). */
const MAX_PAIRS_CHECKED = 250000

/** An atom of a selection, with what measure_geometry names it by and where it is. */
interface FoundAtom {
  objUid: number
  key: string
  spec: AtomSpec
  pos: { x: number; y: number; z: number }
}

/** The atoms a selection matches in one molecule. */
function atomsOf(ctx: WorkerContext, sceneId: number, it: MoleculeSelection): FoundAtom[] {
  const mol = getSceneOrNull(ctx, sceneId)?.getObject(it.obj.uid)
  const sel = makeSel(ctx, it.selStr, sceneId)
  const iter = ctx.svc.createObj('AtomIterator') as unknown as AtomIter | null
  if (!mol || !sel || !iter) return []
  iter.setTarget(mol)
  iter.sel = sel
  const out: FoundAtom[] = []
  for (iter.first(); iter.hasMore(); iter.next()) {
    const a = iter.get()
    const spec = { chain: a.chainName, resid: String(a.residIndex), atomName: a.name }
    out.push({ objUid: it.obj.uid, key: `${spec.chain}/${spec.resid}/${spec.atomName}`, spec, pos: { x: a.pos.x, y: a.pos.y, z: a.pos.z } })
  }
  return out
}

/** The one atom a selection matches in a molecule, or null when it is not exactly one. */
function oneAtom(ctx: WorkerContext, sceneId: number, it: MoleculeSelection): AtomSpec | null {
  const mol = getSceneOrNull(ctx, sceneId)?.getObject(it.obj.uid)
  const sel = makeSel(ctx, it.selStr, sceneId)
  const iter = ctx.svc.createObj('AtomIterator') as unknown as AtomIter | null
  if (!mol || !sel || !iter) return null
  iter.setTarget(mol)
  iter.sel = sel
  const out: AtomSpec[] = []
  for (iter.first(); iter.hasMore() && out.length < 2; iter.next()) {
    const a = iter.get()
    out.push({ chain: a.chainName, resid: String(a.residIndex), atomName: a.name })
  }
  return out.length === 1 ? out[0] : null
}

/**
 * PyMOL's unnamed `distance sel1, sel2`: a first argument that looks like a
 * selection (starts with `(`, or has a space or a `/`) is one, and the rest
 * move up one place (querying.py distance, "we're one argument off").
 */
export function shiftUnnamedDistance(args: Record<string, string>): Record<string, string> {
  const first = args.name.trim()
  if (first === '' || !(first.startsWith('(') || first.includes(' ') || first.includes('/'))) return args
  return {
    ...args,
    name: '',
    selection1: args.name,
    selection2: args.selection1,
    cutoff: args.selection2,
    mode: args.cutoff !== '' ? args.cutoff : args.mode,
  }
}

/** `distance` / `angle` / `dihedral`, which differ only in how many points. */
function measureCommand(name: 'distance' | 'angle' | 'dihedral', mode: MeasureMode): PymCommand {
  const count = measureAtomCount(mode)
  const selectionParams = Array.from({ length: count }, (_, i) => ({
    name: `selection${i + 1}`,
    default: '',
  }))
  const unit = mode === 'distance' ? 'angstroms' : 'degrees'
  return {
    name,
    // PyMOL's own signatures, transcribed: an argument this cannot honour is
    // still accepted so a line that works there does not fail here on an
    // argument count, and is warned about only when actually given.
    params: [{ name: 'name', default: '' }, ...selectionParams, ...trailingParams(name)],
    // PyMOL's `distance d, sel1, sel2` names the label first.
    mode: 'legacy',
    mutates: true,
    summary: `Measure the ${mode} between ${count} selections, and label it.`,
    completions: [
      null,
      ...selectionParams.map(() => ({
        source: 'selections' as const,
        description: 'selection',
        suffix: ', ' as const,
      })),
    ],
    async run(ctx, given, cc) {
      const args = name === 'distance' ? shiftUnnamedDistance(given) : given
      // distance draws one label per atom pair unless mode 4 asks for the
      // centroids, which take the path angle and dihedral take below.
      if (name === 'distance') {
        const contacts = contactMode(args.mode, args.cutoff)
        if ('error' in contacts) return { ok: false, error: contacts.error }
        if (contacts.kind === 'contacts') return distanceContacts(ctx, cc, args, contacts)
      } else if (!isDefaulted(args.mode, '')) {
        cc.warn(`${name}: mode is ignored (each selection is taken as its centroid)`)
      }
      for (const arg of ['zoom', 'width', 'length', 'gap', 'label', 'reset', 'state'] as const) {
        const spec = TRAILING_DEFAULTS[arg]
        if (spec !== undefined && !isDefaulted(args[arg], spec)) {
          cc.warn(`${name}: ${arg} is ignored (not supported)`)
        }
      }

      const scene = getSceneOrNull(ctx, cc.sceneId)
      if (!scene) return { ok: false, error: 'Error: no scene' }

      // Each selection read in every molecule, kept where it matches atoms.
      const perArg: MoleculeSelection[][] = []
      for (let i = 0; i < count; i += 1) {
        const raw = args[`selection${i + 1}`] ?? ''
        if (raw.trim() === '') {
          return { ok: false, error: `Error: ${name} needs ${count} selections` }
        }
        const res = moleculeSelections(ctx, cc.sceneId, raw)
        if (!res.ok) return res
        const hit = res.items.filter((it) => (getSelHitCount(ctx, { sceneId: cc.sceneId, molId: it.obj.uid, selStr: it.selStr }).count ?? 0) > 0)
        // PyMOL makes an empty measurement and goes on.
        if (hit.length === 0) {
          cc.warn(`${name}: "${raw.trim()}" matches no atom; nothing measured`)
          return { ok: true }
        }
        perArg.push(hit)
      }
      const target = args.name.trim()
      const label = target === '' ? 'measure' : target

      // One molecule every selection matches in: measured there, each
      // selection taken as its centroid.
      const common = perArg[0].filter((it) => perArg.every((items) => items.some((x) => x.obj.uid === it.obj.uid)))
      if (common.length === 0) {
        // Across molecules: PyMOL scripts measure between single atoms, which
        // measure_geometry takes in different objects.
        const atoms = perArg.map((items) => (items.length === 1 ? oneAtom(ctx, cc.sceneId, items[0]) : null))
        if (atoms.some((a) => a === null)) {
          return { ok: false, error: `Error: ${name} across objects needs each selection to be one atom` }
        }
        const found = atoms as AtomSpec[]
        const res = await runOp(ctx, cc, 'measure_geometry', {
          objId: perArg[0][0].obj.uid,
          atoms: found,
          draw: true,
          label,
          // By uid: two objects can have the same name.
          atomObjects: perArg.slice(1).map((items) => `#${items[0].obj.uid}`).join(' '),
        })
        if (!res.ok) return res
        await applyDashLook(ctx, cc)
        const value = (res.data as { exactValue?: number } | undefined)?.exactValue ?? 0
        cc.print(` ${name}: ${value.toFixed(2)} ${unit}`)
        return { ok: true }
      }
      const measured = common[0]
      if (common.length > 1) {
        cc.warn(`measuring "${measured.obj.name}" only: name the object in a selection to pick another`)
      }
      const sels = perArg.map((items) => (items.find((x) => x.obj.uid === measured.obj.uid) as MoleculeSelection).selStr)
      const res = await runOp(ctx, cc, 'measure_selections', {
        objId: measured.obj.uid,
        selections: sels.join('; '),
        label,
      })
      if (!res.ok) return res
      await applyDashLook(ctx, cc)
      const value = (res.data as { value?: number } | undefined)?.value ?? 0

      // Two decimals, as the coordinates themselves are given to about that.
      cc.print(` ${name}: ${value.toFixed(2)} ${unit}`)
      return { ok: true }
    },
  }
}

export const MEASURE_COMMANDS: PymCommand[] = [
  measureCommand('distance', 'distance'),
  measureCommand('angle', 'angle'),
  measureCommand('dihedral', 'torsion'),
]
