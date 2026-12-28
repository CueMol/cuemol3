/**
 * Pin contracts for `createSymmMol.service` (UXP `createSymmObj` port):
 *   - getCreateSymmMolOptions: resolves view -> scene, reuses the shared
 *     getNewRendererOptions resolver, and suggests a unique
 *     `"<mol name> <symop name>"` object name (parens suffix on collision).
 *   - createSymmMol: creates a MolCoord, copies all atoms from the source
 *     mol, transforms by the symop matrix from the hit `*symm` renderer
 *     (`getXformMatrix(symmId)`), adds it to the scene and delegates
 *     renderer creation to setupRenderer -- all inside one
 *     'Create symm mol' undo txn, rolled back on any failure.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@renderer/worker/server/services/helpers/makeSel', () => ({
    makeSel: vi.fn(() => ({ __sel: true })),
}))
vi.mock('@renderer/worker/server/services/rend/setupRenderer', () => ({
    setupRenderer: vi.fn(() => ({ uid: 500 })),
}))
vi.mock('@renderer/worker/server/services/rend/getNewRendererOptions', () => ({
    getNewRendererOptions: vi.fn(),
}))

// Spied on, not replaced: the fake scene's transactions reach the real action log.
vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@renderer/worker/server/actions/serviceOps')>()
    return { ...actual, recordOp: vi.fn(actual.recordOp) }
})

import { services } from '@renderer/worker/server/services/molops/molops.service'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { setupRenderer } from '@renderer/worker/server/services/rend/setupRenderer'
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel'
import { getNewRendererOptions } from '@renderer/worker/server/services/rend/getNewRendererOptions'
import { errorOf, fakeObject, fakeRenderer, fakeScene, fakeView, makeWorkerCtx } from '@renderer/worker/testing'

const { getCreateSymmMolOptions, createSymmMol } = services

const RENDER_OPTS = {
    objectName: 'ignored-by-service',
    rendererType: 'simple',
    rendererName: 'simple1',
    selectionEnabled: false,
    selection: '*',
    centerView: true,
    mapCenterPolicy: 'auto' as const,
}

beforeEach(() => vi.clearAllMocks())

describe('getCreateSymmMolOptions', () => {
    it('suggests a unique "<mol> <symop>" name from the shared resolver data', () => {
        // First candidate is taken -> expect the "(1)" suffix.
        const objects = [fakeObject({ uid: 5, name: '1crn' }), fakeObject({ name: '1crn x,1/2-y,-z' })]
        const { ctx } = makeWorkerCtx({ scenes: [fakeScene({ uid: 100, objects, views: [fakeView({ uid: 1 })] })] })
        vi.mocked(getNewRendererOptions).mockReturnValue({
            ok: true,
            targetObjId: 5,
            groupName: '',
            rendererTypes: ['simple', 'ribbon'],
            defaultName: 'simple1',
            objName: '1crn',
            objClassName: 'MolCoord',
            isMol: true,
            currentSel: '',
            presetTypes: [{ name: 'Default1RendPreset', desc: 'Default1' }],
        })

        const res = getCreateSymmMolOptions(ctx, { viewId: 1, objId: 5, symmName: 'x,1/2-y,-z' })

        expect(getNewRendererOptions).toHaveBeenCalledWith(ctx, {
            sceneId: 100,
            sourceNodeId: 5,
            sourceNodeType: 'object',
        })
        expect(res).toEqual({
            ok: true,
            sceneId: 100,
            objName: '1crn x,1/2-y,-z(1)',
            objClassName: 'MolCoord',
            rendererTypes: ['simple', 'ribbon'],
            presetTypes: [{ name: 'Default1RendPreset', desc: 'Default1' }],
            defaultRendName: 'simple1',
        })
    })
})

describe('createSymmMol', () => {
    function makeHappyPath() {
        const matrix = { getAt: vi.fn(() => 0) }
        const rend = fakeRenderer({ uid: 10, type: '*symm', extra: { getXformMatrix: vi.fn(() => matrix) } })
        const srcMol = fakeObject({ uid: 5, renderers: [rend] })
        const scene = fakeScene({ uid: 100, objects: [srcMol], views: [fakeView({ uid: 1 })] })
        const copyAtoms = vi.fn(() => true)
        const newMol = fakeObject({ uid: 77, extra: { copyAtoms, xformByMat: vi.fn() } })
        const { ctx } = makeWorkerCtx({
            scenes: [scene],
            createObj: (name) => (name === 'MolCoord' ? newMol : null),
        })
        return { ctx, scene, srcMol, matrix, rend, newMol, copyAtoms }
    }

    it('copies, transforms, adds and sets up the renderer inside one undo txn', () => {
        const { ctx, scene, srcMol, matrix, rend, newMol } = makeHappyPath()

        const res = createSymmMol(ctx, {
            viewId: 1, objId: 5, rendId: 10, symmId: 3,
            objName: '  1crn x,1/2-y,-z  ', rendOpts: RENDER_OPTS,
        })

        expect(rend.getXformMatrix).toHaveBeenCalledWith(3)
        expect(newMol.name).toBe('1crn x,1/2-y,-z')
        const sel = vi.mocked(makeSel).mock.results[0].value
        expect(vi.mocked(makeSel)).toHaveBeenCalledWith(ctx, '*', 100)
        expect(newMol.copyAtoms).toHaveBeenCalledWith(srcMol, sel)
        expect(newMol.xformByMat).toHaveBeenCalledWith(matrix, sel)
        expect(scene.addObject).toHaveBeenCalledWith(newMol)
        expect(setupRenderer).toHaveBeenCalledWith(ctx, newMol, RENDER_OPTS, true)

        // Pin the mutation order: copy -> transform -> register -> renderer.
        const orderOf = (fn: unknown) =>
            vi.mocked(fn as () => void).mock.invocationCallOrder[0]
        expect(orderOf(newMol.copyAtoms)).toBeLessThan(orderOf(newMol.xformByMat))
        expect(orderOf(newMol.xformByMat)).toBeLessThan(orderOf(scene.addObject))
        expect(orderOf(scene.addObject)).toBeLessThan(orderOf(setupRenderer))

        expect(scene.undo).toMatchObject({ committed: ['Create symm mol'], rolledBack: [] })
        expect(res).toEqual({ ok: true, newObjId: 77, newObjName: '1crn x,1/2-y,-z' })
    })

    it('records create_symmetry_copy with the matrix as text and the trimmed name', () => {
        const { ctx } = makeHappyPath()

        createSymmMol(ctx, {
            viewId: 1, objId: 5, rendId: 10, symmId: 3,
            objName: '  1crn x,1/2-y,-z  ', rendOpts: RENDER_OPTS,
        })

        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'create_symmetry_copy', {
                objId: 5,
                // the 16 elements, row by row
                matrix: '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0',
                name: '1crn x,1/2-y,-z',
                rendererType: 'simple',
                // the selection is off, so it is not recorded
                selection: null,
                rendererName: 'simple1',
                preset: null,
                centerView: true,
            }, ['objId']],
        ])
    })

    it('rolls back and reports the error when copyAtoms fails', () => {
        const { ctx, scene, copyAtoms } = makeHappyPath()
        copyAtoms.mockReturnValue(false)

        const res = createSymmMol(ctx, {
            viewId: 1, objId: 5, rendId: 10, symmId: 3,
            objName: 'x', rendOpts: RENDER_OPTS,
        })

        expect(res.ok).toBe(false)
        expect(errorOf(res)).toContain('copyAtoms failed')
        expect(scene.addObject).not.toHaveBeenCalled()
        expect(scene.undo).toMatchObject({ committed: [], rolledBack: ['Create symm mol'] })
    })

    it('rolls back when setupRenderer fails after addObject', () => {
        const { ctx, scene } = makeHappyPath()
        vi.mocked(setupRenderer).mockReturnValue(null)

        const res = createSymmMol(ctx, {
            viewId: 1, objId: 5, rendId: 10, symmId: 3,
            objName: 'x', rendOpts: RENDER_OPTS,
        })

        expect(res.ok).toBe(false)
        expect(errorOf(res)).toContain('renderer creation failed')
        expect(scene.addObject).toHaveBeenCalled()
        expect(scene.undo.rolledBack).toEqual(['Create symm mol'])
    })

    it('fails fast without a txn when the symm renderer is missing', () => {
        const { ctx, scene } = makeHappyPath()

        const res = createSymmMol(ctx, {
            viewId: 1, objId: 5, rendId: 999, symmId: 3,
            objName: 'x', rendOpts: RENDER_OPTS,
        })

        expect(res).toEqual({ ok: false, error: 'symm renderer not found', code: 'not-found' })
        expect(scene.startUndoTxn).not.toHaveBeenCalled()
    })
})
