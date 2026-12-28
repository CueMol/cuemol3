/**
 * @file shell/menu/resolveAppMenu.ts
 * @description Pure resolution of the shared `APP_MENU` template into
 * platform-neutral `MenuNode` trees for the Windows/Linux menu bar.
 *
 * What an item looks like is decided by `menuItemState`, the rule the native
 * menu follows too. Resolved here are that answer, the dropping of hidden
 * items and the "Open Recent" MRU expansion, so the rendering side
 * (`MenuPanel`) stays purely presentational.
 */
import { getRoleLabel } from '@shared/menuTemplate'
import type { AppMenuItem } from '@shared/menuTemplate'
import type { RecentFileEntry } from '@shared/types/recent'
import type { MenuState } from '@shared/types/menuState'
import { menuItemState } from '@shared/menuItemState'
import { isAvailable, recentAvailability } from '@shared/guiGate'
import type { GuiGate } from '@shared/guiGate'
import type { MenuNode } from '@shared/menuNodes'

/** Action payload resolved when a menu bar dropdown row is picked. */
export type MenuBarPick =
  | { kind: 'item'; item: AppMenuItem }
  | { kind: 'recent'; entry: RecentFileEntry }

/** Live state the template is resolved against. */
export interface MenuBarStateContext {
  /** The same slices the native menu is given. */
  state: MenuState
  recentFiles: RecentFileEntry[]
}

/** Return the last path segment of a file path (handles both / and \). */
function basename(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  return i >= 0 ? p.slice(i + 1) : p
}

/** Resolve a menu item's display label from its `label` or its `role`. */
function getItemLabel(item: AppMenuItem): string {
  if (item.label) return item.label
  if (item.role) return getRoleLabel(item.role)
  return ''
}

/**
 * Build the dynamic "Open Recent" submenu: MRU items + separator + Clear
 * Menu. Mirrors the native menu build in main/menu.ts so both UI paths
 * render the same structure.
 */
function buildRecentSubmenu(recents: RecentFileEntry[], gate: GuiGate | undefined): MenuNode<MenuBarPick>[] {
  // Routed through the normal item pick path so the existing
  // 'menu:clear-recent' ipcChannel dispatch keeps working.
  const clearNode: MenuNode<MenuBarPick> = {
    label: 'Clear Menu',
    enabled: recents.length > 0,
    action: { kind: 'item', item: { id: 'clear-recent', label: 'Clear Menu', ipcChannel: 'menu:clear-recent' } },
  }
  if (recents.length === 0) {
    return [{ label: '(none)', enabled: false }, { type: 'separator' }, clearNode]
  }
  const items: MenuNode<MenuBarPick>[] = recents.map((entry) => ({
    label: basename(entry.path),
    enabled: !gate || isAvailable(recentAvailability(entry), gate),
    action: { kind: 'recent', entry },
  }))
  items.push({ type: 'separator' })
  items.push(clearNode)
  return items
}

/** Resolve one `AppMenuItem` (and its subtree) into a `MenuNode`. */
function resolveItem(item: AppMenuItem, ctx: MenuBarStateContext): MenuNode<MenuBarPick> {
  if (item.type === 'separator') return { type: 'separator' }

  // Only items that run an app command are gated, as in the native menu; a
  // pure role item is not.
  const own = menuItemState(
    item.id,
    ctx.state,
    item.ipcChannel ? { availability: item.availability, enabled: item.enabled ?? true } : undefined,
  )

  // Expand the static placeholder for "Open Recent" with the live MRU list;
  // drop scene-export items whose exporter is not built into libcuemol2.
  let submenu: MenuNode<MenuBarPick>[] | undefined
  if (item.id === 'open-recent') {
    submenu = buildRecentSubmenu(ctx.recentFiles, ctx.state.guiGate)
  } else if (item.submenu) {
    submenu = item.submenu
      .filter((sub) => menuItemState(sub.id, ctx.state).visible !== false)
      .map((sub) => resolveItem(sub, ctx))
  }

  const node: MenuNode<MenuBarPick> = {
    label: getItemLabel(item),
    enabled: own.enabled ?? item.enabled ?? true,
  }
  if (item.type === 'checkbox' || item.type === 'radio') {
    node.type = item.type
    node.checked = own.checked ?? item.checked ?? false
  }
  if (item.accelerator) node.accelerator = item.accelerator
  if (submenu) node.submenu = submenu
  else node.action = { kind: 'item', item }
  return node
}

/** Resolve a menu bar group's items into `MenuNode` trees for `MenuPanel`. */
export function resolveAppMenuNodes(items: AppMenuItem[], ctx: MenuBarStateContext): MenuNode<MenuBarPick>[] {
  return items.filter((item) => !item.darwinOnly).map((item) => resolveItem(item, ctx))
}
