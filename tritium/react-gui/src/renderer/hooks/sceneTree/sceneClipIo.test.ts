/**
 * @file hooks/sceneTree/sceneClipIo.test.ts
 * @description Pins what a copied scene node looks like on its way to the
 * main process, and that a copy which did not reach the OS clipboard is
 * reported as failed.
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { IPC } from '@shared/ipcChannels'
import { setupElectronAPI, teardownElectronAPI } from '@renderer/__test__/helpers/testHarness'
import { writeSceneClip } from './sceneClipIo'

afterEach(() => {
  vi.restoreAllMocks()
  teardownElectronAPI()
})

describe('writeSceneClip', () => {
  it('sends the payload to main and succeeds only when main wrote it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const invoke = vi.fn()
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false })
      .mockRejectedValueOnce(new Error('no clipboard'))
    setupElectronAPI({ invoke })
    const payload = { kind: 'renderer', form: 'rendArray', bytes: new Uint8Array([1, 2]) } as const

    expect(await writeSceneClip({ ok: true, ...payload })).toBe(true)
    expect(invoke).toHaveBeenCalledWith(IPC.CLIPBOARD_CUEMOL_WRITE, payload)
    expect(await writeSceneClip({ ok: true, ...payload })).toBe(false)
    expect(await writeSceneClip({ ok: true, ...payload })).toBe(false)
  })
})
