/**
 * @file plugins/pymol-console/worker/commands/shown.ts
 * @description What each representation shows: the renderers this dialect
 * owns, the atoms a renderer is limited to, and the side-chain helper that
 * trims what the stick renderers draw.
 */

import { objectNodes, rendererNodesOf } from '@renderer/worker/server/plugin-api/catalog'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import { getGenericProps } from '@renderer/worker/server/plugin-api/scene'
import type { SceneTreeNode } from '@renderer/worker/shared/sceneTreeTypes'
import { SelParseError } from '../sel/parse'
import type { CmdContext } from '@plugins/console/worker/dialect-api'
import { runOp } from './helpers'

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
export function shownAs(ctx: WorkerContext, sceneId: number, objId: number, reps: readonly string[]): string {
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
export function ownerOf(ctx: WorkerContext, sceneId: number, rendId: number): number | null {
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
