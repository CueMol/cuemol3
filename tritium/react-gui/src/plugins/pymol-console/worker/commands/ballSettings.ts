/**
 * @file plugins/pymol-console/worker/commands/ballSettings.ts
 * @description The PyMOL settings whose value differs from atom to atom:
 * `sphere_scale` on a selection, `alter`'s `vdw`, and the balls of the sticks
 * (`stick_ball`, `stick_ball_ratio`, `stick_h_scale`). They are what makes
 * the hydrogens of a ball-and-stick picture smaller than the other atoms.
 *
 * They become the scalar scheme of the console renderer
 * (docs/architecture/atom-scalar-scheme.md): entries per selection on `pym:spheres`, a radius per element on `pym:sticks`.
 *
 * The values are kept per scene for this session, as repSettings.ts keeps
 * its own, because a script sets them before it shows anything.
 */

import { getGenericProps } from '@renderer/worker/server/plugin-api/scene'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import { VDW, mapRadii, putRadii, rowsWithAtoms, tidyRadius } from '@plugins/console/worker/dialect-api'
import type { RadiusRow } from '@plugins/console/worker/dialect-api'
import type { CmdContext, CmdOutcome } from './types'
import { runOp } from './helpers'
import { OWNED, renderersOf } from './shown'

/** `vdwr_*` of a cpk renderer drawn at `scale`. */
export function scaledVdw(scale: number): [string, string][] {
  return Object.entries(VDW).map(([el, r]) => [`vdwr_${el}`, String(tidyRadius(r * scale))])
}

// --- the spheres: vdw x sphere_scale, both possibly set on a selection ---

/** What was set on one object, the later first; `written` are the entries made from it. */
interface AtomSizes {
  vdw: RadiusRow[]
  /** `value` is the scale. */
  scale: RadiusRow[]
  written: string[]
}

const atomSizes = new Map<number, Map<number, AtomSizes>>()

function sizesOf(sceneId: number, objId: number): AtomSizes {
  const objs = atomSizes.get(sceneId) ?? new Map<number, AtomSizes>()
  atomSizes.set(sceneId, objs)
  const sizes = objs.get(objId) ?? { vdw: [], scale: [], written: [] }
  objs.set(objId, sizes)
  return sizes
}

/**
 * The entries for `pym:spheres`, first match first: every scale over every
 * vdw, then the vdw alone at the scale of the whole object. Any other atom
 * has `vdwr_*`, which carry that scale already.
 */
export function sphereRows(vdw: readonly RadiusRow[], scale: readonly RadiusRow[], objScale: number): RadiusRow[] {
  return [
    ...scale.flatMap((s) => mapRadii(vdw, s.selStr, (r) => r * s.value)),
    ...vdw.map((v) => ({ selStr: v.selStr, value: tidyRadius(v.value * objScale) })),
  ]
}

/** Write the entries of a `pym:spheres` again, after a vdw or a scale changed. */
export async function refreshSpheres(ctx: WorkerContext, cc: CmdContext, objId: number, rendId: number): Promise<CmdOutcome> {
  const sizes = sizesOf(cc.sceneId, objId)
  if (sizes.vdw.length + sizes.scale.length + sizes.written.length === 0) return { ok: true }
  const props = getGenericProps(ctx, { sceneId: cc.sceneId, nodeId: rendId, nodeType: 'renderer' })
  const carbon = Number(props.ok ? props.entries.find((e) => e.key === 'vdwr_C')?.value : NaN)
  if (!Number.isFinite(carbon)) return { ok: false, error: 'Error: could not read the sphere radius' }
  const rows = rowsWithAtoms(ctx, cc.sceneId, objId, sphereRows(sizes.vdw, sizes.scale, carbon / VDW.C))
  const res = await putRadii((name, args) => runOp(ctx, cc, name, args), rendId, rows, sizes.written)
  if (res.ok) sizes.written = rows.map((r) => r.selStr)
  return res
}

/** The same on the object's `pym:spheres`, if it is shown already. */
async function refreshObject(ctx: WorkerContext, cc: CmdContext, objId: number): Promise<CmdOutcome> {
  const rend = renderersOf(ctx, cc.sceneId, objId).find((r) => r.name === `${OWNED}spheres`)
  return rend ? refreshSpheres(ctx, cc, objId, rend.id) : { ok: true }
}

/** `list` with `rows` in front, in place of the ones for the same selections. */
function inFront(rows: readonly RadiusRow[], list: readonly RadiusRow[]): RadiusRow[] {
  const same = new Set(rows.map((r) => r.selStr))
  return [...rows, ...list.filter((r) => !same.has(r.selStr))]
}

/** `set sphere_scale, scale, selection` on one object: now, and for spheres shown later. */
export async function setAtomScale(ctx: WorkerContext, cc: CmdContext, objId: number, selStr: string, scale: number): Promise<CmdOutcome> {
  const sizes = sizesOf(cc.sceneId, objId)
  sizes.scale = inFront([{ selStr, value: scale }], sizes.scale)
  return refreshObject(ctx, cc, objId)
}

/** `alter selection, vdw=...` on one object, as a function of the radius an atom has; or a constant. */
export async function setAtomVdw(ctx: WorkerContext, cc: CmdContext, objId: number, selStr: string, vdw: number | ((r: number) => number)): Promise<CmdOutcome> {
  const sizes = sizesOf(cc.sceneId, objId)
  const rows = typeof vdw === 'number'
    ? [{ selStr, value: vdw }]
    : rowsWithAtoms(ctx, cc.sceneId, objId, mapRadii(sizes.vdw, selStr, vdw))
  if (rows.some((r) => r.value < 0)) return { ok: false, error: 'Error: alter: vdw must be 0 or more' }
  sizes.vdw = inFront(rows, sizes.vdw)
  return refreshObject(ctx, cc, objId)
}

/** Forget the scales set on selections, of one object or of all (null). */
export function clearAtomScales(sceneId: number, objId: number | null): void {
  for (const [id, sizes] of atomSizes.get(sceneId) ?? []) if (objId === null || id === objId) sizes.scale = []
}

// --- the balls of the sticks ---

/** The settings a stick's balls depend on, with PyMOL's defaults (SettingInfo.h). */
export const BALL_DEFAULTS = { stick_ball: 0, stick_ball_ratio: 1, stick_h_scale: 0.4 } as const
export type BallSetting = keyof typeof BALL_DEFAULTS
type BallValues = Partial<Record<BallSetting, number>>

const ballValues = new Map<number, { global: BallValues; objects: Map<number, BallValues> }>()

/** Set (or, with null, unset) a ball setting for one object, or globally (objId null). */
export function setBallValue(sceneId: number, objId: number | null, name: BallSetting, value: number | null): void {
  const entry = ballValues.get(sceneId) ?? { global: {}, objects: new Map<number, BallValues>() }
  ballValues.set(sceneId, entry)
  const values = objId === null ? entry.global : entry.objects.get(objId) ?? {}
  if (objId !== null) entry.objects.set(objId, values)
  if (value === null) delete values[name]
  else values[name] = value
}

/** A ball setting as it holds for an object, or globally (objId null). */
export function ballValue(sceneId: number, objId: number | null, name: BallSetting): number {
  const entry = ballValues.get(sceneId)
  const own = objId === null ? undefined : entry?.objects.get(objId)?.[name]
  return own ?? entry?.global[name] ?? BALL_DEFAULTS[name]
}

/**
 * The ball radius of each element (RepCylBond.cpp): the stick radius times
 * the ratio, times the van der Waals radius when the ratio is negative, and
 * times `hScale` for hydrogen. PyMOL also thins the bonds of a hydrogen by
 * `hScale`; CueMol's bonds are all alike, so no ball is thinner than them.
 */
export function ballRadii(stickRadius: number, ratio: number, hScale: number): Record<string, number> {
  const radius = (el: string, vdw: number): number =>
    stickRadius * Math.abs(ratio) * (ratio < 0 ? vdw : 1) * (el === 'H' ? hScale : 1)
  return Object.fromEntries(Object.entries(VDW).map(([el, vdw]) => [el, tidyRadius(Math.max(stickRadius, radius(el, vdw)))]))
}

/** Write the balls of a `pym:sticks` again, after a setting they depend on changed. */
export async function refreshBalls(ctx: WorkerContext, cc: CmdContext, objId: number, rendId: number): Promise<CmdOutcome> {
  if (ballValue(cc.sceneId, objId, 'stick_ball') === 0) return { ok: true }
  const props = getGenericProps(ctx, { sceneId: cc.sceneId, nodeId: rendId, nodeType: 'renderer' })
  const stickRadius = Number(props.ok ? props.entries.find((e) => e.key === 'bondw')?.value : NaN)
  if (!Number.isFinite(stickRadius)) return { ok: false, error: 'Error: could not read the stick radius' }
  const made = await runOp(ctx, cc, 'set_scalar_scheme', { rendId, scheme: 'element' })
  if (!made.ok) return made
  const radii = ballRadii(stickRadius, ballValue(cc.sceneId, objId, 'stick_ball_ratio'), ballValue(cc.sceneId, objId, 'stick_h_scale'))
  for (const [el, r] of Object.entries(radii)) {
    const res = await runOp(ctx, cc, 'set_node_prop', { nodeType: 'renderer', nodeId: rendId, prop: `sphr_scheme.val_${el}`, value: String(r) })
    if (!res.ok) return res
  }
  return { ok: true }
}

/** Take the balls off a `pym:sticks`: joints as thick as the stick again. */
export async function removeBalls(ctx: WorkerContext, cc: CmdContext, rendId: number): Promise<CmdOutcome> {
  const res = await runOp(ctx, cc, 'set_scalar_scheme', { rendId, scheme: 'default' })
  return res.ok ? { ok: true } : res
}
