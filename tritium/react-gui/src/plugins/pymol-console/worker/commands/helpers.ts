/**
 * @file plugins/pymol-console/worker/commands/helpers.ts
 * @description The lookups and conversions the commands share.
 *
 * Two things recur. PyMOL addresses everything by name and supports `*`
 * wildcards (`delete measure*`), while every worker service takes a uid, so
 * one place turns a pattern into the objects it matches. And PyMOL's
 * arguments arrive as strings, so one place turns them into numbers, flags,
 * and paths without each command inventing its own rules.
 */

import { globToRegExp } from '@renderer/worker/server/catalog/glob'
import { objectNodes, rendererNodesOf } from '@renderer/worker/server/catalog/refs'
import { parseBoolText, parseNumberText } from '@renderer/worker/server/catalog/argValues'
import type { OpArgsMap, OpName } from '@renderer/worker/server/catalog/opArgs'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import { listSceneObjects } from '@renderer/worker/server/services/scene/listSceneObjects'
import type { SceneObjectEntry } from '@renderer/worker/server/services/scene/listSceneObjects'
import type { SceneTreeNode } from '@renderer/worker/shared/sceneTreeTypes'
import { isMoleculeClass } from '@renderer/worker/shared/objectClasses'
import { selectionNames, selectionScope, translateSelection } from '../sel/translate'
import { SelParseError } from '../sel/parse'
import { scopedSelection, scopedSelectionNames } from './scopedSelections'
import { getSelDefs } from '@renderer/worker/server/services/select/getSelDefs'
import { getSelHitCount } from '@renderer/worker/server/services/select/getSelHitCount'
import { getGenericProps } from '@renderer/worker/server/services/props/read'
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver'
import { runOp as runConsoleOp } from '@plugins/console/worker/dialect-api'
import type { CmdContext, OpRun } from '@plugins/console/worker/dialect-api'
import { pymolColourValue } from './pymolColors'

/** PyMOL's name for every object at once. */
export const ALL = 'all'

/** PyMOL name patterns are the native console's: `*` and `?` are wildcards. */
export { globToRegExp }

/**
 * A name as PyMOL spells it: a port of `ObjectMakeValidName`
 * (layer1/PyMOLObject.cpp). Letters, digits and `+ - . ^ _` stay; any other
 * character becomes `_`, with a run of them written once and none at either
 * end (`lig "A"` is `lig_A`).
 *
 * PyMOL has no name with a space or a quote in it, and so no way to write
 * one: an object CueMol names that way is named here the way PyMOL would
 * have named it on loading.
 */
export function pymolName(name: string): string {
  const spelled = name.split(/[^A-Za-z0-9+\-.^_]+/).filter((part) => part !== '').join('_')
  // A name of nothing PyMOL can write keeps its own spelling: better
  // listed and unreachable by name than listed as nothing.
  return spelled === '' ? name : spelled
}

/**
 * Whether `typed` names something called `name`: by the name itself or by
 * PyMOL's spelling of it, regardless of case as PyMOL compares names
 * (`2ACY` for `2acy`).
 */
export function namesIt(name: string, typed: string): boolean {
  const t = typed.toLowerCase()
  return name.toLowerCase() === t || pymolName(name).toLowerCase() === t
}

/**
 * The objects in the scene whose names match `pattern`.
 *
 * `all` (and `*`) mean every object, as in PyMOL. An exact name is matched
 * exactly, so an object whose name contains a `*` is still reachable. A name
 * PyMOL could not write is also matched by PyMOL's spelling (`pymolName`).
 */
export function resolveObjects(
  ctx: WorkerContext,
  sceneId: number,
  pattern: string,
): SceneObjectEntry[] {
  const { objects } = listSceneObjects(ctx, { sceneId })
  const want = pattern.trim()
  if (want === ALL || want === '*' || want === '') return objects
  const exact = objects.filter((o) => o.name === want)
  if (exact.length > 0) return exact
  const caseless = objects.filter((o) => namesIt(o.name, want))
  if (caseless.length > 0) return caseless
  const re = globToRegExp(want)
  return objects.filter((o) => re.test(o.name) || re.test(pymolName(o.name)))
}

/** The one object `pattern` names, or a reason it did not name exactly one. */
export function resolveOneObject(
  ctx: WorkerContext,
  sceneId: number,
  pattern: string,
): { ok: true; obj: SceneObjectEntry } | { ok: false; error: string } {
  const hits = resolveObjects(ctx, sceneId, pattern)
  if (hits.length === 0) return { ok: false, error: `Error: object "${pattern}" not found` }
  if (hits.length > 1) {
    const names = hits.map((o) => o.name).join(', ')
    return { ok: false, error: `Error: "${pattern}" matches more than one object: ${names}` }
  }
  return { ok: true, obj: hits[0] }
}

/**
 * The molecules `pattern` names, in scene order; every one by default.
 *
 * A selection only means anything against a molecule, and the class name is
 * the only thing `listSceneObjects` reports that separates one from a map or
 * a surface (`isMoleculeClass`: MolCoord, its `*Mol` subclasses and an MD
 * Trajectory, which `load_traj` makes of a molecule).
 */
export function molecules(
  ctx: WorkerContext,
  sceneId: number,
  pattern: string = ALL,
): SceneObjectEntry[] {
  return resolveObjects(ctx, sceneId, pattern).filter(
    (o) => isMoleculeClass(o.className),
  )
}

/** A renderer somewhere in the scene, with the object it hangs from. */
export interface SceneRendererEntry {
  rendId: number
  rendName: string
  objId: number
  objName: string
}

/**
 * Every renderer in the scene, including those inside renderer groups.
 *
 * PyMOL names things the console has to find again -- `isomesh msh, map`
 * makes an object there and a renderer here -- so a command that addresses
 * something by name has to be able to see renderers too.
 */
export function sceneRenderers(ctx: WorkerContext, sceneId: number): SceneRendererEntry[] {
  return objectNodes(ctx, sceneId).flatMap((obj) =>
    rendererNodesOf(obj)
      .filter((n) => n.type === 'renderer')
      .map((n) => ({ rendId: n.id, rendName: n.name, objId: obj.id, objName: obj.name })),
  )
}

/** The renderers whose name matches `pattern`, exactly or by wildcard. */
export function resolveRenderers(
  ctx: WorkerContext,
  sceneId: number,
  pattern: string,
): SceneRendererEntry[] {
  const want = pattern.trim()
  if (want === '' || want === ALL || want === '*') return []
  const all = sceneRenderers(ctx, sceneId)
  const exact = all.filter((r) => r.rendName === want)
  if (exact.length > 0) return exact
  const spelled = all.filter((r) => pymolName(r.rendName) === want)
  if (spelled.length > 0) return spelled
  const re = globToRegExp(want)
  return all.filter((r) => re.test(r.rendName))
}

export { resolvePath } from '@plugins/console/worker/dialect-api'

/** A file's name without its directory or final extension. */
export function fileStem(filePath: string): string {
  const base = filePath.split(/[\\/]/).pop() ?? filePath
  // `1crn.pdb.gz` is `1crn`, as in PyMOL: a compression suffix goes too.
  return base.replace(/\.(gz|bz2|xz|zip)$/i, '').replace(/\.[^.]+$/, '')
}

/** Parse a number argument, or null when it is not one. */
export const toNumber = parseNumberText

/** Parse PyMOL's loose booleans (`1`/`0`, `on`/`off`, `yes`/`no`, `true`/`false`). */
export const toBoolean = parseBoolText

/**
 * Whether an argument was left at a default that means "not asked for".
 *
 * PyMOL's defaults are sentinels as often as values (`state=0`, `dpi=-1.0`,
 * `animate=-1`), and a command should only warn about an argument it cannot
 * honour when the user actually gave one.
 */
export function isDefaulted(raw: string | undefined, defaultValue: string): boolean {
  return raw === undefined || raw.trim() === defaultValue
}

/** Render a list of names the way PyMOL prints one. */
export function formatNameList(names: readonly string[]): string {
  return `[${names.map((n) => `'${n}'`).join(', ')}]`
}

/** PyMOL's spelling of "everything": `all`, `(all)`, `*`, or nothing at all. */
export function isAllSelection(raw: string): boolean {
  const t = raw.trim().replace(/^\((.*)\)$/, '$1').trim()
  return t === '' || t === ALL || t === '*'
}

/** A molecule and the CueMol expression to apply inside it. */
export type MolSelection = MoleculeSelection

/**
 * The molecule and selection a PyMOL argument names, for a command that
 * works on one molecule at a time (`save`, `align`).
 *
 * The molecule is the one the expression names (`1abc`, `1abc and chain A`,
 * see `moleculeSelections`); naming two is refused. `all` needs the scene to
 * have exactly one molecule. An expression that names none is evaluated
 * against the molecule it matches atoms in; when it matches in more than
 * one, the first of those, with a warning.
 *
 * @param warn - where the "first molecule only" warning goes.
 */
export function resolveMolSelection(
  ctx: WorkerContext,
  sceneId: number,
  raw: string,
  warn: (text: string) => void,
): { ok: true; target: MolSelection } | { ok: false; error: string } {
  const mols = molecules(ctx, sceneId)
  if (mols.length === 0) return { ok: false, error: 'Error: no molecule in the scene' }
  if (isAllSelection(raw) && mols.length > 1) {
    return {
      ok: false,
      error: `Error: name one molecule (${mols.map((m) => m.name).join(', ')}); this works on one at a time`,
    }
  }
  const res = moleculeSelections(ctx, sceneId, raw)
  if (!res.ok) return res
  if (res.named && res.items.length > 1) {
    const names = res.items.map((i) => i.obj.name).join(', ')
    return { ok: false, error: `Error: the selection names more than one molecule (${names}); this works on one at a time` }
  }
  if (!res.named && res.items.length > 1) {
    // The molecule the expression matches something in: `lig` extracted into
    // its own object is found there rather than read in the first molecule.
    const hit = res.items.filter((i) => (getSelHitCount(ctx, { sceneId, molId: i.obj.uid, selStr: i.selStr }).count ?? 0) > 0)
    if (hit.length === 1) return { ok: true, target: hit[0] }
    const pick = hit[0] ?? res.items[0]
    warn(`using "${pick.obj.name}" only: name the object in the selection to pick another`)
    return { ok: true, target: pick }
  }
  return { ok: true, target: res.items[0] }
}

/**
 * The object or selection a name means: itself when something has that
 * name, else the one name it is an unambiguous prefix of -- PyMOL reads
 * `pykF_Mut` as the selection `pykF_Muts`, as it does command and keyword
 * prefixes.
 */
function completeName(ctx: WorkerContext, sceneId: number, name: string, mols: readonly SceneObjectEntry[]): string {
  const lower = name.toLowerCase()
  if (mols.some((m) => namesIt(m.name, name)) || scopedSelection(sceneId, name)) return name
  if (ctx.styleMgr.getStrData('sel', name, sceneId)) return name
  const defs = getSelDefs(ctx, { sceneId })
  const all = [...mols.map((m) => pymolName(m.name)), ...scopedSelectionNames(sceneId), ...defs.scene]
  const found = [...new Set(all.filter((c) => c.toLowerCase().startsWith(lower)))]
  return found.length === 1 ? found[0] : name
}

/** One molecule and the CueMol expression a PyMOL selection means inside it. */
export interface MoleculeSelection {
  obj: SceneObjectEntry
  /** CueMol expression; `*` for the whole molecule. */
  selStr: string
}

/**
 * A PyMOL selection, as one CueMol expression per molecule.
 *
 * PyMOL evaluates a selection over the whole scene, where an object name is
 * one of the terms (`1abc and chain A`). CueMol evaluates it against one
 * molecule at a time and reads a bare word as a named selection, so an
 * object name would be refused as an undefined reference. Here each object
 * name becomes `all` inside that molecule and `none` inside the others, and
 * only the molecules the expression can match in are returned
 * (`selectionScope`: `1abc and chain A` is 1abc, `chain A or lig` is every
 * molecule).
 * A name `select` kept per molecule (`scopedSelections.ts`) reads the same
 * way: its expression inside the molecules it covers, `none` elsewhere.
 * Other names stay as they are: the scene's named selections.
 *
 * @returns the molecules to act on, in scene order, and whether the
 *   expression named any of them (objects or per-molecule names).
 */
export function moleculeSelections(
  ctx: WorkerContext,
  sceneId: number,
  raw: string,
): { ok: true; items: MoleculeSelection[]; named: boolean } | { ok: false; error: string } {
  const mols = molecules(ctx, sceneId)
  if (mols.length === 0) return { ok: false, error: 'Error: no molecule in the scene' }
  if (isAllSelection(raw)) return { ok: true, items: mols.map((obj) => ({ obj, selStr: '*' })), named: false }

  // By name or PyMOL's spelling of it, regardless of case (`namesIt`).
  const isMol = (n: string): boolean => mols.some((m) => namesIt(m.name, n))
  const used = selectionNames(raw)
  const mentioned = new Set(used.map((n) => n.toLowerCase()).filter(isMol))
  const scoped = new Map(used.flatMap((n) => {
    const s = isMol(n) ? undefined : scopedSelection(sceneId, n)
    return s ? [[n, s] as const] : []
  }))
  const named = mentioned.size > 0 || scoped.size > 0
  // Only the molecules the expression can match in (`selectionScope`).
  const scope = named
    ? selectionScope<number>(raw, (n) => {
        const objs = mols.filter((m) => namesIt(m.name, n))
        if (objs.length > 0) return new Set(objs.map((m) => m.uid))
        const s = scoped.get(n)
        return s ? new Set(s.keys()) : null
      })
    : null
  const targets = scope === null ? mols : mols.filter((m) => scope.has(m.uid))
  // How a name reads inside one molecule.
  const resolverFor = (obj: SceneObjectEntry) => (typed: string): string | undefined => {
    // An object-name pattern (`1k4c_*`), as PyMOL takes one in a selection.
    if (/[*?]/.test(typed) && !isMol(typed)) {
      const re = globToRegExp(typed)
      const hit = (m: SceneObjectEntry): boolean => re.test(m.name) || re.test(pymolName(m.name))
      if (mols.some(hit)) return hit(obj) ? 'all' : 'none'
    }
    const n = completeName(ctx, sceneId, typed, mols)
    if (isMol(n)) return namesIt(obj.name, n) ? 'all' : 'none'
    const s = scoped.get(n) ?? scopedSelection(sceneId, n)
    if (s) return s.has(obj.uid) ? `(${s.get(obj.uid)})` : 'none'
    return n === typed ? undefined : n
  }
  // What only the molecule can answer: `byobject` and `rep`.
  const contextFor = (obj: SceneObjectEntry) => ({
    matches: (expr: string) => (getSelHitCount(ctx, { sceneId, molId: obj.uid, selStr: expr }).count ?? 0) > 0,
    rep: (reps: readonly string[]) => shownAs(ctx, sceneId, obj.uid, reps),
  })
  const items: MoleculeSelection[] = []
  for (const obj of targets) {
    // The distance operators reach the other molecules (`lig` a separate
    // object in `polymer within 5 of lig`), as PyMOL's whole-scene ones do.
    const others = mols.filter((m) => m.uid !== obj.uid).map((m) => ({
      ...contextFor(m),
      name: m.name,
      names: resolverFor(m),
      // An expression that does not compile counts as matching: C++ reports it.
      matches: (expr: string) => (getSelHitCount(ctx, { sceneId, molId: m.uid, selStr: expr }).count ?? 1) > 0,
    }))
    const translated = translateSelection(raw, resolverFor(obj), others, contextFor(obj))
    if (!translated.ok) return translated
    items.push({ obj, selStr: translated.expr })
  }
  return { ok: true, items, named }
}

/** Prefix marking a renderer this console owns. */
export const OWNED = 'pym:'

/** The console representations each of PyMOL's `rep` names stands for. */
const REP_RENDERERS: Readonly<Record<string, readonly string[]>> = {
  lines: ['lines'],
  nonbonded: ['lines'],
  sticks: ['sticks'],
  spheres: ['spheres'],
  nb_spheres: ['spheres'],
  cartoon: ['cartoon', 'nucltube', 'nucl'],
  ribbon: ['ribbon'],
  surface: ['surface'],
  dots: ['dots'],
}

/**
 * PyMOL's `rep X`: the atoms a molecule shows as X, which is what the
 * console's renderer for X draws (`readShown`); none when it has no such
 * renderer or it is hidden. A representation the console does not keep per
 * atom (labels, mesh) is refused.
 */
function shownAs(ctx: WorkerContext, sceneId: number, objId: number, reps: readonly string[]): string {
  const rends = renderersOf(ctx, sceneId, objId)
  const parts: string[] = []
  for (const r of reps) {
    const owned = REP_RENDERERS[r]
    if (owned === undefined) throw new SelParseError(`rep ${r}: not available here`, 0)
    for (const name of owned) {
      const rend = rends.find((x) => x.name === `${OWNED}${name}`)
      if (!rend || rend.visible === false) continue
      const shown = readShown(ctx, sceneId, rend.id, rend.name)?.trim() || '*'
      if (shown !== 'none') parts.push(`(${shown})`)
    }
  }
  return parts.length === 0 ? 'none' : parts.join(' or ')
}

/**
 * The renderer property holding the atoms a console renderer draws. The
 * surface (`pym:surface`, a dsurface) is built from a fixed set of atoms
 * (`sel`, SURFACE_BASE) and draws the patches of `showsel`, so show / hide
 * edit `showsel` and the shape stays that of the whole molecule, as in
 * PyMOL. Every other one draws its `sel`.
 */
export function shownProp(rendName: string): 'sel' | 'showsel' {
  return rendName === `${OWNED}surface` ? 'showsel' : 'sel'
}

/** What PyMOL computes a surface from: the polymer, not solvent, ligands or ions. */
export const SURFACE_BASE = '(protein or nucleic)'

/** The paint colour that takes each atom's colour from its molecule's own colouring (`gfx::MolColorRef`). */
export const MOLCOL = '$molcol'

/**
 * Make one renderer show its molecule's per-atom colours: a paint colouring
 * of `* -> $molcol` alone. Settings such as `cartoon_color` add their own
 * line in front of it (repSettings.ts).
 */
export async function showMolColour(ctx: WorkerContext, cc: CmdContext, rendId: number): Promise<boolean> {
  const target = { nodeId: rendId, nodeType: 'renderer' } as const
  // A renderer with no colouring (labels, measurements) fails here and is left as it is.
  if (!(await runOp(ctx, cc, 'set_renderer_coloring', { ...target, mode: 'paint-type-paint', styleName: null })).ok) return false
  await runOp(ctx, cc, 'clear_paint', target)
  if (!(await runOp(ctx, cc, 'add_paint', { ...target, selection: '*', color: MOLCOL })).ok) return false
  // The rungs of the nucleic-acid ladder take their phosphate's colour (the
  // pivot of `nucl`; the tube beside it draws the backbone): give the
  // phosphates the base carbons' colour, as PyMOL draws the rungs.
  const objId = ownerOf(ctx, cc.sceneId, rendId)
  const isRungs = objId !== null && renderersOf(ctx, cc.sceneId, objId).some((r) => r.id === rendId && r.name === `${OWNED}nucl`)
  if (isRungs) {
    const read = await runOp(ctx, cc, 'get_atom_color', { objId, selection: 'nucleic and elem C' })
    const color = read.ok ? (read.data as { color?: string | null } | undefined)?.color : null
    if (color) await runOp(ctx, cc, 'add_paint', { ...target, selection: 'elem P', color })
  }
  return true
}

/**
 * PyMOL's `cartoon_side_chain_helper`: sticks and lines leave out the main
 * chain of the residues the cartoon draws, so only the side chains stick
 * out of it. Kept per scene, a global value and per-object ones.
 */
const sideChainHelper = new Map<number, { global: boolean; objects: Map<number, boolean> }>()

/** Set `cartoon_side_chain_helper` for one object, or globally (null). */
export function setSideChainHelper(sceneId: number, objId: number | null, on: boolean | null): void {
  const entry = sideChainHelper.get(sceneId) ?? { global: false, objects: new Map<number, boolean>() }
  if (objId === null) {
    entry.global = on ?? false
    entry.objects.clear()
  } else if (on === null) {
    entry.objects.delete(objId)
  } else {
    entry.objects.set(objId, on)
  }
  sideChainHelper.set(sceneId, entry)
}

/** Whether `cartoon_side_chain_helper` is on for an object. */
export function sideChainHelperOn(sceneId: number, objId: number): boolean {
  const entry = sideChainHelper.get(sceneId)
  return entry?.objects.get(objId) ?? entry?.global ?? false
}

/** The renderers the side chain helper narrows. */
const HELPED = new Set([`${OWNED}sticks`, `${OWNED}lines`])

/**
 * A helped selection as written: what is shown, less the main chain of the
 * cartoon's residues (`bysidech` keeps CA, and N of PRO, which the side
 * chain hangs from).
 */
const HELPED_RE = /^\((.*)\) and not \(\((.+)\) and not \(bysidech \(\2\)\)\)$/s

function helped(shown: string, cartoon: string): string {
  return `(${shown}) and not ((${cartoon}) and not (bysidech (${cartoon})))`
}

/** One renderer property, as text, or null. */
function rendProp(ctx: WorkerContext, sceneId: number, rendId: number, prop: string): string | null {
  const props = getGenericProps(ctx, { sceneId, nodeId: rendId, nodeType: 'renderer' })
  const entry = props.ok ? props.entries.find((e) => e.key === prop) : undefined
  return entry === undefined ? null : String(entry.value)
}

/**
 * The atoms a console renderer draws as show / hide set them (see
 * shownProp), without the side chain helper's part.
 */
export function readShown(ctx: WorkerContext, sceneId: number, rendId: number, rendName: string): string | null {
  const raw = rendProp(ctx, sceneId, rendId, shownProp(rendName))
  if (raw === null || !HELPED.has(rendName)) return raw
  return HELPED_RE.exec(raw)?.[1] ?? raw
}

/** The object a renderer belongs to, by uid. */
function ownerOf(ctx: WorkerContext, sceneId: number, rendId: number): number | null {
  const obj = objectNodes(ctx, sceneId).find((o) => rendererNodesOf(o).some((r) => r.id === rendId))
  return obj?.id ?? null
}

/** Write the atoms a console renderer draws (see shownProp), narrowed by the side chain helper. */
export async function writeShown(ctx: WorkerContext, cc: CmdContext, rendId: number, rendName: string, selStr: string): Promise<boolean> {
  let value = selStr
  if (HELPED.has(rendName) && selStr.trim() !== 'none') {
    const objId = ownerOf(ctx, cc.sceneId, rendId)
    const cartoon = objId === null ? undefined : renderersOf(ctx, cc.sceneId, objId).find((r) => r.name === `${OWNED}cartoon`)
    const drawn = cartoon ? readShown(ctx, cc.sceneId, cartoon.id, cartoon.name)?.trim() || '*' : 'none'
    if (objId !== null && sideChainHelperOn(cc.sceneId, objId) && drawn !== 'none') value = helped(selStr, drawn)
  }
  const res = shownProp(rendName) === 'showsel'
    ? await runOp(ctx, cc, 'set_node_prop', { nodeType: 'renderer', nodeId: rendId, prop: 'showsel', value })
    : await runOp(ctx, cc, 'set_renderer_selection', { rendId, selection: value })
  return res.ok
}

/**
 * Write the sticks and lines of an object again, after the cartoon or the
 * side chain helper changed.
 */
export async function refreshSideChainHelper(ctx: WorkerContext, cc: CmdContext, objId: number): Promise<void> {
  for (const r of renderersOf(ctx, cc.sceneId, objId)) {
    if (!HELPED.has(r.name)) continue
    const shown = readShown(ctx, cc.sceneId, r.id, r.name)
    if (shown !== null) await writeShown(ctx, cc, r.id, r.name, shown.trim() || '*')
  }
}

/** The renderers of one object, from the scene tree. */
export function renderersOf(ctx: WorkerContext, sceneId: number, objId: number): SceneTreeNode[] {
  const obj = objectNodes(ctx, sceneId).find((c) => c.id === objId)
  return obj ? rendererNodesOf(obj).filter((n) => n.type === 'renderer') : []
}

/**
 * Run a catalog op as part of a PyMOL command. Every write to the scene goes
 * through one (docs/architecture/console-pymol-dialect.md section 1), so it is
 * checked, logged and undone the way the native console's is.
 */
export async function runOp<K extends OpName>(ctx: WorkerContext, cc: CmdContext, name: K, args: OpArgsMap[K]): Promise<OpRun> {
  const colourArg: string | undefined = COLOUR_ARGS[name]
  const colour = colourArg === undefined ? undefined : (args as Record<string, unknown>)[colourArg]
  if (typeof colour === 'string') await definePymolColour(ctx, cc, colour)
  return runConsoleOp(ctx, cc, 'pym', name, args)
}

/** The scene-local style set PyMOL's colour names are defined in (and `set_color` writes). */
export const PYM_STYLE_SET = 'pym'

/** The argument of each op the console hands a colour name to. */
const COLOUR_ARGS: Readonly<Partial<Record<OpName, string>>> = {
  set_node_prop: 'value',
  add_paint: 'color',
  set_atom_colors: 'color',
}

/**
 * Define a PyMOL colour name in the scene's `pym` style set, from PyMOL's
 * table, unless a style set of the scene already has it (so a `set_color`
 * redefinition, also one read back from a saved scene, is kept). Anything
 * that is not a PyMOL name is left alone.
 */
async function definePymolColour(ctx: WorkerContext, cc: CmdContext, name: string): Promise<void> {
  const value = pymolColourValue(name)
  if (typeof value !== 'string') return
  const key = name.trim().toLowerCase()
  if (sceneColourNames(ctx, cc.sceneId).has(key)) return
  await runConsoleOp(ctx, cc, 'pym', 'define_color', { name: key, color: value, styleSet: PYM_STYLE_SET })
}

/** The colour names the scene's own style sets define, in lower case. */
export function sceneColourNames(ctx: WorkerContext, sceneId: number): Set<string> {
  try {
    const names = JSON.parse(ctx.styleMgr.getColorDefsJSON(sceneId) || '[]') as string[]
    return new Set(names.map((n) => n.toLowerCase()))
  } catch {
    return new Set()
  }
}

/** Show or hide one object or renderer (`set_visible`). */
export async function setVisible(
  ctx: WorkerContext,
  cc: CmdContext,
  nodeId: number,
  nodeType: 'object' | 'renderer',
  visible: boolean,
): Promise<boolean> {
  return (await runOp(ctx, cc, 'set_visible', { nodeId, nodeType, visible })).ok
}

/** Set (or with '' clear) a molecule's current selection (`set_mol_selection`). */
export async function setMolSelection(ctx: WorkerContext, cc: CmdContext, objId: number, selection: string): Promise<boolean> {
  return (await runOp(ctx, cc, 'set_mol_selection', { objId, selection })).ok
}

/**
 * A copy of a whole object -- atoms, renderers and colours -- named `name`.
 *
 * @returns the new object, or null when it could not be made
 */
export async function duplicateObject(
  ctx: WorkerContext,
  cc: CmdContext,
  obj: SceneObjectEntry,
  name: string,
): Promise<SceneObjectEntry | null> {
  const copied = await runOp(ctx, cc, 'copy_node', { nodeId: obj.uid, nodeType: 'object' })
  const data = copied.ok ? (copied.data as { form?: 'single' | 'rendArray'; xml?: string } | undefined) : undefined
  if (!data?.xml) return null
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
  if (!pasted.ok || !copy) return null
  const renamed = await runOp(ctx, cc, 'rename_node', { nodeId: copy.uid, nodeType: 'object', name })
  return renamed.ok ? { ...copy, name } : null
}

/**
 * PyMOL's "front" colour, the default of label text: black on a light
 * background, white on a dark one. Read when a label is made; it does not
 * follow a later change of the background.
 */
export function frontColour(ctx: WorkerContext, sceneId: number): string {
  const bg = getSceneOrNull(ctx, sceneId)?.bgcolor
  if (!bg) return '#ffffff'
  const lum = 0.299 * bg.r() + 0.587 * bg.g() + 0.114 * bg.b()
  return lum > 127.5 ? '#000000' : '#ffffff'
}
