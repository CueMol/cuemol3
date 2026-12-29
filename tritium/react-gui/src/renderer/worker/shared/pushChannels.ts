/**
 * @file worker/shared/pushChannels.ts
 * @description Typed contract for what the worker pushes to the renderer unasked.
 *
 * One row per channel, one payload each: `ctx.svc.pushMessage` sends by it and
 * `WorkerTransport.subscribe` listens by it. Messages the transport handles
 * itself (`event-notify`, the crash report, `task-progress`) are not here, and
 * neither are plugin channels, which the closed map leaves out on purpose: they
 * go by their own `plugin-channel.` names (`./pluginCalls`).
 */

import { ACTIONS_CHANGED_CHANNEL } from './actionTypes'
import { ANIM_PROGRESS_CHANNEL, type AnimProgressUpdate } from './animTypes'
import { APBS_PROGRESS_CHANNEL, type ApbsUpdate } from './apbsTypes'
import { RENDER_PROGRESS_CHANNEL, type RenderUpdate } from './renderTypes'
import { WINDOW_REQUEST_CHANNEL, type WindowRequest } from './windowTypes'

/** Progress of a file streamed from a URL. */
export const STREAM_PROGRESS_CHANNEL = 'stream-progress'

/** A GUI edit was refused: a command or an agent turn is running on the scene. */
export const EDIT_REFUSED_CHANNEL = 'edit-refused'

export interface StreamProgressUpdate {
  /** The id the caller gave the request. */
  reqId: string
  /** Bytes transferred so far. */
  bytes: number
}

/** Channel -> payload. */
export interface PushMap {
  [STREAM_PROGRESS_CHANNEL]: StreamProgressUpdate
  [ANIM_PROGRESS_CHANNEL]: AnimProgressUpdate
  [RENDER_PROGRESS_CHANNEL]: RenderUpdate
  [APBS_PROGRESS_CHANNEL]: ApbsUpdate
  [WINDOW_REQUEST_CHANNEL]: WindowRequest
  /** Uid of the scene whose undo steps changed. */
  [ACTIONS_CHANGED_CHANNEL]: number
  /** Uid of the scene that was not edited. */
  [EDIT_REFUSED_CHANNEL]: number
}

export type PushKey = keyof PushMap

const PUSH_CHANNELS: Record<PushKey, true> = {
  [STREAM_PROGRESS_CHANNEL]: true,
  [ANIM_PROGRESS_CHANNEL]: true,
  [RENDER_PROGRESS_CHANNEL]: true,
  [APBS_PROGRESS_CHANNEL]: true,
  [WINDOW_REQUEST_CHANNEL]: true,
  [ACTIONS_CHANGED_CHANNEL]: true,
  [EDIT_REFUSED_CHANNEL]: true,
}

/** True when a received message key is a built-in push channel. */
export function isPushChannel(method: unknown): method is PushKey {
  return typeof method === 'string' && Object.hasOwn(PUSH_CHANNELS, method)
}
