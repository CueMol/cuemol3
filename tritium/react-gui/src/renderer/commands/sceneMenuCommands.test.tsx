/**
 * @file commands/sceneMenuCommands.test.tsx
 * @description The Scene menu's color proofing command: the menu check
 * follows the state the worker reports, not the state that was asked for
 * (proofing stays off while no profile is configured).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { CommandProvider, useCommands } from '@renderer/commands/CommandRegistry'
import { CmdId } from '@renderer/commands/ids'
import type { AsyncCueMol } from '@renderer/worker/client/AsyncCueMol'
import { makeRenderHook, setupElectronAPI, teardownElectronAPI, flushPromises } from '@renderer/__test__/helpers/testHarness'

vi.mock('@renderer/dialogs/fopen-opt-dlgs/FileOpenOptionDialogProvider', () => ({
  useShowFileOpenOptionDialog: () => vi.fn(),
}))
vi.mock('@renderer/dialogs/GetPdbDialogProvider', () => ({
  useShowGetPdbDialog: () => vi.fn(),
}))
vi.mock('@renderer/dialogs/ErrorAlertDialogProvider', () => ({
  useShowErrorAlert: () => vi.fn(),
}))
vi.mock('@renderer/dialogs/StreamProgressDialogProvider', () => ({
  useStreamProgressDialog: () => ({ show: vi.fn(), hide: vi.fn(), update: vi.fn() }),
}))
vi.mock('@renderer/dialogs/pdbIdHistory', () => ({ pushHistory: vi.fn() }))
vi.mock('@renderer/commands/addRecent', () => ({ addRecent: vi.fn() }))
vi.mock('@renderer/shell/notifications', () => ({ useNotify: () => ({ notify: vi.fn() }) }))
vi.mock('@renderer/dialogs/NewRendererDialogProvider', () => ({
  useShowNewRendererDialog: () => vi.fn(),
}))

import { useSceneCommands } from '@renderer/commands/useSceneCommands'

const Wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) =>
  React.createElement(CommandProvider, null, children)

const NEW_SCENE = { scene_uid: 0, view_uid: 0, scene_name: '', view_name: '', tab_title: '' }

function mountWith(cm: { invokeService: ReturnType<typeof vi.fn> }, onColorProofingChanged: (on: boolean) => void) {
  return makeRenderHook(() => {
    useSceneCommands({
      cm: cm as unknown as AsyncCueMol,
      getActiveSceneInfo: () => ({ scene_uid: 7, view_id: 8 }),
      onColorProofingChanged,
      newScene: vi.fn(() => Promise.resolve(NEW_SCENE)) as never,
      openSceneFile: vi.fn(() => Promise.resolve({ ok: true, ...NEW_SCENE })) as never,
      resolveMolView: () => undefined,
      activateMolView: () => Promise.resolve(),
    })
    return useCommands()
  }, Wrapper)
}

describe('useSceneCommands - Scene menu commands', () => {
  beforeEach(() => setupElectronAPI())
  afterEach(() => teardownElectronAPI())

  it('SceneColorProof reports the state the worker ended in, and nothing when the toggle failed', async () => {
    const cm = { invokeService: vi.fn() }
    const onChanged = vi.fn()
    const h = mountWith(cm, onChanged)

    cm.invokeService.mockResolvedValueOnce({ ok: true, enabled: false })
    await h.result.dispatch(CmdId.SceneColorProof)
    await flushPromises()
    expect(onChanged).toHaveBeenLastCalledWith(false)

    cm.invokeService.mockResolvedValueOnce({ ok: false, error: 'scene not found' })
    await h.result.dispatch(CmdId.SceneColorProof)
    await flushPromises()
    expect(onChanged).toHaveBeenCalledTimes(1)
    h.unmount()
  })
})
