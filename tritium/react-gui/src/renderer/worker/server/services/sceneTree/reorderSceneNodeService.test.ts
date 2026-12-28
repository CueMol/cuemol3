import { describe, it, expect, vi } from 'vitest'
import { services } from '@renderer/worker/server/services/sceneTree/sceneTree.service'
import { moveNodeTo } from '@renderer/worker/server/services/sceneTree/reorderSceneNode'
import { recordOp, recordPropWrite } from '@renderer/worker/server/actions/serviceOps'
import { fakeObject, fakeRenderer, fakeScene, makeWorkerCtx } from '@renderer/worker/testing'

// Replaced whole: the real module imports the op catalogue, which imports
// these services back, so a partial mock would hand them the original.
vi.mock('@renderer/worker/server/actions/serviceOps', () => ({
    recordOp: vi.fn(),
    recordPropWrite: vi.fn(),
}))

interface SceneFixtureOpts {
    /** ui_order of the renderers (uid 100, 101, ...) of the first object. */
    rendOrders?: number[]
    /** ui_order of the objects (uid 10, 11, ...). */
    objOrders?: number[]
}

function makeFixture({ rendOrders = [], objOrders = [0] }: SceneFixtureOpts) {
    const rends = rendOrders.map((ui_order, i) => fakeRenderer({ uid: 100 + i, ui_order }))
    const objs = objOrders.map((ui_order, i) =>
        fakeObject({ uid: 10 + i, ui_order, renderers: i === 0 ? rends : [] }))
    const scene = fakeScene({ uid: 7, objects: objs })
    const { ctx } = makeWorkerCtx({ scenes: [scene] })
    return { ctx, scene, rends, objs }
}

describe('reorderSceneNode.service — renderer move within same parent', () => {
    it('move down by one slot (ori=1) swaps ui_order between adjacent rends', () => {
        const f = makeFixture({ rendOrders: [0, 1, 2, 3] })
        // Move rend at uid=100 (ui_order=0) AFTER uid=101 (ui_order=1).
        const res = services.reorderSceneNode(f.ctx, {
            kind: 'renderer',
            sceneId: 7,
            sourceId: 100,
            destObjId: 10,
            destGroupName: '',
            targetId: 101,
            ori: 1,
        })
        expect(res.ok).toBe(true)
        // Single swap: rend0.ui_order <-> rend1.ui_order
        expect(f.rends[0].ui_order).toBe(1)
        expect(f.rends[1].ui_order).toBe(0)
        expect(f.rends[2].ui_order).toBe(2)
        expect(f.scene.undo.committed).toEqual(['Reorder renderers'])
    })

    it('move up across two slots (ori=-1) bubbles ui_order all the way', () => {
        const f = makeFixture({ rendOrders: [0, 1, 2, 3] })
        // Move rend at uid=103 (ui_order=3) BEFORE uid=100 (ui_order=0).
        const res = services.reorderSceneNode(f.ctx, {
            kind: 'renderer',
            sceneId: 7,
            sourceId: 103,
            destObjId: 10,
            destGroupName: '',
            targetId: 100,
            ori: -1,
        })
        expect(res.ok).toBe(true)
        // After bubble: source lands at ui_order=0, others shifted down.
        const orders = f.rends.map((r) => r.ui_order)
        // [3]->0, [0]->1, [1]->2, [2]->3
        expect(orders).toEqual([1, 2, 3, 0])
    })

    it('moving a middle row up stops at the target, leaving the rows below it alone', () => {
        // Once moved every row up to the end of the list.
        const f = makeFixture({ rendOrders: [0, 1, 2, 3] })
        services.reorderSceneNode(f.ctx, {
            kind: 'renderer', sceneId: 7, sourceId: 102, destObjId: 10, destGroupName: '', targetId: 100, ori: -1,
        })
        expect(f.rends.map((r) => r.ui_order)).toEqual([1, 2, 0, 3])
    })

    it('move_node moves by places from where the node is, stopping at the ends, and takes one destination', () => {
        const f = makeFixture({ rendOrders: [0, 1, 2, 3] })
        const move = (dest: { by: number | null; to: number | null; end: 'top' | 'bottom' | null }) =>
            moveNodeTo(f.ctx, { sceneId: 7, nodeId: 102, nodeType: 'renderer', dest })
        const orders = () => f.rends.map((r) => r.ui_order)

        expect(move({ by: -1, to: null, end: null })).toEqual({ ok: true })
        expect(orders()).toEqual([0, 2, 1, 3])
        expect(move({ by: 9, to: null, end: null })).toEqual({ ok: true })
        expect(orders()).toEqual([0, 1, 3, 2])
        expect(move({ by: 1, to: 2, end: null })).toEqual({ ok: false, error: 'Give exactly one of by, to or end.' })
    })
})

describe('reorderSceneNode.service — renderer cross-group move', () => {
    it('moving into a group sets rend.group BEFORE the bubble-sort', () => {
        const f = makeFixture({ rendOrders: [0, 1, 2] })
        const res = services.reorderSceneNode(f.ctx, {
            kind: 'renderer',
            sceneId: 7,
            sourceId: 100,
            destObjId: 10,
            destGroupName: 'grpA',
            targetId: 102,
            ori: 1,
        })
        expect(res.ok).toBe(true)
        expect(f.rends[0].group).toBe('grpA')
        // Bubble down: 0 -> 2 swapping with 1 then 2.
        const orders = f.rends.map((r) => r.ui_order)
        expect(orders).toEqual([2, 0, 1])
    })

    it('drop INTO empty rendGroup (sourceId === targetId) updates group only, no slot swap', () => {
        const f = makeFixture({ rendOrders: [0, 1] })
        const res = services.reorderSceneNode(f.ctx, {
            kind: 'renderer',
            sceneId: 7,
            sourceId: 100,
            destObjId: 10,
            destGroupName: 'grpA',
            targetId: 100,
            ori: 0,
        })
        expect(res.ok).toBe(true)
        expect(f.rends[0].group).toBe('grpA')
        // ui_order unchanged.
        expect(f.rends[0].ui_order).toBe(0)
        expect(f.rends[1].ui_order).toBe(1)
    })

    it('refuses to put a group in a group, opening no transaction', () => {
        const groups = [
            fakeRenderer({ uid: 50, type: '*group', name: 'grpA', ui_order: 0 }),
            fakeRenderer({ uid: 51, type: '*group', name: 'grpB', ui_order: 1 }),
        ]
        const scene = fakeScene({ uid: 7, objects: [fakeObject({ uid: 10, renderers: groups })] })
        const { ctx } = makeWorkerCtx({ scenes: [scene] })
        const res = services.reorderSceneNode(ctx, {
            kind: 'renderer', sceneId: 7, sourceId: 51, destObjId: 10, destGroupName: 'grpA', targetId: 50, ori: 0,
        })
        expect(res).toMatchObject({ ok: false, code: 'unsupported' })
        expect(groups[1].group).toBe('')
        expect(scene.undo.started).toEqual([])
    })
})

describe('reorderSceneNode.service — object reorder', () => {
    it('move object down (ori=1) swaps ui_order with adjacent obj', () => {
        const f = makeFixture({ objOrders: [0, 1, 2] })
        const res = services.reorderSceneNode(f.ctx, {
            kind: 'object',
            sceneId: 7,
            sourceId: 10,
            targetId: 11,
            ori: 1,
        })
        expect(res.ok).toBe(true)
        const orders = f.objs.map((o) => o.ui_order)
        expect(orders).toEqual([1, 0, 2])
        expect(f.scene.undo.committed).toEqual(['Reorder objects'])
    })

    it('rejects when source equals target', () => {
        const f = makeFixture({ objOrders: [0, 1] })
        const res = services.reorderSceneNode(f.ctx, {
            kind: 'object',
            sceneId: 7,
            sourceId: 10,
            targetId: 10,
            ori: 1,
        })
        expect(res.ok).toBe(false)
        expect(f.scene.undo.started).toEqual([])
    })

    it('rejects when source object is missing', () => {
        const f = makeFixture({ objOrders: [0, 1] })
        const res = services.reorderSceneNode(f.ctx, {
            kind: 'object',
            sceneId: 7,
            sourceId: 999,
            targetId: 10,
            ori: 1,
        })
        expect(res.ok).toBe(false)
    })
})

describe('reorderSceneNode.service -- recorded ops', () => {
    // A move is recorded by the places the node went, not by the sibling it
    // was dropped near; a change of group is a property write of its own.
    it('records move_node by the places moved, a group change as a write of `group`, and nothing for a drop in place', () => {
        vi.mocked(recordOp).mockClear()
        vi.mocked(recordPropWrite).mockClear()

        const o = makeFixture({ objOrders: [0, 1, 2] })
        services.reorderSceneNode(o.ctx, { kind: 'object', sceneId: 7, sourceId: 10, targetId: 12, ori: 1 })
        // Just before the next object: already there.
        const still = makeFixture({ objOrders: [0, 1, 2] })
        services.reorderSceneNode(still.ctx, { kind: 'object', sceneId: 7, sourceId: 10, targetId: 11, ori: -1 })

        const rend = { kind: 'renderer', sceneId: 7, destObjId: 10 } as const
        const r = makeFixture({ rendOrders: [0, 1, 2, 3] })
        services.reorderSceneNode(r.ctx, { ...rend, sourceId: 103, destGroupName: 'grpA', targetId: 101, ori: -1 })
        // Into a group with no slot to take: the group only.
        services.reorderSceneNode(r.ctx, { ...rend, sourceId: 100, destGroupName: 'grpA', targetId: 100, ori: 0 })

        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [7, 'move_node', { nodeId: 10, nodeType: 'object', by: 2, to: null, end: null }, ['nodeId']],
            [7, 'move_node', { nodeId: 103, nodeType: 'renderer', by: -2, to: null, end: null }, ['nodeId']],
        ])
        expect(vi.mocked(recordPropWrite).mock.calls.map((c) => c.slice(1))).toEqual([
            [7, { nodeType: 'renderer', nodeId: 103, propName: 'group', op: 'set', value: 'grpA' }],
            [7, { nodeType: 'renderer', nodeId: 100, propName: 'group', op: 'set', value: 'grpA' }],
        ])
    })
})
