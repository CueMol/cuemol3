/**
 * Degrade-detection tests for the `regenMolSurf` worker service (UXP
 * "Regenerate surface..." object context-menu item).
 *
 * Pins the wire contract:
 *   - `getMolSurfRegenInfo` reproduces the three-state UXP menu gate: a
 *     non-MolSurfObj row hides the item, a MolSurfObj whose `orig_mol` is
 *     empty or no longer in the scene shows it disabled, and only a
 *     resolvable origin molecule reports `canRegen`
 *   - the stored generation parameters (`orig_den` / `orig_prad` /
 *     `orig_sel`) are surfaced for the dialog prefill
 *   - `regenMolSurf` calls `regenerateSES1(density)` exactly once with an
 *     integer density >= 1 (UXP passes NaN through on a blank field), inside
 *     a "Regenerate mol surface" undo txn, and records `recalc_surface`
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeObject, fakeScene, makeWorkerCtx } from '@renderer/worker/testing'

// Spied on, not replaced: the fake scene's transactions reach the real action log.
vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@renderer/worker/server/actions/serviceOps')>()
    return { ...actual, recordOp: vi.fn(actual.recordOp) }
})

import { services } from '@renderer/worker/server/services/molops/molops.service'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'

const { getMolSurfRegenInfo, regenMolSurf } = services

const SCENE_ID = 100
const OBJ_ID = 7

/** Scene with surface OBJ_ID (`surf` overrides its members) and objects of the given names. */
function makeCtx(opts: {
    className?: string
    surf?: Record<string, unknown>
    sceneObjNames?: string[]
} = {}) {
    const regenerateSES1 = vi.fn()
    const surf = fakeObject({
        uid: OBJ_ID, name: 'sf_1crn', className: opts.className ?? 'MolSurfObj',
        extra: { orig_mol: '1crn', orig_sel: '', orig_den: 2, orig_prad: 1.4, regenerateSES1, ...opts.surf },
    })
    const others = (opts.sceneObjNames ?? ['1crn']).map((name) => fakeObject({ name }))
    const scene = fakeScene({ uid: SCENE_ID, objects: [surf, ...others] })
    const { ctx } = makeWorkerCtx({ scenes: [scene] })
    return { ctx, scene, regenerateSES1 }
}

describe('getMolSurfRegenInfo', () => {
    beforeEach(() => vi.clearAllMocks())

    it('reports canRegen with the stored generation parameters', () => {
        const { ctx } = makeCtx({
            surf: { orig_sel: { toString: () => 'protein' }, orig_den: 3, orig_prad: 1.2 },
        })
        expect(getMolSurfRegenInfo(ctx, { sceneId: SCENE_ID, objId: OBJ_ID })).toEqual({
            ok: true,
            canRegen: true,
            objName: 'sf_1crn',
            origMol: '1crn',
            origMolFound: true,
            selStr: 'protein',
            density: 3,
            probeRadius: 1.2,
        })
    })

    it('reports canRegen=false with an empty origMol for a non-MolSurfObj row', () => {
        const { ctx } = makeCtx({ className: 'MolCoord' })
        const res = getMolSurfRegenInfo(ctx, { sceneId: SCENE_ID, objId: OBJ_ID })
        expect(res.ok).toBe(true)
        expect(res.canRegen).toBe(false)
        // The menu hides the item on origMol === '' + canRegenSurface, so the
        // class check must not leak the surface's own fields.
        expect(res.origMol).toBe('')
    })

    it('reports canRegen=false when the surface has no origin molecule', () => {
        const { ctx } = makeCtx({ surf: { orig_mol: '' } })
        const res = getMolSurfRegenInfo(ctx, { sceneId: SCENE_ID, objId: OBJ_ID })
        expect(res.canRegen).toBe(false)
        expect(res.origMolFound).toBe(false)
    })

    it('reports canRegen=false when the origin molecule left the scene', () => {
        const { ctx } = makeCtx({ sceneObjNames: [] })
        const res = getMolSurfRegenInfo(ctx, { sceneId: SCENE_ID, objId: OBJ_ID })
        expect(res.canRegen).toBe(false)
        expect(res.origMol).toBe('1crn')
        expect(res.origMolFound).toBe(false)
    })

    it('reports ok=false when the object cannot be resolved', () => {
        const { ctx } = makeCtx()
        const res = getMolSurfRegenInfo(ctx, { sceneId: SCENE_ID, objId: 999 })
        expect(res.ok).toBe(false)
        expect(res.canRegen).toBe(false)
    })
})

describe('regenMolSurf', () => {
    beforeEach(() => vi.clearAllMocks())

    it('regenerates inside a Regenerate mol surface txn and records recalc_surface', () => {
        const { ctx, scene, regenerateSES1 } = makeCtx()
        const res = regenMolSurf(ctx, { sceneId: SCENE_ID, objId: OBJ_ID, density: 4 })
        expect(res.ok).toBe(true)
        expect(scene.undo.committed).toEqual(['Regenerate mol surface'])
        expect(regenerateSES1).toHaveBeenCalledTimes(1)
        expect(regenerateSES1).toHaveBeenCalledWith(4)
        // No backend given (or 'auto') is recorded as null.
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [SCENE_ID, 'recalc_surface', { surfId: OBJ_ID, density: 4, backend: null }, ['surfId']],
        ])
    })

    it('coerces the density to an integer >= 1 (UXP leaks NaN here)', () => {
        for (const [input, expected] of [[0, 1], [Number.NaN, 1], [3.7, 3]] as const) {
            const { ctx, regenerateSES1 } = makeCtx()
            regenMolSurf(ctx, { sceneId: SCENE_ID, objId: OBJ_ID, density: input })
            expect(regenerateSES1).toHaveBeenCalledWith(expected)
        }
    })

    it('refuses to start a txn on an object that cannot regenerate', () => {
        const { ctx, scene } = makeCtx({ surf: { regenerateSES1: undefined } })
        const res = regenMolSurf(ctx, { sceneId: SCENE_ID, objId: OBJ_ID, density: 2 })
        expect(res.ok).toBe(false)
        expect(scene.startUndoTxn).not.toHaveBeenCalled()
    })
})
