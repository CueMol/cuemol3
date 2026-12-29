/**
 * CutSurfByPlaneDialog commit-wire contract (degrade-detection for T13
 * DialogShell + useMolEditCommit extraction).
 *
 * Pins the OBSERVABLE confirm path, not the JSX:
 *   - OK calls invokeService('cutSurfByPlane', { sceneId, viewId, objId, mode,
 *     density }) with the fields the dialog built.
 *   - On {ok:true} it resolves onConfirm({ ok: true }).
 *   - On {ok:false} it surfaces the error (.h3-dialog-error) and does NOT call
 *     onConfirm({ok:true}). This is the one dialog-level pin that the hook's
 *     errorMsg reaches the DOM; the other outcomes (thrown call, fallback text)
 *     are in hooks/cuemol/useMolEditCommit.test.tsx.
 *   - Reset-on-open clears mode/density/errorMsg but the surface id is
 *     intentionally NOT reset (last-picked persists). This test only pins the
 *     transient resets; objId persistence is asserted indirectly (OK fires
 *     again after a hide/reshow without re-picking).
 *
 * objId is populated by the embedded ObjectSelect auto-selecting the first
 * matching scene object once listSceneObjects resolves.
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
const mockCm = {
    invokeService,
    addEventListener: vi.fn().mockResolvedValue(1),
    removeEventListener: vi.fn().mockResolvedValue(undefined),
}

vi.mock('@renderer/hooks/cuemol/useCueMol', () => ({
    useCueMol: () => ({ cueMolReady: true, cm: mockCm }),
}))

import { CutSurfByPlaneDialog } from '@renderer/dialogs/CutSurfByPlaneDialog'
import type { CutSurfByPlaneDialogResult } from '@renderer/dialogs/CutSurfByPlaneDialog'
import { mountTree, flushPromises } from '@renderer/__test__/helpers/testHarness'

const SURF = { uid: 42, name: 'surf1', className: 'MolSurfObj' }

/**
 * Route invokeService by name: the embedded ObjectSelect needs a MolSurfObj so
 * it auto-selects objId; the commit returns a configurable result.
 */
function routeInvoke(commit: () => unknown): void {
    invokeService.mockImplementation((name: string) => {
        if (name === 'listSceneObjects') return Promise.resolve({ objects: [SURF] })
        if (name === 'cutSurfByPlane') return Promise.resolve(commit())
        return Promise.resolve(undefined)
    })
}

/** Pick a method in the segmented control by its label. */
async function pickMethod(label: string): Promise<void> {
    const btn = Array.from(document.body.querySelectorAll('button')).find(
        (b) => (b.textContent ?? '').trim() === label,
    ) as HTMLButtonElement
    await act(async () => { btn.click() })
    await flushPromises()
}

function okButton(): HTMLButtonElement {
    return Array.from(document.body.querySelectorAll('button')).find(
        (b) => (b.textContent ?? '').trim() === 'OK',
    ) as HTMLButtonElement
}

function commitCalls(): unknown[][] {
    return invokeService.mock.calls.filter((c) => c[0] === 'cutSurfByPlane')
}

function mount(visible = true) {
    let captured: CutSurfByPlaneDialogResult | null = null
    const handle = mountTree(
        React.createElement(CutSurfByPlaneDialog, {
            visible,
            sceneId: 7,
            viewId: 3,
            onConfirm: (r: CutSurfByPlaneDialogResult) => { captured = r },
            onCancel: () => {},
        }),
    )
    return { ...handle, get captured() { return captured } }
}

beforeEach(() => {
    invokeService.mockReset()
})
afterEach(() => {
    document.body.innerHTML = ''
})

describe('CutSurfByPlaneDialog clip methods', () => {
    const TARGETS = [
        { id: 50, name: 'dsurface1', typeName: 'dsurface', isGroup: false, objId: 1, objName: 'm', rendIds: [50], clipped: false },
        { id: 60, name: 'grp', typeName: '*group', isGroup: true, objId: 1, objName: 'm', rendIds: [61, 62], clipped: true },
    ]

    function route(): void {
        invokeService.mockImplementation((name: string) => {
            if (name === 'listSceneObjects') return Promise.resolve({ objects: [SURF] })
            if (name === 'listClipTargets') return Promise.resolve({ ok: true, targets: TARGETS })
            return Promise.resolve({ ok: true })
        })
    }
    const callsOf = (name: string): unknown[][] => invokeService.mock.calls.filter((c) => c[0] === name)

    it('by default OK clips the picked renderer by the view slab plane, keeping its cap mode', async () => {
        route()
        const handle = mount()
        await flushPromises()

        await act(async () => { okButton().click() })
        await flushPromises()

        expect(callsOf('clipRendererByPlane')[0][1]).toEqual({ sceneId: 7, viewId: 3, rendIds: [50] })
        expect(callsOf('cutSurfByPlane')).toHaveLength(0)
        expect(handle.captured).toEqual({ ok: true })
        handle.unmount()
    })

    // The list kept from the last open does not have the renderer yet; the
    // pick must wait for the fresh list instead of falling to the first entry.
    it('starts on initialTargetId, also when the renderer is new since the last open', async () => {
        const props = { sceneId: 7, viewId: 3, onConfirm: () => {}, onCancel: () => {} }
        const el = (extra: object) => React.createElement(CutSurfByPlaneDialog, { ...props, ...extra } as never)
        invokeService.mockImplementation((name: string) =>
            Promise.resolve(name === 'listClipTargets' ? { ok: true, targets: [TARGETS[0]] } : { ok: true }))
        const handle = mountTree(el({ visible: true }))
        await flushPromises()
        handle.rerender(el({ visible: false }))
        route()
        handle.rerender(el({ visible: true, initialTargetId: 60 }))
        await flushPromises()

        await act(async () => { okButton().click() })
        await flushPromises()
        expect(callsOf('clipRendererByPlane')[0][1]).toEqual({ sceneId: 7, viewId: 3, rendIds: [61, 62] })
        handle.unmount()
    })

    it('Remove clip offers the clipped targets only and unclips every member of a group', async () => {
        route()
        const handle = mount()
        await flushPromises()
        await pickMethod('Remove clip')

        await act(async () => { okButton().click() })
        await flushPromises()

        expect(callsOf('unclipRenderer')[0][1]).toEqual({ sceneId: 7, rendIds: [61, 62] })
        handle.unmount()
    })
})

describe('CutSurfByPlaneDialog commit wire', () => {
    it('OK fires cutSurfByPlane with the field payload and resolves onConfirm', async () => {
        routeInvoke(() => ({ ok: true }))
        const handle = mount()
        await flushPromises()
        await pickMethod('Cut surface')

        await act(async () => { okButton().click() })
        await flushPromises()

        expect(commitCalls()).toHaveLength(1)
        expect(commitCalls()[0][1]).toEqual({
            sceneId: 7,
            viewId: 3,
            objId: 42,
            mode: 'full',
            density: 5.0,
        })
        expect(handle.captured).toEqual({ ok: true })
        handle.unmount()
    })

    it('on {ok:false} surfaces the error and does NOT resolve success', async () => {
        routeInvoke(() => ({ ok: false, error: 'boom' }))
        const handle = mount()
        await flushPromises()
        await pickMethod('Cut surface')

        await act(async () => { okButton().click() })
        await flushPromises()

        expect(commitCalls()).toHaveLength(1)
        expect(handle.captured).toBeNull()
        const err = document.body.querySelector('.h3-dialog-error')
        expect(err?.textContent).toBe('boom')
        handle.unmount()
    })

    it('reset-on-open clears the error but the surface id persists', async () => {
        // First open: fail to set an error message.
        routeInvoke(() => ({ ok: false, error: 'boom' }))
        const handle = mount(true)
        await flushPromises()
        await pickMethod('Cut surface')
        await act(async () => { okButton().click() })
        await flushPromises()
        expect(document.body.querySelector('.h3-dialog-error')).toBeTruthy()

        // Hide then reshow: error clears, objId stays (commit still carries 42
        // without re-picking) and OK succeeds.
        routeInvoke(() => ({ ok: true }))
        act(() => {
            handle.root.render(
                React.createElement(CutSurfByPlaneDialog, {
                    visible: false, sceneId: 7, viewId: 3,
                    onConfirm: () => {}, onCancel: () => {},
                }),
            )
        })
        await flushPromises()
        let captured: CutSurfByPlaneDialogResult | null = null
        act(() => {
            handle.root.render(
                React.createElement(CutSurfByPlaneDialog, {
                    visible: true, sceneId: 7, viewId: 3,
                    onConfirm: (r: CutSurfByPlaneDialogResult) => { captured = r },
                    onCancel: () => {},
                }),
            )
        })
        await flushPromises()
        expect(document.body.querySelector('.h3-dialog-error')).toBeNull()

        await act(async () => { okButton().click() })
        await flushPromises()
        const last = commitCalls()[commitCalls().length - 1][1] as Record<string, unknown>
        expect(last.objId).toBe(42)
        expect(captured).toEqual({ ok: true })
        handle.unmount()
    })
})
