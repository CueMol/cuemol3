/**
 * @file plugins/chimerax-console/worker/runOp.ts
 * @description Running a catalog op as part of a ChimeraX command. Every
 * write to the scene goes through one.
 */

import type { OpArgsMap, OpName } from '@renderer/worker/server/plugin-api/catalog'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
// Read-only helpers (op-catalog.md 3.1: reading a property or a paint state
// is not an operation of its own).
import type { CmdContext, OpRun } from '@plugins/console/worker/dialect-api'
import { runOp as runConsoleOp } from '@plugins/console/worker/dialect-api'

/** Run a catalog op as part of this command (the console's `runOp`, tagged `chx`). */
export function runOp<K extends OpName>(ctx: WorkerContext, cc: CmdContext, name: K, args: OpArgsMap[K]): Promise<OpRun> {
  return runConsoleOp(ctx, cc, 'chx', name, args)
}
