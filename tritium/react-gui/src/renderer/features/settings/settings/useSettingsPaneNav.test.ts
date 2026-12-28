/**
 * Pins that SettingsPane navigation state (selected category / filter / expanded
 * groups) survives the pane's unmount+remount within a session -- the fix for
 * "the settings pane resets which item is selected when you switch tabs and
 * come back". A fresh hook instance (== a remount) must read back the value the
 * previous instance left.
 */

import { describe, it, expect } from 'vitest'
import { act } from 'react'
import { makeRenderHook } from '@renderer/__test__/helpers/testHarness'
import { useSettingsPaneNav } from '@renderer/features/settings/settings/useSettingsPaneNav'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

describe('useSettingsPaneNav (in-session persistence across remount)', () => {
  it('restores the selected category, the search filter and the expanded groups', () => {
    const h1 = makeRenderHook(() => useSettingsPaneNav())
    act(() => h1.result.setSelectedCategory('input.mouse'))
    expect(h1.result.selectedCategory).toBe('input.mouse')
    act(() => h1.result.setFilter('font'))
    const before = h1.result.expandedIds.has('display')
    act(() => h1.result.toggleExpand('display'))
    expect(h1.result.expandedIds.has('display')).toBe(!before)
    h1.unmount()

    const h2 = makeRenderHook(() => useSettingsPaneNav())
    expect(h2.result.selectedCategory).toBe('input.mouse')
    expect(h2.result.filter).toBe('font')
    expect(h2.result.expandedIds.has('display')).toBe(!before)
    h2.unmount()
  })
})
