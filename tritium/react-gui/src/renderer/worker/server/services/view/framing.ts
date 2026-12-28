/**
 * @file renderer/worker/server/services/view/framing.ts
 * @description Fitting and orienting the view on atoms of several molecules
 * (and maps) at once, for the console dialects.
 *
 * CueMol's own fit and orient (`MolCoord::fitView` / `orientView`) belong to
 * one molecule. ChimeraX `view` and PyMOL `zoom` / `orient` frame what they
 * name across molecules, so the range (and for orient the principal axes) is
 * worked out here instead -- read only: the atoms of each molecule's
 * expression -- and the caller writes the result with the `set_view` op.
 *
 * The arithmetic is the C++ one: `fitView`'s box (grown by 20% a side, no
 * axis thinner than 4 A, the zoom from the box's width or height by the
 * view's aspect, the slab the box's depth) and `orientView`'s axes (the
 * eigenvectors of the second moments about the centroid, largest first,
 * right-handed).
 */

import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
// Read-only helpers: compiling a selection and walking its atoms is no
// operation of its own (op-catalog.md 3.1).
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver'
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel'
import { displayedMapFitBox } from '@renderer/worker/server/services/map/mapFitBox'
import { getGenericProps } from '@renderer/worker/server/services/props/read'

interface Vec {
  x: number
  y: number
  z: number
}

interface AtomIter {
  // A method, not `target =`: the property setter would rename the molecule.
  setTarget: (mol: unknown) => void
  sel: unknown
  first(): void
  next(): void
  hasMore(): boolean
  get(): { pos: Vec }
}

interface ViewAxes {
  width: number
  height: number
  right_vec: Vec
  up_vec: Vec
  forward_vec: Vec
}

/** Atoms of one molecule: its uid and a CueMol expression. */
export interface AtomTarget {
  objId: number
  sel: string
}

/** Whether an object counts; by default, whether it is shown. */
export type VisibleTest = (ctx: WorkerContext, sceneId: number, objId: number) => boolean

/** An object's own `visible` flag. */
export function isObjectShown(ctx: WorkerContext, sceneId: number, objId: number): boolean {
  const props = getGenericProps(ctx, { sceneId, nodeId: objId, nodeType: 'object' })
  return props.ok ? props.entries.find((e) => e.key === 'visible')?.value !== false : false
}

/** `fitView`'s minimum extent of an axis, in angstroms. */
const MIN_EXTENT = 4.0

const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y + a.z * b.z

/** What `set_view` is given: the centre, zoom and slab that frame the targets. */
export interface Framing {
  center: [number, number, number]
  zoom: number
  slab: number
  /** The diagonal of the targets' box (no margin): a slab that keeps them whole however the view turns. */
  diameter: number
}

/** Call `visit` with the position of every atom the shown targets cover. */
function eachAtom(
  ctx: WorkerContext,
  sceneId: number,
  targets: readonly AtomTarget[],
  isVisible: VisibleTest,
  visit: (p: Vec) => void,
): void {
  const scene = getSceneOrNull(ctx, sceneId)
  if (!scene) return
  for (const t of targets) {
    if (!isVisible(ctx, sceneId, t.objId)) continue
    const mol = scene.getObject(t.objId)
    const sel = makeSel(ctx, t.sel, sceneId)
    const iter = ctx.svc.createObj('AtomIterator') as unknown as AtomIter | null
    if (!mol || !sel || !iter) continue
    iter.setTarget(mol)
    iter.sel = sel
    for (iter.first(); iter.hasMore(); iter.next()) visit(iter.get().pos)
  }
}

/**
 * The framing of every target's atoms and every map's drawn contours
 * together, or null when there is neither (the view is then left alone, as
 * `fitView` does). A map counts by the box of what it draws, as the scene
 * pane's Focus (`mapFit.ts`); that box is in the view's rotated frame, the
 * same coordinates as the atoms projected on the view's axes
 * (`View::convXYTrans` / `convZTrans`), so both go into one box, and the
 * margin is added once. Hidden objects do not count.
 */
export function framingOf(
  ctx: WorkerContext,
  sceneId: number,
  viewId: number,
  targets: readonly AtomTarget[],
  maps: readonly number[] = [],
  isVisible: VisibleTest = isObjectShown,
): Framing | null {
  const view = ctx.sceMgr.getView(viewId) as ViewAxes | null
  const scene = getSceneOrNull(ctx, sceneId)
  if (!view || !scene) return null
  const axes = [view.right_vec, view.up_vec, view.forward_vec]
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  eachAtom(ctx, sceneId, targets, isVisible, (p) => {
    axes.forEach((a, i) => {
      const v = dot(p, a)
      if (v < lo[i]) lo[i] = v
      if (v > hi[i]) hi[i] = v
    })
  })
  for (const uid of maps) {
    if (!isVisible(ctx, sceneId, uid)) continue
    const box = displayedMapFitBox(scene, scene.getObject(uid), view, 0)
    if (!box) continue
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], box.min[i])
      hi[i] = Math.max(hi[i], box.max[i])
    }
  }
  if (!Number.isFinite(lo[0])) return null
  // Before the margin: what the targets themselves span.
  const diameter = Math.max(MIN_EXTENT, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]))
  for (let i = 0; i < 3; i++) {
    const grow = (hi[i] - lo[i]) * 0.2
    lo[i] -= grow
    hi[i] += grow
    if (hi[i] - lo[i] < MIN_EXTENT) {
      const c = (hi[i] + lo[i]) / 2
      lo[i] = c - MIN_EXTENT / 2
      hi[i] = c + MIN_EXTENT / 2
    }
  }
  const mid = [0, 1, 2].map((i) => (lo[i] + hi[i]) / 2)
  // Back from the view's axes to the scene's.
  const center: [number, number, number] = [
    axes[0].x * mid[0] + axes[1].x * mid[1] + axes[2].x * mid[2],
    axes[0].y * mid[0] + axes[1].y * mid[1] + axes[2].y * mid[2],
    axes[0].z * mid[0] + axes[1].z * mid[1] + axes[2].z * mid[2],
  ]
  const mx = hi[0] - lo[0]
  const my = hi[1] - lo[1]
  const fasp = view.width / Math.max(1, view.height)
  const zoom = mx / my > fasp ? mx / fasp : my
  return { center, zoom, slab: hi[2] - lo[2], diameter }
}

/**
 * The view distance a fit has to write along with `slab`, or null when the
 * camera can stay where it is. A slab deeper than twice the distance has its
 * front plane behind the camera, so the fit moves the camera back to half the
 * slab (`View::fitToBox` does the same); it never moves it closer. `slab` is
 * the value the caller really writes -- a dialect may clip wider than the
 * framing's depth -- and null (the clip left alone) asks for no move.
 */
export function fitDistanceForSlab(ctx: WorkerContext, viewId: number, slab: number | null): number | null {
  if (slab === null) return null
  const view = ctx.sceMgr.getView(viewId) as { distance: number } | null
  if (!view) return null
  return slab > view.distance * 2 ? slab / 2 : null
}

/**
 * Eigen-decomposition of a symmetric 3x3 matrix by Jacobi rotations: the
 * eigenvalues and the eigenvectors as the columns of `vecs`.
 */
export function symmetricEigen(m: number[][]): { values: number[]; vecs: number[][] } {
  const a = m.map((r) => [...r])
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = a[0][1] ** 2 + a[0][2] ** 2 + a[1][2] ** 2
    if (off < 1e-20) break
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
      if (Math.abs(a[p][q]) < 1e-30) continue
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q])
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1))
      const c = 1 / Math.sqrt(t * t + 1)
      const s = t * c
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p]
        const akq = a[k][q]
        a[k][p] = c * akp - s * akq
        a[k][q] = s * akp + c * akq
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k]
        const aqk = a[q][k]
        a[p][k] = c * apk - s * aqk
        a[q][k] = s * apk + c * aqk
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p]
        const vkq = v[k][q]
        v[k][p] = c * vkp - s * vkq
        v[k][q] = s * vkp + c * vkq
      }
    }
  }
  return { values: [a[0][0], a[1][1], a[2][2]], vecs: v }
}

/**
 * The view rotation `orientView` would give for the targets' atoms taken
 * together, as rows: the screen axes in model space (largest moment along
 * x, then y, z right-handed). Null when no atom is covered.
 */
export function principalAxes(
  ctx: WorkerContext,
  sceneId: number,
  targets: readonly AtomTarget[],
  isVisible: VisibleTest = isObjectShown,
): number[][] | null {
  const pts: Vec[] = []
  eachAtom(ctx, sceneId, targets, isVisible, (p) => pts.push({ x: p.x, y: p.y, z: p.z }))
  if (pts.length === 0) return null
  const cen = pts.reduce((s, p) => ({ x: s.x + p.x, y: s.y + p.y, z: s.z + p.z }), { x: 0, y: 0, z: 0 })
  const c = [cen.x / pts.length, cen.y / pts.length, cen.z / pts.length]
  const mom = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ]
  for (const p of pts) {
    const d = [p.x - c[0], p.y - c[1], p.z - c[2]]
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) mom[i][j] += d[i] * d[j]
  }
  const { values, vecs } = symmetricEigen(mom)
  const order = [0, 1, 2].sort((i, j) => values[j] - values[i])
  const col = (k: number) => [vecs[0][k], vecs[1][k], vecs[2][k]]
  const e1 = col(order[0])
  const e2 = col(order[1])
  const e3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
  return [e1, e2, e3]
}
