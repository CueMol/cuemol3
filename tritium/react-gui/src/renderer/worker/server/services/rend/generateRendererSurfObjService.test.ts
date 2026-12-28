import { describe, it, expect, vi, beforeEach } from 'vitest'
import { services } from '@renderer/worker/server/services/rend/rend.service'
import { fakeObject, fakeRenderer, fakeScene, makeWorkerCtx, okOf } from '@renderer/worker/testing'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'

vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    recordOp: vi.fn(),
}))

interface FixtureOpts {
    /** type_name of the source renderer. Defaults to 'isosurf'. */
    typeName?: string
    /** Source renderer colormode (string, per qif enum runtime). */
    colormode?: string
    /** Source renderer color_mapname (used in multigrad branch as elepot). */
    colorMapName?: string
    /** Pre-existing object names in the scene (for uniq-name testing). */
    existingObjects?: string[]
    /** Pre-existing renderer names in the scene. */
    existingRends?: string[]
}

function makeFixture(opts: FixtureOpts = {}) {
    // What generateSurfObj returns, and the molsurf renderer made on it.
    const copyFrom = vi.fn()
    const newRend = fakeRenderer({
        uid: 777, type: 'molsurf', name: '', className: 'MolSurfRenderer', extra: { multi_grad: { copyFrom } },
    })
    const newObj = fakeObject({
        uid: 555, className: 'MolSurfObj', name: '', extra: { createRenderer: vi.fn(() => newRend) },
    })
    const srcRend = fakeRenderer({
        uid: 100, type: opts.typeName ?? 'isosurf', className: 'MapSurfRenderer',
        extra: {
            colormode: opts.colormode ?? 'solid',
            multi_grad: { __srcGrad: true },
            color_mapname: opts.colorMapName ?? 'sigma',
            defaultcolor: { __srcColor: true },
            generateSurfObj: vi.fn(() => newObj),
        },
    })
    const src = fakeObject({
        name: 'mol1',
        renderers: [srcRend, ...(opts.existingRends ?? []).map((name) => fakeRenderer({ name }))],
    })
    const scene = fakeScene({
        uid: 1, objects: [src, ...(opts.existingObjects ?? []).map((name) => fakeObject({ name }))],
    })
    const { ctx } = makeWorkerCtx({ scenes: [scene] })
    return { ctx, scene, srcRend, newObj, newRend, copyFrom }
}

const baseArgs = { sceneId: 1, rendId: 100 }

describe('generateRendererSurfObj — happy path (solid colormode)', () => {
    beforeEach(() => vi.clearAllMocks())

    it('creates new object + molsurf renderer with unique names and transfers defaultcolor', () => {
        const { ctx, scene, srcRend, newObj, newRend } = makeFixture({ colormode: 'solid' })
        const res = okOf(services.generateRendererSurfObj(ctx, baseArgs))
        expect(res.ok).toBe(true)
        expect(res.newObjId).toBe(555)
        expect(res.newRendId).toBe(777)
        expect(res.newObjName).toBe('mol1_sf')
        expect(newObj.sets.name).toHaveBeenCalledWith('mol1_sf')
        expect(scene.addObject).toHaveBeenCalledWith(newObj)
        expect(newObj.createRenderer).toHaveBeenCalledWith('molsurf')
        expect(newRend.sets.name).toHaveBeenCalledWith('molsurf')
        expect(newRend.defaultcolor).toBe(srcRend.defaultcolor)
        expect(scene.undo.committed).toEqual(['Generate surfobj'])
        // The action log gets the op that does the same, with the source renderer as a node ref.
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [1, 'create_surface_from_map', { rendId: 100 }, ['rendId']],
        ])
    })

    it('skips digit suffix on first try, then appends 1, 2, ... if name exists', () => {
        const { ctx, newObj, newRend } = makeFixture({
            existingObjects: ['mol1_sf', 'mol1_sf1'],
            existingRends: ['molsurf'],
        })
        services.generateRendererSurfObj(ctx, baseArgs)
        expect(newObj.sets.name).toHaveBeenCalledWith('mol1_sf2')
        expect(newRend.sets.name).toHaveBeenCalledWith('molsurf1')
    })
})

describe('generateRendererSurfObj — multigrad colormode', () => {
    beforeEach(() => vi.clearAllMocks())

    it('copies multi_grad and sets elepot from color_mapname', () => {
        const { ctx, srcRend, newRend, copyFrom } = makeFixture({
            colormode: 'multigrad', colorMapName: 'elepot1',
        })
        const res = services.generateRendererSurfObj(ctx, baseArgs)
        expect(res.ok).toBe(true)
        expect(newRend.colormode).toBe('multigrad')
        expect(copyFrom).toHaveBeenCalledWith(srcRend.multi_grad)
        expect(newRend.elepot).toBe('elepot1')
        // multigrad branch should NOT touch defaultcolor.
        expect(newRend).not.toHaveProperty('defaultcolor')
    })
})

describe('generateRendererSurfObj — failure modes', () => {
    beforeEach(() => vi.clearAllMocks())

    it('returns ok:false for non-isosurf renderer types', () => {
        const { ctx, srcRend } = makeFixture({ typeName: 'molsurf' })
        const res = services.generateRendererSurfObj(ctx, baseArgs)
        expect(res).toMatchObject({ ok: false })
        expect(srcRend.generateSurfObj).not.toHaveBeenCalled()
    })
})
