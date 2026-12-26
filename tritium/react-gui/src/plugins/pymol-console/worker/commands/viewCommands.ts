/**
 * @file plugins/pymol-console/worker/commands/viewCommands.ts
 * @description Moving the camera, and storing where it was.
 *
 * None of these are undoable, matching both PyMOL and CueMol: camera
 * manipulation is transient view state, not a scene edit (ADR-0025). `view`
 * is the exception -- storing one creates a camera, which is a scene object.
 * Each move is a camera op (`set_view`, `focus_selection`, `orient_view`, ...),
 * so a line that also edits the scene keeps the move as a step to replay.
 *
 * CueMol has no "fit everything" primitive; `fitView` belongs to an object.
 * So `zoom` and `center` without an object fit the first one in the scene and
 * say so, rather than silently doing something else than PyMOL would.
 */

import type { GUIView } from '@cuemol/core/src/wrappers/GUIView'
import {
  getSceneOrNull,
  getSelHitCount,
  fitDistanceForSlab,
  framingOf,
  principalAxes,
} from '@renderer/worker/server/plugin-api/scene'
import type { WorkerContext, AtomTarget } from '@renderer/worker/server/plugin-api/scene'
import type { CmdContext, CmdOutcome, PymCommand } from './types'
import { ALL, formatNameList, isDefaulted, runOp, toNumber } from './helpers'
import { OWNED, renderersOf, readShown, writeShown } from './shown'
import { moleculeSelections, molecules, resolveObjects, resolveRenderers } from './names'
import { setVisible } from './objects'
import { camToPymol, formatViewMatrix, matrixToQuat, parseViewMatrix, pymolToCam } from './viewMatrix'
import { isMoleculeClass } from '@renderer/worker/shared/objectClasses'
import { interpretShortcut } from '@plugins/console/worker/dialect-api'
import type { CamState } from './viewMatrix'

/** The axis letters `turn` and `move` accept. */
type Axis = 'x' | 'y' | 'z'

function toAxis(raw: string): Axis | null {
  const a = raw.trim().toLowerCase()
  return a === 'x' || a === 'y' || a === 'z' ? a : null
}

/** What a PyMOL argument names, for the view: atoms per molecule, and maps. */
type ViewTargets = { ok: true; atoms: AtomTarget[]; maps: number[]; renderers?: number[] } | { ok: false; error: string }

/**
 * The atoms and maps `pattern` names: objects by name (every one for `all`
 * or nothing), else a selection, read in every molecule and kept where it
 * matches something. PyMOL frames a selection across objects as one set,
 * and so does the view here (`services/view/framing.ts`).
 */
function viewTargets(ctx: WorkerContext, sceneId: number, pattern: string): ViewTargets {
  const wanted = pattern.trim()
  const wantsAll = wanted === '' || wanted === ALL || wanted === '*' || wanted === '(all)'
  const named = resolveObjects(ctx, sceneId, wantsAll ? 'all' : wanted)
  if (named.length > 0) {
    return {
      ok: true,
      atoms: named.filter((o) => isMoleculeClass(o.className)).map((o) => ({ objId: o.uid, sel: '*' })),
      maps: named.filter((o) => !isMoleculeClass(o.className)).map((o) => o.uid),
    }
  }
  if (wantsAll) return { ok: false, error: 'Error: the scene is empty' }
  // A measurement or isomesh by name: what it draws. A measurement frames
  // the atoms it measures, as PyMOL frames a distance object; anything else
  // goes to focus_nodes (which would frame a measurement's whole molecule).
  const rends = resolveRenderers(ctx, sceneId, wanted)
  if (rends.length > 0) {
    const measured = rends.map((r) => measuredAtoms(ctx, sceneId, r.rendId, r.objId))
    if (measured.every((m) => m !== null)) return { ok: true, atoms: measured as AtomTarget[], maps: [] }
    return { ok: true, atoms: [], maps: [], renderers: rends.map((r) => r.rendId) }
  }
  const sels = moleculeSelections(ctx, sceneId, wanted)
  if (!sels.ok) return sels
  const atoms: AtomTarget[] = []
  for (const { obj, selStr } of sels.items) {
    const hits = getSelHitCount(ctx, { sceneId, molId: obj.uid, selStr })
    if (hits.count === null) return { ok: false, error: `Error: "${wanted}" did not compile` }
    if (hits.count > 0) atoms.push({ objId: obj.uid, sel: selStr })
  }
  if (atoms.length === 0) return { ok: false, error: `Error: "${wanted}" matched nothing` }
  return { ok: true, atoms, maps: [] }
}

/**
 * The atoms a measurement renderer measures, as a selection on its molecule
 * (`getDefsJSON` names each as `chain resn resi name`); null for any other
 * renderer, or one that measures nothing.
 */
function measuredAtoms(ctx: WorkerContext, sceneId: number, rendId: number, objId: number): AtomTarget | null {
  const rend = getSceneOrNull(ctx, sceneId)?.getRenderer(rendId) as unknown as { getDefsJSON?: () => string } | null
  if (typeof rend?.getDefsJSON !== 'function') return null
  let defs: Record<string, unknown>[] = []
  try {
    defs = JSON.parse(rend.getDefsJSON() || '[]') as Record<string, unknown>[]
  } catch {
    return null
  }
  const terms = new Set<string>()
  for (const d of defs) {
    for (const key of ['a0', 'a1', 'a2', 'a3']) {
      const parts = typeof d[key] === 'string' ? (d[key] as string).trim().split(/\s+/) : []
      if (parts.length === 4) terms.add(`${parts[0]}.${parts[2]}.${parts[3]}`)
    }
  }
  return terms.size === 0 ? null : { objId, sel: [...terms].join(' or ') }
}

/** Every object counts, shown or not: PyMOL frames a selection whatever is enabled. */
const ANY_OBJECT = (): boolean => true

/**
 * Fit (`zoom`) or centre (`center`) the view on what `pattern` names, as
 * one set across objects. `buffer` widens the fit by that many angstroms a
 * side.
 */
async function fitTo(
  ctx: WorkerContext,
  cc: CmdContext,
  pattern: string,
  mode: 'zoom' | 'center',
  buffer = 0,
): Promise<CmdOutcome> {
  const t = viewTargets(ctx, cc.sceneId, pattern)
  if (!t.ok) return t
  if (t.renderers) {
    const res = await runOp(ctx, cc, 'focus_nodes', { nodeIds: t.renderers })
    return res.ok ? { ok: true } : res
  }
  const framing = framingOf(ctx, cc.sceneId, cc.viewId, t.atoms, t.maps, ANY_OBJECT)
  if (!framing) return { ok: false, error: `Error: nothing to fit the view to in "${pattern.trim() || 'all'}"` }
  if (mode === 'center') return moveCamera(ctx, cc, { center: framing.center })
  // PyMOL clips at the targets' bounding sphere, not their depth: what is
  // around a flat ligand (oriented face-on) stays in view.
  return fitCamera(ctx, cc, { center: framing.center, zoom: framing.zoom + 2 * buffer, slab: framing.diameter + 2 * buffer })
}


/** The camera fields `set_view` takes; the rest are left as they are. */
interface ViewChange {
  center?: [number, number, number]
  rotation?: [number, number, number, number]
  distance?: number
  slab?: number
  zoom?: number
}

/**
 * Frame the view: `moveCamera`, with the camera moved back when the slab
 * written is too deep to fit in front of it (`fitDistanceForSlab`).
 */
function fitCamera(ctx: WorkerContext, cc: CmdContext, change: { center: [number, number, number]; zoom: number; slab: number }): Promise<CmdOutcome> {
  return moveCamera(ctx, cc, { ...change, distance: fitDistanceForSlab(ctx, cc.viewId, change.slab) ?? undefined })
}

/** Move the camera through `set_view`, every field not given left as it is. */
async function moveCamera(ctx: WorkerContext, cc: CmdContext, change: ViewChange): Promise<CmdOutcome> {
  const res = await runOp(ctx, cc, 'set_view', {
    zoom: change.zoom ?? null,
    slab: change.slab ?? null,
    distance: change.distance ?? null,
    center: change.center ?? null,
    rotation: change.rotation ?? null,
    fitSlab: null,
    objId: null,
  })
  return res.ok ? { ok: true } : { ok: false, error: 'Error: no active view' }
}

const zoom: PymCommand = {
  name: 'zoom',
  params: [
    { name: 'selection', default: 'all' },
    { name: 'buffer', default: '0.0' },
    { name: 'state', default: '0' },
    { name: 'complete', default: '0' },
    { name: 'animate', default: '0' },
  ],
  mode: 'strict',
  mutates: false,
  summary: 'Fit the view to an object or a selection.',
  completions: [{ source: 'selections', description: 'selection', suffix: '' }],
  async run(ctx, args, cc) {
    for (const [name, def] of [
      ['state', '0'],
      ['complete', '0'],
      ['animate', '0'],
    ] as const) {
      if (!isDefaulted(args[name], def)) cc.warn(`zoom: ${name} is ignored (not supported)`)
    }
    const buffer = toNumber(args.buffer)
    if (buffer === null) return { ok: false, error: `Error: zoom: buffer must be a number: "${args.buffer}"` }
    return fitTo(ctx, cc, args.selection, 'zoom', buffer)
  },
}

const center: PymCommand = {
  name: 'center',
  params: [
    { name: 'selection', default: 'all' },
    { name: 'state', default: '0' },
    { name: 'origin', default: '1' },
    { name: 'animate', default: '0' },
  ],
  mode: 'strict',
  mutates: false,
  summary: 'Centre the view on an object or a selection.',
  completions: [{ source: 'selections', description: 'selection', suffix: '' }],
  async run(ctx, args, cc) {
    for (const [name, def] of [
      ['state', '0'],
      ['origin', '1'],
      ['animate', '0'],
    ] as const) {
      if (!isDefaulted(args[name], def)) cc.warn(`center: ${name} is ignored (not supported)`)
    }
    return fitTo(ctx, cc, args.selection, 'center')
  },
}

/**
 * `orient`: the principal axes of the atoms along the screen axes, then
 * framed -- `MolCoord.orientView`'s arithmetic, over the atoms of every
 * object the selection covers (`services/view/framing.ts`).
 */
const orient: PymCommand = {
  name: 'orient',
  params: [
    { name: 'selection', default: '(all)' },
    { name: 'state', default: '0' },
    { name: 'animate', default: '0' },
  ],
  mode: 'strict',
  mutates: false,
  summary: 'Turn the view to the principal axes of a selection, then fit it.',
  completions: [{ source: 'selections', description: 'selection', suffix: '' }],
  async run(ctx, args, cc) {
    for (const [name, def] of [
      ['state', '0'],
      ['animate', '0'],
    ] as const) {
      if (!isDefaulted(args[name], def)) cc.warn(`orient: ${name} is ignored (not supported)`)
    }
    const t = viewTargets(ctx, cc.sceneId, args.selection)
    if (!t.ok) return t
    const axes = principalAxes(ctx, cc.sceneId, t.atoms, ANY_OBJECT)
    if (!axes) return { ok: false, error: `Error: "${args.selection}" has no atoms to orient on` }
    const q = matrixToQuat(axes)
    const turned = await moveCamera(ctx, cc, { rotation: [q.a, q.x, q.y, q.z] })
    if (!turned.ok) return turned
    // Framed in the new direction, as orientView fits after turning.
    const framing = framingOf(ctx, cc.sceneId, cc.viewId, t.atoms, t.maps, ANY_OBJECT)
    if (!framing) return { ok: true }
    return fitCamera(ctx, cc, { center: framing.center, zoom: framing.zoom, slab: framing.diameter })
  },
}

const reset: PymCommand = {
  name: 'reset',
  params: [{ name: 'object', default: '' }],
  mode: 'strict',
  mutates: false,
  summary: 'Reset the camera rotation and fit the view.',
  async run(ctx, args, cc) {
    const turned = await moveCamera(ctx, cc, { rotation: [1, 0, 0, 0] })
    if (!turned.ok) return turned
    return fitTo(ctx, cc, args.object, 'zoom')
  },
}

const turn: PymCommand = {
  name: 'turn',
  params: [{ name: 'axis' }, { name: 'angle' }],
  mode: 'strict',
  mutates: false,
  summary: 'Rotate the camera about an axis, in degrees.',
  async run(ctx, args, cc) {
    const axis = toAxis(args.axis)
    if (axis === null) return { ok: false, error: `Error: axis must be x, y or z: "${args.axis}"` }
    const angle = toNumber(args.angle)
    if (angle === null) return { ok: false, error: `Error: angle must be a number: "${args.angle}"` }
    // PyMOL turns the camera, rotate_view the scene: the same axis, the other way round.
    const res = await runOp(ctx, cc, 'rotate_view', { axis, angle: -angle })
    return res.ok ? { ok: true } : { ok: false, error: 'Error: no active view' }
  },
}

const move: PymCommand = {
  name: 'move',
  params: [{ name: 'axis' }, { name: 'distance' }],
  mode: 'strict',
  mutates: false,
  summary: 'Translate the camera along an axis.',
  async run(ctx, args, cc) {
    const axis = toAxis(args.axis)
    if (axis === null) return { ok: false, error: `Error: axis must be x, y or z: "${args.axis}"` }
    const dist = toNumber(args.distance)
    if (dist === null) {
      return { ok: false, error: `Error: distance must be a number: "${args.distance}"` }
    }
    const res = await runOp(ctx, cc, 'pan_view', {
      dx: axis === 'x' ? dist : 0,
      dy: axis === 'y' ? dist : 0,
      dz: axis === 'z' ? dist : 0,
    })
    return res.ok ? { ok: true } : { ok: false, error: 'Error: no active view' }
  },
}

/** The camera names stored in the scene, sorted. */
export function storedCameraNames(ctx: WorkerContext, sceneId: number): string[] {
  const scene = getSceneOrNull(ctx, sceneId)
  if (!scene) return []
  try {
    const raw = JSON.parse(scene.getCameraInfoJSON()) as { name?: string }[]
    return raw
      .map((c) => c.name ?? '')
      .filter((n) => n !== '')
      .sort()
  } catch {
    return []
  }
}

const view: PymCommand = {
  name: 'view',
  params: [
    { name: 'key' },
    { name: 'action', default: 'recall' },
    { name: 'animate', default: '-1' },
  ],
  mode: 'strict',
  // Storing or clearing writes a camera to the scene; recalling does not.
  mutates: false,
  summary: 'Store, recall and clear named camera views.',
  completions: [
    { source: 'cameras', description: 'view', suffix: '' },
    { source: 'viewActions', description: 'view action', suffix: '' },
  ],
  async run(ctx, args, cc) {
    if (!isDefaulted(args.animate, '-1')) cc.warn('view: animate is ignored (not supported)')
    // PyMOL takes unique prefixes (`view v1, st`), as with command names.
    const asked = args.action.trim().toLowerCase()
    const found = interpretShortcut(asked, ['store', 'recall', 'clear'])
    if (found.kind === 'ambiguous') {
      return { ok: false, error: `Error: ambiguous view action "${asked}": ${found.candidates.join(', ')}` }
    }
    const action = found.kind === 'found' ? found.name : asked
    const key = args.key.trim()

    if (key === '*') {
      if (action === 'clear') {
        for (const name of storedCameraNames(ctx, cc.sceneId)) {
          await runOp(ctx, cc, 'delete_camera', { name })
        }
        return { ok: true }
      }
      cc.print(' view: stored views:')
      cc.print(formatNameList(storedCameraNames(ctx, cc.sceneId)))
      return { ok: true }
    }

    switch (action) {
      case 'store':
      case 'update': {
        const res = await runOp(ctx, cc, 'save_camera', { name: key, withVisibility: null })
        if (!res.ok) return { ok: false, error: `Error: could not store view "${key}"` }
        cc.print(` view: "${key}" stored.`)
        return { ok: true }
      }
      case 'recall': {
        if (!storedCameraNames(ctx, cc.sceneId).includes(key)) return { ok: false, error: `Error: no view named "${key}"` }
        const res = await runOp(ctx, cc, 'apply_camera', { name: key, withVisibility: null })
        if (!res.ok) return { ok: false, error: `Error: no view named "${key}"` }
        cc.print(` view: "${key}" recalled.`)
        return { ok: true }
      }
      case 'clear': {
        if (!storedCameraNames(ctx, cc.sceneId).includes(key)) return { ok: false, error: `Error: no view named "${key}"` }
        const res = await runOp(ctx, cc, 'delete_camera', { name: key })
        if (!res.ok) return { ok: false, error: `Error: no view named "${key}"` }
        return { ok: true }
      }
      default:
        return { ok: false, error: `Error: action must be store, recall or clear: "${action}"` }
    }
  },
}

const refresh: PymCommand = {
  name: 'refresh',
  params: [],
  mode: 'strict',
  mutates: false,
  summary: 'Redraw the view.',
  run(ctx, _args, cc) {
    const guiView = ctx.sceMgr.getView(cc.viewId) as GUIView | null
    if (!guiView) return { ok: false, error: 'Error: no active view' }
    guiView.invalidate()
    return { ok: true }
  },
}

/**
 * `rebuild`: PyMOL regenerates its representations after `alter` / `set`;
 * CueMol rebuilds on every change itself, so this only redraws.
 */
const rebuild: PymCommand = {
  name: 'rebuild',
  params: [{ name: 'selection', default: 'all' }, { name: 'representation', default: 'everything' }],
  mode: 'strict',
  mutates: false,
  summary: 'Redraw; CueMol rebuilds representations by itself.',
  run(ctx, _args, cc) {
    return refresh.run(ctx, {}, cc)
  },
}

/** The camera fields `get_view` / `set_view` use, as the view exposes them. */
interface CamView {
  zoom: number
  distance: number
  slab: number
  perspective: boolean
  center: { x: number; y: number; z: number }
  rotation: { a: number; x: number; y: number; z: number }
  setRotQuat(q: unknown): void
}

/** The active view's camera, or null when there is no view. */
function readCam(ctx: WorkerContext, viewId: number): CamState | null {
  const v = ctx.sceMgr.getView(viewId) as unknown as CamView | null
  if (!v) return null
  const r = v.rotation
  const c = v.center
  return {
    quat: { a: r.a, x: r.x, y: r.y, z: r.z },
    center: [c.x, c.y, c.z],
    distance: v.distance,
    slab: v.slab,
    zoom: v.zoom,
    perspective: Boolean(v.perspective),
  }
}

/**
 * Put `cam` on the active view: `set_view` (rotation, centre, distance before
 * slab, zoom) and `set_projection`.
 */
async function writeCam(ctx: WorkerContext, cc: CmdContext, cam: CamState): Promise<CmdOutcome> {
  const placed = await moveCamera(ctx, cc, {
    rotation: [cam.quat.a, cam.quat.x, cam.quat.y, cam.quat.z],
    center: cam.center,
    distance: cam.distance,
    slab: cam.slab,
    zoom: cam.zoom,
  })
  if (!placed.ok) return placed
  const projected = await runOp(ctx, cc, 'set_projection', { perspective: cam.perspective })
  return projected.ok ? { ok: true } : { ok: false, error: 'Error: no active view' }
}

const getView: PymCommand = {
  name: 'get_view',
  params: [{ name: 'output', default: '1' }, { name: 'quiet', default: '1' }],
  mode: 'strict',
  mutates: false,
  summary: 'Print the camera as a set_view line that can be pasted back.',
  run(ctx, _args, cc) {
    const cam = readCam(ctx, cc.viewId)
    if (!cam) return { ok: false, error: 'Error: no active view' }
    for (const line of formatViewMatrix(camToPymol(cam))) cc.print(line)
    return { ok: true }
  },
}

const setView: PymCommand = {
  name: 'set_view',
  params: [
    { name: 'view' },
    { name: 'animate', default: '0' },
    { name: 'quiet', default: '1' },
    { name: 'hand', default: '1' },
  ],
  mode: 'strict',
  mutates: false,
  summary: 'Set the camera from the 18 numbers get_view prints.',
  async run(ctx, args, cc) {
    const v = parseViewMatrix(args.view)
    if (!v) return { ok: false, error: 'Error: set_view needs 18 numbers, as get_view prints them' }
    if (!isDefaulted(args.animate, '0')) cc.warn('set_view: animate is ignored')
    if (!isDefaulted(args.hand, '1')) cc.warn('set_view: hand is ignored')
    if (Math.abs(v[9]) > 1e-6 || Math.abs(v[10]) > 1e-6) {
      cc.warn('the view is off-centre; it is shown the same, but turns about the screen centre')
    }
    return writeCam(ctx, cc, pymolToCam(v))
  },
}

/** What each stored scene drew: console renderer id -> its selection. */
type RepSnapshot = Map<number, string>

interface SceneList {
  keys: string[]
  messages: Map<string, string>
  reps: Map<string, RepSnapshot>
  current: string | null
}

/** The scenes `scene` stored in each CueMol scene, in the order made, with their messages. */
const scenes = new Map<number, SceneList>()

function sceneList(sceneId: number): SceneList {
  let s = scenes.get(sceneId)
  if (!s) {
    s = { keys: [], messages: new Map(), reps: new Map(), current: null }
    scenes.set(sceneId, s)
  }
  return s
}

/** The console renderers of every molecule, with what they draw now. */
function snapshotReps(ctx: WorkerContext, sceneId: number): RepSnapshot {
  const snap: RepSnapshot = new Map()
  for (const mol of molecules(ctx, sceneId)) {
    for (const r of renderersOf(ctx, sceneId, mol.uid)) {
      if (!r.name.startsWith(OWNED)) continue
      const sel = readShown(ctx, sceneId, r.id, r.name)
      if (sel !== null) snap.set(r.id, sel)
    }
  }
  return snap
}

/**
 * Put back what the console renderers drew when the scene was stored. A hide
 * empties a renderer's selection (repCommands.ts), so the visibility the
 * camera restores alone would show nothing; a renderer made since is hidden.
 */
async function restoreReps(ctx: WorkerContext, cc: CmdContext, snap: RepSnapshot): Promise<void> {
  for (const mol of molecules(ctx, cc.sceneId)) {
    for (const r of renderersOf(ctx, cc.sceneId, mol.uid)) {
      if (!r.name.startsWith(OWNED)) continue
      const sel = snap.get(r.id)
      if (sel === undefined) await setVisible(ctx, cc, r.id, 'renderer', false)
      else await writeShown(ctx, cc, r.id, r.name, sel)
    }
  }
}

/**
 * `scene key, action, message`: PyMOL's scenes, as cameras that also keep
 * which objects and renderers are shown (`save_camera` / `apply_camera`
 * with `withVisibility`).
 *
 * The atoms each console representation draws are kept beside the camera
 * (`snapshotReps`) and put back on recall. A PyMOL scene also keeps colours
 * and representation settings; these are not, so `store` says so. Recall
 * brings back the view and what is shown, which is what a figure script
 * stepping through scenes needs most. The order of the scenes (for `next` / `previous`) and their messages
 * are kept for the session; the cameras themselves are saved with the scene.
 */
const scene: PymCommand = {
  name: 'scene',
  // PyMOL's order (viewing.py scene).
  params: [
    { name: 'key', default: 'auto' },
    { name: 'action', default: 'recall' },
    { name: 'message', default: '' },
    { name: 'view', default: '1' },
    { name: 'color', default: '1' },
    { name: 'active', default: '1' },
    { name: 'rep', default: '1' },
    { name: 'frame', default: '1' },
    { name: 'animate', default: '-1' },
    { name: 'new_key', default: '' },
    { name: 'hide_key', default: '1' },
  ],
  mode: 'strict',
  mutates: true,
  summary: 'Store and recall scenes: the view and which objects are shown.',
  completions: [
    { source: 'cameras', description: 'scene', suffix: '' },
    null,
  ],
  async run(ctx, args, cc) {
    const list = sceneList(cc.sceneId)
    const stored = storedCameraNames(ctx, cc.sceneId)
    list.keys = list.keys.filter((k) => stored.includes(k))
    const asked = args.action.trim().toLowerCase()
    const found = interpretShortcut(asked, ['store', 'recall', 'clear', 'delete', 'update', 'next', 'previous', 'rename'])
    const action = found.kind === 'found' ? found.name : asked
    let key = args.key.trim()

    const recall = async (k: string): Promise<CmdOutcome> => {
      const res = await runOp(ctx, cc, 'apply_camera', { name: k, withVisibility: true })
      if (!res.ok) return { ok: false, error: `Error: scene "${k}" is not defined` }
      const snap = list.reps.get(k)
      if (snap) await restoreReps(ctx, cc, snap)
      list.current = k
      const msg = list.messages.get(k)
      if (msg) cc.print(` ${msg}`)
      return { ok: true }
    }

    switch (action) {
      case 'store':
      case 'update': {
        if (key === 'new' || (key === 'auto' && list.current === null)) {
          let n = list.keys.length + 1
          while (stored.includes(String(n).padStart(3, '0'))) n += 1
          key = String(n).padStart(3, '0')
        } else if (key === 'auto') {
          key = list.current ?? key
        }
        const res = await runOp(ctx, cc, 'save_camera', { name: key, withVisibility: true })
        if (!res.ok) return { ok: false, error: `Error: could not store scene "${key}"` }
        if (!list.keys.includes(key)) list.keys.push(key)
        list.reps.set(key, snapshotReps(ctx, cc.sceneId))
        if (args.message.trim() !== '') list.messages.set(key, args.message.trim())
        list.current = key
        cc.warn(`scene: "${key}" keeps the view and what is shown; colours are not stored`)
        return { ok: true }
      }
      case 'recall': {
        if (key === 'auto') key = list.current ?? ''
        if (!stored.includes(key)) return { ok: false, error: `Error: scene "${key}" is not defined` }
        return recall(key)
      }
      case 'next':
      case 'previous': {
        if (list.keys.length === 0) return { ok: false, error: 'Error: no scenes stored' }
        const at = list.current === null ? -1 : list.keys.indexOf(list.current)
        const step = action === 'next' ? 1 : -1
        const next = list.keys[(at + step + list.keys.length) % list.keys.length]
        return recall(next)
      }
      case 'clear':
      case 'delete': {
        const keys = key === '*' ? [...list.keys] : [key]
        for (const k of keys) {
          if (!stored.includes(k)) return { ok: false, error: `Error: scene "${k}" is not defined` }
          await runOp(ctx, cc, 'delete_camera', { name: k })
          list.keys = list.keys.filter((x) => x !== k)
          list.messages.delete(k)
          list.reps.delete(k)
          if (list.current === k) list.current = null
        }
        return { ok: true }
      }
      case 'rename': {
        const to = args.new_key.trim()
        if (!stored.includes(key) || to === '') return { ok: false, error: 'Error: scene rename needs an existing key and new_key' }
        const cam = await runOp(ctx, cc, 'rename_camera', { name: key, newName: to })
        if (!cam.ok) return { ok: false, error: `Error: could not rename scene "${key}"` }
        list.keys = list.keys.map((k) => (k === key ? to : k))
        const msg = list.messages.get(key)
        if (msg !== undefined) list.messages.set(to, msg)
        list.messages.delete(key)
        const snap = list.reps.get(key)
        if (snap !== undefined) list.reps.set(to, snap)
        list.reps.delete(key)
        if (list.current === key) list.current = to
        return { ok: true }
      }
      default:
        return { ok: false, error: `Error: scene: action "${action}" is not supported (store, recall, update, next, previous, clear, rename)` }
    }
  },
}

export const VIEW_COMMANDS: PymCommand[] = [zoom, center, orient, reset, turn, move, view, scene, refresh, rebuild, getView, setView]
