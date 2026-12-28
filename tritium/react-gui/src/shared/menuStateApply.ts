/**
 * Pure menu-state helpers shared between main and renderer tests.
 *
 * main/menu.ts holds a `lastMenuState` cache because the native menu
 * is rebuilt after every MRU change (RECENT_ADD / RECENT_CLEAR), which
 * replaces every MenuItem instance -- the `enabled` / `checked` flags
 * that `updateMenuState()` wrote to the previous MenuItems are
 * therefore lost unless we reapply them to the new ones.
 *
 * `mergeMenuState` keeps the cache up-to-date when partial updates
 * arrive (the renderer sends only the slices that changed, e.g.
 * `viewProjection` alone after a UI toggle). `applyMenuStateTo` then
 * writes the merged cache onto whichever menu we have at hand -- old
 * one in the steady-state path, freshly built one in the post-rebuild
 * path.
 */

import type { MenuState } from './types/menuState'
import { menuItemState, STATEFUL_MENU_ITEM_IDS } from './menuItemState'
import type { GatedMenuItem } from './menuItemState'

/** Minimal MenuItem surface that the apply helper mutates. */
export interface MenuItemLike {
    enabled: boolean
    checked: boolean
    /** Electron MenuItem visibility; toggled for capability-gated export items. */
    visible?: boolean
}

/** Minimal Menu surface used by the apply helper. */
export interface MenuLike {
    getMenuItemById(id: string): MenuItemLike | null
}

/**
 * Merge a new partial state into an existing cache. Each top-level
 * slice (`viewProjection` / `viewCenterMark` / `sceneBgColor`) is
 * replaced atomically -- that mirrors how the renderer sends them
 * (always a complete slice, never field-level patches).
 */
export function mergeMenuState(
    current: MenuState | null,
    update: MenuState,
): MenuState {
    return {
        viewProjection: update.viewProjection ?? current?.viewProjection,
        viewCenterMark: update.viewCenterMark ?? current?.viewCenterMark,
        sceneBgColor: update.sceneBgColor ?? current?.sceneBgColor,
        sceneColorProof: update.sceneColorProof ?? current?.sceneColorProof,
        toolPalette: update.toolPalette ?? current?.toolPalette,
        undo: update.undo ?? current?.undo,
        redo: update.redo ?? current?.redo,
        guiGate: update.guiGate ?? current?.guiGate,
        exportCaps: update.exportCaps ?? current?.exportCaps,
    }
}

/**
 * Write a (possibly merged) state onto a menu by id-based lookup.
 * Items that the menu doesn't have are skipped silently -- callers
 * may pass a state slice for a menu that was just rebuilt and is
 * still missing the right ids.
 *
 * What each item looks like is decided by `menuItemState`; it is recomputed on
 * every call, so the gate turning back on re-enables an item it had disabled.
 *
 * @param gated - every gated item in `menu`, by id (static items and the
 *   dynamic Open Recent rows alike). Items absent from it are never gated.
 */
export function applyMenuStateTo(
    menu: MenuLike,
    state: MenuState,
    gated: ReadonlyMap<string, GatedMenuItem> = new Map(),
): void {
    for (const id of new Set([...STATEFUL_MENU_ITEM_IDS, ...gated.keys()])) {
        const item = menu.getMenuItemById(id)
        if (!item) continue
        const { enabled, checked, visible } = menuItemState(id, state, gated.get(id))
        if (enabled !== undefined) item.enabled = enabled
        if (checked !== undefined) item.checked = checked
        if (visible !== undefined) item.visible = visible
    }
}
