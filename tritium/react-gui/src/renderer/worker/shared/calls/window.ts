/**
 * @file worker/shared/calls/window.ts
 * @description ServiceMap slice: the window's answers to what an op asked of
 * it (`catalog/windowHost.ts`).
 *
 * One row per registered worker service.
 */

import type { WindowReplyArgs } from '@renderer/worker/shared/windowTypes'
import type { Result } from '@renderer/worker/shared/result'

export interface WindowCallsSlice {
  windowReply:                { args: WindowReplyArgs; result: Result }
}
