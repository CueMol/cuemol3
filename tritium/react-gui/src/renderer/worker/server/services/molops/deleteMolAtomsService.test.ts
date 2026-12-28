/**
 * Degrade-detection tests for `deleteMolAtoms` (worker service backing the
 * UXP "Delete atoms" tool dialog, `tools/mol_delete`).
 *
 * Pins what the service itself owns:
 *   - passes (mol, sel) to `MolAnlManager.deleteAtoms` inside a "Delete atoms"
 *     undo txn
 *   - records the edit as the `delete_atoms` op, except for a blank selection
 *   - refuses a Trajectory
 *   - a `false` from deleteAtoms is a failure, and is rolled back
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

const { deleteMolAtoms } = services

/** Scene 100 with molecule 42, over the given MolAnlManager methods. */
function setup(molAnlMgr: Record<string, unknown>, className = 'MolCoord') {
    const mol = fakeObject({ uid: 42, className })
    const scene = fakeScene({ uid: 100, objects: [mol] })
    const { ctx } = makeWorkerCtx({
        scenes: [scene],
        getService: (name) => (name === 'MolAnlManager' ? molAnlMgr : null),
    })
    return { ctx, scene, mol }
}

describe('deleteMolAtoms', () => {
    beforeEach(() => vi.clearAllMocks())

    it('calls MolAnlManager.deleteAtoms(mol, sel) in a "Delete atoms" undo txn and records delete_atoms', () => {
        const deleteAtomsFn = vi.fn(() => true)
        const { ctx, scene, mol } = setup({ deleteAtoms: deleteAtomsFn })

        const res = deleteMolAtoms(ctx, { sceneId: 100, objId: 42, selStr: 'chain A' })

        expect(res).toEqual({ ok: true })
        // The label is what the undo menu shows.
        expect(scene.undo.committed).toEqual(['Delete atoms'])
        expect(deleteAtomsFn).toHaveBeenCalledWith(mol, { __sel: true })
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'delete_atoms', { objId: 42, selection: 'chain A' }, ['objId']],
        ])
    })

    it('records nothing for a blank selection (the delete_atoms op refuses one, so it could not be replayed)', () => {
        const { ctx } = setup({ deleteAtoms: vi.fn(() => true) })

        expect(deleteMolAtoms(ctx, { sceneId: 100, objId: 42, selStr: '  ' })).toEqual({ ok: true })
        expect(recordOp).not.toHaveBeenCalled()
    })

    it('refuses a Trajectory (its frames assume a fixed set of atoms) without deleting', () => {
        const deleteAtomsFn = vi.fn(() => true)
        const { ctx } = setup({ deleteAtoms: deleteAtomsFn }, 'Trajectory')

        const res = deleteMolAtoms(ctx, { sceneId: 100, objId: 42, selStr: 'chain A' })

        expect(res).toMatchObject({ ok: false, code: 'unsupported' })
        expect(deleteAtomsFn).not.toHaveBeenCalled()
    })

    it('fails and rolls back without committing when deleteAtoms returns false', () => {
        const { ctx, scene } = setup({ deleteAtoms: vi.fn(() => false) })

        const res = deleteMolAtoms(ctx, { sceneId: 100, objId: 42, selStr: 'chain A' })

        expect(res.ok).toBe(false)
        expect(scene.undo).toMatchObject({ committed: [], rolledBack: ['Delete atoms'] })
    })
})
