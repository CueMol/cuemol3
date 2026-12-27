/**
 * Contract tests for the renderer clip plane services
 * (`worker/server/services/molops/clipRendererByPlane.ts`).
 *
 * Pins what a later change must not break silently:
 *   - the plane taken from the view is the front slab plane: its point on the
 *     eye side of the centre, its normal pointing away from the eye, and
 *     never behind the eye;
 *   - the plane is stored in the renderer's local coordinates (inside its
 *     `xformMat`), in the `clip_planes` wire format;
 *   - one call is one undo step, and removing the plane resets the property
 *     instead of storing an empty value.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeObject, fakeRenderer, fakeScene, fakeView, makeWorkerCtx } from '@renderer/worker/testing'

// Spied on, not replaced: the fake scene's transactions reach the real action log.
vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@renderer/worker/server/actions/serviceOps')>()
    return { ...actual, recordOp: vi.fn(actual.recordOp) }
})
import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import {
    clipRendererByPlane,
    listClipTargets,
    planeToLocal,
    slabFrontPlane,
    unclipRenderer,
} from '@renderer/worker/server/services/molops/clipRendererByPlane'

/** A `Matrix` wrapper stand-in over row-major 3x4 rows (1-based `getAt`). */
function matrixOf(rows: number[][]) {
    return { getAt: (i: number, j: number) => rows[i - 1][j - 1] }
}

const IDENT = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]]

describe('slabFrontPlane', () => {
    it('lies on the eye side of the centre, facing away from the eye', () => {
        const pl = slabFrontPlane([1, 2, 3], [0, 0, 1], 10, 200)
        expect(pl.point).toEqual([1, 2, 8])
        expect(pl.normal).toEqual([-0, -0, -1])
    })

    it('stays in front of the eye when the slab is deeper than the view distance', () => {
        const pl = slabFrontPlane([0, 0, 0], [0, 0, 1], 1000, 50)
        expect(pl.point[2]).toBeCloseTo(49.9)
    })
})

describe('planeToLocal', () => {
    it('undoes the rotation and translation of xformMat', () => {
        // local -> world: rotate 90 deg about z, then move by (10, 0, 0)
        const m = [[0, -1, 0, 10], [1, 0, 0, 0], [0, 0, 1, 0]]
        const local = planeToLocal(m, { normal: [0, 1, 0], point: [10, 5, 0] })!
        // world point (10, 5, 0) is local (5, 0, 0); world +y is local +x
        expect(local.point[0]).toBeCloseTo(5)
        expect(local.point[1]).toBeCloseTo(0)
        expect(local.normal[0]).toBeCloseTo(1)
        expect(local.normal[1]).toBeCloseTo(0)
    })

    it('refuses a matrix that cannot be inverted', () => {
        const m = [[0, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]]
        expect(planeToLocal(m, { normal: [0, 0, 1], point: [0, 0, 0] })).toBeNull()
    })
})

describe('clipRendererByPlane / unclipRenderer', () => {
    beforeEach(() => vi.clearAllMocks())

    function setup() {
        const rend = fakeRenderer({ uid: 50, extra: { xformMat: matrixOf(IDENT) } })
        const view = fakeView({ uid: 7 })
        const obj = fakeObject({ className: 'MolCoord', renderers: [rend] })
        const scene = fakeScene({ uid: 100, views: [view], objects: [obj] })
        const { ctx } = makeWorkerCtx({ scenes: [scene] })
        return { rend, scene, ctx }
    }

    it('writes the world plane as clip_planes, with the cap mode, in one undo step, and records clip_renderer', () => {
        const { rend, scene, ctx } = setup()
        const res = clipRendererByPlane(ctx, {
            sceneId: 100,
            viewId: 7,
            rendIds: [50],
            plane: { normal: [0, 0, -2], point: [1, 2, 3] },
            cap: 'off',
        })
        expect(res.ok).toBe(true)
        // the normal is stored at unit length: "nx ny nz px py pz"
        expect(rend.setProp).toHaveBeenCalledWith('clip_planes', '0 0 -1 1 2 3')
        expect(rend.setProp).toHaveBeenCalledWith('clip_cap_mode', 'off')
        expect(scene.undo.committed).toEqual(['Clip renderer by plane'])
        // Recorded with the world plane as it was given, not the stored local one.
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'clip_renderer', { rendId: 50, normal: [0, 0, -2], point: [1, 2, 3], cap: 'off' }, ['rendId']],
        ])
    })

    it('leaves the cap mode alone when none is given, and fails on an unknown renderer', () => {
        const { rend, scene, ctx } = setup()
        clipRendererByPlane(ctx, {
            sceneId: 100, viewId: 7, rendIds: [50],
            plane: { normal: [1, 0, 0], point: [0, 0, 0] },
        })
        expect(rend.setProp).not.toHaveBeenCalledWith('clip_cap_mode', expect.anything())

        const res = clipRendererByPlane(ctx, {
            sceneId: 100, viewId: 7, rendIds: [999],
            plane: { normal: [1, 0, 0], point: [0, 0, 0] },
        })
        expect(res.ok).toBe(false)
        // the failed call left no undo step
        expect(scene.undo.committed).toHaveLength(1)
    })

    it('removes the plane by resetting the property, and records remove_clip_plane', () => {
        const { rend, scene, ctx } = setup()
        const res = unclipRenderer(ctx, { sceneId: 100, rendIds: [50] })
        expect(res).toEqual({ ok: true })
        expect(rend.resetProp).toHaveBeenCalledWith('clip_planes')
        expect(rend.setProp).not.toHaveBeenCalled()
        expect(scene.undo.committed).toEqual(['Remove clip plane'])
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'remove_clip_plane', { rendId: 50 }, ['rendId']],
        ])
    })
})

describe('listClipTargets', () => {
    it('lists renderers and groups with what a clip applies to, leaving helpers out', () => {
        const member = fakeRenderer({ uid: 61, type: 'cartoon', name: 'c1', group: 'grp', props: { clip_planes: '0 0 1 0 0 0' } })
        const group = fakeRenderer({ uid: 60, type: '*group', name: 'grp' })
        const plain = fakeRenderer({ uid: 50, type: 'dsurface', name: 's1' })
        const helper = fakeRenderer({ uid: 70, type: '*selection', name: '' })
        const obj = fakeObject({ uid: 1, name: 'm', className: 'MolCoord', renderers: [group, member, plain, helper] })
        const scene = fakeScene({ uid: 100, objects: [obj] })
        const { ctx } = makeWorkerCtx({ scenes: [scene] })

        const res = listClipTargets(ctx, { sceneId: 100 })
        expect(res.ok && res.targets.map((t) => [t.id, t.isGroup, t.rendIds, t.clipped])).toEqual([
            [60, true, [61], true],
            [61, false, [61], true],
            [50, false, [50], false],
        ])
    })
})
