/**
 * Degrade-detection test for useMenuDispatch: a menu channel string reaches
 * the command the action map names for it (a few rows whose target matters),
 * a plugin channel carries its command id, an unknown channel only warns, and
 * an Open Recent entry is reshaped into the open command's arguments.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { CommandProvider, useCommands } from '@renderer/commands/CommandRegistry'
import { CmdId } from '@renderer/commands/ids'
import type { CommandKey } from '@renderer/commands/CommandMap'
import { IPC } from '@shared/ipcChannels'
import { useMenuDispatch } from '@renderer/shell/useMenuDispatch'
import { makeRenderHook } from '@renderer/__test__/helpers/testHarness'

const Wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) =>
  React.createElement(CommandProvider, null, children)

interface Captured { id: string; args: unknown }

function setupHarness() {
  const captured: Captured[] = []

  const h = makeRenderHook(() => {
    const cmds = useCommands()
    const { dispatchMenuChannel, dispatchOpenRecent } = useMenuDispatch()
    return { cmds, dispatchMenuChannel, dispatchOpenRecent }
  }, Wrapper)

  // Register a wildcard catcher for every CmdId in use.
  const allCmds = Object.values(CmdId) as CommandKey[]
  for (const id of allCmds) {
    h.result.cmds.register(id, ((args: unknown) => {
      captured.push({ id, args })
    }) as never)
  }

  return { h, captured }
}

describe('useMenuDispatch -- plugin channels', () => {
  it('decodes the command id out of a plugin channel and dispatches it', async () => {
    // Main cannot resolve a plugin command, so the id travels inside the
    // channel; this is the renderer half of that contract.
    const seen: unknown[] = []
    const h = makeRenderHook(() => {
      const cmds = useCommands()
      const dispatchMenuChannel = useMenuDispatch().dispatchMenuChannel
      return { cmds, dispatchMenuChannel }
    }, Wrapper)
    h.result.cmds.registerAny('plugin.demo.run', (args) => { seen.push(args ?? null) })

    h.result.dispatchMenuChannel('menu:plugin:plugin.demo.run')
    await Promise.resolve()
    expect(seen).toEqual([null])
    h.unmount()
  })
})

describe('useMenuDispatch -- channel to CmdId mapping', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>
  let errSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    warnSpy.mockRestore()
    errSpy.mockRestore()
  })

  // Each row: [channel string passed to dispatchMenuChannel, expected CmdId, args].
  // Only the rows whose target matters beyond "the map says so". Every row runs
  // the same MENU_ACTION_MAP lookup; that each template channel is handled is
  // pinned in shared/menuPipelineExhaustiveness.test.ts.
  const cases: Array<[string, string, unknown]> = [
    // Menu Undo / Redo go to the focus-routed commands, not the scene Undo / Redo.
    [IPC.MENU_UNDO,             CmdId.EditUndoFocused,    undefined],
    [IPC.MENU_REDO,             CmdId.EditRedoFocused,    undefined],
    [IPC.MENU_CLOSE_TAB,        CmdId.TabCloseActive,     undefined],
    // A channel given as its literal string, so that a rename of it is detected.
    ['menu:about',              CmdId.UiAboutDialog,       undefined],
    // macOS App > Preferences... and non-macOS Edit > Options share this channel.
    [IPC.MENU_OPTIONS,          CmdId.UiSettingsTab,       undefined],
  ]

  for (const [channel, expectedId, expectedArgs] of cases) {
    it(`dispatches ${channel} -> ${expectedId}`, async () => {
      const { h, captured } = setupHarness()
      h.result.dispatchMenuChannel(channel)
      await Promise.resolve()
      expect(captured.length).toBe(1)
      expect(captured[0].id).toBe(expectedId)
      expect(captured[0].args).toBe(expectedArgs)
      h.unmount()
    })
  }

  it('unknown channel logs warning and dispatches nothing', () => {
    const { h, captured } = setupHarness()
    h.result.dispatchMenuChannel('menu:never-existed')
    expect(captured.length).toBe(0)
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('not yet implemented'),
      'menu:never-existed',
    )
    h.unmount()
  })
})

describe('useMenuDispatch -- dispatchOpenRecent (MRU reader reuse)', () => {
  it('obj entry WITH readerName opens with that reader, contentFirst false', async () => {
    const { h, captured } = setupHarness()
    h.result.dispatchOpenRecent({ path: '/x/foo.pdb', ftype: 'obj', readerName: 'pdb' })
    await Promise.resolve()
    expect(captured.length).toBe(1)
    expect(captured[0].id).toBe(CmdId.OpenObjByPath)
    expect(captured[0].args).toEqual({
      name: '/x/foo.pdb', path: '/x/foo.pdb', contentFirst: false, readerName: 'pdb',
    })
    h.unmount()
  })

  it('legacy obj entry WITHOUT readerName falls back to contentFirst sniff', async () => {
    const { h, captured } = setupHarness()
    h.result.dispatchOpenRecent({ path: '/x/foo.pdb', ftype: 'obj' })
    await Promise.resolve()
    expect(captured.length).toBe(1)
    expect(captured[0].id).toBe(CmdId.OpenObjByPath)
    expect(captured[0].args).toEqual({
      name: '/x/foo.pdb', path: '/x/foo.pdb', contentFirst: true,
    })
    h.unmount()
  })

  it('scene entry routes to OpenSceneByPath', async () => {
    const { h, captured } = setupHarness()
    h.result.dispatchOpenRecent({ path: '/x/s.qsc', ftype: 'scene' })
    await Promise.resolve()
    expect(captured.length).toBe(1)
    expect(captured[0].id).toBe(CmdId.OpenSceneByPath)
    expect(captured[0].args).toBe('/x/s.qsc')
    h.unmount()
  })
})
