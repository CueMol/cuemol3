/**
 * @file handoff.ts
 * @description Files the old app, the swap helper and the new app pass between them.
 *
 * All live in the updater's work directory (under userData), which the old
 * and the new app share:
 *   - `pending.json`: written by the old app as it hands over; the new app
 *     writes the launch marker only when it is the version named there.
 *   - `launch-ok`: written by the new app once its main window is up.
 *   - `result.json`: the helper's outcome, reported and deleted by the next start.
 *   - `swap.log`: what the app, the helper and (on Windows) the launcher did,
 *     one line each. It is the file a user sends with a problem report.
 */

import path from 'node:path'
import { appendFileSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'

/** The helper's outcome. */
export interface SwapResult {
  outcome: 'ok' | 'rolledBack' | 'failed' | 'aborted'
  from: string
  to: string
  detail: string
}

/** The fixed file names in `workDir`. */
export function handoffPaths(workDir: string) {
  return {
    pending: path.join(workDir, 'pending.json'),
    marker: path.join(workDir, 'launch-ok'),
    result: path.join(workDir, 'result.json'),
    log: path.join(workDir, 'swap.log'),
  }
}

/** Record that the app is handing over from `from` to `to`. */
export function writePending(workDir: string, from: string, to: string): void {
  writeFileSync(handoffPaths(workDir).pending, JSON.stringify({ from, to }))
}

/**
 * Whether a helper may still be at work: a handover was written less than
 * `maxAgeMs` ago and no outcome has cleared it. The app the helper launched
 * starts while the helper still needs the backup (and, on Windows, its
 * signal files), so the start-up cleanup must wait. An old pending file is
 * from a helper that died, and no longer holds anything back.
 */
export function handoverInProgress(workDir: string, maxAgeMs: number, now = Date.now()): boolean {
  try {
    return now - statSync(handoffPaths(workDir).pending).mtimeMs < maxAgeMs
  } catch {
    return false
  }
}

/**
 * Tell a waiting helper that this app started. Does nothing unless a
 * handover to exactly `current` is pending, so an ordinary launch (or the
 * old app relaunched after a rollback) never writes a marker.
 *
 * @returns whether the marker was written
 */
export function markLaunched(workDir: string, current: string): boolean {
  const p = handoffPaths(workDir)
  try {
    const pending = JSON.parse(readFileSync(p.pending, 'utf8')) as { to?: string }
    if (pending.to !== current) return false
    writeFileSync(p.marker, current)
    return true
  } catch {
    return false
  }
}

/** Read and delete the helper's outcome, or null when there is none. */
export function takeSwapResult(workDir: string): SwapResult | null {
  const file = handoffPaths(workDir).result
  try {
    const r = JSON.parse(readFileSync(file, 'utf8')) as SwapResult
    return r
  } catch {
    return null
  } finally {
    rmSync(file, { force: true })
  }
}

/**
 * A handover no helper finished: `pending.json` is older than `maxAgeMs` and
 * no outcome cleared it, so the helper (or the installer it ran) was stopped
 * part-way. Returns the two versions and deletes the file, so it is reported
 * once; null when there is none, or the helper may still be at work.
 */
export function takeInterrupted(workDir: string, maxAgeMs: number, now = Date.now()): { from: string; to: string } | null {
  const file = handoffPaths(workDir).pending
  try {
    if (now - statSync(file).mtimeMs < maxAgeMs) return null
  } catch {
    return null
  }
  let found = { from: '', to: '' }
  try {
    const p = JSON.parse(readFileSync(file, 'utf8')) as { from?: string; to?: string }
    found = { from: String(p.from ?? ''), to: String(p.to ?? '') }
  } catch {
    /* unreadable: still an interrupted handover */
  }
  rmSync(file, { force: true })
  return found
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * Append a line to `swap.log`, in the helpers' format with an `[app]` tag.
 * Never throws: the log must not be what breaks an update.
 */
export function appendLog(workDir: string, message: string, now = new Date()): void {
  const stamp =
    `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ` +
    `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`
  try {
    appendFileSync(handoffPaths(workDir).log, `[${stamp}] [app] ${message.replace(/\s*[\r\n]+\s*/g, ' | ')}\n`)
  } catch {
    /* see above */
  }
}

/** Keep `swap.log` from growing without bound: past `maxBytes`, only its last half stays. */
export function trimLog(workDir: string, maxBytes: number): void {
  const file = handoffPaths(workDir).log
  try {
    if (statSync(file).size <= maxBytes) return
    const buf = readFileSync(file)
    const tail = buf.subarray(buf.length - Math.floor(maxBytes / 2))
    // Start at a line boundary.
    writeFileSync(file, tail.subarray(tail.indexOf(0x0a) + 1))
  } catch {
    /* no log yet */
  }
}
