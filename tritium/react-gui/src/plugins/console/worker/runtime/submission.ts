/**
 * @file plugins/console/worker/runtime/submission.ts
 * @description One submission as the pieces that run it share: where its
 * output goes, what it holds until its transaction closes, and how one
 * command is looked up and run.
 */

import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import type { ConsoleEntry, RunCommandArgs, SceneRequest } from '../../shared/consoleTypes'
import { registeredMetas } from '../dialects'
import { scriptOwner } from '../../shared/dialectMeta'
import { isStopped, noteRunStream } from './runControl'
import type { CmdContext, CmdOutcome, ConsoleCommand, ConsoleDialect } from './types'
import type { WorkDir } from './workDir'

const log = console

/** Longest a single command's output may run before the tail is summarised. */
const MAX_OUTPUT_LINES = 200

/** Collects one command's lines, bounded so a huge answer cannot flood. */
export class EntrySink {
  private lines = 0

  constructor(private readonly entries: ConsoleEntry[]) {}

  push(kind: ConsoleEntry['kind'], text: string, format?: 'markdown'): void {
    this.lines += 1
    if (this.lines <= MAX_OUTPUT_LINES) {
      this.entries.push(format ? { kind, text, format } : { kind, text })
      return
    }
    if (this.lines === MAX_OUTPUT_LINES + 1) {
      this.entries.push({ kind: 'warning', text: '... more output omitted' })
    }
  }

  reset(): void {
    this.lines = 0
  }
}

/**
 * How deep `@` may nest. PyMOL has no limit; a script that includes itself
 * would then run until the worker ran out of stack.
 */
export const MAX_SCRIPT_DEPTH = 8

/** What one submission accumulates as its commands run. */
export interface Submission {
  dialect: ConsoleDialect
  ctx: WorkerContext
  args: RunCommandArgs
  entries: ConsoleEntry[]
  sink: EntrySink
  mutated: boolean
  interrupted: boolean
  dir: WorkDir
  /** A scene file to hand to the panel (CmdContext.openScene). */
  openScene?: string
  /** A scene command the run stopped at, and what followed it (CmdContext.requestScene). */
  sceneRequest?: SceneRequest
  rest?: string
  /**
   * `deferAtEnd` commands the submission ends with, held until its
   * transaction has committed (`runDeferred`).
   */
  deferred: DeferredCall[]
  /** How many qax files are running; a command inside one is never deferred. */
  qaxDepth: number
}

/** A command held until the transaction has committed. */
interface DeferredCall {
  spec: ConsoleCommand
  bound: Record<string, string>
}

/** Why a command cannot follow a held one, which has to end the submission. */
export function afterDeferredError(held: DeferredCall): string {
  return `Error: ${held.spec.name} must come at the end of the script; ` +
    'the commands after it cannot run in the same transaction'
}

/** The command a line names in this dialect, as its syntax reads it. */
export function resolveCommand(
  dialect: ConsoleDialect,
  text: string,
): { kind: 'found'; spec: ConsoleCommand } | { kind: 'error'; error: string } {
  return dialect.syntax.resolve(text, dialect.commands())
}

/**
 * Why `filePath` cannot run in this dialect because it is another dialect's
 * script (by extension, `dialectMeta.ts`), or null.
 */
export function scriptRefusal(dialect: ConsoleDialect, filePath: string): string | null {
  const owner = scriptOwner(registeredMetas(), filePath)?.meta
  if (!owner || owner.id === dialect.meta.id) return null
  return `Error: ${filePath} is a ${owner.label} script; switch the console to the ${owner.label} dialect to run it`
}

/** What a `CmdContext` does differently where a command runs. */
type CmdContextHooks = Pick<CmdContext, 'markMutated' | 'runScript' | 'openScene' | 'requestScene'>

/** The context a command runs with: printing to `sink`, the run's streams and Stop. */
export function makeCmdContext(args: RunCommandArgs, dir: WorkDir, sink: EntrySink, hooks: CmdContextHooks): CmdContext {
  let streamSeq = 0
  return {
    sceneId: args.sceneId,
    viewId: args.viewId,
    cwd: dir.get(),
    print: (text) => sink.push('output', text),
    printMarkdown: (text) => sink.push('output', text, 'markdown'),
    warn: (text) => sink.push('warning', text),
    setCwd: (d) => dir.set(d),
    noteStream: (reqId) => { noteRunStream(args.runId, reqId) },
    stopped: () => isStopped(args.runId),
    streamId: (tag) => `console:${args.runId}:${tag}:${++streamSeq}`,
    ...hooks,
  }
}

/**
 * Run one command. A command should return its failures; a throw is a bug,
 * but it must not take the transaction with it, so it is reported as one.
 */
export async function runSpec(spec: ConsoleCommand, ctx: WorkerContext, bound: Record<string, string>, cc: CmdContext): Promise<CmdOutcome> {
  try {
    return await spec.run(ctx, bound, cc)
  } catch (e) {
    log.warn(`[worker] console: ${spec.name} threw:`, e)
    return { ok: false, error: `Error: ${spec.name}: ${e instanceof Error ? e.message : String(e)}` }
  }
}

/** A skipped command's reason as a warning: `Error: x` becomes `Warning: x; skipped`. */
export function skippedText(reason: string): string {
  return `Warning: ${reason.replace(/^(Error|Warning):\s*/, '')}; skipped`
}
