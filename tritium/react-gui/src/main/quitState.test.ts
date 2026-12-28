/**
 * Degrade-detection test for main/quitState.ts.
 *
 * Pins that the per-window `confirmed` / `inFlight` flags are isolated per
 * window (a WeakMap keyed by BrowserWindow). Their defaults and the app-level
 * `appQuitting` flag are exercised on the real module by quitFunnel.test.ts.
 *
 * If per-window state ever leaked across windows, closing one window would
 * wrongly let another close without its own confirm walk.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

// quitState lives in src/main (tsconfig.node project). A string-variable
// dynamic import keeps tsc's cross-project check (TS6307) off this file
// while Vitest still resolves it at runtime -- same trick as
// preloadElectronApi.test.ts.
const quitStateEntry = './quitState'

interface QuitStateModule {
  isCloseConfirmed(win: object): boolean
  setCloseConfirmed(win: object, value: boolean): void
  isCloseInFlight(win: object): boolean
  setCloseInFlight(win: object, value: boolean): void
}

let mod: QuitStateModule

beforeEach(async () => {
  // Fresh module instance per test: resets the WeakMap and appQuitting.
  vi.resetModules()
  mod = (await import(quitStateEntry)) as unknown as QuitStateModule
})

describe('quitState -- per-window close state', () => {
  it('keeps `confirmed` and `inFlight` isolated per window', () => {
    const winA = {}
    const winB = {}
    mod.setCloseConfirmed(winA, true)
    expect(mod.isCloseConfirmed(winA)).toBe(true)
    expect(mod.isCloseConfirmed(winB)).toBe(false)

    mod.setCloseInFlight(winA, true)
    expect(mod.isCloseInFlight(winA)).toBe(true)
    expect(mod.isCloseInFlight(winB)).toBe(false)
  })
})
