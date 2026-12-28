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

const { changeChainName } = services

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

describe('changeChainName', () => {
    beforeEach(() => vi.clearAllMocks())

    it('calls MolAnlManager.changeChainName(mol, sel, name) in a "Change chain name" undo txn and records rename_chain', () => {
        const changeChainNameFn = vi.fn(() => true)
        const { ctx, scene, mol } = setup({ changeChainName: changeChainNameFn })

        const res = changeChainName(ctx, {
            sceneId: 100, objId: 42, selStr: 'chain A', chainName: 'B',
        })

        expect(res).toEqual({ ok: true })
        // The label is what the undo menu shows.
        expect(scene.undo.committed).toEqual(['Change chain name'])
        // (mol, compiled-sel, chainName) tuple
        expect(changeChainNameFn).toHaveBeenCalledWith(mol, { __sel: true }, 'B')
        // The action log gets the op that does the same, with objId as a node ref.
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'rename_chain', { objId: 42, selection: 'chain A', chain: 'B' }, ['objId']],
        ])
    })
})
