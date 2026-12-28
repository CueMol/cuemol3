/**
 * @file worker/server/services/window/window.service.ts
 * @description The window's answers to what an op asked of it
 * (`catalog/windowHost.ts`).
 */

import type { ServiceTable } from '@renderer/worker/shared/calls'
import { ok } from '@renderer/worker/shared/result'
import type { Result } from '@renderer/worker/shared/result'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import type { WindowReplyArgs } from '@renderer/worker/shared/windowTypes'
import { deliverWindowReply } from '../../catalog/windowHost'

function windowReply(_ctx: WorkerContext, args: WindowReplyArgs): Result {
  deliverWindowReply(args)
  return ok()
}

export const services = { windowReply } satisfies ServiceTable
