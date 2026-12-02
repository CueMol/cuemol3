/**
 * @file worker/server/catalog/windowHost.ts
 * @description Asking the window to do what only it can: manage the scene
 * tabs and open a scene file.
 *
 * The request goes out as a push (`WINDOW_REQUEST_CHANNEL`) and the answer
 * comes back through the `windowReply` service, matched by request id. The
 * renderer answers from core (`plugin-host/WindowHostResponder.tsx`), not
 * from a plugin, so every caller of an op -- the agent, MCP -- reaches the
 * same one whichever plugins are on.
 */

import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import type { WindowAnswer, WindowCalls, WindowKind, WindowReplyArgs } from '@renderer/worker/shared/windowTypes'
import { WINDOW_REQUEST_CHANNEL } from '@renderer/worker/shared/windowTypes'

/** What an op can ask of the window. */
export type WindowHost = <K extends WindowKind>(kind: K, args: WindowCalls[K]['args']) => Promise<WindowAnswer<K>>

let nextReqId = 1
const pending = new Map<number, (answer: WindowAnswer<WindowKind>) => void>()

/** The window, reached through this worker's push channel. */
export function windowHost(ctx: WorkerContext): WindowHost {
  return <K extends WindowKind>(kind: K, args: WindowCalls[K]['args']) =>
    new Promise<WindowAnswer<K>>((resolve) => {
      const reqId = nextReqId++
      pending.set(reqId, resolve as (answer: WindowAnswer<WindowKind>) => void)
      ctx.svc.pushMessage(WINDOW_REQUEST_CHANNEL, { reqId, kind, args })
    })
}

/** Deliver the window's answer to the request waiting on it; an unknown id is ignored. */
export function deliverWindowReply(args: WindowReplyArgs): void {
  const resolve = pending.get(args.reqId)
  if (!resolve) return
  pending.delete(args.reqId)
  resolve(args.answer)
}
