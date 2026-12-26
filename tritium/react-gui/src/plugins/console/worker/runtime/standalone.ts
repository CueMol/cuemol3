/**
 * @file plugins/console/worker/runtime/standalone.ts
 * @description The submissions that do not run as lines in one transaction:
 * a command that must be outside any (saving the scene), what was held until
 * the transaction closed, a lone script of recorded actions, and text sent
 * with no scene open.
 */

import { getSceneOrNull } from '@renderer/worker/server/plugin-api/scene'
import { redo, undo } from '@renderer/worker/server/plugin-api/edit'
import { runExclusive, runInTxn, txnLabel } from '@renderer/worker/server/plugin-api/catalog'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import { failFrom, ok } from '@renderer/worker/shared/result'
import type { ConsoleEntry, RunCommandArgs, RunCommandResult } from '../../shared/consoleTypes'
import { resolvePath } from './paths'
import { beginRun, endRun, isStopped } from './runControl'
import { writeLog } from './commandLog'
import { isQaxPath, readQaxFile, runQaxItems } from './runQax'
import type { CmdOutcome, ConsoleCommand, ConsoleDialect, DialectLine } from './types'
import type { WorkDir } from './workDir'
import { EntrySink, makeCmdContext, resolveCommand, runSpec, scriptRefusal } from './submission'
import type { Submission } from './submission'
import { workDirFor } from './workDir'
import { qaxRunner, runLines } from './runLines'

/**
 * Run one command that cannot run inside a transaction, with none open: alone
 * on its line (`runStandalone`), or held until a submission's transaction has
 * committed (`runDeferred`). A failure is printed to `sink`.
 */
async function runOutsideTxn(
  ctx: WorkerContext,
  args: RunCommandArgs,
  dir: WorkDir,
  sink: EntrySink,
  spec: ConsoleCommand,
  bound: Record<string, string>,
): Promise<{ outcome: CmdOutcome; openScene?: string }> {
  let openScene: string | undefined
  const cc = makeCmdContext(args, dir, sink, {
    markMutated: () => undefined,
    runScript: () => Promise.resolve({ ok: false, error: 'Error: a script cannot run from here' }),
    openScene: (filePath) => { openScene = filePath },
    requestScene: () => false,
  })
  const outcome = await runExclusive(() => runSpec(spec, ctx, bound, cc))
  if (!outcome.ok && outcome.error !== '') sink.push('error', outcome.error)
  return openScene !== undefined ? { outcome, openScene } : { outcome }
}

/**
 * Run the commands a submission held (`deferAtEnd`), in order, now that its
 * transaction has committed. The first failure stops the rest.
 *
 * @returns whether every one ran.
 */
export async function runDeferred(sub: Submission): Promise<boolean> {
  for (const held of sub.deferred) {
    const { outcome } = await runOutsideTxn(sub.ctx, sub.args, sub.dir, sub.sink, held.spec, held.bound)
    if (!outcome.ok) return false
  }
  return true
}

/**
 * A submission that is exactly one command that cannot run inside a
 * transaction -- `undo` / `redo`, which move the undo stack, or a command
 * whose `outsideTxn` says so for these arguments -- run without one.
 *
 * @returns null when the submission is anything else.
 */
export async function runStandalone(
  dialect: ConsoleDialect,
  ctx: WorkerContext,
  args: RunCommandArgs,
  commands: DialectLine[],
): Promise<RunCommandResult | null> {
  if (commands.length !== 1 || commands[0].scriptPath !== undefined || commands[0].error !== undefined) return null
  const cmd = commands[0]
  const resolved = resolveCommand(dialect, cmd.text)
  if (resolved.kind !== 'found') return null
  const spec = resolved.spec

  const entries: ConsoleEntry[] = []
  const dir = workDirFor(args)
  const cwdOut = args.cwd !== undefined ? { cwd: dir.get() } : {}
  const echo = (): void => { if (!cmd.quiet) entries.push({ kind: 'echo', text: `${dialect.meta.prompt} ${cmd.display}` }) }

  if (spec.undoStack) {
    echo()
    const which = spec.undoStack
    const res = which === 'undo' ? undo(ctx, { sceneId: args.sceneId }) : redo(ctx, { sceneId: args.sceneId })
    if (!res.ok) {
      // "nothing to undo", or the step that failed (the history is gone then).
      entries.push({ kind: 'error', text: `Error: ${res.error}` })
      return ok({ entries, mutated: false, aborted: true, interrupted: false, ...cwdOut })
    }
    if (!cmd.quiet) writeLog(cmd.display)
    return ok({ entries, mutated: false, aborted: false, interrupted: false, ...cwdOut })
  }

  if (!spec.outsideTxn) return null
  const result = dialect.syntax.bind(spec, cmd.text, { ctx, sceneId: args.sceneId })
  // Usage and argument errors are reported by the ordinary path.
  if (result.kind !== 'args') return null
  const bound = result.args
  if (!spec.outsideTxn(bound)) return null

  echo()
  if (!cmd.quiet) writeLog(cmd.display)
  const sink = new EntrySink(entries)
  const { outcome, openScene } = await runOutsideTxn(ctx, args, dir, sink, spec, bound)
  return ok({
    entries,
    mutated: false,
    aborted: !outcome.ok,
    interrupted: false,
    ...(outcome.ok && openScene ? { openScene } : {}),
    ...(args.cwd !== undefined ? { cwd: dir.get() } : {}),
  })
}

/**
 * The qax file a submission runs when it is that file alone: a script line
 * (`@file.qax`), or a command that runs a script (`scriptParam`, `run
 * file.qax`); null for anything else.
 */
export function loneQaxScript(dialect: ConsoleDialect, commands: DialectLine[]): string | null {
  if (commands.length !== 1) return null
  const cmd = commands[0]
  if (cmd.error !== undefined) return null
  if (cmd.scriptPath !== undefined) return isQaxPath(cmd.scriptPath) ? cmd.scriptPath.trim() : null
  const resolved = resolveCommand(dialect, cmd.text)
  const param = resolved.kind === 'found' ? resolved.spec.scriptParam : undefined
  if (resolved.kind !== 'found' || param === undefined) return null
  const result = dialect.syntax.bind(resolved.spec, cmd.text)
  if (result.kind !== 'args') return null
  const file = (result.args[param] ?? '').trim()
  return isQaxPath(file) ? file : null
}

/**
 * Run a qax file alone on the line: each of its actions is its own undo
 * transaction, labelled as it was when written, so the undo history after a
 * replay reads like the one it was recorded from. The first action that
 * fails stops the rest; the actions before it stay.
 */
export async function runQaxStandalone(
  dialect: ConsoleDialect,
  ctx: WorkerContext,
  args: RunCommandArgs,
  scene: NonNullable<ReturnType<typeof getSceneOrNull>>,
  cmd: DialectLine,
  filePath: string,
): Promise<RunCommandResult> {
  const entries: ConsoleEntry[] = []
  const sub: Submission = {
    dialect, ctx, args, entries, sink: new EntrySink(entries), mutated: false, interrupted: false, dir: workDirFor(args),
    deferred: [], qaxDepth: 0,
  }
  if (!cmd.quiet) entries.push({ kind: 'echo', text: `${dialect.meta.prompt} ${cmd.display}` })
  const cwdOut = (): { cwd?: string } => (args.cwd !== undefined ? { cwd: sub.dir.get() } : {})
  const stop = (text: string): RunCommandResult => {
    sub.sink.push('error', text)
    return ok({ entries, mutated: false, aborted: true, interrupted: false, ...cwdOut() })
  }
  const resolved = resolvePath(sub.dir.get(), filePath)
  const refusal = scriptRefusal(dialect, filePath)
  if (refusal !== null) return stop(refusal)
  const doc = readQaxFile(resolved)
  if ('error' in doc) return stop(doc.error)
  if (!cmd.quiet) writeLog(cmd.display)

  let completed = true
  let anyMutated = false
  beginRun(args.runId)
  try {
    for (const action of doc.actions) {
      sub.mutated = false
      const done = await runInTxn(
        scene,
        action.label || txnLabel('qax: ', filePath),
        () => sub.mutated,
        () => runQaxItems(action.items, qaxRunner(sub, 1)),
        'qax',
      )
      anyMutated = anyMutated || sub.mutated
      if (!done) {
        completed = false
        if (isStopped(args.runId)) {
          entries.push({ kind: 'warning', text: 'Interrupted.' })
          sub.interrupted = true
        }
        break
      }
    }
  } catch (e) {
    return failFrom(e)
  } finally {
    endRun(args.runId)
  }
  return ok({ entries, mutated: anyMutated, aborted: !completed, interrupted: sub.interrupted, ...cwdOut() })
}

/** Whether the first command of a submission is a tab command, which needs no scene. */
export function startsWithTabCommand(dialect: ConsoleDialect, commands: DialectLine[]): boolean {
  const first = commands[0]
  if (!first || first.scriptPath !== undefined || first.error !== undefined) return false
  const resolved = resolveCommand(dialect, first.text)
  return resolved.kind === 'found' && resolved.spec.group === 'tabs'
}

/**
 * Run a submission that starts with a tab command while no scene exists. The
 * tab command hands its request back, so nothing reaches a scene and no
 * transaction is needed; the rest is sent again once the window has acted.
 */
export async function runWithoutScene(
  dialect: ConsoleDialect,
  ctx: WorkerContext,
  args: RunCommandArgs,
  commands: DialectLine[],
): Promise<RunCommandResult> {
  const entries: ConsoleEntry[] = []
  const sub: Submission = {
    dialect, ctx, args, entries, sink: new EntrySink(entries), mutated: false, interrupted: false, dir: workDirFor(args),
    deferred: [], qaxDepth: 0,
  }
  beginRun(args.runId)
  let completed: boolean
  try {
    completed = await runLines(sub, commands, 0)
  } finally {
    endRun(args.runId)
  }
  return ok({
    entries,
    mutated: false,
    aborted: !completed,
    interrupted: sub.interrupted,
    ...(sub.sceneRequest ? { sceneRequest: sub.sceneRequest, rest: sub.rest ?? '' } : {}),
    ...(args.cwd !== undefined ? { cwd: sub.dir.get() } : {}),
  })
}
