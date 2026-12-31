/**
 * @file plugins/pymol-console/worker/commands/ballSettings.ts
 * @description The PyMOL settings whose value differs from atom to atom:
 * `sphere_scale` on a selection, and the balls of the sticks (`stick_ball`,
 * `stick_ball_ratio`, `stick_h_scale`). They are what makes the hydrogens of
 * a ball-and-stick picture smaller than the other atoms.
 *
 * They become the scalar scheme of the console renderer
 * (docs/architecture/atom-scalar-scheme.md): one entry per element and
 * selection on `pym:spheres`, a radius per element on `pym:sticks`.
 *
 * The values are kept per scene for this session, as repSettings.ts keeps
 * its own, because a script sets them before it shows anything.
 */

import { getGenericProps, getSelHitCount } from '@renderer/worker/server/plugin-api/scene'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import type { CmdContext, CmdOutcome } from './types'
import { runOp } from './helpers'
import { OWNED, renderersOf } from './shown'

/** Van der Waals radii: PyMOL's, which are also the defaults of cpk (`vdwr_*`). X is any other element. */
export const VDW: Readonly<Record<string, number>> = { H: 1.2, C: 1.7, N: 1.55, O: 1.52, S: 1.8, P: 1.8, X: 1.7 }
const NAMED = Object.keys(VDW).filter((e) => e !== 'X')

/** Without the noise of binary fractions (1.2 * 0.3 is 0.36). */
const tidy = (v: number): number => Number(v.toFixed(6))

/** `vdwr_*` of a cpk renderer drawn at `scale`. */
export function scaledVdw(scale: number): [string, string][] {
  return Object.entries(VDW).map(([el, r]) => [`vdwr_${el}`, String(tidy(r * scale))])
}

// --- sphere_scale on a selection ---

interface AtomScale {
  selStr: string
  scale: number
}

/** The values set on selections, by scene and object, in the order given. */
const atomScales = new Map<number, Map<number, AtomScale[]>>()

/** Put one selection's scale on a `pym:spheres`, in front of the earlier ones. */
async function paintScale(ctx: WorkerContext, cc: CmdContext, objId: number, rendId: number, s: AtomScale): Promise<CmdOutcome> {
  for (const [el, r] of Object.entries(VDW)) {
    const elem = el === 'X' ? `not (${NAMED.map((e) => `elem ${e}`).join(' or ')})` : `elem ${el}`
    const selection = `(${s.selStr}) and ${elem}`
    if ((getSelHitCount(ctx, { sceneId: cc.sceneId, molId: objId, selStr: selection }).count ?? 0) === 0) continue
    const res = await runOp(ctx, cc, 'add_scalar_paint', { rendId, selection, value: tidy(r * s.scale), at: null })
    if (!res.ok) return res
  }
  return { ok: true }
}

/** `set sphere_scale, scale, selection` on one object: now, and for spheres shown later. */
export async function setAtomScale(ctx: WorkerContext, cc: CmdContext, objId: number, selStr: string, scale: number): Promise<CmdOutcome> {
  const objs = atomScales.get(cc.sceneId) ?? new Map<number, AtomScale[]>()
  atomScales.set(cc.sceneId, objs)
  const entry = { selStr, scale }
  objs.set(objId, [...(objs.get(objId) ?? []).filter((s) => s.selStr !== selStr), entry])
  const rend = renderersOf(ctx, cc.sceneId, objId).find((r) => r.name === `${OWNED}spheres`)
  return rend ? paintScale(ctx, cc, objId, rend.id, entry) : { ok: true }
}

/** Give a `pym:spheres` just made the scales set on selections of its object. */
export async function applyAtomScales(ctx: WorkerContext, cc: CmdContext, objId: number, rendId: number): Promise<void> {
  for (const s of atomScales.get(cc.sceneId)?.get(objId) ?? []) await paintScale(ctx, cc, objId, rendId, s)
}

/** Forget the scales set on selections, of one object or of all (null). */
export function clearAtomScales(sceneId: number, objId: number | null): void {
  if (objId === null) atomScales.delete(sceneId)
  else atomScales.get(sceneId)?.delete(objId)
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
  return Object.fromEntries(Object.entries(VDW).map(([el, vdw]) => [el, tidy(Math.max(stickRadius, radius(el, vdw)))]))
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
