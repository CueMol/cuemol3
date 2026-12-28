/**
 * @file commands/windowMenu.test.tsx
 * @description Degrade-detection test for the menu entries that raise or open
 * a window: the Window menu (main <-> Rendering window switching) and the
 * Rendering menu's two mode entries (Image rendering / Movie rendering).
 *
 * Pins the chain as a wire contract rather than an implementation:
 *   menu ipcChannel -> useMenuDispatch -> command -> electronAPI
 *   .invoke(<main-process channel>, payload)
 * so the action-map row, the command id, the IPC channel and the mode carried
 * to the main process all have to stay in agreement. "Rendering Window" opens
 * the window when it is not up yet, without touching its output mode (that is
 * what the Rendering menu's own two entries are for). The main-process relay
 * of the mode to the Rendering window, and the window's mirroring of it, are
 * pinned in useRenderWindowClient.test.ts.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { CommandProvider } from '@renderer/commands/CommandRegistry'
import { IPC } from '@shared/ipcChannels'
import { useMenuDispatch } from '@renderer/shell/useMenuDispatch'
import { useRenderCommands } from '@renderer/commands/useRenderCommands'
import { useWindowCommands } from '@renderer/commands/useWindowCommands'
import { makeRenderHook, setupElectronAPI, teardownElectronAPI } from '@renderer/__test__/helpers/testHarness'

const Wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) =>
  React.createElement(CommandProvider, null, children)

describe('Window / Rendering menu -- dispatch reaches the main process', () => {
  let api: Record<string, any>

  beforeEach(() => {
    api = setupElectronAPI()
  })

  afterEach(() => {
    teardownElectronAPI()
  })

  // Each row: [menu channel, the invoke() call it must end in].
  const cases: Array<[string, unknown[]]> = [
    [IPC.MENU_WINDOW_MAIN, [IPC.WINDOW_FOCUS_MAIN]],
    // Opens the window without pinning a mode.
    [IPC.MENU_WINDOW_RENDER, [IPC.RENDER_WINDOW_OPEN, {}]],
    [IPC.MENU_IMAGE_RENDER, [IPC.RENDER_WINDOW_OPEN, { mode: 'still' }]],
    [IPC.MENU_MOVIE_RENDER, [IPC.RENDER_WINDOW_OPEN, { mode: 'movie' }]],
  ]

  for (const [channel, call] of cases) {
    it(`${channel} invokes ${String(call[0])}`, async () => {
      // The two command registrations plus the menu dispatcher.
      const h = makeRenderHook(() => {
        useRenderCommands()
        useWindowCommands()
        return useMenuDispatch()
      }, Wrapper)

      h.result.dispatchMenuChannel(channel)
      await Promise.resolve()
      expect(api.invoke).toHaveBeenCalledWith(...call)
      h.unmount()
    })
  }
})
