/**
 * @file terminal.ts
 * @description What tritium_cli prints with: colours, glyphs, transcript
 * entries, the spinner.
 */

import * as os from 'node:os'
import * as path from 'node:path'
import { displayWidth } from '@cuemol/console-kit'
import type { ConsoleWireEntry } from '@cuemol/console-kit'
import { markdownToAnsi } from './markdownAnsi'

/** Colour only on a terminal, and not under NO_COLOR (no-color.org). */
export const colourOn = (stream: NodeJS.WriteStream): boolean => stream.isTTY === true && !process.env.NO_COLOR
export const sgr = (code: string, text: string, stream: NodeJS.WriteStream = process.stdout): string =>
  colourOn(stream) ? `\x1b[${code}m${text}\x1b[0m` : text

// No dim or gray: both read poorly on a dark terminal. Secondary text is the
// default colour; keys and values are picked out with `accent` (light violet).
export const STYLE = { bold: '1', red: '31', green: '32', yellow: '33', magenta: '35', cyan: '36', accent: '38;5;147', dir: '1;34' }

// Kept as escapes so the source stays ASCII.
export const GLYPH = {
  prompt: '\u276f',
  ok: '\u2713',
  fail: '\u2717',
  dot: '\u00b7',
  ellipsis: '\u2026',
  boxTop: '\u256d\u2500',
  boxSide: '\u2502',
  boxBottom: '\u2570\u2500',
  boxH: '\u2500',
  boxTL: '\u256d',
  boxTR: '\u256e',
  boxBL: '\u2570',
  boxBR: '\u256f',
  halfUp: '\u2580',
  halfDown: '\u2584',
  full: '\u2588',
  spinner: ['\u280b', '\u2819', '\u2839', '\u2838', '\u283c', '\u2834', '\u2826', '\u2827', '\u2807', '\u280f'],
}

/** Print transcript entries: output to stdout, warnings and errors to stderr; Markdown formatted on a terminal. */
export function printEntries(entries: readonly ConsoleWireEntry[], echo: boolean): void {
  for (const e of entries) {
    if (e.kind === 'echo') {
      if (echo) process.stdout.write(`${`${sgr(STYLE.accent, GLYPH.prompt)} ${e.text}`}\n`)
    } else if (e.kind === 'error') {
      process.stderr.write(`${sgr(STYLE.red, e.text, process.stderr)}\n`)
    } else if (e.kind === 'warning') {
      process.stderr.write(`${sgr(STYLE.yellow, e.text, process.stderr)}\n`)
    } else if (e.format === 'markdown' && process.stdout.isTTY) {
      // Formatted on a terminal; piped, the Markdown itself, to reuse as is.
      const width = Math.max(20, (process.stdout.columns || 80) - 1)
      for (const l of markdownToAnsi(e.text, width, colourOn(process.stdout))) process.stdout.write(`${l}\n`)
    } else {
      process.stdout.write(`${e.text}\n`)
    }
  }
}

/** The width a string takes on screen, its colour codes not counted. */
export function visibleLength(text: string): number {
  // eslint-disable-next-line no-control-regex
  return displayWidth(text.replace(/\x1b\[[0-9;]*m/g, ''))
}

/**
 * A spinner with the elapsed time on stderr, while waiting. It shows only
 * after `delayMs`, so a quick command prints nothing extra. Returns the stop
 * function, which also erases it.
 *
 * @param now - draw the first frame at once. For a wait that blocks this
 *   process (the engine running here): no timer fires during it, so the frame
 *   drawn before it is all that will show.
 */
export function startSpinner(label: string, delayMs = 250, now = false): () => void {
  const err = process.stderr
  if (!err.isTTY) return () => {}
  const t0 = Date.now()
  let frame = 0
  let shown = false
  let timer: NodeJS.Timeout | null = null
  const draw = () => {
    shown = true
    const secs = ((Date.now() - t0) / 1000).toFixed(1)
    const glyph = GLYPH.spinner[frame++ % GLYPH.spinner.length]
    err.write(`\r\x1b[K${sgr(STYLE.cyan, glyph, err)} ${label}  ${sgr(STYLE.accent, `${secs}s`, err)}`)
  }
  if (now) draw()
  const delay = setTimeout(() => {
    draw()
    timer = setInterval(draw, 80)
  }, delayMs)
  return () => {
    clearTimeout(delay)
    if (timer) clearInterval(timer)
    if (shown) err.write('\r\x1b[K')
  }
}

/** A command as a spinner label: its first line, cut short. */
export function spinnerLabel(text: string): string {
  const first = text.trim().split('\n')[0]
  return first.length > 40 ? `${first.slice(0, 39)}${GLYPH.ellipsis}` : first
}

/** `dir` with the home directory as ~ and only the last three parts. */
export function shortDir(dir: string): string {
  const home = os.homedir()
  let d = dir === home || dir.startsWith(home + path.sep) ? `~${dir.slice(home.length)}` : dir
  const parts = d.split(path.sep)
  if (parts.length > 4) d = [GLYPH.ellipsis, ...parts.slice(-3)].join(path.sep)
  return d
}

/** Print an error the way every failure is printed. */
export function fail(message: string): void {
  process.stderr.write(`${sgr(STYLE.red, message, process.stderr)}\n`)
}
