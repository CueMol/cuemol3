/**
 * @file shared/menuPipelineExhaustiveness.test.ts
 * @description Step0 structural guard for the menu pipeline refactor (theme T6).
 *
 * The 4-table menu pipeline (menuTemplate ipcChannels -> menu.ts delivery
 * routing -> useElectronIpc MENU_PASS_THROUGH -> useMenuDispatch switch) has no
 * single type-contract map. Before introducing one, this test pins the
 * observable invariants the refactor must preserve so an accidental drop /
 * rename is caught:
 *
 *   (a) EXHAUSTIVENESS: every menuTemplate ipcChannel is a key of
 *       MENU_ACTION_MAP (that each map value is a registered command is held
 *       by renderer/commands/menuActionMap.pureCmdIds.test.ts), and a map
 *       entry parked as unimplemented is listed here explicitly.
 *   (b) STATE-ID SUBSET: every menu-item id that menuStateApply writes to exists
 *       in the menuTemplate (so a renderer state push targets a real item).
 *   (c) DELIVERY-ROUTING SNAPSHOT: the current dedicated-vs-generic delivery
 *       choice (main process), captured byte-identically so the map-derived
 *       computation is checked against it.
 *
 * These are wire-contract assertions (channel names, routing, ids) -- not
 * internal structure -- so they survive a const-source swap (Step1) and a
 * switch -> table refactor (Step3).
 */
import { describe, it, expect } from 'vitest'
import { IPC } from '@shared/ipcChannels'
import { APP_MENU } from '@shared/menuTemplate'
import type { AppMenuItem } from '@shared/menuTemplate'
import {
  MENU_ACTION_MAP,
  DEDICATED_DIRECT_CHANNELS,
  GENERIC_RELAY_CHANNELS,
  isMenuActionChannel,
  isUnimplementedMenuAction,
  type MenuActionChannel,
} from '@shared/menuActionMap'

/** Collect every ipcChannel string reachable in the APP_MENU tree. */
function collectTemplateChannels(): Set<string> {
  const channels = new Set<string>()
  const walk = (items: AppMenuItem[]) => {
    for (const item of items) {
      if (item.ipcChannel) channels.add(item.ipcChannel)
      if (item.submenu) walk(item.submenu)
    }
  }
  for (const group of APP_MENU) walk(group.submenu)
  return channels
}

/**
 * Channels present in the template purely as not-yet-implemented placeholders.
 * useMenuDispatch hits its `default: console.warn(...)` branch for these. They
 * MUST stay in the template (UXP parity) -- this list distinguishes an
 * intentional placeholder from an accidental typo.
 *
 * Currently empty: every template item dispatches. The list (and the
 * `MENU_DISPATCH_UNIMPLEMENTED` marker it pairs with) is kept as the guard
 * rail for the next placeholder -- an unlisted one fails the test below.
 */
const UNIMPLEMENTED_ALLOWLIST: ReadonlySet<string> = new Set<string>([])

describe('menu pipeline -- menuStateApply id subset', () => {
  /**
   * The 15 menu-item ids that applyMenuStateTo writes to. Kept in sync with
   * shared/menuStateApply.ts by inspection (the view/scene ids are not exported;
   * the export ids come from SCENE_EXPORT_MENU_EXPORTERS, gated via `visible`).
   */
  const STATE_IDS: readonly string[] = [
    'view-perspective',
    'view-orthographic',
    'center-mark-none',
    'center-mark-cross',
    'center-mark-axis',
    'bg-white',
    'bg-black',
    'view-tool-palette',
    'undo',
    'redo',
    'export-png',
    'export-umbreon',
    'export-pov',
    'export-stl',
    'export-mqo',
  ]

  it('every state-applied id exists as a menu item id in the template', () => {
    const templateIds = new Set<string>()
    const walk = (items: AppMenuItem[]) => {
      for (const item of items) {
        if (item.id) templateIds.add(item.id)
        if (item.submenu) walk(item.submenu)
      }
    }
    for (const group of APP_MENU) walk(group.submenu)

    const missing = STATE_IDS.filter((id) => !templateIds.has(id))
    expect(missing).toEqual([])
  })
})

describe('menu pipeline -- delivery routing snapshot', () => {
  /**
   * Channels delivered through a DEDICATED main-process click handler
   * (buildSpecificHandlers in main/menu.ts), as opposed to the MENU_GENERIC
   * fallback. Two sub-shapes exist and the asymmetry is load-bearing:
   *   - direct: handler does `send(channel)`     -> received by MENU_PASS_THROUGH
   *   - generic-relay: handler does `send(MENU_GENERIC, channel)` (Perspective /
   *     Orthographic) -> received by the MENU_GENERIC listener
   */
  const DEDICATED_DIRECT: readonly string[] = [
    IPC.MENU_OPEN_FILE,
    IPC.MENU_SAVE,
    IPC.MENU_NEW_TAB,
    IPC.MENU_CLOSE_TAB,
    IPC.MENU_UNDO,
    IPC.MENU_REDO,
    IPC.MENU_NEW_SCENE,
    IPC.MENU_OPEN_SCENE,
  ]
  const DEDICATED_GENERIC_RELAY: readonly string[] = [
    IPC.MENU_VIEW_PERSPECTIVE,
    IPC.MENU_VIEW_ORTHOGRAPHIC,
  ]

  // The sets derived from MENU_ACTION_MAP must equal the snapshot above.
  it('menuActionMap derives DEDICATED_DIRECT byte-identical to the snapshot', () => {
    expect([...DEDICATED_DIRECT_CHANNELS].sort()).toEqual([...DEDICATED_DIRECT].sort())
  })

  it('menuActionMap derives GENERIC_RELAY byte-identical to the snapshot', () => {
    expect([...GENERIC_RELAY_CHANNELS].sort()).toEqual([...DEDICATED_GENERIC_RELAY].sort())
  })
})

describe('menuActionMap -- coverage vs template + dispatch', () => {
  it('every template ipcChannel is a key in MENU_ACTION_MAP', () => {
    const templateChannels = collectTemplateChannels()
    const missing = [...templateChannels].filter((ch) => !isMenuActionChannel(ch))
    expect(missing).toEqual([])
  })

  it('the map adds exactly one non-template channel: MENU_NEW_SCENE (dedicated, no menu item)', () => {
    const templateChannels = collectTemplateChannels()
    const extra = (Object.keys(MENU_ACTION_MAP) as MenuActionChannel[]).filter(
      (ch) => !templateChannels.has(ch),
    )
    expect(extra).toEqual([IPC.MENU_NEW_SCENE])
  })

  it('the unimplemented entries in the map match the allowlist exactly', () => {
    const mapUnimplemented = (Object.keys(MENU_ACTION_MAP) as MenuActionChannel[])
      .filter((ch) => isUnimplementedMenuAction(ch))
      .sort()
    expect(mapUnimplemented).toEqual([...UNIMPLEMENTED_ALLOWLIST].sort())
  })
})
