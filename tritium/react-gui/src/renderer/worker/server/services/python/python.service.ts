/**
 * @file worker/server/services/python/python.service.ts
 * @description Puts the Python commands in the op catalogue, in a build that
 * has Python (docs/architecture/python-api.md). It has no service of its own.
 */

import type { CueMol } from '@cuemol/core/src/cuemol'
import { replacePluginOps } from '@renderer/worker/server/catalog'
import { hasPython, listCommands } from './pythonBridge'
import { RUN_OPS, commandOp } from './pythonOps'

const log = console

/** Python starts with the engine, so its commands are not known before. */
export function engineReady(cm: CueMol): void {
  if (!hasPython(cm)) return
  const { commands, problems } = listCommands(cm)
  for (const text of problems) log.warn(`Python> not a command: ${text}`)
  const clashes = replacePluginOps('python', [...RUN_OPS, ...commands.map(commandOp)])
  for (const name of clashes) log.warn(`Python> ${name}: another command has this name; left out`)
  log.info(`Python> ${commands.length} command(s)`)
}
