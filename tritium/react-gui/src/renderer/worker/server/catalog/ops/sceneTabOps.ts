/**
 * @file worker/server/catalog/ops/sceneTabOps.ts
 * @description The scenes as tabs: list, make, switch to and close them.
 *
 * A scene is a tab, which only the window can make, show or close, so these
 * ask it (`OpContext.window`) and wait for the answer. They run with no scene
 * open (`needsScene: false`). Making, switching and closing run outside any
 * undo transaction: each belongs to one scene, and these move between them.
 * After making or switching, the caller is told where to work from now on
 * (`OpContext.retarget`).
 *
 * The console keeps its own builtins of the same names (`list_scenes`, ...),
 * which ask the window after the submission instead, so these are tools only.
 */

import { defineOp } from '../op'
import type { OpContext, OpOutcome } from '../op'
import { boolean, integer, newName, optional } from '../params'

const EXPOSE = { tool: 'scene', console: false } as const

const NO_WINDOW: OpOutcome = { ok: false, error: 'Scenes cannot be managed from here.' }

/** Whether the caller can reach the window. */
function windowOf(oc: OpContext) {
  return oc.window ?? null
}

export const listScenesOp = defineOp({
  name: 'list_scenes',
  description:
    'List the scenes open in CueMol (each is shown in one or more tabs), in tab order, with the ' +
    'active one marked. Every other tool works on the active scene.',
  params: {},
  mutates: false,
  needsScene: false,
  expose: EXPOSE,
  group: 'tabs',
  async run(_ctx, _args, oc) {
    const win = windowOf(oc)
    if (!win) return NO_WINDOW
    const res = await win('listScenes', {})
    return res.ok ? { ok: true, data: res.data.scenes.map(({ viewId: _v, ...s }) => s) } : res
  },
})

export const createSceneOp = defineOp({
  name: 'create_scene',
  description:
    'Open a new empty scene in a tab of its own and make it the active scene, so the tools that ' +
    'follow work on it. Use it to keep separate work apart; loading into the current scene does ' +
    'not need it.',
  params: {
    name: optional(newName('Name of the scene. Null uses the next default name.')),
  },
  mutates: false,
  needsScene: false,
  outsideTxn: () => true,
  expose: EXPOSE,
  group: 'tabs',
  async run(_ctx, args, oc) {
    const win = windowOf(oc)
    if (!win) return NO_WINDOW
    const res = await win('createScene', { name: args.name })
    if (!res.ok) return res
    oc.retarget?.({ sceneId: res.data.sceneId, viewId: res.data.viewId })
    return { ok: true, data: { sceneId: res.data.sceneId, name: res.data.name, active: true } }
  },
})

export const switchSceneOp = defineOp({
  name: 'switch_scene',
  description: 'Make an open scene the active one (bring its tab to the front), so the tools that follow work on it.',
  params: {
    sceneId: integer('The scene, by the sceneId list_scenes gives.'),
  },
  mutates: false,
  needsScene: false,
  outsideTxn: () => true,
  expose: EXPOSE,
  group: 'tabs',
  async run(_ctx, args, oc) {
    const win = windowOf(oc)
    if (!win) return NO_WINDOW
    const res = await win('switchScene', { sceneId: args.sceneId })
    if (!res.ok) return res
    oc.retarget?.({ sceneId: res.data.sceneId, viewId: res.data.viewId })
    const { viewId: _v, ...scene } = res.data
    return { ok: true, data: scene }
  },
})

export const closeSceneOp = defineOp({
  name: 'close_scene',
  description:
    'Close a scene and its tabs. Refuses a scene with unsaved changes unless discardChanges is ' +
    'true; ask the user before discarding, or save it first with save_scene.',
  params: {
    sceneId: optional(integer('The scene, by the sceneId list_scenes gives. Null is the active scene.')),
    discardChanges: optional(boolean('Close even with unsaved changes. Null is false.')),
  },
  mutates: false,
  needsScene: false,
  outsideTxn: () => true,
  expose: EXPOSE,
  group: 'tabs',
  async run(_ctx, args, oc) {
    const win = windowOf(oc)
    if (!win) return NO_WINDOW
    const res = await win('closeScene', { sceneId: args.sceneId, discardChanges: args.discardChanges === true })
    return res.ok ? { ok: true, data: { closed: res.data.sceneId } } : res
  },
})

export const SCENE_TAB_OPS = [listScenesOp, createSceneOp, switchSceneOp, closeSceneOp]
