/**
 * @file plugins/pymol-console/worker/commands/names.ts
 * @description What a PyMOL name or selection argument refers to in the scene:
 * objects by name or pattern, a dialect-owned renderer, and a selection as
 * the molecules and atoms it covers.
 */

import { globToRegExp, objectNodes, rendererNodesOf } from '@renderer/worker/server/plugin-api/catalog'
import type { WorkerContext, SceneObjectEntry } from '@renderer/worker/server/plugin-api/scene'
import { listSceneObjects, getSelDefs, getSelHitCount } from '@renderer/worker/server/plugin-api/scene'
import { isMoleculeClass } from '@renderer/worker/shared/objectClasses'
import { selectionNames, selectionScope, translateSelection } from '../sel/translate'
import { scopedSelection, scopedSelectionNames } from './scopedSelections'
import { ALL, isAllSelection } from './helpers'
import { shownAs } from './shown'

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
