/**
 * Degrade-detection test for the preload electronAPI surface.
 *
 * After B, the surface is a typed pair of generics: `invoke(channel, payload)`
 * and `onPush(channel, callback)` driven by the InvokeChannels / PushChannels
 * maps in `shared/ipcContract.ts`. The wire calls into `ipcRenderer` MUST
 * stay byte-for-byte identical to the pre-B per-channel methods so the main
 * side keeps working.
 *
 * This test pins:
 *   - `invoke(IPC.X, payload)` -> `ipcRenderer.invoke(IPC.X, payload)`
 *   - `onPush(IPC.X, cb)` -> `ipcRenderer.on(IPC.X, handler)` and unsubscribe
 *     calls `ipcRenderer.removeListener(IPC.X, handler)`
 *   - Push handler strips the IpcRendererEvent and forwards only the payload.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Handler = (...args: unknown[]) => void
// Minimal stand-in for Electron's IpcRendererEvent (we never read its fields).
type IpcRendererEventLike = Record<string, unknown>

const ipcRenderer = {
  invoke: vi.fn().mockResolvedValue(undefined),
  on: vi.fn(),
  removeListener: vi.fn(),
  send: vi.fn(),
} as {
  invoke: ReturnType<typeof vi.fn>
  on: ReturnType<typeof vi.fn>
  removeListener: ReturnType<typeof vi.fn>
  send: ReturnType<typeof vi.fn>
}

const exposeInMainWorld = vi.fn()

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld },
  ipcRenderer,
}))

import { IPC } from '@shared/ipcChannels'
import type { ElectronAPI } from '@shared/ipcContract'

let api: ElectronAPI

beforeEach(async () => {
  vi.resetModules()
  exposeInMainWorld.mockReset()
  ipcRenderer.invoke.mockReset().mockResolvedValue(undefined)
  ipcRenderer.on.mockReset()
  ipcRenderer.removeListener.mockReset()

  // preload/index lives outside this tsconfig project (it belongs to
  // tsconfig.node.json). Vite/Vitest resolves it at runtime; a string
  // variable bypasses tsc's TS6307 cross-project check.
  const preloadEntry = './index'
  await import(preloadEntry)
  expect(exposeInMainWorld).toHaveBeenCalledWith('electronAPI', expect.any(Object))
  api = exposeInMainWorld.mock.calls[0][1] as ElectronAPI
})

afterEach(() => {
  vi.restoreAllMocks()
})

// The surface is one generic pass-through per direction, typed by the
// InvokeChannels / PushChannels maps: one case per path is enough, the
// channel list itself is the type map's job.

describe('preload electronAPI', () => {
  it('exposes platform from process.platform', () => {
    expect(api.platform).toBe(process.platform)
  })

  it('invoke forwards the channel and arguments to ipcRenderer.invoke and returns its result', async () => {
    ipcRenderer.invoke.mockResolvedValueOnce({ ok: true })
    const payload = { mainSizes: [100, 200] }
    const result = await (api.invoke as (...a: unknown[]) => Promise<unknown>)(IPC.LAYOUT_SAVE, payload)
    expect(ipcRenderer.invoke).toHaveBeenCalledWith(IPC.LAYOUT_SAVE, payload)
    expect(result).toEqual({ ok: true })
  })

  it('onPush subscribes on the channel, strips the event, and unsubscribes the same handler', () => {
    const cb = vi.fn()
    const unsubscribe = (api.onPush as (c: unknown, h: Handler) => () => void)(IPC.OBJ_FILE_OPENED, cb)

    expect(ipcRenderer.on).toHaveBeenCalledWith(IPC.OBJ_FILE_OPENED, expect.any(Function))
    const handler = ipcRenderer.on.mock.calls.at(-1)![1] as Handler
    const event: IpcRendererEventLike = {}
    const data = { name: 'foo', path: '/tmp/foo' }
    handler(event, data)
    expect(cb).toHaveBeenCalledWith(data)

    unsubscribe()
    expect(ipcRenderer.removeListener).toHaveBeenCalledWith(IPC.OBJ_FILE_OPENED, handler)
  })

  it('onPush forwards no argument for a channel without a payload', () => {
    const cb = vi.fn()
    ;(api.onPush as (c: unknown, h: Handler) => () => void)(IPC.MENU_NEW_TAB, cb)
    const handler = ipcRenderer.on.mock.calls.at(-1)![1] as Handler
    handler({} as IpcRendererEventLike)
    expect(cb).toHaveBeenCalledWith()
  })
})
