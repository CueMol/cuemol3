import { describe, expect, it } from 'vitest'
import { menuItemState, STATEFUL_MENU_ITEM_IDS } from './menuItemState'
import { findMenuItemById } from './menuTemplate'
import type { MenuState } from './types/menuState'

describe('menuItemState', () => {
  it('checks only the item matching a slice, and unchecks a disabled group', () => {
    const on: MenuState = {
      viewProjection: { enabled: true, perspective: true },
      viewCenterMark: { enabled: true, centerMark: 'axis' },
      sceneBgColor: { enabled: true, bgColor: 'other' },
      sceneColorProof: { enabled: true, checked: true },
      toolPalette: { visible: true },
      undo: { enabled: true },
      redo: { enabled: false },
    }
    expect(menuItemState('view-perspective', on)).toEqual({ enabled: true, checked: true })
    expect(menuItemState('view-orthographic', on)).toEqual({ enabled: true, checked: false })
    expect(menuItemState('center-mark-axis', on)).toEqual({ enabled: true, checked: true })
    expect(menuItemState('center-mark-cross', on)).toEqual({ enabled: true, checked: false })
    expect(menuItemState('bg-white', on)).toEqual({ enabled: true, checked: false })
    expect(menuItemState('color-proof', on)).toEqual({ enabled: true, checked: true })
    expect(menuItemState('view-tool-palette', on)).toEqual({ checked: true })
    expect(menuItemState('undo', on)).toEqual({ enabled: true })
    expect(menuItemState('redo', on)).toEqual({ enabled: false })

    const off: MenuState = { sceneColorProof: { enabled: false, checked: true } }
    expect(menuItemState('color-proof', off)).toEqual({ enabled: false, checked: false })
  })

  it('hides an export item only when a successful probe lacks its exporter', () => {
    const caps = (available: string[]): MenuState => ({ exportCaps: { available } })
    expect(menuItemState('export-umbreon', caps(['png', 'pov'])).visible).toBe(false)
    expect(menuItemState('export-png', caps(['png', 'pov'])).visible).toBe(true)
    expect(menuItemState('export-umbreon', caps([])).visible).toBeUndefined()
  })

  it('names only ids the template has', () => {
    expect(STATEFUL_MENU_ITEM_IDS.filter((id) => !findMenuItemById(id))).toEqual([])
  })
})
