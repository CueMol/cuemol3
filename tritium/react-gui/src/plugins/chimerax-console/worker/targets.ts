/**
 * @file plugins/chimerax-console/worker/targets.ts
 * @description What an atom specification names in the scene: the molecules
 * and, in each, the atoms (as a CueMol selection), and the maps it names
 * whole.
 */

import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import { getGenericProps, makeSel, getSceneOrNull } from '@renderer/worker/server/plugin-api/scene'
// Read-only helpers (op-catalog.md 3.1: reading a property or a paint state
// is not an operation of its own).
import { ALL, emitFor, NONE } from './spec/emit'
import type { EmitContext } from './spec/emit'
import type { SpecNode } from './spec/parse'
import { parseSpec, SpecError } from './spec/parse'
import { isSelector, withSceneSelectors } from './spec/selectors'
import { selectionNames } from './names'
import { chxNames } from './chxNames'
import { isMolecule, numberedObjects } from './models'
import type { NumberedObject } from './models'
import { displayedAtoms } from './display'

/** One molecule and the CueMol expression a specification means in it. */
export interface Target {
  obj: NumberedObject
  sel: string
}

/** A failure to read a specification, with a caret under where. */
function specError(text: string, e: SpecError): string {
  return `${text}\n${' '.repeat(e.pos)}^ ${e.message}`
}

/** One atom, as `MolAtom` exposes it (read only). */
export interface AtomView {
  /** CueMol's atom id (`aid`). */
  id: number
  name: string
  element: string
  bfac: number
  occ: number
  chainName: string
  /** The residue number with its insertion code (`10`, `10A`). */
  residIndex: string
  residName: string
  pos: { x: number; y: number; z: number }
}

/** An atom iterator, as `AtomIterator` exposes it. */
interface AtomIter {
  // A method, not `target =`: the property setter would rename the molecule.
  setTarget: (mol: unknown) => void
  sel: unknown
  first(): void
  next(): void
  hasMore(): boolean
  get(): AtomView
}

/**
 * Visit the atoms `expr` matches in object `objUid`, in order; stop when
 * `visit` returns false. Read only (compiling a selection and walking its
 * atoms is no operation of its own).
 */
export function forEachAtom(ctx: WorkerContext, sceneId: number, objUid: number, expr: string, visit: (a: AtomView) => boolean | void): void {
  const mol = getSceneOrNull(ctx, sceneId)?.getObject(objUid)
  const sel = makeSel(ctx, expr, sceneId)
  const iter = ctx.svc.createObj('AtomIterator') as unknown as AtomIter | null
  if (!mol || !sel || !iter) return
  iter.setTarget(mol)
  iter.sel = sel
  for (iter.first(); iter.hasMore(); iter.next()) if (visit(iter.get()) === false) return
}

/**
 * The scene as the specification emitter sees it: the molecules (for a zone,
 * which reaches across models) and a way to read which atoms an expression
 * matches (for zones to whole chains or models). Reads only.
 */
export function emitContext(ctx: WorkerContext, sceneId: number): EmitContext {
  const mols = numberedObjects(ctx, sceneId).filter(isMolecule)
  /** Visit the atoms `expr` matches in model `model`; stop when `visit` says so. */
  const eachAtom = (model: number, expr: string, visit: (chain: string) => boolean): void => {
    const obj = mols.find((m) => m.model === model)
    if (obj) forEachAtom(ctx, sceneId, obj.uid, expr, (a) => visit(a.chainName))
  }
  const own = chxNames(ctx, sceneId)
  const names = selectionNames(ctx, sceneId)
  return {
    models: mols.map((m) => ({ model: m.model, name: m.name })),
    namedSelections: names,
    currentSelection(model) {
      const obj = mols.find((m) => m.model === model)
      if (!obj) return NONE
      const props = getGenericProps(ctx, { sceneId, nodeId: obj.uid, nodeType: 'object' })
      const sel = props.ok ? props.entries.find((e) => e.key === 'sel')?.value : undefined
      const text = sel === null || sel === undefined ? '' : String(sel).trim()
      return text === '' ? NONE : text
    },
    chainsHit(model, expr) {
      const chains = new Set<string>()
      eachAtom(model, expr, (c) => { chains.add(c); return true })
      return [...chains].sort()
    },
    anyHit(model, expr) {
      let hit = false
      eachAtom(model, expr, () => { hit = true; return false })
      return hit
    },
    displayedAtoms(model) {
      const obj = mols.find((m) => m.model === model)
      return obj ? displayedAtoms(ctx, sceneId, obj.uid) : NONE
    },
    expandName(name) {
      const spec = own.get(name)
      if (spec === undefined) return undefined
      const read = withSceneSelectors(names, () => parseSpec(spec, isSelector))
      return read?.node
    },
  }
}

/** A specification read into its tree, with the scene's named selections as selectors. */
export function readSpec(ctx: WorkerContext, sceneId: number, spec: string): { ok: true; node: SpecNode; consumed: number } | { ok: false; error: string; unsupported?: true } {
  try {
    const names = selectionNames(ctx, sceneId)
    const read = withSceneSelectors(names, () => parseSpec(spec, isSelector))
    if (!read) return { ok: false, error: `Error: "${spec}" is not an atom specification` }
    return { ok: true, node: read.node, consumed: read.consumed }
  } catch (e) {
    if (e instanceof SpecError) return { ok: false, error: specError(spec, e), ...(e.unsupported ? { unsupported: true as const } : {}) }
    throw e
  }
}

/**
 * The molecules a specification tree reaches, each with what it means there.
 *
 * @param text - the specification's text, for the caret of an error
 */
export function targetsOfNode(ctx: WorkerContext, sceneId: number, node: SpecNode, text: string): { ok: true; targets: Target[] } | { ok: false; error: string; unsupported?: true } {
  const mols = numberedObjects(ctx, sceneId).filter(isMolecule)
  try {
    const ec = emitContext(ctx, sceneId)
    const targets: Target[] = []
    for (const obj of mols) {
      const sel = emitFor(node, obj.model, ec)
      if (sel !== NONE) targets.push({ obj, sel })
    }
    return { ok: true, targets }
  } catch (e) {
    if (e instanceof SpecError) return { ok: false, error: specError(text, e), ...(e.unsupported ? { unsupported: true as const } : {}) }
    throw e
  }
}

/**
 * The molecules a specification reaches, each with what it means there.
 * An empty specification is every molecule, whole.
 */
export function targetsOf(ctx: WorkerContext, sceneId: number, spec: string): { ok: true; targets: Target[] } | { ok: false; error: string; unsupported?: true } {
  if (spec.trim() === '') {
    return { ok: true, targets: numberedObjects(ctx, sceneId).filter(isMolecule).map((obj) => ({ obj, sel: '*' })) }
  }
  const read = readSpec(ctx, sceneId, spec)
  return read.ok ? targetsOfNode(ctx, sceneId, read.node, spec) : read
}

/**
 * The objects other than molecules (maps) a specification reaches as a
 * whole: every one for an empty specification, else those a model part
 * names with nothing below it (`#1`, `#1-3`). A chain, residue, atom or
 * selector part reaches atoms only, so no map (as in ChimeraX, where a
 * volume has none).
 */
export function wholeMapsOf(ctx: WorkerContext, sceneId: number, spec: string): NumberedObject[] {
  const maps = numberedObjects(ctx, sceneId).filter((o) => !isMolecule(o))
  if (spec.trim() === '' || maps.length === 0) return maps
  const read = readSpec(ctx, sceneId, spec)
  if (!read.ok) return []
  const ec = emitContext(ctx, sceneId)
  return maps.filter((o) => {
    try {
      return emitFor(read.node, o.model, ec) === ALL
    } catch (e) {
      if (e instanceof SpecError) return false
      throw e
    }
  })
}
