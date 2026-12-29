/**
 * @file worker/server/actions/guiEdit.ts
 * @description Keeps what the user edits in the GUI out of the undo
 * transaction of a running action (a console command, an MCP call, an agent
 * turn, a library macro).
 *
 * An action holds its transaction across its waits: a download, a render, the
 * model thinking. An edit made then would be folded into it, so the action's
 * rollback would take the edit back and its undo step would carry it. So an
 * edit on the scene the action has open is refused, and the window says why.
 * Other scenes stay editable, and so does the view, which has no undo.
 *
 * The services are the same ones the ops call, so the scene alone does not
 * tell the two apart. `WorkerService.invoke` marks a call that came from the
 * window for as long as it runs synchronously, and an action clears the mark
 * where it starts. After an `await` the mark is gone: a service that edits
 * then asks `isGuiCall()` before it waits, or knows that no op calls it.
 */

import type { Scene } from '@cuemol/core/src/wrappers/Scene'
import { fail, type Fail } from '@renderer/worker/shared/result'
import { actionHolds, whenTxnsEnd } from './actionLog'

/** Why the edit was not made, for a dialog that shows the reason. */
export const EDIT_REFUSED_MESSAGE =
  'The scene cannot be edited while a command or an AI agent turn is running on it.'

let guiCall = false
let onRefused: (sceneId: number) => void = () => undefined

/** Run `body` with the mark set to `gui`, for its synchronous part. */
function withMark<T>(gui: boolean, body: () => T): T {
  const before = guiCall
  guiCall = gui
  try {
    return body()
  } finally {
    guiCall = before
  }
}

/** Run a service the window called. */
export const asGuiCall = <T>(body: () => T): T => withMark(true, body)

/** Run an action: what it calls is its own doing, whoever submitted it. */
export const asAction = <T>(body: () => T): T => withMark(false, body)

/** Whether the code runs directly in a call from the window (before any `await`). */
export function isGuiCall(): boolean {
  return guiCall
}

/** Say who is told about a refused edit (the engine, which tells the window). */
export function setEditRefusedListener(fn: (sceneId: number) => void): void {
  onRefused = fn
}

/**
 * The failure for an edit that must not be made now, or null when it may.
 *
 * @param gui - whether the edit is the user's; a service that has waited
 *   passes what it knows.
 */
export function refuseGuiEdit(scene: Scene, gui: boolean = guiCall): Fail | null {
  if (!gui || !actionHolds(scene.uid)) return null
  onRefused(scene.uid)
  return fail(EDIT_REFUSED_MESSAGE, 'unsupported')
}

/**
 * Wait until no action holds the scene. For the end of a long GUI operation
 * (a download), whose result should not be thrown away.
 */
export async function untilEditable(sceneId: number): Promise<void> {
  while (actionHolds(sceneId)) await whenTxnsEnd(sceneId)
}
