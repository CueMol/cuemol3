/**
 * Degrade-detection tests for `mergeMol` (worker service backing the UXP
 * "Merge molecule" tool dialog, `tools/mol_merge`).
 *
 * Pins the wire contract:
 *   - compiles the selection via `makeSel(ctx, selStr, scene.uid)`
 *   - copy=true  -> copyAtoms(toMol, fromMol, sel) only (no delete)
 *   - copy=false -> copyAtoms(...) then deleteAtoms(fromMol, sel) (move)
 *     both inside a single "Merge molecule" undo txn
 *   - copyAtoms arg order is (destination, source, selection)
 *   - same source/destination is rejected
 *   - a failed/throwing step rolls back the whole txn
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

const { mergeMol } = services

/** Scene 100 with molecules 1 (source) and 2 (destination), over the given MolAnlManager methods. */
function setup(
    molAnlMgr: Record<string, unknown>,
    { fromClass = 'MolCoord', toClass = 'MolCoord' } = {},
) {
    const fromMol = fakeObject({ uid: 1, className: fromClass })
    const toMol = fakeObject({ uid: 2, className: toClass })
    const scene = fakeScene({ uid: 100, objects: [fromMol, toMol] })
    const { ctx } = makeWorkerCtx({
        scenes: [scene],
        getService: (name) => (name === 'MolAnlManager' ? molAnlMgr : null),
    })
    return { ctx, scene, fromMol, toMol }
}

const SEL = { __sel: true }

describe('mergeMol', () => {
    beforeEach(() => vi.clearAllMocks())

    it('copy=true: calls copyAtoms(toMol, fromMol, sel), does not delete, and records merge_molecules', () => {
        const copyAtoms = vi.fn(() => true)
        const deleteAtoms = vi.fn(() => true)
        const { ctx, scene, fromMol, toMol } = setup({ copyAtoms, deleteAtoms })

        const res = mergeMol(ctx, {
            sceneId: 100, fromObjId: 1, toObjId: 2, selStr: 'chain A', copy: true,
        })

        expect(res).toEqual({ ok: true })
        expect(makeSel).toHaveBeenCalledWith(ctx, 'chain A', 100)
        expect(scene.undo.committed).toEqual(['Merge molecule'])
        // destination first, then source, then selection
        expect(copyAtoms).toHaveBeenCalledWith(toMol, fromMol, SEL)
        expect(deleteAtoms).not.toHaveBeenCalled()
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'merge_molecules', { fromId: 1, toId: 2, selection: 'chain A', copy: true }, ['fromId', 'toId']],
        ])
    })

    it('copy=false (move): copies then deletes the source atoms', () => {
        const copyAtoms = vi.fn(() => true)
        const deleteAtoms = vi.fn(() => true)
        const { ctx, fromMol, toMol } = setup({ copyAtoms, deleteAtoms })

        const res = mergeMol(ctx, {
            sceneId: 100, fromObjId: 1, toObjId: 2, selStr: 'chain A', copy: false,
        })

        expect(res).toEqual({ ok: true })
        expect(copyAtoms).toHaveBeenCalledWith(toMol, fromMol, SEL)
        expect(deleteAtoms).toHaveBeenCalledWith(fromMol, SEL)
    })

    it('refuses a Trajectory as either source or destination, copy or move', () => {
        const copyAtoms = vi.fn(() => true)
        for (const [classes, copy] of [[{ fromClass: 'Trajectory' }, true], [{ toClass: 'Trajectory' }, false]] as const) {
            const { ctx } = setup({ copyAtoms, deleteAtoms: vi.fn() }, classes)
            const res = mergeMol(ctx, { sceneId: 100, fromObjId: 1, toObjId: 2, selStr: '*', copy })
            expect(res).toMatchObject({ ok: false, code: 'unsupported' })
        }
        expect(copyAtoms).not.toHaveBeenCalled()
    })

    it('rejects merging a molecule into itself', () => {
        const { ctx } = setup({ copyAtoms: vi.fn(), deleteAtoms: vi.fn() })
        const res = mergeMol(ctx, {
            sceneId: 100, fromObjId: 1, toObjId: 1, selStr: '*', copy: true,
        })
        expect(res.ok).toBe(false)
        expect(errorOf(res)).toMatch(/differ/)
    })

    it('rolls back the whole txn when deleteAtoms fails during a move', () => {
        const copyAtoms = vi.fn(() => true)
        const deleteAtoms = vi.fn(() => false)
        const { ctx, scene } = setup({ copyAtoms, deleteAtoms })

        const res = mergeMol(ctx, {
            sceneId: 100, fromObjId: 1, toObjId: 2, selStr: '*', copy: false,
        })

        expect(res.ok).toBe(false)
        expect(scene.undo).toMatchObject({ committed: [], rolledBack: ['Merge molecule'] })
    })

    it('returns ok=false without touching the manager when the selection fails to compile', () => {
        ;(makeSel as unknown as ReturnType<typeof vi.fn>).mockReturnValueOnce(null)
        const copyAtoms = vi.fn()
        const { ctx } = setup({ copyAtoms, deleteAtoms: vi.fn() })
        const res = mergeMol(ctx, {
            sceneId: 100, fromObjId: 1, toObjId: 2, selStr: 'bogus(', copy: true,
        })
        expect(res.ok).toBe(false)
        expect(errorOf(res)).toMatch(/selection/)
        expect(copyAtoms).not.toHaveBeenCalled()
    })

    it('returns ok=false when a molecule is missing', () => {
        const { ctx } = setup({ copyAtoms: vi.fn(), deleteAtoms: vi.fn() })
        const res = mergeMol(ctx, {
            sceneId: 100, fromObjId: 1, toObjId: 999, selStr: '*', copy: true,
        })
        expect(res.ok).toBe(false)
        expect(errorOf(res)).toMatch(/destination molecule/)
    })
})
