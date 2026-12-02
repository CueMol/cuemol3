/**
 * @file worker/shared/calls/window.ts
 * @description ServiceMap slice: the window's answers to what an op asked of
 * it (`catalog/windowHost.ts`).
 *
 * One row per registered worker service. `WINDOW_KEYS` lists the same keys
 * as a value, so `calls/index.test.ts` can check the slices against the
 * services the worker actually registers.
 */

import type { WindowReplyArgs } from '@renderer/worker/shared/windowTypes'
import type { Result } from '@renderer/worker/shared/result'

export interface WindowCallsSlice {
  windowReply:                { args: WindowReplyArgs; result: Result }
}

export const WINDOW_KEYS = [
  'windowReply',
] as const satisfies readonly (keyof WindowCallsSlice)[]
