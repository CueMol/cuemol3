/**
 * @file session.ts
 * @description Sending submissions, whatever the front end: one at a time
 * from the prompt, or a command line's in a batch.
 */

import * as path from 'node:path'
import { quitLine } from '@cuemol/console-kit'
import type { ConsoleDialectId, ConsoleRunRequest, ConsoleRunResponse } from '@cuemol/console-kit'
import type { AppDialects } from './dialects'
import type { Submission } from './inputs'
import { printEntries, sgr, spinnerLabel, startSpinner, STYLE } from './terminal'
import type { ConsoleTransport, RunFn } from './transport'

/** What the next request carries, and what the other side speaks. */
export interface Session {
  dialect: ConsoleDialectId
  cwd: string
  echo: boolean
  dialects: AppDialects
  /** The engine runs in this process (--headless), so a run blocks it: see `startSpinner`. */
  blocking?: boolean
  /** Set once a submission asked to quit (`quit` in a script): nothing more is sent. */
  quit?: boolean
}

/**
 * Run one submission (commands, or a script file by its path); resolves to
 * whether it all ran.
 *
 * @param send - the transport's `run`, or the one `together` gave
 */
export async function runSubmission(session: Session, send: RunFn, sub: Submission, signal: AbortSignal): Promise<boolean> {
  const stop = startSpinner(spinnerLabel(sub.text ?? path.basename(sub.scriptPath ?? '')), undefined, session.blocking)
  let res: ConsoleRunResponse
  try {
    const what = sub.scriptPath !== undefined ? { scriptPath: sub.scriptPath } : { text: sub.text }
    const body: ConsoleRunRequest = { dialect: sub.dialect, ...what, cwd: session.cwd }
    res = await send(body, signal)
  } finally {
    stop()
  }
  printEntries(res.entries, session.echo)
  if (typeof res.cwd === 'string') session.cwd = res.cwd
  return !res.aborted
}

/**
 * Non-interactive: the runs in order, stopping at the first that fails;
 * exit status 1 when any of it failed.
 *
 * Several runs (a scene, then the files and `-c` that go into it) are sent
 * `together`, so no other client edits or switches tabs in between.
 *
 * @param catchSigint - false with the engine in this process: a handler would
 *   only run once the engine returns to the event loop, so Ctrl-C is left to
 *   end the process at once, as it does by default.
 */
export async function runOnce(
  transport: ConsoleTransport,
  session: Session,
  subs: readonly Submission[],
  catchSigint = true,
): Promise<number> {
  const ac = new AbortController()
  if (catchSigint) process.on('SIGINT', () => ac.abort())
  const quit = subs.length === 1 && subs[0].text !== undefined ? quitLine(subs[0].text) : null
  if (quit) return (await requestQuit(transport, quit.force, ac.signal)) ? 0 : 1
  try {
    const sendAll = async (send: RunFn): Promise<boolean> => {
      for (const s of subs) {
        if (!(await runSubmission(session, send, s, ac.signal))) return false
        // `quit` in a script: what it printed is out, and nothing follows it.
        if (transport.quitRequested?.()) {
          session.quit = true
          break
        }
      }
      return true
    }
    return (await (subs.length > 1 ? transport.together(sendAll) : sendAll(transport.run))) ? 0 : 1
  } catch (e) {
    if (ac.signal.aborted) return 130
    process.stderr.write(`${sgr(STYLE.red, (e as Error).message, process.stderr)}\n`)
    return 1
  }
}

/**
 * Ask the app to quit and say how it went; resolves to whether it did.
 *
 * A normal quit waits on the app's save prompts, which the app brings to the
 * front. Ctrl-C stops waiting but cannot take the prompt back.
 */
export async function requestQuit(transport: ConsoleTransport, force: boolean, signal: AbortSignal): Promise<boolean> {
  const stop = force ? () => {} : startSpinner('Waiting for CueMol to confirm', 0)
  try {
    const outcome = await transport.quit(force, signal)
    stop()
    if (outcome === 'cancelled') {
      process.stderr.write(`${sgr(STYLE.yellow, 'Quit cancelled in CueMol.', process.stderr)}\n`)
      return false
    }
    process.stdout.write('CueMol quit.\n')
    return true
  } catch (e) {
    stop()
    const text = signal.aborted ? 'Stopped waiting; CueMol may still be asking.' : (e as Error).message
    process.stderr.write(`${sgr(signal.aborted ? STYLE.yellow : STYLE.red, text, process.stderr)}\n`)
    return false
  }
}
