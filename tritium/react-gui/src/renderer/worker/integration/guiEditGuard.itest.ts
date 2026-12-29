/**
 * @file worker/integration/guiEditGuard.itest.ts
 * @description An edit made in the GUI while a console command, an MCP call
 * or an agent turn has its undo transaction open on the same scene.
 *
 * It must not land in that transaction: the action's rollback would take the
 * user's edit back, and its undo step would carry it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createReadStream } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { runInTxn } from '@renderer/worker/server/catalog'
import { undoTxnResult } from '@renderer/worker/server/services/withUndoTxn'
import { ok } from '@renderer/worker/shared/result'
import { startEngine, TEST_DATA, type Engine, type TestScene } from './startEngine'
import { okOf } from '@renderer/worker/testing'

let e: Engine
let server: Server
beforeAll(async () => {
  e = startEngine()
  server = createServer((_req, res) => { createReadStream(join(TEST_DATA, '1CRN.pdb')).pipe(res) })
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done) })
})
afterAll(() => {
  server.close()
  e.dispose()
})

/** Hold an action's transaction open on a scene, as a command waiting for a download does. */
function holdAction(s: TestScene): { finish: () => Promise<unknown> } {
  let release = (): void => undefined
  const waiting = new Promise<void>((done) => { release = done })
  const run = e.inWorker((ctx) => {
    const scene = ctx.sceMgr.getScene(s.sceneId)
    return runInTxn(scene, 'held', () => false, async () => {
      // What an op does inside its caller's transaction is not a GUI edit.
      const first = undoTxnResult(scene, 'inner', () => ok())
      await waiting
      return first.ok && undoTxnResult(scene, 'inner', () => ok()).ok
    })
  })
  return { finish: () => { release(); return run } }
}

const bgColor = async (s: TestScene) => okOf(await e.call('getSceneBgColor', { sceneId: s.sceneId })).bgColor

describe('a GUI edit during an action', () => {
  it('is refused on the scene the action has open, and goes through elsewhere and afterwards', async () => {
    const s = await e.newScene()
    const other = await e.newScene()
    const before = await bgColor(s)
    const action = holdAction(s)

    const during = await e.call('setSceneBgColor', { sceneId: s.sceneId, colorName: 'white' })
    const elsewhere = await e.call('setSceneBgColor', { sceneId: other.sceneId, colorName: 'white' })
    const shown = await bgColor(s)
    expect(await action.finish()).toBe(true)

    expect({ during: during.ok, elsewhere: elsewhere.ok, unchanged: shown === before }).toEqual({
      during: false, elsewhere: true, unchanged: true,
    })
    expect((await e.call('setSceneBgColor', { sceneId: s.sceneId, colorName: 'white' })).ok).toBe(true)
  })

  it('that finishes a download waits for the action and is its own undo step', async () => {
    const s = await e.newScene()
    const action = holdAction(s)
    let settled = false
    const load = e.call('streamLoadFromUrl', {
      reqId: 'guard', url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/1crn.pdb`,
      readerName: 'pdb', objectName: 'crn', sceneId: s.sceneId,
      options: {
        format: { kind: 'unknown', options: {} },
        renderer: {
          objectName: 'crn', rendererType: 'simple', rendererName: 'simple1',
          selectionEnabled: false, selection: '', centerView: false, mapCenterPolicy: 'auto',
        },
      },
    }).then((r) => { settled = true; return r })
    await new Promise((done) => { setTimeout(done, 500) })
    expect(settled).toBe(false)

    await action.finish()
    expect((await load).ok).toBe(true)
    expect((await e.call('getUndoState', { sceneId: s.sceneId })).undoDescs).toEqual(['Get PDB'])
  })
})
