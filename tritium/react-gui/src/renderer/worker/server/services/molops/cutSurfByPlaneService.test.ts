/**
 * Degrade-detection tests for `cutSurfByPlane` (worker service backing the UXP
 * "MolSurf cutting tool" dialog, `tools/surf-cutbyplane`).
 *
 * Pins the wire contract:
 *   - derives the clip plane from the view: rotation.conjugate().toMatrix()
 *     .mulvec(+Z), center = view.center + normal*(slab/2), normal flipped
 *   - mode -> (keepBody, keepSection) flags passed to cutByPlane2
 *   - "separate" mode clones the surface via StreamManager (toXML/fromXML),
 *     names it sect_<base>, adds it, and cuts body vs section into two objects
 *   - density coerced to >= 0.1 (default 5.0)
 *   - all mutations run inside a "Cut surface by plane" undo txn; a throw rolls
 *     back
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// Spied on, not replaced: the fake scene's transactions reach the real action log.
vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@renderer/worker/server/actions/serviceOps')>()
    return { ...actual, recordOp: vi.fn(actual.recordOp) }
})

import { services } from '@renderer/worker/server/services/molops/molops.service'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { okOf, errorOf, fakeObject, fakeScene, fakeView, makeWorkerCtx } from '@renderer/worker/testing'
import type { FakeObject } from '@renderer/worker/testing'

const { cutSurfByPlane } = services

// Marker vectors so we can assert the plane math wiring by identity.
const NORM_ROT = { __v: 'rot', scale: vi.fn() }
const NORM_SCALED_HALF = { __v: 'scaledHalf' }
const NORM_FLIPPED = { __v: 'flipped' }
const VIEW_CENTER = { __v: 'center', add: vi.fn() }
const PLANE_CENTER = { __v: 'planeCenter' }

function wireVectors() {
    // normal starts as NORM_Z (from createObj+set4), becomes NORM_ROT after
    // mulvec; NORM_ROT.scale(slab/2) -> NORM_SCALED_HALF, NORM_ROT.scale(-1) ->
    // NORM_FLIPPED; view.center.add(NORM_SCALED_HALF) -> PLANE_CENTER.
    NORM_ROT.scale = vi.fn((s: number) =>
        s < 0 ? NORM_FLIPPED : NORM_SCALED_HALF,
    )
    VIEW_CENTER.add = vi.fn(() => PLANE_CENTER)
}

/** Scene 100 with view 7 (slab 10), the target and objects of the given names; a clone gives `cloneObj`. */
function makeCtx(opts: { tgt: FakeObject; cloneObj?: FakeObject; existingNames?: string[] }) {
    const matrix = { mulvec: vi.fn(() => NORM_ROT) }
    const rotation = { conjugate: vi.fn(() => ({ toMatrix: vi.fn(() => matrix) })) }
    const view = fakeView({ uid: 7, extra: { slab: 10, rotation, center: VIEW_CENTER } })
    const others = (opts.existingNames ?? []).map((name) => fakeObject({ name }))
    const scene = fakeScene({ uid: 100, objects: [opts.tgt, ...others], views: [view] })
    const { ctx, strMgr } = makeWorkerCtx({
        scenes: [scene],
        createObj: () => ({ __v: 'z', set4: vi.fn() }),
        extra: { strMgr: { toXML: vi.fn(() => '<xml/>'), fromXML: vi.fn(() => opts.cloneObj ?? null) } },
    })
    return { ctx, scene, rotation, strMgr }
}

function makeSurf(uid: number, name = 'surf1', cutByPlane2 = vi.fn()) {
    return fakeObject({ uid, name, className: 'MolSurfObj', extra: { cutByPlane2 } })
}

const BASE = { sceneId: 100, viewId: 7, objId: 11, mode: 'full' as const, density: 5 }

describe('cutSurfByPlane', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        wireVectors()
    })

    it('full mode: cuts the target with (body=true, sect=true) in one txn', () => {
        const tgt = makeSurf(11)
        const { ctx, scene, rotation } = makeCtx({ tgt })

        const res = cutSurfByPlane(ctx, { ...BASE, mode: 'full' })

        expect(res.ok).toBe(true)
        expect(scene.undo.committed).toEqual(['Cut surface by plane'])
        // plane math wiring
        expect(rotation.conjugate).toHaveBeenCalled()
        expect(VIEW_CENTER.add).toHaveBeenCalledWith(NORM_SCALED_HALF)
        // cutByPlane2(density, flippedNormal, planeCenter, body, sect)
        expect(tgt.cutByPlane2).toHaveBeenCalledWith(5, NORM_FLIPPED, PLANE_CENTER, true, true)
    })

    it('sect mode -> (body=false, sect=true)', () => {
        const tgt = makeSurf(11)
        const { ctx } = makeCtx({ tgt })
        cutSurfByPlane(ctx, { ...BASE, mode: 'sect' })
        expect(tgt.cutByPlane2).toHaveBeenCalledWith(5, NORM_FLIPPED, PLANE_CENTER, false, true)
    })

    it('body mode -> (body=true, sect=false)', () => {
        const tgt = makeSurf(11)
        const { ctx } = makeCtx({ tgt })
        cutSurfByPlane(ctx, { ...BASE, mode: 'body' })
        expect(tgt.cutByPlane2).toHaveBeenCalledWith(5, NORM_FLIPPED, PLANE_CENTER, true, false)
    })

    it('separate mode: clones, names sect_<base>, adds, cuts body and section', () => {
        const tgt = makeSurf(11, 'mysurf')
        const sect = makeSurf(22, '')
        const { ctx, scene, strMgr } = makeCtx({ tgt, cloneObj: sect })

        const res = okOf(cutSurfByPlane(ctx, { ...BASE, mode: 'separate' }))

        expect(res.ok).toBe(true)
        expect(res.sectObjId).toBe(22)
        expect(strMgr.toXML).toHaveBeenCalledWith(tgt)
        expect(strMgr.fromXML).toHaveBeenCalledWith('<xml/>', 100)
        expect(sect.name).toBe('sect_mysurf')
        expect(scene.addObject).toHaveBeenCalledWith(sect)
        // section obj keeps only section, target keeps only body
        expect(sect.cutByPlane2).toHaveBeenCalledWith(5, NORM_FLIPPED, PLANE_CENTER, false, true)
        expect(tgt.cutByPlane2).toHaveBeenCalledWith(5, NORM_FLIPPED, PLANE_CENTER, true, false)
    })

    it('separate mode: appends a numeric suffix when sect_<base> is taken', () => {
        const tgt = makeSurf(11, 'mysurf')
        const sect = makeSurf(22, '')
        const { ctx } = makeCtx({ tgt, cloneObj: sect, existingNames: ['sect_mysurf'] })
        cutSurfByPlane(ctx, { ...BASE, mode: 'separate' })
        expect(sect.name).toBe('sect1_mysurf')
    })

    it('coerces density < 0.1 to 5.0, and records cut_surface with the coerced value', () => {
        const tgt = makeSurf(11)
        const { ctx } = makeCtx({ tgt })
        cutSurfByPlane(ctx, { ...BASE, density: 0 })
        expect(tgt.cutByPlane2).toHaveBeenCalledWith(5, NORM_FLIPPED, PLANE_CENTER, true, true)
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'cut_surface', { surfId: BASE.objId, mode: BASE.mode, density: 5 }, ['surfId']],
        ])
    })

    it('rolls back the txn when cutByPlane2 throws', () => {
        const tgt = makeSurf(11, 'surf1', vi.fn(() => { throw new Error('boom') }))
        const { ctx, scene } = makeCtx({ tgt })
        const res = cutSurfByPlane(ctx, { ...BASE })
        expect(res.ok).toBe(false)
        expect(errorOf(res)).toMatch(/boom/)
        expect(scene.undo).toMatchObject({ committed: [], rolledBack: ['Cut surface by plane'] })
    })

    it('returns ok=false when the surface object is missing', () => {
        const { ctx } = makeCtx({ tgt: makeSurf(11) })
        const res = cutSurfByPlane(ctx, { ...BASE, objId: 999 })
        expect(res.ok).toBe(false)
        expect(errorOf(res)).toMatch(/surface object/)
    })
})
