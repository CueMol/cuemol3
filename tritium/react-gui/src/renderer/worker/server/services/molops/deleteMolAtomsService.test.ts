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
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

vi.mock('@renderer/worker/server/services/helpers/makeSel', () => ({
    makeSel: vi.fn(() => ({ __sel: true })),
}))
vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    recordOp: vi.fn(),
}))

import { services } from '@renderer/worker/server/services/molops/molops.service'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'

const { deleteMolAtoms } = services

function makeUndoScene(uid: number) {
    return {
        uid,
        startUndoTxn: vi.fn(),
        commitUndoTxn: vi.fn(),
        rollbackUndoTxn: vi.fn(),
        getObject: vi.fn(),
    }
}

function makeCtx(opts: {
    scene?: ReturnType<typeof makeUndoScene> | null
    sceneId?: number
    molAnlMgr?: unknown
}) {
    const sid = opts.sceneId ?? 100
    return {
        sceMgr: {
            getScene: vi.fn((id: number) => (id === sid ? opts.scene ?? null : null)),
        },
        svc: {
            getService: vi.fn((name: string) =>
                name === 'MolAnlManager' ? opts.molAnlMgr ?? null : null,
            ),
        },
    } as unknown as WorkerContext
}

describe('deleteMolAtoms', () => {
    beforeEach(() => vi.clearAllMocks())

    it('calls MolAnlManager.deleteAtoms(mol, sel) in a "Delete atoms" undo txn and records delete_atoms', () => {
        const scene = makeUndoScene(100)
        const mol = { __mol: true }
        scene.getObject = vi.fn(() => mol)
        const deleteAtomsFn = vi.fn(() => true)
        const ctx = makeCtx({ scene, molAnlMgr: { deleteAtoms: deleteAtomsFn } })

        const res = deleteMolAtoms(ctx, { sceneId: 100, objId: 42, selStr: 'chain A' })

        expect(res).toEqual({ ok: true })
        // The label is what the undo menu shows.
        expect(scene.startUndoTxn).toHaveBeenCalledWith('Delete atoms')
        expect(deleteAtomsFn).toHaveBeenCalledWith(mol, { __sel: true })
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'delete_atoms', { objId: 42, selection: 'chain A' }, ['objId']],
        ])
    })

    it('records nothing for a blank selection (the delete_atoms op refuses one, so it could not be replayed)', () => {
        const scene = makeUndoScene(100)
        scene.getObject = vi.fn(() => ({ __mol: true }))
        const ctx = makeCtx({ scene, molAnlMgr: { deleteAtoms: vi.fn(() => true) } })

        expect(deleteMolAtoms(ctx, { sceneId: 100, objId: 42, selStr: '  ' })).toEqual({ ok: true })
        expect(recordOp).not.toHaveBeenCalled()
    })

    it('refuses a Trajectory (its frames assume a fixed set of atoms) without deleting', () => {
        const scene = makeUndoScene(100)
        scene.getObject = vi.fn(() => ({ getClassName: () => 'Trajectory' }))
        const deleteAtomsFn = vi.fn(() => true)
        const ctx = makeCtx({ scene, molAnlMgr: { deleteAtoms: deleteAtomsFn } })

        const res = deleteMolAtoms(ctx, { sceneId: 100, objId: 42, selStr: 'chain A' })

        expect(res).toMatchObject({ ok: false, code: 'unsupported' })
        expect(deleteAtomsFn).not.toHaveBeenCalled()
    })

    it('fails and rolls back without committing when deleteAtoms returns false', () => {
        const scene = makeUndoScene(100)
        scene.getObject = vi.fn(() => ({ __mol: true }))
        const ctx = makeCtx({ scene, molAnlMgr: { deleteAtoms: vi.fn(() => false) } })

        const res = deleteMolAtoms(ctx, { sceneId: 100, objId: 1, selStr: 'chain A' })

        expect(res.ok).toBe(false)
        expect(scene.rollbackUndoTxn).toHaveBeenCalled()
        expect(scene.commitUndoTxn).not.toHaveBeenCalled()
    })
})
