/**
 * Degrade-detection tests for `changeChainName` (worker service backing the
 * UXP "Change chain ID" tool dialog).
 *
 * Pins what the service itself owns:
 *   - passes (mol, sel, chainName) to `MolAnlManager.changeChainName`
 *     inside a "Change chain name" undo txn
 *   - records the edit as the `rename_chain` op
 *
 * Resolving the scene / molecule / selection / manager, and the failure of
 * each of those steps, is `resolveMolTool`'s (`molAnlTool.test.ts`); commit
 * and rollback are `undoTxnResult`'s (`../withUndoTxn.test.ts`).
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

const { changeChainName } = services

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

describe('changeChainName', () => {
    beforeEach(() => vi.clearAllMocks())

    it('calls MolAnlManager.changeChainName(mol, sel, name) in a "Change chain name" undo txn and records rename_chain', () => {
        const scene = makeUndoScene(100)
        const mol = { __mol: true }
        scene.getObject = vi.fn(() => mol)
        const changeChainNameFn = vi.fn(() => true)
        const ctx = makeCtx({ scene, molAnlMgr: { changeChainName: changeChainNameFn } })

        const res = changeChainName(ctx, {
            sceneId: 100, objId: 42, selStr: 'chain A', chainName: 'B',
        })

        expect(res).toEqual({ ok: true })
        // The label is what the undo menu shows.
        expect(scene.startUndoTxn).toHaveBeenCalledWith('Change chain name')
        // (mol, compiled-sel, chainName) tuple
        expect(changeChainNameFn).toHaveBeenCalledWith(mol, { __sel: true }, 'B')
        // The action log gets the op that does the same, with objId as a node ref.
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'rename_chain', { objId: 42, selection: 'chain A', chain: 'B' }, ['objId']],
        ])
    })
})
