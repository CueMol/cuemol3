/**
 * @file shared/menuItemState.ts
 * @description The one rule for what a menu item looks like under a
 * `MenuState`: enabled, checked, visible.
 *
 * The native menu (`menuStateApply.ts`) and the Windows / Linux React menu
 * (`renderer/shell/menu/resolveAppMenu.ts`) only draw the answer, so an item
 * added here behaves the same on both.
 */

import type { MenuState } from './types/menuState'
import { SCENE_EXPORT_MENU_EXPORTERS } from './menuTemplate'
import { isAvailable } from './guiGate'
import type { Availability } from './guiGate'

/**
 * A menu item the GUI gate applies to: what it declares, and the enabled flag
 * it has when its own state says nothing (the template's `enabled`, else true).
 */
export interface GatedMenuItem {
  availability?: Availability
  enabled: boolean
}

/** What a state decides about an item; an absent field is left as it is. */
export interface MenuItemState {
  enabled?: boolean
  checked?: boolean
  visible?: boolean
}

type ItemRule = (state: MenuState) => MenuItemState | undefined

/** Rule of a radio / check item: checked only while its slice is enabled. */
function checkRule<S extends { enabled: boolean }>(
  slice: (state: MenuState) => S | undefined,
  isChecked: (s: S) => boolean,
): ItemRule {
  return (state) => {
    const s = slice(state)
    return s && { enabled: s.enabled, checked: s.enabled && isChecked(s) }
  }
}

/** The items with a state of their own, by template id. */
const ITEM_RULES: Readonly<Record<string, ItemRule>> = {
  'view-perspective': checkRule((s) => s.viewProjection, (p) => p.perspective === true),
  'view-orthographic': checkRule((s) => s.viewProjection, (p) => p.perspective === false),
  'center-mark-none': checkRule((s) => s.viewCenterMark, (m) => m.centerMark === 'none'),
  'center-mark-cross': checkRule((s) => s.viewCenterMark, (m) => m.centerMark === 'crosshair'),
  'center-mark-axis': checkRule((s) => s.viewCenterMark, (m) => m.centerMark === 'axis'),
  'bg-white': checkRule((s) => s.sceneBgColor, (b) => b.bgColor === 'white'),
  'bg-black': checkRule((s) => s.sceneBgColor, (b) => b.bgColor === 'black'),
  'color-proof': checkRule((s) => s.sceneColorProof, (c) => c.checked),
  'view-tool-palette': (s) => s.toolPalette && { checked: s.toolPalette.visible },
  undo: (s) => s.undo && { enabled: s.undo.enabled },
  redo: (s) => s.redo && { enabled: s.redo.enabled },
}

/** Ids of every item `menuItemState` can decide without a gate. */
export const STATEFUL_MENU_ITEM_IDS: readonly string[] = [
  ...Object.keys(ITEM_RULES),
  ...Object.keys(SCENE_EXPORT_MENU_EXPORTERS),
]

/**
 * Decide how one item looks.
 *
 * `enabled` is the item's own state (its slice, else `gated.enabled`) AND the
 * GUI gate. Until a gate is reported nothing is gated: the native menu built at
 * window creation predates the renderer.
 *
 * @param id - template id; undefined for an item without one
 * @param gated - the item's declaration when the GUI gate applies to it
 */
export function menuItemState(
  id: string | undefined,
  state: MenuState,
  gated?: GatedMenuItem,
): MenuItemState {
  const res: MenuItemState = { ...(id !== undefined ? ITEM_RULES[id]?.(state) : undefined) }
  if (gated) {
    const own = res.enabled ?? gated.enabled
    res.enabled = own && (!state.guiGate || isAvailable(gated.availability, state.guiGate))
  }
  // An exporter this libcuemol2 build lacks (e.g. Umbreon without
  // HAVE_UMBREON) hides its item. An empty set means the probe has not
  // answered or failed, and hides nothing.
  const exporter = id !== undefined ? SCENE_EXPORT_MENU_EXPORTERS[id] : undefined
  const available = state.exportCaps?.available
  if (exporter && available && available.length > 0) res.visible = available.includes(exporter)
  return res
}
