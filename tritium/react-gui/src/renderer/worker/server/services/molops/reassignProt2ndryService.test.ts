/**
 * Degrade-detection tests for `reassignProt2ndry` (worker service backing the
 * UXP "Protein secondary structure" tool dialog, `tools/prot2ndry-tool`).
 *
 * Pins the wire contract:
 *   - recalc -> MolAnlManager.calcProt2ndry2(mol, ignBulge, helixGapAngle) in
 *     a "Recalc protein secondary str" undo txn (no selection compiled).
 *   - assign -> makeSel(selStr) then setProt2ndry(mol, sel, secType) in an
 *     "Assign protein secondary str" undo txn.
 *   - ok=false on missing scene / mol / manager / selection.
 *   - a throwing C++ call rolls back the txn.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@renderer/worker/server/services/helpers/makeSel', () => ({
    makeSel: vi.fn(() => ({ __sel: true })),
}))

// Spied on, not replaced: the fake scene's transactions reach the real action log.
vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@renderer/worker/server/actions/serviceOps')>()
    return { ...actual, recordOp: vi.fn(actual.recordOp) }
})

import { services } from '@renderer/worker/server/services/molops/molops.service'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel'
import { errorOf, fakeObject, fakeScene, makeWorkerCtx } from '@renderer/worker/testing'

const { reassignProt2ndry } = services

/** Scene 100 with molecule 7, over the given MolAnlManager methods. */
function setup(molAnlMgr: Record<string, unknown> | null) {
    const mol = fakeObject({ uid: 7 })
    const scene = fakeScene({ uid: 100, objects: [mol] })
    const { ctx } = makeWorkerCtx({
        scenes: [scene],
        getService: (name) => (name === 'MolAnlManager' ? molAnlMgr : null),
    })
    return { ctx, scene, mol }
}

describe('reassignProt2ndry', () => {
    beforeEach(() => vi.clearAllMocks())

    it('recalc: calls calcProt2ndry2(mol, ignBulge, angle) in a "Recalc ..." txn, no selection', () => {
        const calcProt2ndry2 = vi.fn()
        const setProt2ndry = vi.fn()
        const { ctx, scene, mol } = setup({ calcProt2ndry2, setProt2ndry })

        const res = reassignProt2ndry(ctx, {
            sceneId: 100, objId: 7, mode: 'recalc', ignBulge: true, helixGapAngle: 120,
        })

        expect(res).toEqual({ ok: true })
        expect(scene.undo.committed).toEqual(['Recalc protein secondary str'])
        expect(calcProt2ndry2).toHaveBeenCalledWith(mol, true, 120)
        expect(makeSel).not.toHaveBeenCalled()
        expect(setProt2ndry).not.toHaveBeenCalled()
    })

    it('recalc: defaults ignBulge=false and angle=0 when omitted', () => {
        const calcProt2ndry2 = vi.fn()
        const { ctx, mol } = setup({ calcProt2ndry2, setProt2ndry: vi.fn() })

        reassignProt2ndry(ctx, { sceneId: 100, objId: 7, mode: 'recalc' })

        expect(calcProt2ndry2).toHaveBeenCalledWith(mol, false, 0)
    })

    it('assign: compiles selection and calls setProt2ndry(mol, sel, secType) in an "Assign ..." txn', () => {
        const setProt2ndry = vi.fn()
        const { ctx, scene, mol } = setup({ calcProt2ndry2: vi.fn(), setProt2ndry })

        const res = reassignProt2ndry(ctx, {
            sceneId: 100, objId: 7, mode: 'assign', selStr: 'chain A', secType: 2,
        })

        expect(res).toEqual({ ok: true })
        expect(makeSel).toHaveBeenCalledWith(ctx, 'chain A', 100)
        expect(scene.undo.committed).toEqual(['Assign protein secondary str'])
        expect(setProt2ndry).toHaveBeenCalledWith(mol, { __sel: true }, 2)
    })

    it('records set_secondary_structure: a recalc with its options, an assignment with the type by name', () => {
        const { ctx } = setup({ calcProt2ndry2: vi.fn(), setProt2ndry: vi.fn() })

        reassignProt2ndry(ctx, { sceneId: 100, objId: 7, mode: 'recalc', ignBulge: true, helixGapAngle: 120 })
        reassignProt2ndry(ctx, { sceneId: 100, objId: 7, mode: 'assign', selStr: 'chain A', secType: 2 })

        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'set_secondary_structure',
                { objId: 7, selection: null, type: null, ignoreBulge: true, helixGapAngle: 120 }, ['objId']],
            [100, 'set_secondary_structure',
                { objId: 7, selection: 'chain A', type: 'helix', ignoreBulge: null, helixGapAngle: null }, ['objId']],
        ])
    })

    it('assign: ok=false when the selection fails to compile', () => {
        ;(makeSel as unknown as ReturnType<typeof vi.fn>).mockReturnValueOnce(null)
        const setProt2ndry = vi.fn()
        const { ctx } = setup({ calcProt2ndry2: vi.fn(), setProt2ndry })

        const res = reassignProt2ndry(ctx, {
            sceneId: 100, objId: 7, mode: 'assign', selStr: 'bogus(', secType: 1,
        })

        expect(res.ok).toBe(false)
        expect(errorOf(res)).toMatch(/selection/)
        expect(setProt2ndry).not.toHaveBeenCalled()
    })

    it('ok=false when the molecule is missing', () => {
        const { ctx } = setup({ calcProt2ndry2: vi.fn(), setProt2ndry: vi.fn() })
        const res = reassignProt2ndry(ctx, { sceneId: 100, objId: 999, mode: 'recalc' })
        expect(res.ok).toBe(false)
        expect(errorOf(res)).toMatch(/molecule/)
    })

    it('ok=false when MolAnlManager is unavailable', () => {
        const { ctx } = setup(null)
        const res = reassignProt2ndry(ctx, { sceneId: 100, objId: 7, mode: 'recalc' })
        expect(res.ok).toBe(false)
        expect(errorOf(res)).toMatch(/MolAnlManager/)
    })

    it('rolls back when the C++ call throws', () => {
        const calcProt2ndry2 = vi.fn(() => { throw new Error('boom') })
        const { ctx, scene } = setup({ calcProt2ndry2, setProt2ndry: vi.fn() })

        const res = reassignProt2ndry(ctx, { sceneId: 100, objId: 7, mode: 'recalc' })

        expect(res.ok).toBe(false)
        expect(errorOf(res)).toMatch(/boom/)
        expect(scene.undo).toMatchObject({ committed: [], rolledBack: ['Recalc protein secondary str'] })
    })
})
