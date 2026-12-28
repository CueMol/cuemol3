/**
 * @file plugins/console/worker/runtime/qaxLog.test.ts
 * @description What ends up in the console's log files, over the real action
 * log: a file that misses or repeats an action does not run back to the same
 * scene. The log of typed lines (`commandLog.ts`) shares the rule for a write
 * that fails.
 */

import { afterEach, beforeEach, describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import type { Scene } from '@cuemol/core/src/wrappers/Scene'
import { fakeScene, makeWorkerCtx } from '@renderer/worker/testing'
import { noteEntry, resetActionLog, syncActionRows } from '@renderer/worker/server/actions/actionLog'
import { parseQax } from '@renderer/worker/server/plugin-api/actions'
import { runInTxn } from '@renderer/worker/server/plugin-api/catalog'
import { NATIVE_META } from '../../shared/dialectMeta'
import { closeLog, currentLog, openLog, writeLog } from './commandLog'
import { closeQaxLog, currentQaxLog, openQaxLog } from './qaxLog'

let dir = ''
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qaxlog-')) })
afterEach(() => {
  closeQaxLog()
  closeLog()
  resetActionLog()
  fs.rmSync(dir, { recursive: true, force: true })
})

function setup() {
  let undone = 0
  const scene = fakeScene({
    uid: 1,
    extra: {
      getUndoSize: () => scene.undo.committed.length - undone,
      getUndoDesc: (i: number) => scene.undo.committed[scene.undo.committed.length - undone - 1 - i],
      getRedoSize: () => undone,
      getRedoDesc: (i: number) => scene.undo.committed[scene.undo.committed.length - undone + i],
    },
  })
  const { ctx } = makeWorkerCtx({ scenes: [scene] })
  const native = scene as unknown as Scene
  return {
    ctx,
    /** One console submission running one op, which changed the scene or only read it. */
    submit: (label: string, changed = true) =>
      runInTxn(native, label, () => changed, async () => {
        noteEntry(1, { kind: 'op', op: 'clear_paint', args: {}, refs: {} })
      }, NATIVE_META.actionSource),
    /** Move `n` steps to the redo side, as an undo or a redo does. */
    setUndone: (n: number) => {
      undone = n
      syncActionRows(native, 1)
    },
  }
}

/** The labels of the actions in a log file. */
function loggedLabels(file: string): (string | undefined)[] {
  const doc = parseQax(fs.readFileSync(file, 'utf8'))
  if ('error' in doc) throw new Error(doc.error)
  return doc.actions.map((a) => a.label)
}

describe('console log files', () => {
  it('logs a submission that changed the scene once: not one that only read, nor again on undo and redo', async () => {
    const { ctx, submit, setUndone } = setup()
    const file = path.join(dir, 'a.qax')
    expect(openQaxLog(ctx, file, 'w')).toBeNull()

    await submit('edit 1')
    await submit('read', false)
    setUndone(1)
    setUndone(0)
    await submit('edit 2')
    expect(loggedLabels(file)).toEqual(['edit 1', 'edit 2'])
  })

  it('append keeps the actions already in the file', async () => {
    const { ctx, submit } = setup()
    const file = path.join(dir, 'a.qax')
    openQaxLog(ctx, file, 'w')
    await submit('before')
    closeQaxLog()

    expect(openQaxLog(ctx, file, 'a')).toBeNull()
    await submit('after')
    expect(loggedLabels(file)).toEqual(['before', 'after'])
  })

  it('a write that fails closes the log and does not fail the command', async () => {
    const { ctx, submit } = setup()
    openQaxLog(ctx, path.join(dir, 'a.qax'), 'w')
    openLog(path.join(dir, 'a.pml'), 'w')
    fs.rmSync(dir, { recursive: true })

    await submit('edit')
    expect(currentQaxLog()).toBeNull()
    expect(writeLog('edit')).toBe(false)
    expect(currentLog()).toBeNull()
  })
})
