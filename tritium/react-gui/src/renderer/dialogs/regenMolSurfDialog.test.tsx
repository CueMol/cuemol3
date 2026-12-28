/**
 * RegenMolSurfDialog commit-wire contract.
 *
 * Pins the OBSERVABLE behaviour of the UXP "regeneration mode" port:
 *   - the density field is prefilled from `orig_den` and re-seeds when the
 *     dialog is reopened on a different surface (the provider keeps the
 *     component mounted across show/hide cycles)
 *   - OK calls invokeService('regenMolSurf', { sceneId, objId, density }) and
 *     resolves onConfirm({ ok: true })
 * The error path is useMolEditCommit's (hooks/cuemol/useMolEditCommit.test.tsx).
 */

import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'

void React

vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class {} }))
vi.mock('@renderer/contexts/ThemeContext', () => ({
    useTheme: () => ({ theme: 'light' }),
}))

const invokeService = vi.fn()
const mockCm = { invokeService }

vi.mock('@renderer/hooks/cuemol/useCueMol', () => ({
    useCueMol: () => ({ cueMolReady: true, cm: mockCm }),
}))

import { RegenMolSurfDialog } from '@renderer/dialogs/RegenMolSurfDialog'
import type { RegenMolSurfDialogResult } from '@renderer/dialogs/RegenMolSurfDialog'
import { mountTree, flushPromises } from '@renderer/__test__/helpers/testHarness'

const BASE_PROPS = {
    sceneId: 7,
    objId: 42,
    objName: 'sf_1crn',
    origMol: '1crn',
    selStr: 'protein',
    density: 3,
    probeRadius: 1.4,
}

function routeInvoke(commit: () => unknown): void {
    invokeService.mockImplementation((name: string) => {
        if (name === 'regenMolSurf') return Promise.resolve(commit())
        return Promise.resolve(undefined)
    })
}

function okButton(): HTMLButtonElement {
    return Array.from(document.body.querySelectorAll('button')).find(
        (b) => (b.textContent ?? '').trim() === 'OK',
    ) as HTMLButtonElement
}

function commitCalls(): unknown[][] {
    return invokeService.mock.calls.filter((c) => c[0] === 'regenMolSurf')
}

function mount(props: Partial<typeof BASE_PROPS> = {}, visible = true) {
    let captured: RegenMolSurfDialogResult | null = null
    const handle = mountTree(
        React.createElement(RegenMolSurfDialog, {
            ...BASE_PROPS, ...props, visible,
            onConfirm: (r: RegenMolSurfDialogResult) => { captured = r },
            onCancel: () => {},
        }),
    )
    return { ...handle, get captured() { return captured } }
}

beforeEach(() => invokeService.mockReset())
afterEach(() => { document.body.innerHTML = '' })

describe('RegenMolSurfDialog', () => {
    it('OK fires regenMolSurf with the prefilled orig_den', async () => {
        routeInvoke(() => ({ ok: true }))
        const handle = mount()
        await flushPromises()

        await act(async () => { okButton().click() })
        await flushPromises()

        expect(commitCalls()).toHaveLength(1)
        expect(commitCalls()[0][1]).toEqual({ sceneId: 7, objId: 42, density: 3, backend: 'auto' })
        expect(handle.captured).toEqual({ ok: true })
        handle.unmount()
    })

    it('re-seeds the density when reopened on another surface', async () => {
        routeInvoke(() => ({ ok: true }))
        const handle = mount()
        await flushPromises()

        const rerender = (props: Partial<typeof BASE_PROPS>, visible: boolean) => {
            act(() => {
                handle.root.render(
                    React.createElement(RegenMolSurfDialog, {
                        ...BASE_PROPS, ...props, visible,
                        onConfirm: () => {}, onCancel: () => {},
                    }),
                )
            })
        }
        rerender({}, false)
        await flushPromises()
        rerender({ objId: 43, density: 2 }, true)
        await flushPromises()

        await act(async () => { okButton().click() })
        await flushPromises()

        const last = commitCalls()[commitCalls().length - 1][1] as Record<string, unknown>
        expect(last).toEqual({ sceneId: 7, objId: 43, density: 2, backend: 'auto' })
        handle.unmount()
    })
})
