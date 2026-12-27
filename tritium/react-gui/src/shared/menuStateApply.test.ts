/**
 * Pin the contract that the View / Scene state cached by updateMenuState
 * survives an MRU-triggered menu rebuild.
 *
 * History: when File > Open Recent was first wired (RECENT_ADD /
 * RECENT_CLEAR -> `rebuildApplicationMenu()`), opening a file silently
 * reset View > Perspective / Orthographic / Center mark / Scene >
 * Background to the static template defaults (`enabled: false`). The
 * fix is to cache the last MenuState in main/menu.ts and reapply it
 * to the freshly built menu inside `buildAndSetMenu`. This test pins
 * both halves of that contract via the pure helpers in
 * `shared/menuStateApply.ts`.
 *
 * The integration "buildAndSetMenu calls applyMenuStateTo when
 * lastMenuState is non-null" is a single-line invocation in main code
 * that depends on the Electron Menu surface -- checked manually + by
 * type-check. The retention pattern itself (cache hold-over and re-
 * applied to a brand new menu instance) is what was missed before; we
 * pin it here.
 */
import { describe, it, expect } from 'vitest'
import type { MenuState } from './types/menuState'
import {
    applyMenuStateTo,
    mergeMenuState,
    type GatedMenuItem,
    type MenuItemLike,
    type MenuLike,
} from '@shared/menuStateApply'

class FakeMenuItem implements MenuItemLike {
    constructor(public id: string) {}
    enabled = false
    checked = false
}

function makeFakeMenu(): MenuLike & { items: Map<string, FakeMenuItem> } {
    const items = new Map<string, FakeMenuItem>()
    for (const id of [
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
        'save-scene',
        'open-file',
        'new-tab',
        'recent-0',
        'recent-1',
    ]) {
        items.set(id, new FakeMenuItem(id))
    }
    return {
        items,
        getMenuItemById(id: string) {
            return items.get(id) ?? null
        },
    }
}

describe('mergeMenuState', () => {
    it('replaces a sent slice atomically and keeps every unset slice from the cache', () => {
        const cache: MenuState = {
            viewProjection: { enabled: true, perspective: true },
            viewCenterMark: { enabled: true, centerMark: 'axis' },
            undo: { enabled: true },
            redo: { enabled: false },
            guiGate: { tab: 'other' },
        }
        const merged = mergeMenuState(cache, {
            viewProjection: { enabled: true, perspective: false },
            sceneBgColor: { enabled: true, bgColor: 'white' },
        })
        expect(merged).toEqual({
            ...cache,
            viewProjection: { enabled: true, perspective: false },
            sceneBgColor: { enabled: true, bgColor: 'white' },
        })
    })

    it('treats null current as empty', () => {
        const merged = mergeMenuState(null, {
            viewProjection: { enabled: true, perspective: true },
        })
        expect(merged).toEqual({ viewProjection: { enabled: true, perspective: true } })
    })
})

describe('applyMenuStateTo', () => {
    it('checks only the item matching each slice value and enables its group', () => {
        const menu = makeFakeMenu()
        applyMenuStateTo(menu, {
            viewProjection: { enabled: true, perspective: true },
            viewCenterMark: { enabled: true, centerMark: 'axis' },
            sceneBgColor: { enabled: true, bgColor: 'white' },
            toolPalette: { visible: true },
            undo: { enabled: true },
            redo: { enabled: false },
        })
        const flags = (id: string) => {
            const item = menu.items.get(id)!
            return [item.enabled, item.checked]
        }
        expect(flags('view-perspective')).toEqual([true, true])
        expect(flags('view-orthographic')).toEqual([true, false])
        expect(flags('center-mark-axis')).toEqual([true, true])
        expect(flags('center-mark-cross')).toEqual([true, false])
        expect(flags('center-mark-none')).toEqual([true, false])
        expect(flags('bg-white')).toEqual([true, true])
        expect(flags('bg-black')).toEqual([true, false])
        expect(menu.items.get('view-tool-palette')!.checked).toBe(true)
        expect(menu.items.get('undo')!.enabled).toBe(true)
        expect(menu.items.get('redo')!.enabled).toBe(false)

        applyMenuStateTo(menu, { toolPalette: { visible: false } })
        expect(menu.items.get('view-tool-palette')!.checked).toBe(false)
    })

    it('a disabled slice disables and unchecks its whole group', () => {
        const menu = makeFakeMenu()
        applyMenuStateTo(menu, { viewProjection: { enabled: true, perspective: true } })
        applyMenuStateTo(menu, { viewProjection: { enabled: false, perspective: null } })
        for (const id of ['view-perspective', 'view-orthographic']) {
            expect(menu.items.get(id)!.enabled, id).toBe(false)
            expect(menu.items.get(id)!.checked, id).toBe(false)
        }
    })

    it('guiGate: re-decides every gated item on each apply, Open Recent rows by file type', () => {
        // What main/menu.ts registers while building: template items with
        // their declaration, and the Open Recent rows by `ftype`.
        const gated = new Map<string, GatedMenuItem>([
            ['save-scene', { enabled: true }],
            ['open-file', { availability: 'loadIntoScene', enabled: true }],
            ['new-tab', { availability: 'always', enabled: true }],
            ['recent-0', { availability: 'loadIntoScene', enabled: true }],
            ['recent-1', { availability: 'always', enabled: true }],
            ['undo', { enabled: true }],
        ])
        const menu = makeFakeMenu()
        const enabled = () => Object.fromEntries(
            [...gated.keys()].map((id) => [id, menu.items.get(id)!.enabled]),
        )
        let cache = mergeMenuState(null, { undo: { enabled: true }, guiGate: { tab: 'molview' } })
        applyMenuStateTo(menu, cache, gated)
        expect(Object.values(enabled()).every(Boolean)).toBe(true)

        // Settings in front: only the 'always' items and scene recents stay.
        cache = mergeMenuState(cache, { guiGate: { tab: 'other' } })
        applyMenuStateTo(menu, cache, gated)
        expect(enabled()).toEqual({
            'save-scene': false, 'open-file': false, 'new-tab': true,
            'recent-0': false, 'recent-1': true, undo: false,
        })

        // Back to a molview: the gate gives every item back, but an item's
        // own state still holds it off (nothing to undo).
        cache = mergeMenuState(cache, { guiGate: { tab: 'molview' }, undo: { enabled: false } })
        applyMenuStateTo(menu, cache, gated)
        expect(enabled()).toEqual({
            'save-scene': true, 'open-file': true, 'new-tab': true,
            'recent-0': true, 'recent-1': true, undo: false,
        })
    })

    it('does not touch items belonging to unset slices', () => {
        const menu = makeFakeMenu()
        // Pre-set center-mark-axis to a non-default state.
        menu.items.get('center-mark-axis')!.enabled = true
        menu.items.get('center-mark-axis')!.checked = true
        applyMenuStateTo(menu, {
            viewProjection: { enabled: true, perspective: true },
        })
        // Center-mark items must survive unchanged.
        expect(menu.items.get('center-mark-axis')!.enabled).toBe(true)
        expect(menu.items.get('center-mark-axis')!.checked).toBe(true)
    })
})

describe('retention across rebuild (cache + apply pattern)', () => {
    it('applying merged cache to a brand-new menu restores every slice', () => {
        // Simulate the renderer pushing slices over time.
        let cache: MenuState | null = null
        cache = mergeMenuState(cache, {
            viewProjection: { enabled: true, perspective: true },
            viewCenterMark: { enabled: true, centerMark: 'axis' },
            sceneBgColor: { enabled: true, bgColor: 'white' },
        })
        // Renderer toggles projection later.
        cache = mergeMenuState(cache, {
            viewProjection: { enabled: true, perspective: false },
        })

        // First (pre-rebuild) menu -- apply the latest cache.
        const before = makeFakeMenu()
        applyMenuStateTo(before, cache)
        expect(before.items.get('view-orthographic')!.checked).toBe(true)
        expect(before.items.get('center-mark-axis')!.checked).toBe(true)
        expect(before.items.get('bg-white')!.checked).toBe(true)

        // MRU change triggers a full rebuild -- a fresh menu instance
        // appears with template defaults (enabled: false everywhere).
        const after = makeFakeMenu()
        for (const item of after.items.values()) {
            expect(item.enabled).toBe(false)
            expect(item.checked).toBe(false)
        }

        // buildAndSetMenu re-applies the cached state.
        applyMenuStateTo(after, cache)

        // All three slices restored on the fresh MenuItem instances.
        expect(after.items.get('view-perspective')!.enabled).toBe(true)
        expect(after.items.get('view-perspective')!.checked).toBe(false)
        expect(after.items.get('view-orthographic')!.enabled).toBe(true)
        expect(after.items.get('view-orthographic')!.checked).toBe(true)
        expect(after.items.get('center-mark-axis')!.enabled).toBe(true)
        expect(after.items.get('center-mark-axis')!.checked).toBe(true)
        expect(after.items.get('bg-white')!.enabled).toBe(true)
        expect(after.items.get('bg-white')!.checked).toBe(true)
    })

    it('no cache yet (null) leaves the fresh menu at template defaults', () => {
        const cache: MenuState | null = null
        const after = makeFakeMenu()
        // Mirrors `if (lastMenuState) applyMenuStateTo(...)` in
        // buildAndSetMenu -- when no state has arrived yet, we must not
        // accidentally apply an empty MenuState (which would still
        // enter the three if-blocks if the helper were sloppy).
        if (cache) applyMenuStateTo(after, cache)
        for (const item of after.items.values()) {
            expect(item.enabled).toBe(false)
            expect(item.checked).toBe(false)
        }
    })
})
