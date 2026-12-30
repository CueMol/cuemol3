/**
 * @file interactive.ts
 * @description The interactive prompt: history, completion, Ctrl-C.
 */

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as readline from 'node:readline'
import { quitLine } from '@cuemol/console-kit'
import type { ConsoleInfoResponse } from '@cuemol/console-kit'
import { printBanner } from './banner'
import { findDialect } from './dialects'
import { installCompletion } from './lineEditor'
import type { MenuInterface } from './lineEditor'
import { requestQuit, runSubmission } from './session'
import type { Session } from './session'
import { GLYPH, sgr, shortDir, STYLE } from './terminal'
import type { ConsoleTransport } from './transport'

const HISTORY_FILE = path.join(os.homedir(), '.tritium_cli_history')
const HISTORY_SIZE = 1000

/** The SGR code of a dialect's `cliColor`; an unknown name is drawn in the default colour. */
const COLOUR_CODE: Record<string, string> = { cyan: '36', magenta: '35', green: '32', yellow: '33', blue: '34' }

/** The prompt: dialect, working directory, arrow. */
function promptText(session: Session): string {
  const d = findDialect(session.dialects, session.dialect)
  const name = d ? sgr(COLOUR_CODE[d.cliColor] ?? '0', d.label) : session.dialect
  return `${name} ${shortDir(session.cwd)} ${sgr(STYLE.bold, GLYPH.prompt)} `
}

function loadHistory(): string[] {
  try {
    return fs.readFileSync(HISTORY_FILE, 'utf8').split('\n').filter((l) => l !== '').reverse().slice(0, HISTORY_SIZE)
  } catch {
    return []
  }
}

function appendHistory(line: string): void {
  try {
    fs.appendFileSync(HISTORY_FILE, `${line}\n`, { mode: 0o600 })
  } catch {
    // History is a convenience; a read-only home must not stop the session.
  }
}

/** Interactive: a banner, then a prompt until exit / Ctrl-D. */
export async function interactive(
  transport: ConsoleTransport,
  session: Session,
  appInfo: ConsoleInfoResponse | null,
): Promise<number> {
  printBanner(transport, appInfo, session)

  /** The request in flight, for Ctrl-C. */
  let inflight: AbortController | null = null

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    history: loadHistory(),
    historySize: HISTORY_SIZE,
    removeHistoryDuplicates: true,
  })
  installCompletion(rl as MenuInterface, (line, rest) =>
    transport.complete({ dialect: session.dialect, line, rest, cwd: session.cwd }),
  )
  const prompt = () => {
    rl.setPrompt(promptText(session))
    rl.prompt()
  }

  rl.on('SIGINT', () => {
    if (inflight) {
      inflight.abort()
      return
    }
    if (rl.line !== '') {
      rl.write(null, { ctrl: true, name: 'u' })
      return
    }
    rl.close()
  })

  rl.on('line', async (raw: string) => {
    const line = raw.trim()
    if (inflight) {
      process.stderr.write('A command is still running; press Ctrl-C to stop it.\n')
      return
    }
    if (line === '') return prompt()
    appendHistory(line)
    if (line === 'exit') return rl.close()
    const quit = quitLine(line)
    if (quit) {
      inflight = new AbortController()
      let done = false
      try {
        done = await requestQuit(transport, quit.force, inflight.signal)
      } finally {
        inflight = null
      }
      return done ? rl.close() : prompt()
    }
    const named = findDialect(session.dialects, line)
    if (named) {
      session.dialect = named.id
      process.stdout.write(`Switched to the ${named.label} dialect.\n`)
      return prompt()
    }
    inflight = new AbortController()
    const t0 = Date.now()
    let ok = false
    try {
      ok = await runSubmission(session, transport.run, { text: line, dialect: session.dialect }, inflight.signal)
    } catch (e) {
      if (inflight.signal.aborted) process.stderr.write(`${sgr(STYLE.yellow, 'Interrupted.', process.stderr)}\n`)
      else process.stderr.write(`${sgr(STYLE.red, (e as Error).message, process.stderr)}\n`)
    } finally {
      inflight = null
    }
    // `quit` typed among other commands, with the engine in this process.
    if (transport.quitRequested?.()) return rl.close()
    // Say how long a slow command took, and whether it all ran.
    const secs = (Date.now() - t0) / 1000
    if (secs >= 1) {
      const mark = ok ? sgr(STYLE.green, GLYPH.ok) : sgr(STYLE.red, GLYPH.fail)
      process.stdout.write(`${mark} ${secs.toFixed(1)}s\n`)
    }
    prompt()
  })

  prompt()
  return new Promise((resolve) => rl.on('close', () => {
    process.stdout.write('\n')
    resolve(0)
  }))
}
