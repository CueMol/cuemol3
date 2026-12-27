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

const { changeResidueIndex } = services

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

const BASE = { sceneId: 100, objId: 42, selStr: 'chain A' }

describe('changeResidueIndex', () => {
    beforeEach(() => vi.clearAllMocks())

    it('calls shiftResIndex(mol, sel, bshift, value) when renumber is off, in a "Change residue index" undo txn', () => {
        const scene = makeUndoScene(100)
        const mol = { __mol: true }
        scene.getObject = vi.fn(() => mol)
        const shiftResIndex = vi.fn(() => true)
        const renumResIndex = vi.fn(() => true)
        const ctx = makeCtx({ scene, molAnlMgr: { shiftResIndex, renumResIndex } })

        const res = changeResidueIndex(ctx, {
            ...BASE, bshift: true, value: 5, renumber: false,
        })

        expect(res).toEqual({ ok: true })
        // The label is what the undo menu shows.
        expect(scene.startUndoTxn).toHaveBeenCalledWith('Change residue index')
        expect(shiftResIndex).toHaveBeenCalledWith(mol, { __sel: true }, true, 5)
        expect(renumResIndex).not.toHaveBeenCalled()
    })

    it('calls renumResIndex when renumber is on, forwarding bshift=false (start mode)', () => {
        const scene = makeUndoScene(100)
        const mol = { __mol: true }
        scene.getObject = vi.fn(() => mol)
        const shiftResIndex = vi.fn(() => true)
        const renumResIndex = vi.fn(() => true)
        const ctx = makeCtx({ scene, molAnlMgr: { shiftResIndex, renumResIndex } })

        const res = changeResidueIndex(ctx, {
            ...BASE, bshift: false, value: 100, renumber: true,
        })

        expect(res).toEqual({ ok: true })
        expect(renumResIndex).toHaveBeenCalledWith(mol, { __sel: true }, false, 100)
        expect(shiftResIndex).not.toHaveBeenCalled()
    })

    it('records renumber_residues with the mode by name, and a blank selection as null', () => {
        const scene = makeUndoScene(100)
        scene.getObject = vi.fn(() => ({ __mol: true }))
        const mgr = { shiftResIndex: vi.fn(() => true), renumResIndex: vi.fn(() => true) }
        const ctx = makeCtx({ scene, molAnlMgr: mgr })

        changeResidueIndex(ctx, { ...BASE, bshift: true, value: 5, renumber: false })
        changeResidueIndex(ctx, { ...BASE, selStr: '  ', bshift: false, value: 100, renumber: true })

        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'renumber_residues', { objId: 42, mode: 'shift', value: 5, selection: 'chain A', renumber: false }, ['objId']],
            [100, 'renumber_residues', { objId: 42, mode: 'start', value: 100, selection: null, renumber: true }, ['objId']],
        ])
    })

    it('fails and rolls back without committing when the underlying call returns false', () => {
        const scene = makeUndoScene(100)
        scene.getObject = vi.fn(() => ({ __mol: true }))
        const shiftResIndex = vi.fn(() => false)
        const ctx = makeCtx({ scene, molAnlMgr: { shiftResIndex, renumResIndex: vi.fn() } })

        const res = changeResidueIndex(ctx, { ...BASE, bshift: true, value: 1, renumber: false })

        expect(res.ok).toBe(false)
        expect(scene.rollbackUndoTxn).toHaveBeenCalled()
        expect(scene.commitUndoTxn).not.toHaveBeenCalled()
    })
})
