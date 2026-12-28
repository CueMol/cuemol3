/**
 * @file shell/menu/useMenuBarState.ts
 * @description The live state the shared `APP_MENU` template is resolved
 * against: the `MenuState` the native menu is given, slice for slice, and the
 * recent-files list.
 *
 * Two consumers resolve the template on Windows / Linux and must agree on
 * which items are enabled: the React menu bar (what the user sees) and the
 * keybinding dispatcher (what a shortcut does). Reading the providers here,
 * once, keeps them from drifting.
 */
import { useMemo } from 'react'
import { useRecentFiles } from '@renderer/features/file-io/useRecentFiles'
import { useActiveViewValues } from '@renderer/state/activeView'
import { useGuiGate } from '@renderer/state/workspace'
import { useUndoRedo } from '@renderer/state/undoRedo'
import { useLayout } from '@renderer/state/layout'
import type { MenuState } from '@shared/types/menuState'
import type { MenuBarStateContext } from './resolveAppMenu'

/**
 * Subscribe to the provider slices the menu template depends on.
 *
 * @returns a memoized context for `resolveAppMenuNodes`; its identity changes
 *   only when one of the underlying values does, so callers can memoize on it.
 */
export function useMenuBarState(): MenuBarStateContext {
  const {
    viewProjection, viewCenterMark, sceneBgColor, sceneColorProof, exportAvailable,
  } = useActiveViewValues()
  const { canUndo, canRedo } = useUndoRedo()
  const guiGate = useGuiGate()
  const { toolPaletteCollapsed } = useLayout()
  const recentFiles = useRecentFiles()
  const state = useMemo<MenuState>(
    () => ({
      viewProjection: { enabled: viewProjection !== null, perspective: viewProjection },
      viewCenterMark: { enabled: viewCenterMark !== null, centerMark: viewCenterMark },
      sceneBgColor: { enabled: sceneBgColor !== null, bgColor: sceneBgColor },
      sceneColorProof: { enabled: sceneColorProof !== null, checked: sceneColorProof === true },
      toolPalette: { visible: !toolPaletteCollapsed },
      undo: { enabled: canUndo },
      redo: { enabled: canRedo },
      guiGate,
      exportCaps: { available: exportAvailable ?? [] },
    }),
    [
      viewProjection, viewCenterMark, sceneBgColor, sceneColorProof, toolPaletteCollapsed,
      canUndo, canRedo, guiGate, exportAvailable,
    ],
  )
  return useMemo(() => ({ state, recentFiles }), [state, recentFiles])
}
