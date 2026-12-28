/**
 * @file crash/installGlobalCrashHandlers.test.ts
 * @description Pins the source each global handler reports under. The source
 * decides whether a failure is fatal (crashSeverity.test.ts), so a wrong one
 * turns a stray rejection into the crash overlay.
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { IPC } from '@shared/ipcChannels'
import { setupElectronAPI, teardownElectronAPI } from '@renderer/__test__/helpers/testHarness'
import { installGlobalCrashHandlers } from './installGlobalCrashHandlers'

afterEach(() => {
  vi.restoreAllMocks()
  teardownElectronAPI()
})

describe('installGlobalCrashHandlers', () => {
  it('reports an uncaught error and an unhandled rejection under their own source', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const api = setupElectronAPI()
    installGlobalCrashHandlers()

    window.dispatchEvent(new ErrorEvent('error', { message: 'thrown', error: new Error('thrown') }))
    // jsdom has no PromiseRejectionEvent.
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('rejected') }))

    expect(api.invoke.mock.calls).toEqual([
      [IPC.CRASH_REPORT, expect.objectContaining({ source: 'window-error', message: 'thrown' })],
      [IPC.CRASH_REPORT, expect.objectContaining({ source: 'window-unhandledrejection', message: 'rejected' })],
    ])
  })
})
