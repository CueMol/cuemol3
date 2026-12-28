import { describe, it, expect, vi } from 'vitest'
import { services } from '@renderer/worker/server/services/sceneTree/sceneTree.service'
import { fakeObject, fakeRenderer, fakeScene, makeWorkerCtx, okOf } from '@renderer/worker/testing'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'

// Replaced whole: the real module imports the op catalogue, which imports
// these services back, so a partial mock would hand them the original.
vi.mock('@renderer/worker/server/actions/serviceOps', () => ({
    recordOp: vi.fn(),
    recordDeleteNode: vi.fn(),
}))

/** Object 10 carrying `rends`: uid -> its state (`name` for a group, `group` for a member). */
function makeFixture(
    rends: Record<number, { visible: boolean; type?: string; name?: string; group?: string }> = {},
    objVisible = true,
) {
    const obj = fakeObject({
        uid: 10,
        visible: objVisible,
        renderers: Object.entries(rends).map(([uid, init]) => fakeRenderer({ uid: Number(uid), ...init })),
    })
    const scene = fakeScene({ uid: 7, objects: [obj] })
    const { ctx } = makeWorkerCtx({ scenes: [scene] })
    const setVisible = (uid: number) => scene.getRenderer(uid)!.sets.visible
    return { ctx, scene, obj, setVisible }
}

describe('bulkSceneNodeOps.bulkSetNodeVisible', () => {
    it('shows multiple objects + renderers under a single "Show multiple" txn', () => {
        const f = makeFixture({ 100: { visible: false }, 101: { visible: true } }, false)
        const res = services.bulkSetNodeVisible(f.ctx, {
            sceneId: 7,
            visible: true,
            items: [
                { nodeId: 10, nodeType: 'object' },
                { nodeId: 100, nodeType: 'renderer' },
                { nodeId: 101, nodeType: 'renderer' },
            ],
        })
        expect(res).toEqual({ ok: true, applied: 3 })
        expect(f.scene.undo.committed).toEqual(['Show multiple'])
        expect(f.obj.sets.visible).toHaveBeenCalledWith(true)
        expect(f.setVisible(100)).toHaveBeenCalledWith(true)
        // Already visible -> skip the property write per UXP onShowHideCmd.
        expect(f.setVisible(101)).not.toHaveBeenCalled()
    })

    it('cascades rendGroup visibility to its member renderers within the single txn', () => {
        const f = makeFixture({
            200: { visible: true, type: '*group', name: 'grp1' },
            201: { visible: true, group: 'grp1' },  // member
            202: { visible: true },                 // unrelated sibling
        })
        const res = services.bulkSetNodeVisible(f.ctx, {
            sceneId: 7,
            visible: false,
            items: [{ nodeId: 200, nodeType: 'rendGroup' }],
        })
        // applied counts selected items, not cascaded children.
        expect(res).toEqual({ ok: true, applied: 1 })
        expect(f.scene.undo.started).toEqual(['Hide multiple'])
        expect(f.setVisible(200)).toHaveBeenCalledWith(false)
        expect(f.setVisible(201)).toHaveBeenCalledWith(false)
        expect(f.setVisible(202)).not.toHaveBeenCalled()
    })

    // The log replays one set_visible per node it could address: a node that
    // already had the state is recorded, a group is one record (its members
    // follow it), and a node that is gone or has no visibility is not.
    it('records set_visible per selected node, with the state it was set to', () => {
        const f = makeFixture({
            200: { visible: true, type: '*group', name: 'grp1' }, 201: { visible: true, group: 'grp1' },
        }, false)
        vi.mocked(recordOp).mockClear()
        services.bulkSetNodeVisible(f.ctx, {
            sceneId: 7,
            visible: false,
            items: [
                { nodeId: 7, nodeType: 'scene' },
                { nodeId: 10, nodeType: 'object' },
                { nodeId: 999, nodeType: 'renderer' },
                { nodeId: 200, nodeType: 'rendGroup' },
            ],
        })
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(2))).toEqual([
            ['set_visible', { nodeId: 10, nodeType: 'object', visible: false }, ['nodeId']],
            ['set_visible', { nodeId: 200, nodeType: 'rendGroup', visible: false }, ['nodeId']],
        ])
    })

    it('rejects when all items are non-operable types', () => {
        const f = makeFixture()
        const res = services.bulkSetNodeVisible(f.ctx, {
            sceneId: 7,
            visible: true,
            items: [{ nodeId: 7, nodeType: 'scene' }],
        })
        expect(res).toMatchObject({ ok: false })
        expect(f.scene.undo.started).toEqual([])
    })
})

describe('bulkSceneNodeOps.bulkDeleteNode', () => {
    it('destroys objects + renderers + rendGroups under a single "Delete multiple" txn', () => {
        const f = makeFixture({
            100: { visible: true },
            200: { visible: true, type: '*group' },
            201: { visible: true },  // child of group 200, by childIds only
        })
        const res = services.bulkDeleteNode(f.ctx, {
            sceneId: 7,
            items: [
                { nodeId: 100, nodeType: 'renderer' },
                { nodeId: 200, nodeType: 'rendGroup', childIds: [201] },
                { nodeId: 10, nodeType: 'object' },
            ],
        })
        expect(res).toEqual({ ok: true, applied: 3 })
        expect(f.scene.undo.committed).toEqual(['Delete multiple'])
        // renderer 100 destroyed via parent obj.
        expect(f.obj.destroyRenderer).toHaveBeenCalledWith(100)
        // rendGroup 200: child 201 first, then 200 itself.
        expect(f.obj.destroyRenderer).toHaveBeenCalledWith(201)
        expect(f.obj.destroyRenderer).toHaveBeenCalledWith(200)
        // object 10 destroyed via scene.destroyObject.
        expect(f.scene.destroyObject).toHaveBeenCalledWith(10)
    })

    it('skips items that cannot be resolved but still applies the rest', () => {
        const f = makeFixture()
        const res = okOf(services.bulkDeleteNode(f.ctx, {
            sceneId: 7,
            items: [
                { nodeId: 999, nodeType: 'object' },  // not in fixture
                { nodeId: 10, nodeType: 'object' },
            ],
        }))
        expect(res.applied).toBe(1)
        expect(f.scene.destroyObject).toHaveBeenCalledTimes(1)
        expect(f.scene.destroyObject).toHaveBeenCalledWith(10)
    })
})
