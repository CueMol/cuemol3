import { describe, it, expect, vi } from 'vitest'
import { services } from '@renderer/worker/server/services/rend/rend.service'
import { fakeObject, fakeRenderer, fakeScene, makeWorkerCtx, okOf } from '@renderer/worker/testing'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'

vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    recordOp: vi.fn(),
}))

interface FixtureOpts {
    /** Scene-wide renderer names already present (drives uniq-name + reject). */
    existingRends?: string[]
}

function makeFixture({ existingRends = [] }: FixtureOpts = {}) {
    const obj = fakeObject({ uid: 2, rendererDefaults: { uid: 333 } })
    // On another object: the names are taken scene-wide.
    const other = fakeObject({ uid: 3, renderers: existingRends.map((name) => fakeRenderer({ name })) })
    const scene = fakeScene({ uid: 1, objects: [obj, other] })
    const { ctx } = makeWorkerCtx({ scenes: [scene] })
    return { ctx, scene, obj }
}

describe('createRendererGroup.service', () => {
    it('auto-generates "group1" when name is omitted and scene has no groups', () => {
        const f = makeFixture()
        vi.mocked(recordOp).mockClear()
        const res = services.createRendererGroup(f.ctx, { sceneId: 1, objId: 2 })

        expect(res).toEqual({ ok: true, newRendId: 333, newName: 'group1' })
        expect(f.obj.createRenderer).toHaveBeenCalledWith('*group')
        expect(f.obj.renderers[0].sets.name).toHaveBeenCalledWith('group1')
        expect(f.scene.undo.committed).toEqual(['Create renderer group: group1'])
        // The action log gets create_group with the name that was generated.
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(2))).toEqual([
            ['create_group', { objId: 2, name: 'group1' }, ['objId']],
        ])
    })

    it('auto-generates the next free groupN when group1/group2 are taken', () => {
        const f = makeFixture({ existingRends: ['group1', 'group2'] })
        const res = okOf(services.createRendererGroup(f.ctx, { sceneId: 1, objId: 2 }))

        expect(res.ok).toBe(true)
        expect(res.newName).toBe('group3')
        expect(f.obj.renderers[0].sets.name).toHaveBeenCalledWith('group3')
        expect(f.scene.undo.committed).toEqual(['Create renderer group: group3'])
    })

    it('accepts a user-supplied name and uses it, trimmed', () => {
        const f = makeFixture({ existingRends: ['group1'] })
        const res = okOf(services.createRendererGroup(f.ctx, {
            sceneId: 1, objId: 2, name: '  myGroup  ',
        }))

        expect(res.ok).toBe(true)
        expect(res.newName).toBe('myGroup')
        expect(f.obj.renderers[0].sets.name).toHaveBeenCalledWith('myGroup')
        expect(f.scene.undo.committed).toEqual(['Create renderer group: myGroup'])
    })

    it('rejects a user-supplied name that is already taken scene-wide', () => {
        const f = makeFixture({ existingRends: ['conflict'] })
        const res = services.createRendererGroup(f.ctx, {
            sceneId: 1, objId: 2, name: 'conflict',
        })

        expect(res).toMatchObject({ ok: false })
        expect(f.obj.createRenderer).not.toHaveBeenCalled()
        expect(f.scene.undo.started).toEqual([])
    })
})
