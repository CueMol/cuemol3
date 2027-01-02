/**
 * @file plugins/console/worker/runtime/runLines.ts
 * @description Running the lines of a submission in order, inside its
 * transaction. A line may run a script file, and a script's lines run the
 * same way, so the functions here call each other and stay in one file.
 */

import * as fs from 'fs'
import { resolvePath } from './paths'
import { isStopped } from './runControl'
import { writeLog } from './commandLog'
import { isQaxPath, readQaxFile, runQaxItems } from './runQax'
import type { QaxRunner } from './runQax'
import type { CmdOutcome, DialectLine } from './types'
import type { Submission } from './submission'
import { MAX_SCRIPT_DEPTH, afterDeferredError, makeCmdContext, resolveCommand, runSpec, scriptRefusal, skippedText } from './submission'

/**
 * Read a script file and run its commands in this submission.
 *
 * The dialect may refuse a file it cannot run (PyMOL's Python scripts).
 */
async function runScriptFile(sub: Submission, filePath: string, depth: number): Promise<CmdOutcome> {
  const resolved = resolvePath(sub.dir.get(), filePath)
  const refusal = scriptRefusal(sub.dialect, filePath) ?? sub.dialect.refuseScript(resolved)
  if (refusal !== null) return { ok: false, error: refusal.replace(resolved, filePath) }
  if (depth >= MAX_SCRIPT_DEPTH) {
    return { ok: false, error: `Error: scripts nested more than ${MAX_SCRIPT_DEPTH} deep (does ${filePath} run itself?)` }
  }
  if (isQaxPath(resolved)) return runQaxInline(sub, resolved, depth)
  const own = await sub.dialect.runOwnScript?.(resolved, sub.ctx, qaxRunner(sub, depth).cmdContext())
  if (own) return own
  let text: string
  try {
    text = fs.readFileSync(resolved, 'utf8')
  } catch {
    return { ok: false, error: `Error: cannot read script: ${resolved}` }
  }
  const completed = await runLines(sub, sub.dialect.syntax.split(text), depth + 1)
  // The failing line has already said why; the caller only has to stop.
  return completed ? { ok: true } : { ok: false, error: '' }
}

/**
 * What the qax runner needs from a submission: its ops print, stream and
 * mark the submission changed like any command, and a `<cmd>` runs as a line
 * of a script at the next depth.
 */
export function qaxRunner(sub: Submission, depth: number): QaxRunner {
  const cc = makeCmdContext(sub.args, sub.dir, sub.sink, {
    markMutated: () => { sub.mutated = true },
    runScript: (filePath) => runScriptFile(sub, filePath, depth + 1),
    openScene: (filePath) => { sub.openScene = filePath },
    requestScene: () => false,
  })
  return {
    ctx: sub.ctx,
    cmdContext: () => cc,
    runLine: async (text) => {
      // A qax file run alone on its line never reaches runText's end, where
      // held commands run, so nothing inside one is held.
      sub.qaxDepth += 1
      try {
        return await runLines(sub, sub.dialect.syntax.split(text), depth + 1)
      } finally {
        sub.qaxDepth -= 1
      }
    },
    error: (text) => sub.sink.push('error', text),
  }
}

/**
 * Run a qax file inside the current transaction (from a script, or with
 * other commands on the line): its actions become part of this one.
 */
async function runQaxInline(sub: Submission, resolved: string, depth: number): Promise<CmdOutcome> {
  // Its actions do not all pass through runLines, which keeps a held
  // command last; refuse here instead.
  if (sub.deferred.length > 0) return { ok: false, error: afterDeferredError(sub.deferred[0]) }
  const refusal = scriptRefusal(sub.dialect, resolved)
  if (refusal !== null) return { ok: false, error: refusal }
  const doc = readQaxFile(resolved)
  if ('error' in doc) return { ok: false, error: doc.error }
  const runner = qaxRunner(sub, depth)
  for (const action of doc.actions) {
    if (!(await runQaxItems(action.items, runner))) return { ok: false, error: '' }
  }
  return { ok: true }
}

/**
 * Run commands in order until one fails (one the dialect does not do is
 * skipped, `skippedText`) or Stop is pressed.
 *
 * @param depth - 0 for what the user typed, 1 and up inside scripts.
 * @returns whether every command ran.
 */
export async function runLines(sub: Submission, commands: DialectLine[], depth: number): Promise<boolean> {
  const { dialect, ctx, args, entries, sink } = sub
  for (const [index, cmd] of commands.entries()) {
    if (isStopped(args.runId)) {
      entries.push({ kind: 'warning', text: 'Interrupted.' })
      sub.interrupted = true
      return false
    }
    sink.reset()
    if (!cmd.quiet) entries.push({ kind: 'echo', text: `${dialect.meta.prompt} ${cmd.display}` })

    if (cmd.error !== undefined) {
      sink.push('error', cmd.error)
      return false
    }
    if (cmd.scriptPath !== undefined) {
      if (depth === 0 && !cmd.quiet) writeLog(cmd.display)
      const res = await runScriptFile(sub, cmd.scriptPath, depth)
      if (!res.ok) {
        if (res.error !== '') sink.push('error', res.error)
        return false
      }
      continue
    }

    const resolved = resolveCommand(dialect, cmd.text)
    if (resolved.kind === 'error') {
      const skipped = dialect.unsupportedCommand?.(cmd.text) ?? null
      if (skipped !== null) {
        sink.push('warning', skippedText(skipped))
        continue
      }
      sink.push('error', resolved.error)
      return false
    }
    const spec = resolved.spec
    // A lone undo or redo was handled before the transaction opened.
    if (spec.undoStack) {
      sink.push('error', `Error: ${spec.name} must be the only command on the line`)
      return false
    }

    const result = dialect.syntax.bind(spec, cmd.text, { ctx, sceneId: args.sceneId })
    if (result.kind === 'usage') {
      sink.push('output', result.usage)
      continue
    }
    if (result.kind === 'error' && result.unsupported) {
      sink.push('warning', skippedText(result.error))
      continue
    }
    if (result.kind === 'error') {
      sink.push('error', result.error)
      return false
    }
    const bound = result.args
    // A lone one of these was handled before the transaction opened; one
    // that may end a script is held until the transaction has committed.
    const outside = spec.outsideTxn?.(bound) ?? false
    const defer = outside && spec.deferAtEnd === true && sub.qaxDepth === 0
    if (outside && !defer) {
      sink.push('error', `Error: this ${spec.name} must be the only command on the line; run it on its own after the script`)
      return false
    }
    if (!defer && sub.deferred.length > 0) {
      sink.push('error', afterDeferredError(sub.deferred[0]))
      return false
    }

    // What was typed, not what a script it ran contained: replaying the log
    // runs the script again.
    if (depth === 0 && !cmd.quiet && !spec.unlogged) {
      if (!writeLog(cmd.display)) sink.push('warning', 'Warning: the log file could not be written; logging stopped')
    }
    if (defer) {
      sub.deferred.push({ spec, bound })
      continue
    }

    let commandMutated = false
    const cc = makeCmdContext(args, sub.dir, sink, {
      markMutated: () => {
        commandMutated = true
      },
      runScript: (filePath) => runScriptFile(sub, filePath, depth),
      openScene: (filePath) => { sub.openScene = filePath },
      requestScene: (req) => {
        if (depth > 0) return false
        sub.sceneRequest = req
        sub.rest = commands.slice(index + 1).map((c) => c.source).join('\n')
        return true
      },
    })
    const outcome = await runSpec(spec, ctx, bound, cc)

    if (outcome.ok && (spec.mutates || commandMutated)) sub.mutated = true
    if (!outcome.ok && outcome.unsupported && !isStopped(args.runId)) {
      if (commandMutated) sub.mutated = true
      sink.push('warning', skippedText(outcome.error))
      continue
    }
    if (!outcome.ok) {
      // A stopped download fails as canceled; say it was Stop, not a fault.
      if (isStopped(args.runId)) {
        entries.push({ kind: 'warning', text: 'Interrupted.' })
        sub.interrupted = true
      } else if (outcome.error !== '') {
        sink.push('error', outcome.error)
      }
      return false
    }
    // The panel does the scene command, then submits the rest itself.
    if (sub.sceneRequest) return true
  }
  return true
}
