/**
 * Pin contracts for `symmetryPanelOps.service`:
 *   - getSymmetryPanelInfo: returns hasInfo=false when getExtData yields
 *     null; cellOk=false when any of a/b/c < 0.1; classifies MolCoord-
 *     like classes (MolCoord, *Mol suffix) vs DensityMap.
 *   - changeSymmetryInfo: calls SymmOpManager.changeXtalInfo with the
 *     exact (objId, a, b, c, alpha, beta, gamma, nsg) tuple inside a
 *     "Change symminfo" undo txn.
 *   - showUnitCellRenderer: short-circuits when *unitcell renderer
 *     already exists; otherwise creates one inside an undo txn.
 *   - showSymmRenderer: sets unitcell=true / autoupdate=false for
 *     extent='unitcell'; sets extent / unitcell=false / autoupdate=true
 *     / center for finite extent.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeObject, fakeRenderer, fakeScene, fakeView, makeWorkerCtx } from '@renderer/worker/testing'
import type { FakeObjectOptions } from '@renderer/worker/testing'

// Spied on, not replaced: the fake scene's transactions reach the real action log.
vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@renderer/worker/server/actions/serviceOps')>()
    return { ...actual, recordOp: vi.fn(actual.recordOp) }
})

import { services } from '@renderer/worker/server/services/molops/molops.service'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'

const {
    getSymmetryPanelInfo,
    changeSymmetryInfo,
    showUnitCellRenderer,
    showSymmRenderer,
} = services

/** Scene 100 with view 7 and one object, whose getExtData serves `info` as its CrystalInfo. */
function setup(opts: FakeObjectOptions & {
    info?: {
        lattice: string
        hm_spacegroup: string
        a: number; b: number; c: number
        alpha: number; beta: number; gamma: number
        nsg: number
    }
    viewCenter?: unknown
    symmMgr?: unknown
} = {}) {
    const obj = fakeObject({
        uid: 1, ...opts,
        extra: { getExtData: (name: string) => (name === 'CrystalInfo' ? opts.info ?? null : null) },
    })
    const view = fakeView({ uid: 7, center: opts.viewCenter })
    const scene = fakeScene({ uid: 100, objects: [obj], views: [view] })
    const { ctx } = makeWorkerCtx({
        scenes: [scene],
        getService: (name) => (name === 'SymmOpManager' ? opts.symmMgr : null),
    })
    return { ctx, scene, obj, view }
}

describe('getSymmetryPanelInfo', () => {
    beforeEach(() => vi.clearAllMocks())

    it('returns empty result when scene missing', () => {
        const { ctx } = makeWorkerCtx()
        const res = getSymmetryPanelInfo(ctx, { sceneId: 100, objId: 1 })
        expect(res).toEqual({
            info: null, objectExists: false, hasInfo: false, isMol: false, cellOk: false,
        })
    })

    it('returns hasInfo=false when object has no CrystalInfo', () => {
        const { ctx } = setup()
        const res = getSymmetryPanelInfo(ctx, { sceneId: 100, objId: 1 })
        expect(res.hasInfo).toBe(false)
        expect(res.objectExists).toBe(true)
        expect(res.isMol).toBe(true) // MolCoord
        expect(res.cellOk).toBe(false)
    })

    it('returns hasInfo=true + cellOk=true for a healthy MolCoord', () => {
        const { ctx } = setup({
            info: {
                lattice: 'HEXAGONAL', hm_spacegroup: 'P 61',
                a: 72.03, b: 72.03, c: 194.35,
                alpha: 90, beta: 90, gamma: 120,
                nsg: 169,
            },
        })
        const res = getSymmetryPanelInfo(ctx, { sceneId: 100, objId: 1 })
        expect(res.hasInfo).toBe(true)
        expect(res.cellOk).toBe(true)
        expect(res.isMol).toBe(true)
        expect(res.info?.lattice).toBe('HEXAGONAL')
        expect(res.info?.nsg).toBe(169)
    })

    it('flags cellOk=false when any cell axis is below 0.1', () => {
        const { ctx } = setup({
            info: {
                lattice: 'TRICLINIC', hm_spacegroup: 'P 1',
                a: 0.05, b: 1, c: 1,
                alpha: 90, beta: 90, gamma: 90,
                nsg: 1,
            },
        })
        const res = getSymmetryPanelInfo(ctx, { sceneId: 100, objId: 1 })
        expect(res.cellOk).toBe(false)
    })

    it('reports isMol=false for DensityMap', () => {
        const { ctx } = setup({
            className: 'DensityMap',
            info: {
                lattice: 'CUBIC', hm_spacegroup: 'P 1',
                a: 100, b: 100, c: 100,
                alpha: 90, beta: 90, gamma: 90,
                nsg: 1,
            },
        })
        const res = getSymmetryPanelInfo(ctx, { sceneId: 100, objId: 1 })
        expect(res.isMol).toBe(false)
        expect(res.cellOk).toBe(true)
    })
})

describe('changeSymmetryInfo', () => {
    beforeEach(() => vi.clearAllMocks())

    it('passes the cell+nsg tuple to SymmOpManager.changeXtalInfo inside a "Change symminfo" undo txn and records set_symmetry', () => {
        const changeXtalInfo = vi.fn()
        const { ctx, scene } = setup({ uid: 42, symmMgr: { changeXtalInfo } })
        const res = changeSymmetryInfo(ctx, {
            sceneId: 100, objId: 42,
            a: 50, b: 50, c: 60, alpha: 90, beta: 90, gamma: 120, nsg: 152,
        })
        expect(res).toEqual({ ok: true })
        expect(scene.undo.committed).toEqual(['Change symminfo'])
        expect(changeXtalInfo).toHaveBeenCalledWith(42, 50, 50, 60, 90, 90, 120, 152)
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'set_symmetry', { objId: 42, a: 50, b: 50, c: 60, alpha: 90, beta: 90, gamma: 120, spaceGroup: 152 }, ['objId']],
        ])
    })

    it('returns ok=false when SymmOpManager is unavailable', () => {
        const { ctx } = setup({ symmMgr: null })
        const res = changeSymmetryInfo(ctx, {
            sceneId: 100, objId: 1,
            a: 1, b: 1, c: 1, alpha: 90, beta: 90, gamma: 90, nsg: 1,
        })
        expect(res).toEqual(expect.objectContaining({ ok: false, error: expect.stringMatching(/SymmOpManager/) }))
    })
})

describe('showUnitCellRenderer', () => {
    beforeEach(() => vi.clearAllMocks())

    it('short-circuits with created=false when *unitcell renderer already exists', () => {
        const { ctx, scene, obj } = setup({ renderers: [fakeRenderer({ type: '*unitcell' })] })
        const res = showUnitCellRenderer(ctx, { sceneId: 100, objId: 1 })
        expect(res).toEqual({ ok: true, created: false })
        expect(obj.createRenderer).not.toHaveBeenCalled()
        expect(scene.startUndoTxn).not.toHaveBeenCalled()
    })

    it('creates the *unitcell renderer inside a "Show unitcell" undo txn and records show_unit_cell', () => {
        const { ctx, scene, obj } = setup()
        const res = showUnitCellRenderer(ctx, { sceneId: 100, objId: 1 })
        expect(res).toEqual({ ok: true, created: true })
        expect(obj.createRenderer).toHaveBeenCalledWith('*unitcell')
        expect(scene.undo.committed).toEqual(['Show unitcell'])
        expect(obj.renderers[0].name).toBe('unitcell')
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'show_unit_cell', { objId: 1 }, ['objId']],
        ])
    })
})

describe('showSymmRenderer', () => {
    beforeEach(() => vi.clearAllMocks())

    it("extent='unitcell' sets unitcell=true / autoupdate=false / no center", () => {
        const { ctx, scene, obj } = setup()
        const res = showSymmRenderer(ctx, {
            sceneId: 100, objId: 1, viewId: 1, extent: 'unitcell',
        })
        expect(res).toEqual({ ok: true })
        expect(scene.undo.committed).toEqual(['Show sym mol'])
        // The whole unit cell is recorded as no extent.
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'show_symmetry', { objId: 1, extent: null, unitCell: null }, ['objId']],
        ])
        const { props } = obj.renderers[0]
        expect(props.unitcell).toBe(true)
        expect(props.autoupdate).toBe(false)
        expect(props.center).toBeUndefined()
        expect(props.extent).toBeUndefined()
    })

    it('finite extent sets extent + unitcell=false + autoupdate=true + center', () => {
        const { ctx, obj, view } = setup({ viewCenter: { wrapped: { __vec: 'native' } } })
        const res = showSymmRenderer(ctx, {
            sceneId: 100, objId: 1, viewId: 7, extent: 20,
        })
        expect(res).toEqual({ ok: true })
        const { props } = obj.renderers[0]
        expect(props.extent).toBe(20)
        expect(props.unitcell).toBe(false)
        expect(props.autoupdate).toBe(true)
        // center is unwrapped from the Vector wrapper to its native handle.
        expect(props.center).toEqual({ __vec: 'native' })
        expect(view.getViewCenter).toHaveBeenCalled()
        expect(vi.mocked(recordOp).mock.calls[0][3]).toEqual({ objId: 1, extent: 20, unitCell: null })
    })
})
