/**
 * @file plugins/pymol-console/worker/commands/objects.ts
 * @description Edits a PyMOL command makes on a whole object: showing or
 * hiding it, setting its selection, and duplicating it.
 */

import type { WorkerContext, SceneObjectEntry } from '@renderer/worker/server/plugin-api/scene'
import type { CmdContext } from '@plugins/console/worker/dialect-api'
import { runOp } from './helpers'
import { molecules } from './names'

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
