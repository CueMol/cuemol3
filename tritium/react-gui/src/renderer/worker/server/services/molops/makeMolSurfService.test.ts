/**
 * Degrade-detection tests for `makeMolSurf` (worker service backing the UXP
 * "Mol surface generation" tool dialog, `tools/makesurf`).
 *
 * Pins the wire contract:
 *   - compiles the selection via `makeSel(ctx, selStr, scene.uid)`
 *   - creates a MolSurfObj and calls
 *     `createSESFromMol(mol, sel, density, probeRadius)` with coerced numerics,
 *     then adds + embeds the object and attaches a `molsurf` renderer
 *     (target = mol name, colormode = molecule, CPKColoring), all inside a
 *     single "Create mol surface" undo txn
 *   - the renderer selection is only assigned when a selection string is given
 *   - numeric inputs are clamped (density >= 1, probe radius >= 0.1)
 *   - a blank object name falls back to a unique `sf_<molname>`
 *   - a throwing build rolls back the whole txn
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
import { okOf, errorOf, fakeObject, fakeScene, makeWorkerCtx } from '@renderer/worker/testing'

const { makeMolSurf, proposeMolSurfName } = services
const SEL = { __sel: true }

/** Scene 100 with molecule 1 and objects of the given names; createObj hands out surface 555. */
function makeCtx(opts: { molName?: string; existingObjNames?: string[] } = {}) {
    const mol = fakeObject({ uid: 1, name: opts.molName ?? 'm' })
    const others = (opts.existingObjNames ?? []).map((name) => fakeObject({ name }))
    const scene = fakeScene({ uid: 100, objects: [mol, ...others] })
    const createSES = vi.fn()
    const surf = fakeObject({
        uid: 555, className: 'MolSurfObj',
        extra: { createSESFromMol: createSES, forceEmbed: vi.fn() },
    })
    const { ctx, svc } = makeWorkerCtx({
        scenes: [scene],
        createObj: (name) => (name === 'MolSurfObj' ? surf : { __coloring: name }),
    })
    return { ctx, scene, mol, surf, createSES, createObj: svc.createObj }
}

describe('makeMolSurf', () => {
    beforeEach(() => {
        ;(makeSel as unknown as ReturnType<typeof vi.fn>).mockReturnValue(SEL)
        vi.clearAllMocks()
        ;(makeSel as unknown as ReturnType<typeof vi.fn>).mockReturnValue(SEL)
    })

    it('builds the surface and renderer inside a Create mol surface txn', () => {
        const { ctx, scene, mol, surf, createSES, createObj } = makeCtx({ molName: '1crn' })

        const res = okOf(makeMolSurf(ctx, {
            sceneId: 100, objId: 1, selStr: '', surfName: 'mysurf',
            density: 12, probeRadius: 1.4,
        }))

        expect(res.ok).toBe(true)
        expect(res.newObjId).toBe(555)
        expect(res.newObjName).toBe('mysurf')
        expect(makeSel).toHaveBeenCalledWith(ctx, '', 100)
        expect(scene.undo.committed).toEqual(['Create mol surface'])
        expect(createObj).toHaveBeenCalledWith('MolSurfObj')
        expect(createSES).toHaveBeenCalledWith(mol, SEL, 12, 1.4)
        expect(scene.addObject).toHaveBeenCalledWith(surf)
        expect(surf.forceEmbed).toHaveBeenCalled()
        expect(surf.name).toBe('mysurf')
        const rend = surf.renderers[0]
        expect(rend.target).toBe('1crn')
        expect(rend.colormode).toBe('molecule')
        expect(rend.coloring).toEqual({ __coloring: 'CPKColoring' })
        // No selection string -> renderer sel is left untouched.
        expect(rend.sel).toBeUndefined()
    })

    it('records create_surface with the resolved name and the clamped numbers; blank selection and auto backend as null', () => {
        const { ctx, mol, surf, createSES } = makeCtx({ molName: '1crn', existingObjNames: ['sf_1crn'] })

        makeMolSurf(ctx, {
            sceneId: 100, objId: 1, selStr: ' ', surfName: '  ',
            density: 0, probeRadius: 0, backend: 'auto',
        })
        // The clamped numbers (UXP: density >= 1, probe radius >= 0.1) and the
        // fallback name are what the build got too.
        expect(createSES).toHaveBeenCalledWith(mol, SEL, 1, 1.4)
        expect(surf.name).toBe('sf_1crn(1)')
        makeMolSurf(ctx, {
            sceneId: 100, objId: 1, selStr: 'chain A', surfName: 'mysurf',
            density: 12, probeRadius: 1.2, backend: 'ball',
        })

        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'create_surface',
                { objId: 1, selection: null, name: 'sf_1crn(1)', probeRadius: 1.4, density: 1, backend: null }, ['objId']],
            [100, 'create_surface',
                { objId: 1, selection: 'chain A', name: 'mysurf', probeRadius: 1.2, density: 12, backend: 'ball' }, ['objId']],
        ])
    })

    it('assigns the renderer selection only when a selection string is given', () => {
        const { ctx, surf } = makeCtx()
        makeMolSurf(ctx, {
            sceneId: 100, objId: 1, selStr: 'chain A', surfName: 's',
            density: 5, probeRadius: 1.4,
        })
        expect(surf.renderers[0].sel).toBe(SEL)
    })

    it('rolls back the txn when the build throws', () => {
        const { ctx, scene, createSES } = makeCtx()
        createSES.mockImplementation(() => {
            throw new Error('boom')
        })
        const res = makeMolSurf(ctx, {
            sceneId: 100, objId: 1, selStr: '', surfName: 's',
            density: 5, probeRadius: 1.4,
        })
        expect(res.ok).toBe(false)
        expect(errorOf(res)).toMatch(/boom/)
        expect(scene.undo).toMatchObject({ committed: [], rolledBack: ['Create mol surface'] })
    })

    it('returns ok=false without building when the selection fails to compile', () => {
        ;(makeSel as unknown as ReturnType<typeof vi.fn>).mockReturnValueOnce(null)
        const { ctx, createObj } = makeCtx()
        const res = makeMolSurf(ctx, {
            sceneId: 100, objId: 1, selStr: 'bogus(', surfName: 's',
            density: 5, probeRadius: 1.4,
        })
        expect(res.ok).toBe(false)
        expect(errorOf(res)).toMatch(/selection/)
        expect(createObj).not.toHaveBeenCalled()
    })

    it('returns ok=false when the molecule is missing', () => {
        const { ctx } = makeCtx()
        const res = makeMolSurf(ctx, {
            sceneId: 100, objId: 999, selStr: '', surfName: 's',
            density: 5, probeRadius: 1.4,
        })
        expect(res.ok).toBe(false)
        expect(errorOf(res)).toMatch(/molecule/)
    })
})

describe('makeMolSurf backend selection', () => {
    beforeEach(() => vi.clearAllMocks())

    it('sets sesbackend when an explicit backend is requested', () => {
        const { ctx, surf, createSES } = makeCtx()
        // The property is set BEFORE the generation it applies to.
        let backendAtBuild: unknown
        createSES.mockImplementation(() => { backendAtBuild = surf.sesbackend })
        makeMolSurf(ctx, {
            sceneId: 100, objId: 1, selStr: '', surfName: 's',
            density: 1, probeRadius: 1.4, backend: 'ball',
        })
        expect(backendAtBuild).toBe('ball')
    })

    it.each([['auto'], [undefined]])(
        'leaves sesbackend untouched for backend=%s',
        (backend) => {
            const { ctx, surf } = makeCtx()
            makeMolSurf(ctx, {
                sceneId: 100, objId: 1, selStr: '', surfName: 's',
                density: 1, probeRadius: 1.4,
                backend: backend as 'auto' | undefined,
            })
            expect('sesbackend' in surf).toBe(false)
        },
    )
})

describe('proposeMolSurfName', () => {
    it('suggests a unique sf_<molname>, with a (N) suffix when the bare name is taken (UXP makeSugName)', () => {
        const { ctx } = makeCtx({
            molName: '1crn',
            existingObjNames: ['sf_1crn', 'sf_1crn(1)'],
        })
        expect(proposeMolSurfName(ctx, { sceneId: 100, objId: 1 })).toEqual({
            name: 'sf_1crn(2)',
        })
    })

    it('returns an empty name when the molecule is missing', () => {
        const { ctx } = makeCtx()
        expect(proposeMolSurfName(ctx, { sceneId: 100, objId: 999 })).toEqual({
            name: '',
        })
    })
})
