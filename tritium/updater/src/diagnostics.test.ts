/**
 * What a user sees and can report when an update cannot be offered or was
 * cut short: the reason names the actual cause, an interrupted handover is
 * reported once, and the app writes to the helpers' log in their format.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { appendLog, handoffPaths, takeInterrupted, writePending } from './handoff'
import { checkInstallRecord } from './win/installerWin'

const tmpDirs: string[] = []
function makeTmpDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'upd-diag-'))
  tmpDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const APP_DIR = 'C:\\Program Files\\CueMol3'
/** `reg query` output for the app key with the given InstallLocation. */
const regOut = (loc: string) =>
  `\r\nHKEY_LOCAL_MACHINE\\Software\\x\r\n    InstallLocation    REG_SZ    ${loc}\r\n    KeepShortcuts    REG_SZ    true\r\n\r\n`

describe('Windows install record check', () => {
  it('tells a missing record, a record of another directory and an unreadable registry apart', () => {
    expect(checkInstallRecord(APP_DIR, { status: 0, stdout: regOut('c:\\program files\\cuemol3\\') })).toEqual({ ok: true })

    // The key is gone (reg exits 1): the copy runs from the right place, so
    // the reason must not claim otherwise.
    const missing = checkInstallRecord(APP_DIR, { status: 1, stdout: '' })
    expect(missing).toMatchObject({ ok: false, reason: expect.stringContaining('no record of this installation') })
    expect(JSON.stringify(missing)).not.toContain(APP_DIR)

    const other = checkInstallRecord(APP_DIR, { status: 0, stdout: regOut('D:\\Apps\\CueMol3') })
    expect(other).toMatchObject({ ok: false, reason: expect.stringMatching(/D:\\Apps\\CueMol3.*C:\\Program Files\\CueMol3/) })

    const unreadable = checkInstallRecord(APP_DIR, { status: null, stdout: '', error: 'spawnSync reg.exe ENOENT' })
    expect(unreadable).toMatchObject({ ok: false, reason: expect.stringContaining('ENOENT') })
  })
})

describe('interrupted handover', () => {
  it('is reported once, and only when too old for a helper to be still at work', () => {
    const dir = makeTmpDir()
    writePending(dir, '3.0.1.555', '3.0.2.560')
    expect(takeInterrupted(dir, 60_000)).toBeNull()

    const old = new Date(Date.now() - 120_000)
    utimesSync(handoffPaths(dir).pending, old, old)
    expect(takeInterrupted(dir, 60_000)).toEqual({ from: '3.0.1.555', to: '3.0.2.560' })
    expect(takeInterrupted(dir, 60_000)).toBeNull()
  })
})

describe('app log', () => {
  it('appends one line per message to swap.log, in the helpers format', () => {
    const dir = makeTmpDir()
    appendLog(dir, 'first', new Date(2026, 11, 5, 9, 3, 7))
    appendLog(dir, 'two\r\nlines')
    const lines = readFileSync(handoffPaths(dir).log, 'utf8').split('\n')
    expect(lines[0]).toBe('[2026-12-05 09:03:07] [app] first')
    expect(lines[1]).toMatch(/\[app\] two \| lines$/)
    expect(lines).toHaveLength(3)
  })
})
