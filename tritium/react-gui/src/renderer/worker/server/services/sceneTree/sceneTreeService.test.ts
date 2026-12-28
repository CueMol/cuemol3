import { describe, it, expect, vi } from 'vitest'

// Replaced whole: the real module imports the op catalogue, which imports
// these services back, so a partial mock would hand them the original.
vi.mock('@renderer/worker/server/actions/serviceOps', () => ({ recordOp: vi.fn() }))

import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { services } from '@renderer/worker/server/services/sceneTree/sceneTree.service'
import { parseSceneTreeJSON } from '@renderer/worker/shared/sceneTreeTypes'
import { fakeObject, fakeRenderer, fakeScene, makeWorkerCtx, okOf, type FakeRenderer } from '@renderer/worker/testing'

/** Scene 1 with one object (uid 10) carrying `renderers`. */
function makeCtx(...renderers: FakeRenderer[]) {
    const obj = fakeObject({ uid: 10, renderers })
    const scene = fakeScene({ uid: 1, objects: [obj] })
    const { ctx } = makeWorkerCtx({ scenes: [scene] })
    return { ctx, scene, obj }
}

describe('parseSceneTreeJSON', () => {
    it('returns null for malformed JSON', () => {
        expect(parseSceneTreeJSON('not json')).toBeNull()
    })

    it('returns null for empty array', () => {
        expect(parseSceneTreeJSON('[]')).toBeNull()
    })

    it('propagates effectiveVisible from invisible ancestor object', () => {
        const json = JSON.stringify([
            { name: 'Scene1', type: '', ID: 1 },
            {
                name: 'mol1', type: 'PDBMol', ID: 10, visible: false,
                rends: [
                    { name: 'r1', type: 'cartoon', ID: 100, visible: true },
                ],
            },
        ])
        const tree = parseSceneTreeJSON(json)
        const obj = tree!.children[0]
        expect(obj.visible).toBe(false)
        expect(obj.effectiveVisible).toBe(false)
        // own visible=true but ancestor invisible -> effectiveVisible=false
        expect(obj.children[0].visible).toBe(true)
        expect(obj.children[0].effectiveVisible).toBe(false)
    })
})

describe('sceneTree service', () => {
    describe('getSceneTree', () => {
        it('returns parsed tree with a synthesized styleRoot when scene exists', () => {
            const { ctx } = makeCtx()
            const res = okOf(services.getSceneTree(ctx, { sceneId: 1 }))
            expect(res.ok).toBe(true)
            expect(res.tree?.id).toBe(1)
            // Only the objects: cameras and style sets have panes of their own.
            const types = res.tree?.children.map((c) => c.type)
            expect(types).toEqual(['object'])
        })

        it('returns ok:false when JSON parse fails', () => {
            const { ctx, scene } = makeCtx()
            scene.getSceneDataJSON.mockReturnValue('not valid json')
            const res = services.getSceneTree(ctx, { sceneId: 1 })
            expect(res.ok).toBe(false)
        })
    })

    describe('setNodeVisible', () => {
        it('rejects scene nodes (no visibility flag)', () => {
            const { ctx, obj } = makeCtx()
            const res = services.setNodeVisible(ctx, {
                sceneId: 1, nodeId: 1, nodeType: 'scene', visible: false,
            })
            expect(res.ok).toBe(false)
            expect(obj.sets.visible).not.toHaveBeenCalled()
        })

        it('writes the flag on an object or a renderer in a "Hide" / "Show" txn and records set_visible', () => {
            const rend = fakeRenderer({ uid: 100 })
            const { ctx, scene, obj } = makeCtx(rend)
            vi.mocked(recordOp).mockClear()
            expect(services.setNodeVisible(ctx, {
                sceneId: 1, nodeId: 10, nodeType: 'object', visible: false,
            }).ok).toBe(true)
            expect(obj.sets.visible).toHaveBeenCalledWith(false)
            expect(rend.sets.visible).not.toHaveBeenCalled()

            expect(services.setNodeVisible(ctx, {
                sceneId: 1, nodeId: 100, nodeType: 'renderer', visible: true,
            }).ok).toBe(true)
            expect(rend.sets.visible).toHaveBeenCalledWith(true)
            expect(scene.undo.committed).toEqual(['Hide', 'Show'])

            // The action log replays the op by name, so this is a wire format.
            expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(2))).toEqual([
                ['set_visible', { nodeId: 10, nodeType: 'object', visible: false }, ['nodeId']],
                ['set_visible', { nodeId: 100, nodeType: 'renderer', visible: true }, ['nodeId']],
            ])
        })

        it('cascades rendGroup visibility to name-matched members in one "Change group visibility" txn', () => {
            const grp = fakeRenderer({ uid: 50, type: '*group', name: 'grp1' })
            const child = fakeRenderer({ uid: 100, group: 'grp1' })
            const other = fakeRenderer({ uid: 101 })
            const { ctx, scene } = makeCtx(grp, child, other)
            const res = services.setNodeVisible(ctx, {
                sceneId: 1, nodeId: 50, nodeType: 'rendGroup', visible: false,
            })
            expect(res.ok).toBe(true)
            // Single txn covering group + members; label matches UXP
            // toggleVisibleRendGrp.
            expect(scene.undo.started).toEqual(['Change group visibility'])
            expect(scene.undo.committed).toEqual(scene.undo.started)
            expect(grp.sets.visible).toHaveBeenCalledWith(false)
            expect(child.sets.visible).toHaveBeenCalledWith(false)
            // Sibling renderer not in the group stays untouched.
            expect(other.sets.visible).not.toHaveBeenCalled()
        })
    })

    describe('setNodeUiCollapsed', () => {
        it('writes ui_collapsed on a rendGroup (getRenderer) or an object (getObject) with NO undo txn', () => {
            const grp = fakeRenderer({ uid: 50, type: '*group', extra: { ui_collapsed: false } })
            const { ctx, scene, obj } = makeCtx(grp)

            expect(services.setNodeUiCollapsed(ctx, {
                sceneId: 1, nodeId: 50, nodeType: 'rendGroup', collapsed: true,
            }).ok).toBe(true)
            expect(scene.getRenderer).toHaveBeenCalledWith(50)
            expect(grp.ui_collapsed).toBe(true)
            expect(obj.sets.ui_collapsed).not.toHaveBeenCalled()

            expect(services.setNodeUiCollapsed(ctx, {
                sceneId: 1, nodeId: 10, nodeType: 'object', collapsed: false,
            }).ok).toBe(true)
            expect(scene.getObject).toHaveBeenCalledWith(10)
            expect(obj.sets.ui_collapsed).toHaveBeenCalledWith(false)
            // UXP onTwistyClick parity: a collapse is not an edit.
            expect(scene.undo.started).toEqual([])
        })
    })
})
