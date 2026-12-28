/**
 * Degrade-detection test for the top Toolbar.
 *
 * Pins the observable contract after the UXP-ribbon port:
 *   - real-wired buttons dispatch their CmdId through the command bus
 *   - Undo / Redo body buttons dispatch CmdId.Undo / CmdId.Redo
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { act } from 'react'
import { CmdId } from '@renderer/commands/ids'
import { mountTree } from '@renderer/__test__/helpers/testHarness'

// Mock the command registry so dispatch calls can be asserted directly.
// Both Toolbar and UndoRedoSplitButton import this same module.
const dispatch = vi.fn(() => Promise.resolve())
vi.mock('@renderer/commands/CommandRegistry', () => ({
  // Toolbar dispatches by string id (a button may name a plugin command), so
  // dispatchAny is the one it calls; UndoRedoSplitButton still uses dispatch.
  useCommands: () => ({ dispatch, dispatchAny: dispatch, register: vi.fn(), has: vi.fn() }),
}))

// Toolbar reads undo/redo state and the active scene from their providers.
const toolbarState = vi.hoisted(() => ({
  undoRedo: null as unknown,
  hasScene: true,
}))
vi.mock('@renderer/state/undoRedo', () => ({ useUndoRedo: () => toolbarState.undoRedo }))
vi.mock('@renderer/state/workspace', () => ({
  useActiveScene: () => ({ activeSceneId: undefined, activeMolViewId: undefined, hasScene: toolbarState.hasScene }),
  useGuiGate: () => ({ tab: toolbarState.hasScene ? 'molview' : 'none' }),
}))

// The plugin registry: empty unless a test contributes a button.
const pluginState = vi.hoisted(() => ({ toolbar: [] as unknown[] }))
vi.mock('@renderer/plugin-host', () => ({
  usePluginContributions: () => ({
    menus: [], toolbar: pluginState.toolbar, views: [], bottomTabs: [], statusBar: [],
  }),
}))

import { Toolbar } from '@renderer/shell/Toolbar'
import type { UndoRedoState } from '@renderer/state/undoRedo/useUndoRedoState'

/** Mount the toolbar over the given provider state. */
function mountToolbar(undoRedo: UndoRedoState, hasScene = true) {
  toolbarState.undoRedo = undoRedo
  toolbarState.hasScene = hasScene
  return mountTree(<Toolbar />)
}

void React

/** A ready-to-undo/redo state stub so the body buttons are enabled. */
function makeUndoRedo(over: Partial<UndoRedoState> = {}): UndoRedoState {
  return {
    canUndo: true,
    canRedo: true,
    undoDescs: ['e1'],
    redoDescs: ['e2'],
    undoTexts: ['e1'],
    redoTexts: ['e2'],
    pickUndo: vi.fn(),
    pickRedo: vi.fn(),
    ...over,
  }
}

/** Click a Blueprint button by its visible text. */
function clickButton(container: HTMLElement, text: string): void {
  const btn = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  )
  if (!btn) throw new Error(`button "${text}" not found`)
  act(() => {
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

describe('Toolbar', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    dispatch.mockClear()
    pluginState.toolbar = []
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => {
    warnSpy.mockRestore()
  })

  it('real buttons dispatch their CmdId', () => {
    const t = mountToolbar(makeUndoRedo(), true)
    const cases: [string, CmdId][] = [
      ['New Tab', CmdId.TabNew],
      ['Open File', CmdId.UiOpenObjDialog],
      ['Save File As', CmdId.ObjectSaveAs],
      ['Open Scene', CmdId.UiOpenSceneDialog],
      ['Reload Scene', CmdId.SceneReload],
      ['Save Scene', CmdId.FileSave],
      ['Undo', CmdId.Undo],
      ['Redo', CmdId.Redo],
    ]
    for (const [text, cmd] of cases) {
      dispatch.mockClear()
      clickButton(t.container, text)
      expect(dispatch).toHaveBeenCalledWith(cmd)
    }
    t.unmount()
  })

  it('draws a contributed button after its anchor and dispatches its plugin command', () => {
    // Get PDB is a plugin button now; this pins the lane it arrives through.
    pluginState.toolbar = [
      {
        after: 'save-scene',
        items: [
          { id: 'demo', icon: 'toolbar.getPdb', text: 'Demo', command: 'plugin.demo.run' },
        ],
      },
    ]
    const t = mountToolbar(makeUndoRedo(), true)

    const labels = Array.from(t.container.querySelectorAll('button')).map((b) =>
      b.textContent?.trim(),
    )
    expect(labels.indexOf('Demo')).toBe(labels.indexOf('Save Scene') + 1)

    clickButton(t.container, 'Demo')
    expect(dispatch).toHaveBeenCalledWith('plugin.demo.run')
    t.unmount()
  })

  // --- Scene-operation gating (no active molview tab) ---

  const findButton = (container: HTMLElement, text: string): HTMLButtonElement | undefined =>
    Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === text,
    )

  it('disables scene-only buttons when no molview tab is active', () => {
    const t = mountToolbar(makeUndoRedo(), false)
    for (const text of ['Save File As', 'Reload Scene', 'Save Scene', 'Render']) {
      expect(findButton(t.container, text)?.disabled).toBe(true)
    }
    // Scene-independent buttons stay enabled.
    for (const text of ['New Tab', 'Open File', 'Open Scene']) {
      expect(findButton(t.container, text)?.disabled).toBe(false)
    }
    t.unmount()
  })
})
