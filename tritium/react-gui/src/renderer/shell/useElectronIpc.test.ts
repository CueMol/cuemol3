/**
 * @file shell/useElectronIpc.test.ts
 * @description Pins the push channels the renderer listens on and how an
 * opened file becomes the arguments of its open command.
 */

import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { CommandProvider, useCommands } from '@renderer/commands/CommandRegistry'
import { CmdId } from '@renderer/commands/ids'
import { IPC } from '@shared/ipcChannels'
import { MENU_PASS_THROUGH_CHANNELS } from '@shared/menuActionMap'
import { makeRenderHook, setupElectronAPI, teardownElectronAPI } from '@renderer/__test__/helpers/testHarness'
import { useElectronIpc } from './useElectronIpc'

vi.mock('@renderer/dialogs/ErrorAlertDialogProvider', () => {
  const show = () => Promise.resolve()
  return { useShowErrorAlert: () => show }
})

afterEach(() => { teardownElectronAPI() })

describe('useElectronIpc', () => {
  it('listens on every push channel it owns and opens the pushed files', () => {
    const push = new Map<string, (payload: unknown) => void>()
    setupElectronAPI({
      onPush: (channel: string, cb: (payload: unknown) => void) => {
        push.set(channel, cb)
        return () => undefined
      },
    })
    const h = makeRenderHook(
      () => { useElectronIpc(); return useCommands() },
      ({ children }) => React.createElement(CommandProvider, null, children),
    )
    expect([...push.keys()].sort()).toEqual([
      'file:obj-opened', 'file:scene-opened', 'file:error',
      IPC.MENU_OPEN_RECENT, IPC.MENU_GENERIC, ...MENU_PASS_THROUGH_CHANNELS,
    ].sort())

    const openObj = vi.fn()
    const openScene = vi.fn()
    h.result.register(CmdId.OpenObjByPath, openObj)
    h.result.register(CmdId.OpenSceneByPath, openScene)
    const obj = { name: '1crn.pdb', path: '/d/1crn.pdb', contentFirst: true }
    push.get('file:obj-opened')!(obj)
    push.get('file:scene-opened')!({ name: 's.qsc', path: '/d/s.qsc', contentFirst: false })
    // The object reader needs contentFirst; the scene command takes the path.
    expect(openObj.mock.calls[0][0]).toEqual(obj)
    expect(openScene.mock.calls[0][0]).toBe('/d/s.qsc')
    h.unmount()
  })
})
