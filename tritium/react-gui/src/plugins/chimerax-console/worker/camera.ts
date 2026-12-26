/**
 * @file plugins/chimerax-console/worker/camera.ts
 * @description Fitting the view to what a specification names, across molecules.
 *
 * ChimeraX `view` frames everything named at once, keeping the direction
 * the camera looks (`std_commands/src/view.py`). CueMol's own fit
 * (`MolCoord::fitView`) belongs to one molecule and frames its current
 * selection, so it can neither take several molecules nor leave the
 * selection alone. The range is worked out by the shared
 * `services/view/framing.ts` (which the PyMOL dialect's zoom / orient use
 * too) and written with the `set_view` op, centre, zoom and slab together.
 */

import type { WorkerContext, Framing } from '@renderer/worker/server/plugin-api/scene'
import { framingOf as framingOfAtoms, matrixToQuat, quatAxisAngle, quatMul } from '@renderer/worker/server/plugin-api/scene'
import type { Quat } from '@renderer/worker/server/plugin-api/scene'
export type { Framing } from '@renderer/worker/server/plugin-api/scene'
import type { Target } from './display'
import { isObjectVisible } from './display'

interface Vec {
  x: number
  y: number
  z: number
}

/** What `set_view` is given: the centre, zoom and slab that frame the targets. */

/**
 * The framing of every target's atoms and every map's drawn contours
 * together (`services/view/framing.ts`), or null when there is neither.
 * Hidden objects do not count (ChimeraX fits what is displayed).
 */
export function framingOf(ctx: WorkerContext, sceneId: number, viewId: number, targets: readonly Target[], maps: readonly number[] = []): Framing | null {
  return framingOfAtoms(ctx, sceneId, viewId, targets.map((t) => ({ objId: t.obj.uid, sel: t.sel })), maps, isObjectVisible)
}

// --- The camera as ChimeraX states it (`turn`, `move`, `view matrix`, `zoom`) ---

export type { Quat } from '@renderer/worker/server/plugin-api/scene'

/** The view's camera, read only. */
export interface CameraState {
  /** CueMol's view rotation: world axis = R(q) x screen axis. */
  rotation: Quat
  /** The screen's x, y and out-of-screen z axes, in the scene's coordinates. */
  right: Vec
  up: Vec
  back: Vec
  center: Vec
  distance: number
  /** The height of the view, in angstroms. */
  zoom: number
  width: number
  height: number
}

interface ViewAxes {
  width: number
  height: number
  right_vec: Vec
  up_vec: Vec
  forward_vec: Vec
}

interface CameraView extends ViewAxes {
  rotation: { a: number; x: number; y: number; z: number }
  center: Vec
  distance: number
  zoom: number
}

/** The active view's camera, or null when there is no view. */
export function readCamera(ctx: WorkerContext, viewId: number): CameraState | null {
  const v = ctx.sceMgr.getView(viewId) as unknown as CameraView | null
  if (!v) return null
  const r = v.rotation
  const c = v.center
  return {
    rotation: [r.a, r.x, r.y, r.z],
    right: v.right_vec,
    up: v.up_vec,
    // CueMol's `forward_vec` is the screen's +z (`convZTrans`): toward the viewer.
    back: v.forward_vec,
    center: { x: c.x, y: c.y, z: c.z },
    distance: v.distance,
    zoom: v.zoom,
    width: v.width,
    height: v.height,
  }
}

/** Angstroms per pixel at the view centre. */
export function pixelSize(cam: CameraState): number {
  return cam.zoom / Math.max(1, cam.height)
}

/**
 * The view rotation after the scene turns by `deg` about the screen axis
 * `u`, as ChimeraX's `turn` (the camera turns the other way): screen = R^T
 * world, and the scene's screen coordinates turning by T gives R' = R T^-1.
 */
export function turnedRotation(q: Quat, u: [number, number, number], deg: number): Quat {
  return quatMul(q, quatAxisAngle(u, -deg))
}

/** The quaternion of a rotation matrix given by its columns: CueMol's matrix has them as rows. */
export function quatFromColumns(x: Vec, y: Vec, z: Vec): Quat {
  return matrixToQuat([x, y, z].map((v) => [v.x, v.y, v.z]))
}

/** ChimeraX's horizontal field of view, in degrees (`Camera.field_of_view`). */
export const CHIMERAX_FOV = 30

/**
 * The camera as ChimeraX's `view matrix camera` writes it: the 3x4 matrix
 * row by row, columns 0-2 the screen axes (the camera looks along -z) and
 * column 3 the eye position.
 */
export function cameraMatrix(cam: CameraState): number[] {
  const eye = {
    x: cam.center.x + cam.distance * cam.back.x,
    y: cam.center.y + cam.distance * cam.back.y,
    z: cam.center.z + cam.distance * cam.back.z,
  }
  const cols = [cam.right, cam.up, cam.back, eye]
  return (['x', 'y', 'z'] as const).flatMap((k) => cols.map((c) => c[k]))
}

/**
 * What `set_view` needs to place the camera at a ChimeraX matrix: the
 * rotation from its axes, the centre `distance` in front of the eye, and
 * the zoom that gives ChimeraX's 30-degree horizontal field of view there
 * (with perspective on; `GUIView` derives the perspective from the zoom
 * and the distance).
 */
export function cameraFromMatrix(m: readonly number[], distance: number, aspect: number): { rotation: Quat; center: [number, number, number]; zoom: number } {
  const col = (j: number): Vec => ({ x: m[j], y: m[4 + j], z: m[8 + j] })
  const [x, y, z, eye] = [col(0), col(1), col(2), col(3)]
  const len = (v: Vec) => Math.hypot(v.x, v.y, v.z) || 1
  const unit = (v: Vec): Vec => ({ x: v.x / len(v), y: v.y / len(v), z: v.z / len(v) })
  const back = unit(z)
  return {
    rotation: quatFromColumns(unit(x), unit(y), back),
    center: [eye.x - distance * back.x, eye.y - distance * back.y, eye.z - distance * back.z],
    zoom: (2 * distance * Math.tan(((CHIMERAX_FOV / 2) * Math.PI) / 180)) / aspect,
  }
}

/** A number as Python's `%.5g`. */
export function g5(v: number): string {
  if (v === 0) return '0'
  const s = v.toPrecision(5)
  if (s.includes('e')) {
    const [mant, exp] = s.split('e')
    const m = mant.includes('.') ? mant.replace(/\.?0+$/, '') : mant
    const e = Number(exp)
    return `${m}e${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`
  }
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s
}
