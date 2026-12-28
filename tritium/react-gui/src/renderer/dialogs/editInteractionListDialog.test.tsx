/**
 * EditInteractionListDialog wiring contract (UXP `aintr-edit-dlg` port).
 *
 * Pins: per-row Delete removes it from the working list and OK returns the
 * removed ids via onConfirm.
 */

import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act } from 'react'

void React

vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class {} }))
vi.mock('@renderer/contexts/ThemeContext', () => ({
    useTheme: () => ({ theme: 'light', toggleTheme: () => undefined, setTheme: () => undefined }),
}))

import { EditInteractionListDialog } from '@renderer/dialogs/EditInteractionListDialog'
import { mountTree } from '@renderer/__test__/helpers/testHarness'
import type { AtomIntrDefEntry } from '@renderer/worker/server/services/rend/atomIntrEdit'

function entries(): AtomIntrDefEntry[] {
    return [
        { id: 0, mode: 1, atoms: ['A.10.CA', 'A.20.CA'] },
        { id: 1, mode: 3, atoms: ['a', 'b', 'c', 'd'] },
    ]
}

function rows(): HTMLElement[] {
    return Array.from(document.body.querySelectorAll('[role="table"] [role="row"]')) as HTMLElement[]
}

function button(label: string): HTMLButtonElement {
    return Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.textContent === label,
    ) as HTMLButtonElement
}

afterEach(() => {
    document.body.innerHTML = ''
})

describe('EditInteractionListDialog', () => {
    it('deleting a row then OK returns that id in removeIds', () => {
        const onConfirm = vi.fn()
        const { unmount } = mountTree(
            <EditInteractionListDialog
                visible
                rendName="atomintr1"
                entries={entries()}
                onConfirm={onConfirm}
                onCancel={vi.fn()}
            />,
        )
        const del = document.body.querySelector(
            '[aria-label="Delete interaction 1"]',
        ) as HTMLButtonElement
        act(() => del.click())
        expect(rows()).toHaveLength(1)
        act(() => button('OK').click())
        expect(onConfirm).toHaveBeenCalledWith({ removeIds: [1] })
        unmount()
    })
})
