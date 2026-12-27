import { describe, it, expect, vi } from 'vitest'

// A selection is its expression here, so a test can read what was fitted.
vi.mock('@renderer/worker/server/services/helpers/makeSel', () => ({
    makeSel: (_ctx: unknown, expr: string) => ({ expr }),
}))

// Replaced whole: the real module imports the op catalogue, which imports
// these services back, so a partial mock would hand them the original.
vi.mock('@renderer/worker/server/actions/serviceOps', () => ({
    recordOp: vi.fn(),
    recordDeleteNode: vi.fn(),
    recordRenameNode: vi.fn(),
}))

import { services } from '@renderer/worker/server/services/sceneTree/sceneTree.service'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import { viewAnimStubs } from '@renderer/worker/testing'

interface SceneOverrides {
    getObject?: ReturnType<typeof vi.fn>
    getRenderer?: ReturnType<typeof vi.fn>
    getRendByName?: ReturnType<typeof vi.fn>
    setName?: ReturnType<typeof vi.fn>
}

function makeCtx(overrides: SceneOverrides = {}) {
    const startUndoTxn = vi.fn()
    const commitUndoTxn = vi.fn()
    const rollbackUndoTxn = vi.fn()
    const mockView = {
        setViewCenter: vi.fn(),
        ...viewAnimStubs(),
    }
    const setName = overrides.setName ?? vi.fn()
    const mockScene = {
        getObject: overrides.getObject ?? vi.fn(() => null),
        getRenderer: overrides.getRenderer ?? vi.fn(() => null),
        getRendByName: overrides.getRendByName ?? vi.fn(() => null),
        destroyObject: vi.fn(() => true),
        setName,
        startUndoTxn, commitUndoTxn, rollbackUndoTxn,
    }
    const getScene = vi.fn(() => mockScene)
    const getView = vi.fn(() => mockView)
    const ctx = {
        sceMgr: { getScene, getView },
    } as unknown as WorkerContext
    return { ctx, mockScene, mockView, setName, startUndoTxn, commitUndoTxn, rollbackUndoTxn }
}

describe('sceneOps service', () => {
    describe('focusOnNode', () => {
        it('refuses a missing scene, an object that cannot frame itself and a node kind with no focus', () => {
            const noScene = {
                sceMgr: { getScene: () => null, getView: () => ({}) },
            } as unknown as WorkerContext
            expect(services.focusOnNode(noScene, {
                sceneId: 1, viewId: 1, nodeId: 10, nodeType: 'object',
            })).toMatchObject({ ok: false, code: 'not-found' })

            const { ctx } = makeCtx({ getObject: vi.fn(() => ({})) })
            expect(services.focusOnNode(ctx, {
                sceneId: 1, viewId: 2, nodeId: 10, nodeType: 'object',
            })).toMatchObject({ ok: false, code: 'unsupported' })
            expect(services.focusOnNode(ctx, {
                sceneId: 1, viewId: 2, nodeId: 1, nodeType: 'scene',
            })).toMatchObject({ ok: false, code: 'unsupported' })
        })

        it('calls obj.fitView(view, false) for object node when fitView exists', () => {
            const fitView = vi.fn()
            const mol = { fitView }
            const { ctx, mockView } = makeCtx({ getObject: vi.fn(() => mol) })
            const res = services.focusOnNode(ctx, {
                sceneId: 1, viewId: 2, nodeId: 10, nodeType: 'object',
            })
            expect(res.ok).toBe(true)
            expect(fitView).toHaveBeenCalledWith(mockView, false)
        })

        // ChimeraX fits to what is displayed: a hidden renderer's atoms do
        // not count, and an unset selection (empty text) means every atom,
        // not none -- joining it as "()" would be a broken expression.
        it('fits a molecule to the atoms its shown renderers draw', () => {
            const rends: Record<number, unknown> = {
                1: { visible: true, sel: { toString: () => 'chain A' } },
                2: { visible: false, sel: { toString: () => '' } },
                3: { visible: true, sel: { toString: () => '' } },
            }
            const fitView2 = vi.fn()
            const mol = {
                fitView: vi.fn(), fitView2, rend_uids: '1,2',
                getFitBoxJSON: () => '{"min":[0,0,0],"max":[1,1,1]}',
            }
            const { ctx, mockView, mockScene } = makeCtx({ getObject: vi.fn(() => mol) })
            ;(mockScene as unknown as { getRenderer: (uid: number) => unknown }).getRenderer = (uid: number) => rends[uid] ?? null
            services.focusOnNode(ctx, { sceneId: 1, viewId: 2, nodeId: 10, nodeType: 'object' })
            expect(fitView2).toHaveBeenLastCalledWith(mockView, { expr: '(chain A)' })

            mol.rend_uids = '1,2,3'
            services.focusOnNode(ctx, { sceneId: 1, viewId: 2, nodeId: 10, nodeType: 'object' })
            expect(fitView2).toHaveBeenLastCalledWith(mockView, { expr: '*' })
            expect(mol.fitView).not.toHaveBeenCalled()
        })

        it('uses fitView2(view, rend.sel) when renderer has both sel and client.fitView2', () => {
            const fitView2 = vi.fn()
            const sel = { __sel: true }
            const client = { fitView2 }
            const rend = { sel, getClientObj: () => client }
            const { ctx, mockView } = makeCtx({ getRenderer: vi.fn(() => rend) })
            const res = services.focusOnNode(ctx, {
                sceneId: 1, viewId: 2, nodeId: 100, nodeType: 'renderer',
            })
            expect(res.ok).toBe(true)
            expect(fitView2).toHaveBeenCalledWith(mockView, sel)
        })

        it('falls back to view.setViewCenter when renderer has has_center but no fitView', () => {
            const pos = { __pos: true }
            const rend = {
                sel: null,
                has_center: true,
                getCenter: () => pos,
                getClientObj: () => ({}),  // no fitView
            }
            const { ctx, mockView } = makeCtx({ getRenderer: vi.fn(() => rend) })
            const res = services.focusOnNode(ctx, {
                sceneId: 1, viewId: 2, nodeId: 100, nodeType: 'renderer',
            })
            expect(res.ok).toBe(true)
            expect(mockView.setViewCenter).toHaveBeenCalledWith(pos)
        })

        // The action log replays this op by name, so the name and the
        // arguments are a wire format. `record: false` is how focusOnNodes
        // and focusAllViewsOnNode keep their own row to one op.
        it('records focus_node with the node and its kind, unless the caller records', () => {
            const { ctx } = makeCtx({ getObject: vi.fn(() => ({ fitView: vi.fn() })) })
            vi.mocked(recordOp).mockClear()
            services.focusOnNode(ctx, { sceneId: 1, viewId: 2, nodeId: 10, nodeType: 'object' })
            services.focusOnNode(ctx, { sceneId: 1, viewId: 2, nodeId: 10, nodeType: 'object', record: false })
            expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(2))).toEqual([
                ['focus_node', { nodeId: 10, nodeType: 'object' }, ['nodeId']],
            ])
        })

        // One op for the whole selection, without the uids that name nothing;
        // a single node left takes the focusOnNode path but is not recorded twice.
        it('focusOnNodes records one focus_nodes with the nodes that exist, and nothing when none does', () => {
            const { ctx } = makeCtx({ getObject: vi.fn((id: number) => (id === 10 ? { fitView: vi.fn() } : null)) })
            vi.mocked(recordOp).mockClear()
            expect(services.focusOnNodes(ctx, { sceneId: 1, viewId: 2, nodeIds: [10, 999] }).ok).toBe(true)
            expect(services.focusOnNodes(ctx, { sceneId: 1, viewId: 2, nodeIds: [999] }).ok).toBe(false)
            expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(2))).toEqual([
                ['focus_nodes', { nodeIds: [10] }, ['nodeIds']],
            ])
        })
    })

    describe('deleteNode', () => {
        it('destroys an object through the scene and a renderer through its object, each under its own label', () => {
            const obj = { name: 'mol1' }
            const o = makeCtx({ getObject: vi.fn(() => obj) })
            expect(services.deleteNode(o.ctx, {
                sceneId: 1, nodeId: 10, nodeType: 'object',
            }).ok).toBe(true)
            expect(o.startUndoTxn).toHaveBeenCalledWith('Destroy object mol1')
            expect(o.mockScene.destroyObject).toHaveBeenCalledWith(10)

            const destroyRenderer = vi.fn()
            const client = { name: 'mol1', destroyRenderer }
            const rend = { name: 'rend1', getClientObj: () => client }
            const r = makeCtx({ getRenderer: vi.fn(() => rend) })
            expect(services.deleteNode(r.ctx, {
                sceneId: 1, nodeId: 100, nodeType: 'renderer',
            }).ok).toBe(true)
            expect(r.startUndoTxn).toHaveBeenCalledWith('Delete renderer: mol1/rend1')
            expect(destroyRenderer).toHaveBeenCalledWith(100)
        })

        it('destroys rendGroup children then the group itself in a single txn', () => {
            const destroyRenderer = vi.fn()
            const client = { name: 'mol1', destroyRenderer }
            const grp = { name: 'g1', getClientObj: () => client }
            const { ctx, startUndoTxn, commitUndoTxn } = makeCtx({
                getRenderer: vi.fn(() => grp),
            })
            const res = services.deleteNode(ctx, {
                sceneId: 1, nodeId: 50, nodeType: 'rendGroup', childIds: [101, 102],
            })
            expect(res.ok).toBe(true)
            expect(startUndoTxn).toHaveBeenCalledTimes(1)
            expect(destroyRenderer.mock.calls.map((c) => c[0])).toEqual([101, 102, 50])
            expect(commitUndoTxn).toHaveBeenCalledTimes(1)
        })

        it('returns ok:false for the scene node', () => {
            const { ctx } = makeCtx()
            expect(services.deleteNode(ctx, {
                sceneId: 1, nodeId: 1, nodeType: 'scene',
            }).ok).toBe(false)
        })
    })

    describe('renameNode', () => {
        it.each(['object', 'renderer'] as const)('assigns the trimmed name to an %s in a "Rename to" txn', (nodeType) => {
            const setName = vi.fn()
            const node = {
                get name() { return 'before' },
                set name(v: string) { setName(v) },
            }
            const { ctx, startUndoTxn } = makeCtx(
                nodeType === 'object' ? { getObject: vi.fn(() => node) } : { getRenderer: vi.fn(() => node) },
            )
            const res = services.renameNode(ctx, {
                sceneId: 1, nodeId: 10, nodeType, newName: '  spaced  ',
            })
            expect(res.ok).toBe(true)
            expect(startUndoTxn).toHaveBeenCalledWith('Rename to spaced')
            expect(setName).toHaveBeenCalledWith('spaced')
        })

        it('rejects empty / whitespace-only names', () => {
            const setName = vi.fn()
            const obj = {
                get name() { return 'old' },
                set name(v: string) { setName(v) },
            }
            const { ctx, startUndoTxn } = makeCtx({ getObject: vi.fn(() => obj) })
            const res = services.renameNode(ctx, {
                sceneId: 1, nodeId: 10, nodeType: 'object', newName: '   ',
            })
            expect(res.ok).toBe(false)
            expect(startUndoTxn).not.toHaveBeenCalled()
            expect(setName).not.toHaveBeenCalled()
        })

        it('renames rendGroup and re-assigns each member group string in one txn', () => {
            const setGrpName = vi.fn()
            const setChildGroup = vi.fn()
            const setOtherGroup = vi.fn()
            const clientObj = { rend_uids: '50,100,101' }
            const grp = {
                uid: 50,
                get name() { return 'oldGrp' },
                set name(v: string) { setGrpName(v) },
                getClientObj: () => clientObj,
            }
            const child = {
                uid: 100,
                get group() { return 'oldGrp' },
                set group(v: string) { setChildGroup(v) },
            }
            const other = {
                uid: 101,
                get group() { return '' },
                set group(v: string) { setOtherGroup(v) },
            }
            const getRenderer = vi.fn((uid: number) =>
                uid === 50 ? grp : uid === 100 ? child : uid === 101 ? other : null)
            const { ctx, startUndoTxn, commitUndoTxn } = makeCtx({ getRenderer })
            const res = services.renameNode(ctx, {
                sceneId: 1, nodeId: 50, nodeType: 'rendGroup', newName: 'newGrp',
            })
            expect(res.ok).toBe(true)
            // Single txn, UXP onRenameRendGrp label.
            expect(startUndoTxn).toHaveBeenCalledTimes(1)
            expect(startUndoTxn).toHaveBeenCalledWith('Change rend group name: newGrp')
            expect(setGrpName).toHaveBeenCalledWith('newGrp')
            // Member matched by OLD group name follows; unrelated sibling stays.
            expect(setChildGroup).toHaveBeenCalledWith('newGrp')
            expect(setOtherGroup).not.toHaveBeenCalled()
            expect(commitUndoTxn).toHaveBeenCalledTimes(1)
        })

        it('rejects rendGroup rename when another renderer holds the name scene-wide', () => {
            const setGrpName = vi.fn()
            const grp = {
                uid: 50,
                get name() { return 'oldGrp' },
                set name(v: string) { setGrpName(v) },
                getClientObj: () => null,
            }
            const { ctx, startUndoTxn } = makeCtx({
                getRenderer: vi.fn(() => grp),
                getRendByName: vi.fn(() => ({ uid: 60 })),
            })
            const res = services.renameNode(ctx, {
                sceneId: 1, nodeId: 50, nodeType: 'rendGroup', newName: 'taken',
            })
            expect(res.ok).toBe(false)
            expect(startUndoTxn).not.toHaveBeenCalled()
            expect(setGrpName).not.toHaveBeenCalled()
        })

        it('allows rendGroup rename when getRendByName resolves to the group itself', () => {
            const setGrpName = vi.fn()
            const grp = {
                uid: 50,
                get name() { return 'oldGrp' },
                set name(v: string) { setGrpName(v) },
                getClientObj: () => null,
            }
            const { ctx } = makeCtx({
                getRenderer: vi.fn(() => grp),
                getRendByName: vi.fn(() => grp),
            })
            const res = services.renameNode(ctx, {
                sceneId: 1, nodeId: 50, nodeType: 'rendGroup', newName: 'oldGrp',
            })
            expect(res.ok).toBe(true)
            expect(setGrpName).toHaveBeenCalledWith('oldGrp')
        })

        it('renames the scene via scene.setName under undo txn', () => {
            const { ctx, setName, startUndoTxn } = makeCtx()
            const res = services.renameNode(ctx, {
                sceneId: 1, nodeId: 1, nodeType: 'scene', newName: 'My Scene',
            })
            expect(res.ok).toBe(true)
            expect(startUndoTxn).toHaveBeenCalledWith('Rename to My Scene')
            // Scene.name is read-only at the .qif level, so the worker
            // calls setName(name) rather than assigning to .name.
            expect(setName).toHaveBeenCalledWith('My Scene')
        })
    })
})
