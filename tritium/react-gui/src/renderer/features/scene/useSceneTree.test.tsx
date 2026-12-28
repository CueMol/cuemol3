/**
 * Degrade-detection test for features/scene/useSceneTree.ts.
 *
 * Refactor target: the 1000-line hook is being split into per-domain
 * sub-hooks under hooks/sceneTree/. These tests pin the *observable wire
 * contract* of the action callbacks that resolve something from the tree
 * (the node's own flag and type, a group's children, the paste target) and
 * the selection state, so the split can swap the internals while this file
 * keeps passing unchanged. Callbacks that pass their arguments straight to a
 * service are typed by ServiceMap and are not repeated here.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { IPC } from '@shared/ipcChannels'
import { setupElectronAPI, teardownElectronAPI } from '@renderer/__test__/helpers/testHarness'
import React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { useSceneTree } from '@renderer/features/scene/useSceneTree'
import type { SceneTreeNode } from '@renderer/worker/shared/sceneTreeTypes'
import {
    SEM_SCENE,
    SEM_OBJECT,
    SEM_RENDERER,
    SEM_CAMERA,
    SEM_STYLE,
    SEM_PROPCHG,
} from '@renderer/event'
import { EVENT_BURST_DEBOUNCE_MS } from '@renderer/utils/timing'

void React

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class {} }))

// --- Mock scene tree ---
//   scene 0
//   |-- object 42 "mol1"
//   |   |-- renderer 100 "simple1"
//   |   |-- rendGroup 200 "group1"
//   |        |-- renderer 201 "child1"
//   |-- camera 900 "cam1"

const node = (o: Partial<SceneTreeNode>): SceneTreeNode => ({
    id: 0, name: '', type: 'object', className: '', visible: true,
    locked: false, uiCollapsed: false, uiOrder: 0, effectiveVisible: true,
    children: [], ...o,
})

const MOCK_TREE: SceneTreeNode = node({
    id: 0, name: 'scene', type: 'scene', children: [
        node({
            id: 42, name: 'mol1', type: 'object', className: 'MolCoord', children: [
                node({ id: 100, name: 'simple1', type: 'renderer', className: 'simple' }),
                node({
                    id: 200, name: 'group1', type: 'rendGroup', className: '*group',
                    children: [node({ id: 201, name: 'child1', type: 'renderer' })],
                }),
            ],
        }),
    ],
})

const objectNode = (): SceneTreeNode => MOCK_TREE.children[0]
const rendererNode = (): SceneTreeNode => MOCK_TREE.children[0].children[0]
const groupChildNode = (): SceneTreeNode => MOCK_TREE.children[0].children[1].children[0]

// --- Mock cm ---

function makeCm(overrides: Record<string, unknown> = {}): any {
    const invokeService = vi.fn((channel: string) => {
        switch (channel) {
            case 'getSceneTree':
                return Promise.resolve({ ok: true, tree: MOCK_TREE })
            case 'createStyleSet':
                return Promise.resolve({ ok: true, newId: 99 })
            case 'toggleStyleSetReadOnly':
                return Promise.resolve({ ok: true, readonly: true })
            case 'saveStyleSetToCurrentSrc':
                return Promise.resolve({ ok: true, saved: true })
            default:
                return Promise.resolve({ ok: true })
        }
    })
    return {
        invokeService,
        addEventListener: vi.fn().mockResolvedValue(1),
        removeEventListener: vi.fn().mockResolvedValue(undefined),
        ...overrides,
    }
}

const SCENE_ID = 7

// --- Mount helper ---

function mountHook(cm: any, sceneId: number | undefined = SCENE_ID): {
    result: ReturnType<typeof useSceneTree>
    unmount: () => void
} {
    let result!: ReturnType<typeof useSceneTree>
    const container = document.createElement('div')
    document.body.appendChild(container)
    let root!: Root
    const Probe: React.FC = () => {
        result = useSceneTree({ cm, sceneId })
        return null
    }
    act(() => {
        root = createRoot(container)
        root.render(React.createElement(Probe))
    })
    return {
        get result() { return result },
        unmount() {
            act(() => { root.unmount() })
            document.body.removeChild(container)
        },
    }
}

/** Mount and wait for the initial getSceneTree refetch to settle. */
async function mountReady(cm: any): Promise<ReturnType<typeof mountHook>> {
    const h = mountHook(cm)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    return h
}

/**
 * The clipboard lives in the main process now, so copy/paste routes
 * renderer -> main -> worker. Stub both directions: WRITE accepts, READ
 * hands back a renderer payload.
 */
const CLIP_BYTES = new Uint8Array([1, 2, 3])
function stubClipboardApi(): void {
    setupElectronAPI({
        invoke: vi.fn((ch: string) => {
            if (ch === IPC.CLIPBOARD_CUEMOL_WRITE) return Promise.resolve({ ok: true })
            if (ch === IPC.CLIPBOARD_CUEMOL_READ) {
                return Promise.resolve({
                    kind: 'renderer', form: 'single', bytes: CLIP_BYTES,
                })
            }
            return Promise.resolve(undefined)
        }) as never,
    })
}

beforeEach(() => { stubClipboardApi() })
afterEach(() => { vi.clearAllMocks(); teardownElectronAPI() })

// --- Fetch / subscribe ---

describe('useSceneTree — fetch & subscribe', () => {
    it('fetches the tree on mount via getSceneTree', async () => {
        const cm = makeCm()
        const h = await mountReady(cm)
        expect(cm.invokeService).toHaveBeenCalledWith('getSceneTree', { sceneId: SCENE_ID })
        expect(h.result.tree).toEqual(MOCK_TREE)
        h.unmount()
    })

    it('subscribes to the CueMol event manager with the scene-event mask', async () => {
        const cm = makeCm()
        const h = await mountReady(cm)
        const mask = SEM_SCENE | SEM_OBJECT | SEM_RENDERER | SEM_CAMERA | SEM_STYLE
        expect(cm.addEventListener).toHaveBeenCalled()
        const [category, srcMask, , scopeId] = cm.addEventListener.mock.calls[0]
        expect(category).toBe('')
        expect(srcMask).toBe(mask)
        expect(scopeId).toBe(SCENE_ID)
        h.unmount()
    })

    it('refetches on a property change, but not when a row was only collapsed', async () => {
        const cm = makeCm()
        const h = await mountReady(cm)
        cm.invokeService.mockClear()
        vi.useFakeTimers()
        try {
            const fire = cm.addEventListener.mock.calls[0][4] as (args: unknown) => void
            const change = (propname: string): void => act(() => {
                fire({ evtType: SEM_PROPCHG, obj: { target_uid: 42, propname } })
                vi.advanceTimersByTime(EVENT_BURST_DEBOUNCE_MS)
            })
            change('ui_collapsed')
            expect(cm.invokeService).not.toHaveBeenCalled()
            change('visible')
            expect(cm.invokeService).toHaveBeenCalledWith('getSceneTree', { sceneId: SCENE_ID })
        } finally {
            vi.useRealTimers()
        }
        await act(async () => { await Promise.resolve() })
        h.unmount()
    })
})

// --- Action callback wire contracts ---

interface WireCase {
    name: string
    run: (r: ReturnType<typeof useSceneTree>) => Promise<unknown>
    channel: string
    payload: Record<string, unknown>
}

const WIRE_CASES: WireCase[] = [
    {
        name: 'toggleVisibility',
        run: (r) => { r.toggleVisibility('42'); return Promise.resolve() },
        channel: 'setNodeVisible',
        payload: { sceneId: SCENE_ID, nodeId: 42, nodeType: 'object', visible: false },
    },
    {
        name: 'deleteNode (rendGroup carries childIds)',
        run: (r) => r.deleteNode('200'),
        channel: 'deleteNode',
        payload: { sceneId: SCENE_ID, nodeId: 200, nodeType: 'rendGroup', childIds: [201] },
    },
    {
        // The clipboard payload read from main is threaded into the worker
        // call, so the paste is driven by the OS clipboard, not by state
        // the worker kept from its own copy.
        name: 'pasteNode (object target)',
        run: (r) => r.pasteNode(objectNode()),
        channel: 'pasteNode',
        payload: {
            sceneId: SCENE_ID, targetObjId: 42,
            kind: 'renderer', form: 'single', bytes: CLIP_BYTES,
        },
    },
    {
        // A renderer row pastes as a SIBLING: the destination is the object
        // it hangs off, so the copy lands beside it. This used to resolve to
        // no target at all and the paste silently did nothing.
        name: 'pasteNode (renderer target -> parent object)',
        run: (r) => r.pasteNode(rendererNode()),
        channel: 'pasteNode',
        payload: {
            sceneId: SCENE_ID, targetObjId: 42,
            kind: 'renderer', form: 'single', bytes: CLIP_BYTES,
        },
    },
    {
        // Inside a group the sibling is a group member, so the group is the
        // destination and the worker re-applies rend.group on attach.
        name: 'pasteNode (renderer inside a group -> that group)',
        run: (r) => r.pasteNode(groupChildNode()),
        channel: 'pasteNode',
        payload: {
            sceneId: SCENE_ID, targetGroupId: 200,
            kind: 'renderer', form: 'single', bytes: CLIP_BYTES,
        },
    },
    {
        // 201 is a member of group 200, which deletes it through childIds;
        // an item of its own would delete it twice.
        name: 'bulkDeleteNodes (a member selected with its group is dropped)',
        run: (r) => r.bulkDeleteNodes(['201', '200']),
        channel: 'bulkDeleteNode',
        payload: {
            sceneId: SCENE_ID,
            items: [{ nodeId: 200, nodeType: 'rendGroup', childIds: [201] }],
        },
    },
]

describe('useSceneTree — action callback wire contracts', () => {
    for (const tc of WIRE_CASES) {
        it(`${tc.name} routes to invokeService('${tc.channel}', ...)`, async () => {
            const cm = makeCm()
            const h = await mountReady(cm)
            cm.invokeService.mockClear()
            await act(async () => { await tc.run(h.result) })
            const call = cm.invokeService.mock.calls.find(
                (c: unknown[]) => c[0] === tc.channel,
            )
            expect(call, `expected an invokeService('${tc.channel}') call`).toBeTruthy()
            expect(call[1]).toEqual(tc.payload)
            h.unmount()
        })
    }
})

// --- Selection state ---

describe('useSceneTree — selection state', () => {
    it('setSelectedId sets the primary id and a singleton set; "" clears the selection', async () => {
        const cm = makeCm()
        const h = await mountReady(cm)
        act(() => { h.result.setSelectedId('42') })
        expect(h.result.selectedId).toBe('42')
        expect(h.result.selectedIds).toEqual(new Set(['42']))
        act(() => { h.result.setSelectedId('') })
        expect(h.result.selectedId).toBe('')
        expect(h.result.selectedIds.size).toBe(0)
        h.unmount()
    })

    it('toggleInSelection extends and removes set membership', async () => {
        const cm = makeCm()
        const h = await mountReady(cm)
        act(() => { h.result.setSelectedId('42') })
        act(() => { h.result.toggleInSelection('100') })
        expect(h.result.selectedIds).toEqual(new Set(['42', '100']))
        act(() => { h.result.toggleInSelection('100') })
        expect(h.result.selectedIds).toEqual(new Set(['42']))
        h.unmount()
    })

    it('selectRangeTo works upwards from the anchor too', async () => {
        const cm = makeCm()
        const h = await mountReady(cm)
        const visible = ['a', 'b', 'c', 'd', 'e']
        act(() => { h.result.setSelectedId('d') })
        act(() => { h.result.selectRangeTo('b', visible) })
        expect(h.result.selectedIds).toEqual(new Set(['b', 'c', 'd']))
        h.unmount()
    })

    it('selectRangeTo re-extends from the same anchor, replacing the previous range', async () => {
        // Finder parity: the anchor does not move, so shrinking the range
        // deselects the rows that fell outside it.
        const cm = makeCm()
        const h = await mountReady(cm)
        const visible = ['a', 'b', 'c', 'd', 'e']
        act(() => { h.result.setSelectedId('b') })
        act(() => { h.result.selectRangeTo('e', visible) })
        expect(h.result.selectedIds).toEqual(new Set(['b', 'c', 'd', 'e']))
        act(() => { h.result.selectRangeTo('c', visible) })
        expect(h.result.selectedIds).toEqual(new Set(['b', 'c']))
        h.unmount()
    })

    it('selectRangeTo with additive unions the range instead of replacing', async () => {
        const cm = makeCm()
        const h = await mountReady(cm)
        const visible = ['a', 'b', 'c', 'd', 'e']
        act(() => { h.result.setSelectedId('a') })
        act(() => { h.result.toggleInSelection('e') })
        expect(h.result.selectedIds).toEqual(new Set(['a', 'e']))
        // Anchor is now 'e' (toggle moves the primary); extend back to 'c'.
        act(() => { h.result.selectRangeTo('c', visible, true) })
        expect(h.result.selectedIds).toEqual(new Set(['a', 'c', 'd', 'e']))
        h.unmount()
    })

    it('selectRangeTo is a no-op when either end is not visible', async () => {
        // e.g. the anchor's row was collapsed away -- the caller falls back
        // to a plain click rather than selecting a bogus range.
        const cm = makeCm()
        const h = await mountReady(cm)
        act(() => { h.result.setSelectedId('b') })
        act(() => { h.result.selectRangeTo('d', ['c', 'd', 'e']) })
        expect(h.result.selectedIds).toEqual(new Set(['b']))
        act(() => { h.result.selectRangeTo('zz', ['a', 'b', 'c']) })
        expect(h.result.selectedIds).toEqual(new Set(['b']))
        h.unmount()
    })

    it('selectedHasOps reflects the selected node type', async () => {
        const cm = makeCm()
        const h = await mountReady(cm)
        act(() => { h.result.setSelectedId('42') })
        // object: focus / delete / property / add all enabled
        expect(h.result.selectedHasOps).toEqual({
            focus: true, delete: true, property: true, add: true,
        })
        h.unmount()
    })

    it('multi-select keeps focus and delete but disables property', async () => {
        const cm = makeCm()
        const h = await mountReady(cm)
        act(() => { h.result.setSelectedId('42') })
        act(() => { h.result.toggleInSelection('100') })
        expect(h.result.selectedHasOps.focus).toBe(true)
        expect(h.result.selectedHasOps.property).toBe(false)
        expect(h.result.selectedHasOps.delete).toBe(true)
        h.unmount()
    })
})
