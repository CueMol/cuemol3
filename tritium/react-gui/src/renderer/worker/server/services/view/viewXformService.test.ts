/**
 * Degrade-detection tests for `viewXform` (worker service backing `ViewPane`,
 * the UXP `panel.fakedial` port).
 *
 * Pins the wire contract:
 *   - getViewXform reads view.zoom / slab / distance and center.{x,y,z}
 *   - setViewXform writes ONLY the fields present in args
 *   - zoom is clamped to >= 0.01, slab / distance to >= 0
 *   - center builds a fresh Vector (via svc.createObj) and assigns view.center
 *   - rotateView applies a relative rotation and records one rotate_view op
 *     per non-zero axis
 *   - translateView pans with view.translateViewDrag (dragging, the default)
 *     or view.translateView (commit), returns the resulting center and
 *     records pan_view
 *   - nudgeViewXform adds to the value the view holds and returns what it
 *     holds after the write (the view's own limits applied)
 *   - missing view -> { ok: false }
 */

import { describe, it, expect, vi } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    recordOp: vi.fn(),
}))

import { services } from '@renderer/worker/server/services/view/view.service'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { viewAnimStubs, okOf } from '@renderer/worker/testing'

const { getViewXform, setViewXform, nudgeViewXform, rotateView, translateView } = services

function makeView() {
    const setZoom = vi.fn()
    const setSlab = vi.fn()
    const setDistance = vi.fn()
    const setCenter = vi.fn()
    const rotateViewSpy = vi.fn()
    const translateViewSpy = vi.fn()
    const translateViewDragSpy = vi.fn()
    const center = { x: 1, y: 2, z: 3 }
    const view = {
        ...viewAnimStubs(),
        get zoom() {
            return 50
        },
        set zoom(v: number) {
            setZoom(v)
        },
        get slab() {
            return 100
        },
        set slab(v: number) {
            setSlab(v)
        },
        get distance() {
            return 120
        },
        set distance(v: number) {
            setDistance(v)
        },
        get center() {
            return center
        },
        set center(v: unknown) {
            setCenter(v)
        },
        getScene: () => ({ uid: 3 }),
        rotateView: rotateViewSpy,
        translateView: translateViewSpy,
        translateViewDrag: translateViewDragSpy,
    }
    return {
        view,
        setZoom,
        setSlab,
        setDistance,
        setCenter,
        rotateViewSpy,
        translateViewSpy,
        translateViewDragSpy,
    }
}

function makeCtx(view: unknown, createdVec?: unknown): WorkerContext {
    const vec = createdVec ?? { x: 0, y: 0, z: 0 }
    return {
        sceMgr: { getView: vi.fn(() => view) },
        svc: { createObj: vi.fn(() => vec) },
    } as unknown as WorkerContext
}

describe('viewXform.getViewXform', () => {
    it('reads zoom/slab/distance and center components', () => {
        const { view } = makeView()
        const res = getViewXform(makeCtx(view), { viewId: 7 })
        expect(res).toEqual({
            ok: true,
            zoom: 50,
            slab: 100,
            distance: 120,
            centerX: 1,
            centerY: 2,
            centerZ: 3,
        })
    })
})

describe('viewXform with a missing view', () => {
    it('every entry returns ok:false (not-found)', () => {
        const ctx = makeCtx(null)
        const notFound = { ok: false, code: 'not-found' }
        expect(getViewXform(ctx, { viewId: 7 })).toMatchObject(notFound)
        expect(setViewXform(ctx, { viewId: 7, zoom: 10 })).toMatchObject(notFound)
        expect(nudgeViewXform(ctx, { viewId: 7, zoom: 1 })).toMatchObject(notFound)
        expect(rotateView(ctx, { viewId: 7, rotX: 1, rotY: 0, rotZ: 0 })).toMatchObject(notFound)
        expect(translateView(ctx, { viewId: 7, dx: 1, dy: 0, dz: 0, dragging: true })).toMatchObject(notFound)
    })
})

describe('viewXform.setViewXform', () => {
    it('writes only the fields present in args', () => {
        const { view, setZoom, setSlab, setDistance, setCenter } = makeView()
        setViewXform(makeCtx(view), { viewId: 7, slab: 80 })
        expect(setSlab).toHaveBeenCalledWith(80)
        expect(setZoom).not.toHaveBeenCalled()
        expect(setDistance).not.toHaveBeenCalled()
        expect(setCenter).not.toHaveBeenCalled()
    })

    it('clamps zoom to >= 0.01 and slab/distance to >= 0, leaving in-range values alone', () => {
        const { view, setZoom, setSlab, setDistance } = makeView()
        const ctx = makeCtx(view)
        setViewXform(ctx, { viewId: 7, zoom: -5 })
        setViewXform(ctx, { viewId: 7, slab: -10 })
        setViewXform(ctx, { viewId: 7, distance: -1 })
        expect(setZoom).toHaveBeenCalledWith(0.01)
        expect(setSlab).toHaveBeenCalledWith(0)
        expect(setDistance).toHaveBeenCalledWith(0)
        setViewXform(ctx, { viewId: 7, zoom: 25 })
        expect(setZoom).toHaveBeenLastCalledWith(25)
    })

    it('builds a fresh Vector for center and assigns view.center', () => {
        const vec = { x: 0, y: 0, z: 0 }
        const { view, setCenter } = makeView()
        const ctx = makeCtx(view, vec)
        setViewXform(ctx, { viewId: 7, center: { x: 4, y: 5, z: 6 } })
        expect(ctx.svc.createObj).toHaveBeenCalledWith('Vector')
        expect(vec).toEqual({ x: 4, y: 5, z: 6 })
        expect(setCenter).toHaveBeenCalledWith(vec)
    })
})

describe('viewXform.setViewXform restoring a camera', () => {
    it('writes the rotation, then the distance before the slab', () => {
        // The slab no longer depends on the distance in C++, but a camera is
        // still written in one fixed order (rotation, center, distance, slab,
        // zoom), the order PyMOL's set_view relies on.
        const order: string[] = []
        const view = {
            ...viewAnimStubs(),
            setRotQuat: (q: { a: number; x: number; y: number; z: number }) => order.push(`rot ${q.a} ${q.x} ${q.y} ${q.z}`),
            set center(_v: unknown) { order.push('center') },
            set distance(v: number) { order.push(`distance ${v}`) },
            set slab(v: number) { order.push(`slab ${v}`) },
            set zoom(v: number) { order.push(`zoom ${v}`) },
        }
        const ctx = {
            sceMgr: { getView: vi.fn(() => view) },
            svc: { createObj: vi.fn(() => ({})) },
        } as unknown as WorkerContext
        setViewXform(ctx, {
            viewId: 7,
            rotation: { a: 1, x: 0, y: 0, z: 0 },
            center: { x: 1, y: 2, z: 3 },
            slab: 1000,
            distance: 800,
            zoom: 10,
        })
        expect(order).toEqual(['rot 1 0 0 0', 'center', 'distance 800', 'slab 1000', 'zoom 10'])
    })
})

describe('viewXform.nudgeViewXform', () => {
    // The View pane drags through this: each frame starts from the real value,
    // so a limit the view applies is what the field shows at once, and travel
    // past it is not piled up.
    it('adds to the real value and returns the value after the view limits it', () => {
        let slab = 9990
        const view = {
            ...viewAnimStubs(),
            zoom: 50,
            distance: 200,
            get slab() { return slab },
            set slab(v: number) { slab = Math.min(v, 10000) },
        }
        const res = nudgeViewXform(makeCtx(view), { viewId: 7, slab: 25 })
        expect(res).toEqual({ ok: true, zoom: 50, slab: 10000, distance: 200 })
        expect(okOf(nudgeViewXform(makeCtx(view), { viewId: 7, slab: -5 })).slab).toBe(9995)
    })
})

describe('viewXform.rotateView', () => {
    it('applies the relative rotation and records one rotate_view per non-zero axis', () => {
        vi.mocked(recordOp).mockClear()
        const { view, rotateViewSpy } = makeView()
        rotateView(makeCtx(view), { viewId: 7, rotX: 10, rotY: 0, rotZ: -5 })
        expect(rotateViewSpy).toHaveBeenCalledWith(10, 0, -5)
        expect(vi.mocked(recordOp).mock.calls.map((c) => [c[1], c[2], c[3]])).toEqual([
            [3, 'rotate_view', { axis: 'x', angle: 10 }],
            [3, 'rotate_view', { axis: 'z', angle: -5 }],
        ])
    })
})

describe('viewXform.translateView', () => {
    it('pans with the drag variant unless dragging is false, returns the resulting center and records pan_view', () => {
        vi.mocked(recordOp).mockClear()
        const { view, translateViewSpy, translateViewDragSpy } = makeView()
        const ctx = makeCtx(view)

        const res = translateView(ctx, { viewId: 7, dx: 5, dy: 0, dz: 0, dragging: true })
        expect(translateViewDragSpy).toHaveBeenCalledWith(5, 0, 0)
        expect(translateViewSpy).not.toHaveBeenCalled()
        expect(res).toEqual({ ok: true, centerX: 1, centerY: 2, centerZ: 3 })
        expect(vi.mocked(recordOp).mock.calls.map((c) => [c[1], c[2], c[3]])).toEqual([
            [3, 'pan_view', { dx: 5, dy: 0, dz: 0 }],
        ])

        // Omitted: the drag variant too.
        translateView(ctx, { viewId: 7, dx: 0, dy: 0, dz: 2 })
        expect(translateViewDragSpy).toHaveBeenLastCalledWith(0, 0, 2)
        expect(translateViewSpy).not.toHaveBeenCalled()

        // The final frame commits a normal property event.
        translateView(ctx, { viewId: 7, dx: 0, dy: -3, dz: 0, dragging: false })
        expect(translateViewSpy).toHaveBeenCalledWith(0, -3, 0)
        expect(translateViewDragSpy).toHaveBeenCalledTimes(2)
    })
})
