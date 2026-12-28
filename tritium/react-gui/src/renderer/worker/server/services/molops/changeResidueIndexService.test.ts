/**
 * Degrade-detection tests for `changeResidueIndex` (worker service backing the
 * UXP "Change residue index" tool dialog, `tools/chg_resindex`).
 *
 * Pins what the service itself owns:
 *   - renumber=true  -> MolAnlManager.renumResIndex(mol, sel, bshift, value)
 *   - renumber=false -> MolAnlManager.shiftResIndex(mol, sel, bshift, value)
 *     both inside a "Change residue index" undo txn
 *   - the edit is recorded as the `renumber_residues` op
 *   - a `false` from the underlying call is a failure, and is rolled back
 *
 * Resolving the scene / molecule / selection / manager, and the failure of
 * each of those steps, is `resolveMolTool`'s (`molAnlTool.test.ts`); rollback
 * on a throw is `undoTxnResult`'s (`../withUndoTxn.test.ts`).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeObject, fakeScene, makeWorkerCtx } from '@renderer/worker/testing'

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

const { changeResidueIndex } = services

/** Scene 100 with molecule 42, over the given MolAnlManager methods. */
function setup(molAnlMgr: Record<string, unknown>) {
    const mol = fakeObject({ uid: 42 })
    const scene = fakeScene({ uid: 100, objects: [mol] })
    const { ctx } = makeWorkerCtx({
        scenes: [scene],
        getService: (name) => (name === 'MolAnlManager' ? molAnlMgr : null),
    })
    return { ctx, scene, mol }
}

const BASE = { sceneId: 100, objId: 42, selStr: 'chain A' }

describe('changeResidueIndex', () => {
    beforeEach(() => vi.clearAllMocks())

    it('calls shiftResIndex(mol, sel, bshift, value) when renumber is off, in a "Change residue index" undo txn', () => {
        const shiftResIndex = vi.fn(() => true)
        const renumResIndex = vi.fn(() => true)
        const { ctx, scene, mol } = setup({ shiftResIndex, renumResIndex })

        const res = changeResidueIndex(ctx, {
            ...BASE, bshift: true, value: 5, renumber: false,
        })

        expect(res).toEqual({ ok: true })
        // The label is what the undo menu shows.
        expect(scene.undo.committed).toEqual(['Change residue index'])
        expect(shiftResIndex).toHaveBeenCalledWith(mol, { __sel: true }, true, 5)
        expect(renumResIndex).not.toHaveBeenCalled()
    })

    it('calls renumResIndex when renumber is on, forwarding bshift=false (start mode)', () => {
        const shiftResIndex = vi.fn(() => true)
        const renumResIndex = vi.fn(() => true)
        const { ctx, mol } = setup({ shiftResIndex, renumResIndex })

        const res = changeResidueIndex(ctx, {
            ...BASE, bshift: false, value: 100, renumber: true,
        })

        expect(res).toEqual({ ok: true })
        expect(renumResIndex).toHaveBeenCalledWith(mol, { __sel: true }, false, 100)
        expect(shiftResIndex).not.toHaveBeenCalled()
    })

    it('records renumber_residues with the mode by name, and a blank selection as null', () => {
        const { ctx } = setup({ shiftResIndex: vi.fn(() => true), renumResIndex: vi.fn(() => true) })

        changeResidueIndex(ctx, { ...BASE, bshift: true, value: 5, renumber: false })
        changeResidueIndex(ctx, { ...BASE, selStr: '  ', bshift: false, value: 100, renumber: true })

        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'renumber_residues', { objId: 42, mode: 'shift', value: 5, selection: 'chain A', renumber: false }, ['objId']],
            [100, 'renumber_residues', { objId: 42, mode: 'start', value: 100, selection: null, renumber: true }, ['objId']],
        ])
    })

    it('fails and rolls back without committing when the underlying call returns false', () => {
        const { ctx, scene } = setup({ shiftResIndex: vi.fn(() => false), renumResIndex: vi.fn() })

        const res = changeResidueIndex(ctx, { ...BASE, bshift: true, value: 1, renumber: false })

        expect(res.ok).toBe(false)
        expect(scene.undo).toMatchObject({ committed: [], rolledBack: ['Change residue index'] })
    })
})
