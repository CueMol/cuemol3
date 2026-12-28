/**
 * @file shared/menuStateApply.test.ts
 * @description Pins the pure helpers behind the native menu's state: how a
 * pushed slice merges into the cached MenuState, and how a state is written
 * onto a menu (re-gated on each apply, unset slices untouched). What an item
 * looks like under a state is menuItemState.test.ts.
 *
 * That main/menu.ts replays the cache onto a rebuilt menu is held by
 * main/menuBlock.test.ts on the real module.
 */
import { describe, it, expect } from 'vitest'
import type { MenuState } from './types/menuState'
import {
    applyMenuStateTo,
    mergeMenuState,
    type MenuItemLike,
    type MenuLike,
} from '@shared/menuStateApply'
import type { GatedMenuItem } from '@shared/menuItemState'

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
})

describe('applyMenuStateTo', () => {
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

    it('writes only what the state decides: an unset slice leaves its items alone', () => {
        const menu = makeFakeMenu()
        menu.items.get('center-mark-axis')!.enabled = true
        menu.items.get('center-mark-axis')!.checked = true
        applyMenuStateTo(menu, { viewProjection: { enabled: true, perspective: true } })
        expect(menu.items.get('view-perspective')).toMatchObject({ enabled: true, checked: true })
        expect(menu.items.get('center-mark-axis')).toMatchObject({ enabled: true, checked: true })
    })
})
