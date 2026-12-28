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
import { recordDeleteNode, recordOp } from '@renderer/worker/server/actions/serviceOps'
import { fakeObject, fakeRenderer, fakeScene, fakeView, makeWorkerCtx, type FakeObject } from '@renderer/worker/testing'

function makeCtx(...objects: FakeObject[]) {
    const view = fakeView({ uid: 2 })
    const scene = fakeScene({ uid: 1, objects, views: [view] })
    const { ctx } = makeWorkerCtx({ scenes: [scene] })
    return { ctx, scene, view }
}

describe('sceneOps service', () => {
    describe('focusOnNode', () => {
        it('refuses a missing scene, an object that cannot frame itself and a node kind with no focus', () => {
            const noScene = makeWorkerCtx({ views: [fakeView({ uid: 1 })] })
            expect(services.focusOnNode(noScene.ctx, {
                sceneId: 1, viewId: 1, nodeId: 10, nodeType: 'object',
            })).toMatchObject({ ok: false, code: 'not-found' })

            const { ctx } = makeCtx(fakeObject({ uid: 10, className: 'MolSurfObj' }))
            expect(services.focusOnNode(ctx, {
                sceneId: 1, viewId: 2, nodeId: 10, nodeType: 'object',
            })).toMatchObject({ ok: false, code: 'unsupported' })
            expect(services.focusOnNode(ctx, {
                sceneId: 1, viewId: 2, nodeId: 1, nodeType: 'scene',
            })).toMatchObject({ ok: false, code: 'unsupported' })
        })

        it('calls obj.fitView(view, false) for object node when fitView exists', () => {
            const mol = fakeObject({ uid: 10 })
            const { ctx, view } = makeCtx(mol)
            const res = services.focusOnNode(ctx, {
                sceneId: 1, viewId: 2, nodeId: 10, nodeType: 'object',
            })
            expect(res.ok).toBe(true)
            expect(mol.fitView).toHaveBeenCalledWith(view, false)
        })

        // ChimeraX fits to what is displayed: a hidden renderer's atoms do
        // not count, and an unset selection (empty text) means every atom,
        // not none -- joining it as "()" would be a broken expression.
        it('fits a molecule to the atoms its shown renderers draw', () => {
            const drawing = (sel: string, visible: boolean) => {
                const rend = fakeRenderer({ visible })
                rend.sel = { toString: () => sel }
                return rend
            }
            const fitView2 = vi.fn()
            const mol = fakeObject({
                uid: 10,
                renderers: [drawing('chain A', true), drawing('', false)],
                extra: { fitView2, getFitBoxJSON: () => '{"min":[0,0,0],"max":[1,1,1]}' },
            })
            const { ctx, view } = makeCtx(mol)
            services.focusOnNode(ctx, { sceneId: 1, viewId: 2, nodeId: 10, nodeType: 'object' })
            expect(fitView2).toHaveBeenLastCalledWith(view, { expr: '(chain A)' })

            mol.attachRenderer(drawing('', true))
            services.focusOnNode(ctx, { sceneId: 1, viewId: 2, nodeId: 10, nodeType: 'object' })
            expect(fitView2).toHaveBeenLastCalledWith(view, { expr: '*' })
            expect(mol.fitView).not.toHaveBeenCalled()
        })

        it('uses fitView2(view, rend.sel) when renderer has both sel and client.fitView2', () => {
            const fitView2 = vi.fn()
            const rend = fakeRenderer({ uid: 100 })
            rend.sel = { __sel: true }
            const { ctx, view } = makeCtx(fakeObject({ renderers: [rend], extra: { fitView2 } }))
            const res = services.focusOnNode(ctx, {
                sceneId: 1, viewId: 2, nodeId: 100, nodeType: 'renderer',
            })
            expect(res.ok).toBe(true)
            expect(fitView2).toHaveBeenCalledWith(view, rend.sel)
        })

        it('falls back to view.setViewCenter when renderer has has_center but no fitView', () => {
            const pos = { __pos: true }
            const rend = fakeRenderer({ uid: 100, extra: { getCenter: () => pos } })
            // Not a molecule: the object has no fitView.
            const { ctx, view } = makeCtx(fakeObject({ className: 'MolSurfObj', renderers: [rend] }))
            const res = services.focusOnNode(ctx, {
                sceneId: 1, viewId: 2, nodeId: 100, nodeType: 'renderer',
            })
            expect(res.ok).toBe(true)
            expect(view.setViewCenter).toHaveBeenCalledWith(pos)
        })

        // The action log replays this op by name, so the name and the
        // arguments are a wire format. `record: false` is how focusOnNodes
        // and focusAllViewsOnNode keep their own row to one op.
        it('records focus_node with the node and its kind, unless the caller records', () => {
            const { ctx } = makeCtx(fakeObject({ uid: 10 }))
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
            const { ctx } = makeCtx(fakeObject({ uid: 10 }))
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
            const mol = fakeObject({ uid: 10, name: 'mol1', renderers: [fakeRenderer({ uid: 100, name: 'rend1' })] })
            const { ctx, scene } = makeCtx(mol)
            expect(services.deleteNode(ctx, {
                sceneId: 1, nodeId: 100, nodeType: 'renderer',
            }).ok).toBe(true)
            expect(mol.destroyRenderer).toHaveBeenCalledWith(100)
            expect(services.deleteNode(ctx, {
                sceneId: 1, nodeId: 10, nodeType: 'object',
            }).ok).toBe(true)
            expect(scene.destroyObject).toHaveBeenCalledWith(10)
            expect(scene.undo.committed).toEqual(['Delete renderer: mol1/rend1', 'Destroy object mol1'])
        })

        it('destroys rendGroup children then the group itself in a single txn', () => {
            const mol = fakeObject({ name: 'mol1', renderers: [fakeRenderer({ uid: 50, type: '*group', name: 'g1' })] })
            const { ctx, scene } = makeCtx(mol)
            const res = services.deleteNode(ctx, {
                sceneId: 1, nodeId: 50, nodeType: 'rendGroup', childIds: [101, 102],
            })
            expect(res.ok).toBe(true)
            expect(mol.destroyRenderer.mock.calls.map((c) => c[0])).toEqual([101, 102, 50])
            expect(scene.undo.started).toEqual(['Delete rend group: mol1/g1'])
            expect(scene.undo.committed).toEqual(scene.undo.started)
        })

        it('returns ok:false for the scene node', () => {
            const { ctx } = makeCtx()
            expect(services.deleteNode(ctx, {
                sceneId: 1, nodeId: 1, nodeType: 'scene',
            }).ok).toBe(false)
        })

        it('records a delete once, and nothing for one it refuses', () => {
            const { ctx } = makeCtx(fakeObject({ uid: 10 }))
            vi.mocked(recordDeleteNode).mockClear()
            expect(services.deleteNode(ctx, { sceneId: 1, nodeId: 999, nodeType: 'object' }).ok).toBe(false)
            expect(recordDeleteNode).not.toHaveBeenCalled()
            expect(services.deleteNode(ctx, { sceneId: 1, nodeId: 10, nodeType: 'object' }).ok).toBe(true)
            expect(recordDeleteNode).toHaveBeenCalledTimes(1)
        })
    })

    describe('renameNode', () => {
        it.each(['object', 'renderer'] as const)('assigns the trimmed name to an %s in a "Rename to" txn', (nodeType) => {
            const rend = fakeRenderer({ uid: 100, name: 'before' })
            const mol = fakeObject({ uid: 10, name: 'before', renderers: [rend] })
            const node = nodeType === 'object' ? mol : rend
            const { ctx, scene } = makeCtx(mol)
            const res = services.renameNode(ctx, {
                sceneId: 1, nodeId: node.uid, nodeType, newName: '  spaced  ',
            })
            expect(res.ok).toBe(true)
            expect(scene.undo.committed).toEqual(['Rename to spaced'])
            expect(node.sets.name).toHaveBeenCalledWith('spaced')
        })

        it('rejects empty / whitespace-only names', () => {
            const mol = fakeObject({ uid: 10, name: 'old' })
            const { ctx, scene } = makeCtx(mol)
            const res = services.renameNode(ctx, {
                sceneId: 1, nodeId: 10, nodeType: 'object', newName: '   ',
            })
            expect(res.ok).toBe(false)
            expect(scene.undo.started).toEqual([])
            expect(mol.sets.name).not.toHaveBeenCalled()
        })

        it('renames rendGroup and re-assigns each member group string in one txn', () => {
            const grp = fakeRenderer({ uid: 50, type: '*group', name: 'oldGrp' })
            const child = fakeRenderer({ uid: 100, group: 'oldGrp' })
            const other = fakeRenderer({ uid: 101 })
            const { ctx, scene } = makeCtx(fakeObject({ renderers: [grp, child, other] }))
            const res = services.renameNode(ctx, {
                sceneId: 1, nodeId: 50, nodeType: 'rendGroup', newName: 'newGrp',
            })
            expect(res.ok).toBe(true)
            // Single txn, UXP onRenameRendGrp label.
            expect(scene.undo.started).toEqual(['Change rend group name: newGrp'])
            expect(scene.undo.committed).toEqual(scene.undo.started)
            expect(grp.sets.name).toHaveBeenCalledWith('newGrp')
            // Member matched by OLD group name follows; unrelated sibling stays.
            expect(child.sets.group).toHaveBeenCalledWith('newGrp')
            expect(other.sets.group).not.toHaveBeenCalled()
        })

        it('rejects rendGroup rename when another renderer holds the name scene-wide', () => {
            const grp = fakeRenderer({ uid: 50, type: '*group', name: 'oldGrp' })
            const { ctx, scene } = makeCtx(
                fakeObject({ renderers: [grp] }),
                fakeObject({ renderers: [fakeRenderer({ uid: 60, name: 'taken' })] }),
            )
            const res = services.renameNode(ctx, {
                sceneId: 1, nodeId: 50, nodeType: 'rendGroup', newName: 'taken',
            })
            expect(res.ok).toBe(false)
            expect(scene.undo.started).toEqual([])
            expect(grp.sets.name).not.toHaveBeenCalled()
        })

        it('allows rendGroup rename when getRendByName resolves to the group itself', () => {
            const grp = fakeRenderer({ uid: 50, type: '*group', name: 'oldGrp' })
            const { ctx } = makeCtx(fakeObject({ renderers: [grp] }))
            const res = services.renameNode(ctx, {
                sceneId: 1, nodeId: 50, nodeType: 'rendGroup', newName: 'oldGrp',
            })
            expect(res.ok).toBe(true)
            expect(grp.sets.name).toHaveBeenCalledWith('oldGrp')
        })

        it('renames the scene via scene.setName under undo txn', () => {
            const { ctx, scene } = makeCtx()
            const res = services.renameNode(ctx, {
                sceneId: 1, nodeId: 1, nodeType: 'scene', newName: 'My Scene',
            })
            expect(res.ok).toBe(true)
            expect(scene.undo.committed).toEqual(['Rename to My Scene'])
            // Scene.name is read-only at the .qif level, so the worker
            // calls setName(name) rather than assigning to .name.
            expect(scene.setName).toHaveBeenCalledWith('My Scene')
        })
    })
})
