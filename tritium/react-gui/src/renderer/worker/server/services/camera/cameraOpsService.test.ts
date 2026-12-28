import { describe, it, expect, vi } from 'vitest'

vi.mock('@renderer/worker/server/actions/serviceOps', () => ({ recordOp: vi.fn() }))

import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { services } from '@renderer/worker/server/services/camera/camera.service'
import { okOf, fakeCamera, fakeScene, fakeView, makeWorkerCtx } from '@renderer/worker/testing'

/** Scene 1 with view 7; every name resolves to the same `camera`, the given ones exist. */
function buildCtx(opts: { existingNames?: string[]; visSize?: number } = {}) {
    const camera = fakeCamera({
        name: 'cam0', visSize: opts.visSize,
        extra: { saveVisSettings: vi.fn(), loadVisSettings: vi.fn(), clearVisSettings: vi.fn() },
    })
    const scene = fakeScene({
        uid: 1,
        views: [fakeView({ uid: 7 })],
        extra: {
            hasCamera: (name: string) => (opts.existingNames ?? []).includes(name),
            getCameraRef: () => camera,
            destroyCamera: vi.fn(() => true),
        },
    })
    const { ctx } = makeWorkerCtx({ scenes: [scene] })
    return { ctx, scene, camera }
}

describe('cameraOps.createCamera', () => {
    it('rejects empty / whitespace names', () => {
        const { ctx, scene } = buildCtx()
        expect(services.createCamera(ctx, { sceneId: 1, viewId: 7, name: '  ' }).ok).toBe(false)
        expect(scene.saveViewToCam).not.toHaveBeenCalled()
    })

    // UXP `ws.createCamera` prompts with a suggestion but never checks the
    // answer: an existing name is overwritten in place (Scene::setCamera is an
    // upsert), under the "Change camera" label rather than "Create camera".
    it('saves a new name as "Create camera", and overwrites an existing one as "Change camera" instead of refusing it', () => {
        const fresh = buildCtx()
        const created = okOf(services.createCamera(fresh.ctx, { sceneId: 1, viewId: 7, name: 'cam0' }))
        expect(created.overwritten).toBe(false)
        expect(fresh.scene.undo.committed).toEqual(['Create camera: cam0'])
        expect(fresh.scene.saveViewToCam).toHaveBeenCalledWith(7, 'cam0')

        const { ctx, scene } = buildCtx({ existingNames: ['cam0'] })
        const res = okOf(services.createCamera(ctx, { sceneId: 1, viewId: 7, name: 'cam0' }))
        expect(res.overwritten).toBe(true)
        expect(scene.undo.committed).toEqual(['Change camera cam0'])
        expect(scene.saveViewToCam).toHaveBeenCalledWith(7, 'cam0')
    })
})

describe('cameraOps.destroyCamera', () => {
    it('refuses an unknown name, and deletes a known one in a "Destroy camera" txn', () => {
        const none = buildCtx()
        expect(services.destroyCamera(none.ctx, { sceneId: 1, name: 'nope' }).ok).toBe(false)
        expect(none.scene.destroyCamera).not.toHaveBeenCalled()
        expect(none.scene.startUndoTxn).not.toHaveBeenCalled()

        const { ctx, scene } = buildCtx({ existingNames: ['cam0'] })
        const res = services.destroyCamera(ctx, { sceneId: 1, name: 'cam0' })
        expect(res.ok).toBe(true)
        expect(scene.undo.committed).toEqual(['Destroy camera: cam0'])
        expect(scene.destroyCamera).toHaveBeenCalledWith('cam0')
    })
})

describe('cameraOps: the reserved "__current"', () => {
    // It is the live view point: only syncCurrentCam writes it, and no
    // ordinary camera op may overwrite, delete, rename or apply it (the
    // console reaches these same services).
    it('is refused by the camera ops, which then touch neither the scene nor the undo stack', () => {
        const b = buildCtx({ existingNames: ['__current'] })
        const results = [
            services.destroyCamera(b.ctx, { sceneId: 1, name: '__current' }),
            services.saveViewToCamera(b.ctx, { sceneId: 1, viewId: 7, name: ' __current ' }),
            services.renameCamera(b.ctx, { sceneId: 1, oldName: '__current', newName: 'mine' }),
            services.applyCameraToView(b.ctx, { sceneId: 1, viewId: 7, name: '__current' }),
        ]
        for (const res of results) expect(res).toEqual(expect.objectContaining({ ok: false, error: '"__current" is reserved' }))
        expect(b.scene.destroyCamera).not.toHaveBeenCalled()
        expect(b.scene.saveViewToCam).not.toHaveBeenCalled()
        expect(b.scene.setCamera).not.toHaveBeenCalled()
        expect(b.scene.loadViewFromCam).not.toHaveBeenCalled()
        expect(b.scene.startUndoTxn).not.toHaveBeenCalled()
    })
})

describe('cameraOps.renameCamera', () => {
    it('refuses an unchanged, an empty and an already taken name', () => {
        const { ctx, scene } = buildCtx({ existingNames: ['cam0', 'cam1'] })
        for (const newName of ['cam0', '   ', 'cam1']) {
            expect(services.renameCamera(ctx, { sceneId: 1, oldName: 'cam0', newName }).ok).toBe(false)
        }
        expect(scene.destroyCamera).not.toHaveBeenCalled()
        expect(scene.setCamera).not.toHaveBeenCalled()
    })

    it('runs destroyCamera + setCamera atomically under "Rename camera" txn', () => {
        const { ctx, scene, camera } = buildCtx({
            existingNames: ['cam0'],
        })
        const res = services.renameCamera(ctx, {
            sceneId: 1, oldName: 'cam0', newName: 'cam-new',
        })
        expect(res.ok).toBe(true)
        // Two mutations, one undo step.
        expect(scene.startUndoTxn.mock.calls).toEqual([['Rename camera cam0']])
        expect(scene.destroyCamera).toHaveBeenCalledWith('cam0')
        expect(scene.setCamera).toHaveBeenCalledWith('cam-new', camera)
    })
})

describe('cameraOps.saveViewToCamera', () => {
    it('saves the view in a "Change camera" txn, with the visibility flags only when asked', () => {
        const plain = buildCtx()
        expect(services.saveViewToCamera(plain.ctx, {
            sceneId: 1, viewId: 7, name: 'cam0', withVisFlags: false,
        }).ok).toBe(true)
        expect(plain.scene.undo.committed).toEqual(['Change camera cam0'])
        expect(plain.scene.saveViewToCam).toHaveBeenCalledWith(7, 'cam0')
        expect(plain.camera.saveVisSettings).not.toHaveBeenCalled()

        const vis = buildCtx()
        expect(services.saveViewToCamera(vis.ctx, {
            sceneId: 1, viewId: 7, name: 'cam0', withVisFlags: true,
        }).ok).toBe(true)
        expect(vis.camera.saveVisSettings).toHaveBeenCalledWith(vis.scene)
        // The view and its flags are one undo step.
        expect(vis.scene.startUndoTxn).toHaveBeenCalledTimes(1)
    })
})

describe('cameraOps.applyCameraToView', () => {
    it('rejects unknown camera', () => {
        const { ctx, scene } = buildCtx()
        const res = services.applyCameraToView(ctx, {
            sceneId: 1, viewId: 7, name: 'cam0', withVisFlags: false,
        })
        expect(res.ok).toBe(false)
        expect(scene.loadViewFromCam).not.toHaveBeenCalled()
    })

    // A plain camera apply is a navigation, not a scene mutation (UXP), and a
    // camera with no flags has nothing to load: neither opens an undo txn.
    it.each([
        { name: 'withVisFlags=false', withVisFlags: false, vis_size: 3 },
        { name: 'a camera that holds no flags', withVisFlags: true, vis_size: 0 },
    ])('moves the view without a txn or a flag load for $name', ({ withVisFlags, vis_size }) => {
        const { ctx, scene, camera } = buildCtx({
            existingNames: ['cam0'],
            visSize: vis_size,
        })
        const res = services.applyCameraToView(ctx, {
            sceneId: 1, viewId: 7, name: 'cam0', withVisFlags,
        })
        expect(res.ok).toBe(true)
        expect(scene.loadViewFromCam).toHaveBeenCalledWith(7, 'cam0')
        expect(scene.startUndoTxn).not.toHaveBeenCalled()
        expect(camera.loadVisSettings).not.toHaveBeenCalled()
    })

    it('also loads vis settings under a separate txn when vis_size > 0 and withVisFlags=true', () => {
        const { ctx, camera, scene } = buildCtx({
            existingNames: ['cam0'],
            visSize: 3,
        })
        const res = services.applyCameraToView(ctx, {
            sceneId: 1, viewId: 7, name: 'cam0', withVisFlags: true,
        })
        expect(res.ok).toBe(true)
        expect(scene.undo.committed).toEqual(['Load camera cam0 settings'])
        expect(camera.loadVisSettings).toHaveBeenCalledWith(scene)
    })
})

describe('cameraOps.clearCameraVisFlags', () => {
    it('refuses a camera that holds no flags', () => {
        const { ctx, camera, scene } = buildCtx({ visSize: 0 })
        const res = services.clearCameraVisFlags(ctx, { sceneId: 1, name: 'cam0' })
        expect(res.ok).toBe(false)
        expect(camera.clearVisSettings).not.toHaveBeenCalled()
        expect(scene.startUndoTxn).not.toHaveBeenCalled()
    })

    it('clears vis flags under undo txn when vis_size > 0', () => {
        const { ctx, camera, scene } = buildCtx({
            visSize: 4,
        })
        const res = services.clearCameraVisFlags(ctx, { sceneId: 1, name: 'cam0' })
        expect(res.ok).toBe(true)
        expect(scene.undo.committed).toEqual(['Clear visibility flags in cam0'])
        expect(camera.clearVisSettings).toHaveBeenCalled()
    })
})

// The action log replays these by name, so the op each camera service stands
// for, and its arguments, are a wire format. A create is a save_camera; only
// the flag load of an apply is recorded (the view move is not an edit).
describe('cameraOps: recorded ops', () => {
    it('records each service as its op', () => {
        const { ctx } = buildCtx({ existingNames: ['cam0'], visSize: 2 })
        vi.mocked(recordOp).mockClear()
        services.createCamera(ctx, { sceneId: 1, viewId: 7, name: ' camA ' })
        services.saveViewToCamera(ctx, { sceneId: 1, viewId: 7, name: 'cam0', withVisFlags: true })
        services.applyCameraToView(ctx, { sceneId: 1, viewId: 7, name: 'cam0', withVisFlags: true })
        services.clearCameraVisFlags(ctx, { sceneId: 1, name: 'cam0' })
        services.renameCamera(ctx, { sceneId: 1, oldName: 'cam0', newName: 'camB' })
        services.destroyCamera(ctx, { sceneId: 1, name: 'cam0' })
        expect(vi.mocked(recordOp).mock.calls.map((c) => [c[2], c[3]])).toEqual([
            ['save_camera', { name: 'camA', withVisibility: null }],
            ['save_camera', { name: 'cam0', withVisibility: true }],
            ['apply_camera', { name: 'cam0', withVisibility: true }],
            ['clear_camera_visibility', { name: 'cam0' }],
            ['rename_camera', { name: 'cam0', newName: 'camB' }],
            ['delete_camera', { name: 'cam0' }],
        ])
    })
})
