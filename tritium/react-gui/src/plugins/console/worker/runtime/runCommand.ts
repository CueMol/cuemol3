/**
 * @file plugins/console/worker/runtime/runCommand.ts
 * @description Running what was submitted, inside one undo transaction, in
 * whichever dialect the panel is speaking.
 *
 * One submission is one transaction, so Cmd+Z takes back what the user asked
 * for rather than the last of however many services it happened to call. The
 * commit rule is the op catalogue's (`runInTxn`), shared with the AI agent:
 * anything changed -> commit, even when a later command failed; nothing
 * changed -> roll back, so a read-only line does not cost the user their redo.
 *
 * A failure stops the rest of the submission. A command the dialect knows
 * it does not do (an `unsupported` outcome, or `unsupportedCommand` for a
 * command it lacks) is said as a warning and skipped, and the rest runs: a
 * script of the original program goes on past what the dialect cannot do.
 * The transaction is unchanged by that: whatever changed is still committed
 * as one undo step.
 *
 * `undo` and `redo` are intercepted here rather than implemented as commands:
 * they cannot run inside the transaction this opens.
 *
 * A script (`@file.pml` or `run file.pml`) runs inside the same submission,
 * so the whole script is one transaction: one Cmd+Z takes it all back, as it
 * would for the same lines pasted in. Stop (`runControl.ts`) is checked
 * before every command, script lines included.
 */

import { getSceneOrNull } from '@renderer/worker/server/plugin-api/scene'
import { withoutTaskReport } from '@renderer/worker/server/plugin-api/edit'
import { runInTxn, TXN_BUSY_MESSAGE, txnBusy, txnLabel } from '@renderer/worker/server/plugin-api/catalog'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import { fail, failFrom, ok } from '@renderer/worker/shared/result'
import type { ConsoleEntry, RunCommandArgs, RunCommandResult } from '../../shared/consoleTypes'
import * as fs from 'fs'
import * as nodePath from 'path'
import { dialectOf, registeredMetas } from '../dialects'
import { NATIVE_META, scriptOwner } from '../../shared/dialectMeta'
import { beginRun, endRun } from './runControl'
import { isQaxPath } from './runQax'
import type { ConsoleDialect, DialectLine } from './types'
import { loneQaxScript, runDeferred, runQaxStandalone, runStandalone, runWithoutScene, startsWithTabCommand } from './standalone'
import type { Submission } from './submission'
import { EntrySink } from './submission'
import { workDirFor } from './workDir'
import { runLines } from './runLines'

/**
 * The dialect a script file belongs to: the one claiming its extension
 * (`dialectMeta.ts`), and native for a `.txt` no dialect claims (native
 * command lines, as the startup script `startup.txt`).
 */
function scriptDialectId(scriptPath: string): string | null {
  const owner = scriptOwner(registeredMetas(), scriptPath)?.meta
  if (owner) return owner.id
  return /\.txt$/i.test(scriptPath) ? NATIVE_META.id : null
}

/**
 * Run a script file sent by its path (`RunCommandArgs.scriptPath`).
 *
 * The file must be a script of the dialect the call names. A qax file runs
 * as `@file.qax` alone on the line would, one undo step per action; any
 * other script is read and run as one submission of its text (one undo
 * step, split where a scene command splits it, as a typed submission is),
 * with the file's folder as the working directory unless the call gives one.
 */
async function runScriptPath(
  dialect: ConsoleDialect,
  ctx: WorkerContext,
  args: RunCommandArgs,
  scriptPath: string,
): Promise<RunCommandResult> {
  if (scriptDialectId(scriptPath) !== dialect.meta.id) {
    return fail(`${scriptPath} is not a script of the ${dialect.meta.label} console`, 'invalid-args')
  }
  if (!isQaxPath(scriptPath)) {
    let text: string
    try {
      text = fs.readFileSync(scriptPath, 'utf8')
    } catch {
      return fail(`cannot read script: ${scriptPath}`, 'io')
    }
    const { scriptPath: _path, ...rest } = args
    return runText(dialect, ctx, { ...rest, text, cwd: args.cwd ?? nodePath.dirname(scriptPath) })
  }
  const scene = getSceneOrNull(ctx, args.sceneId)
  if (!scene) return fail(`scene ${args.sceneId} not found`, 'not-found')
  if (txnBusy()) return fail(TXN_BUSY_MESSAGE, 'unsupported')
  const cmd: DialectLine = { text: scriptPath, display: `@${scriptPath}`, quiet: false, scriptPath, source: `@${scriptPath}` }
  return runQaxStandalone(dialect, ctx, args, scene, cmd, scriptPath)
}

/**
 * Run a submission.
 *
 * Async because `fetch` downloads and a script reads its file; everything
 * else resolves immediately.
 *
 * A submission runs several commands in this one call, so the services they
 * reach do not report to the long-task indicator: a report would outlive its
 * command (until the submission replies) and time the whole submission.
 */
export async function runCommand(
  callCtx: WorkerContext,
  args: RunCommandArgs,
): Promise<RunCommandResult> {
  const ctx = withoutTaskReport(callCtx)
  const dialect = dialectOf(args.dialect)
  if (args.scriptPath !== undefined) return runScriptPath(dialect, ctx, args, args.scriptPath)
  return runText(dialect, ctx, args)
}

/** Run a submission's text: its commands in one transaction (split by scene commands). */
async function runText(
  dialect: ConsoleDialect,
  ctx: WorkerContext,
  args: RunCommandArgs,
): Promise<RunCommandResult> {
  const commands = dialect.syntax.split(args.text)
  const scene = getSceneOrNull(ctx, args.sceneId)
  if (!scene) {
    // No tab is open. A tab command (list_scenes, create_scene) needs none, so
    // it runs here; anything else is refused as not-found, and the window
    // makes a scene and sends the submission again.
    if (!startsWithTabCommand(dialect, commands)) return fail(`scene ${args.sceneId} not found`, 'not-found')
    return runWithoutScene(dialect, ctx, args, commands)
  }
  if (txnBusy()) return fail(TXN_BUSY_MESSAGE, 'unsupported')
  const qaxFile = loneQaxScript(dialect, commands)
  if (qaxFile !== null) return runQaxStandalone(dialect, ctx, args, scene, commands[0], qaxFile)
  const standalone = await runStandalone(dialect, ctx, args, commands)
  if (standalone) return standalone

  const entries: ConsoleEntry[] = []
  const sub: Submission = {
    dialect,
    ctx,
    args,
    entries,
    sink: new EntrySink(entries),
    mutated: false,
    interrupted: false,
    dir: workDirFor(args),
    deferred: [],
    qaxDepth: 0,
  }

  beginRun(args.runId)
  let completed: boolean
  try {
    completed = await runInTxn(
      scene,
      txnLabel(dialect.meta.txnPrefix, args.text),
      () => sub.mutated,
      () => runLines(sub, commands, 0),
      dialect.meta.actionSource,
    )
  } catch (e) {
    return failFrom(e)
  } finally {
    endRun(args.runId)
  }
  // A failed or stopped run saves nothing.
  if (completed && sub.deferred.length > 0) completed = await runDeferred(sub)

  return ok({
    entries,
    mutated: sub.mutated,
    aborted: !completed,
    interrupted: sub.interrupted,
    ...(sub.openScene ? { openScene: sub.openScene } : {}),
    ...(sub.sceneRequest ? { sceneRequest: sub.sceneRequest, rest: sub.rest ?? '' } : {}),
    ...(args.cwd !== undefined ? { cwd: sub.dir.get() } : {}),
  })
}
