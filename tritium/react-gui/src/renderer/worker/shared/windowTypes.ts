/**
 * @file worker/shared/windowTypes.ts
 * @description What the worker asks the window to do, and its answers.
 *
 * A scene is a tab, and only the window makes, shows and closes tabs. An op
 * that manages scenes (`list_scenes`, `switch_scene`, ...) or opens a scene
 * file runs in the worker, so it asks the window over this channel and waits
 * for the answer (`catalog/windowHost.ts` on the worker side,
 * `plugin-host/WindowHostResponder.tsx` on the renderer side).
 */

/** Push channel: the worker asks the window. Payload: a `WindowRequest`. */
export const WINDOW_REQUEST_CHANNEL = 'window-request'

/** One open scene, as a window request reports it. */
export interface WindowScene {
  sceneId: number
  name: string
  /** Its first tab's view, the one a caller works on after switching to it. */
  viewId: number
  /** Whether the visible tab shows it. */
  active: boolean
  /** Whether it has changes that were not saved. */
  modified: boolean
  /** How many tabs show it. */
  tabs: number
}

/** A scene a request made active, and the view to work on. */
export interface WindowTarget {
  sceneId: number
  viewId: number
}

/** Each request kind: its arguments and what it answers with. */
export interface WindowCalls {
  listScenes: { args: Record<string, never>; result: { scenes: WindowScene[] } }
  createScene: { args: { name: string | null }; result: WindowTarget & { name: string } }
  switchScene: { args: { sceneId: number }; result: WindowScene }
  /** `sceneId` null closes the active scene. */
  closeScene: { args: { sceneId: number | null; discardChanges: boolean }; result: { sceneId: number; name: string } }
  openSceneFile: { args: { path: string }; result: WindowTarget & { warnings?: string[] } }
}

export type WindowKind = keyof WindowCalls

/** The answer to one request: its result, or why it could not be done. */
export type WindowAnswer<K extends WindowKind> =
  | { ok: true; data: WindowCalls[K]['result'] }
  | { ok: false; error: string }

/** A request as pushed to the renderer. */
export interface WindowRequest {
  reqId: number
  kind: WindowKind
  args: unknown
}

/** The renderer's reply, sent back through the `windowReply` service. */
export interface WindowReplyArgs {
  reqId: number
  answer: WindowAnswer<WindowKind>
}
