import { describe, it, expect, vi } from 'vitest'

vi.mock('@renderer/worker/server/actions/serviceOps', () => ({ recordOp: vi.fn() }))

import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { services } from '@renderer/worker/server/services/camera/camera.service'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import { viewAnimStubs, okOf } from '@renderer/worker/testing'

interface BuildCtxOpts {
    existingNames?: string[]
    /** Camera-ref returned by scene.getCameraRef. */
    camera?: { vis_size?: number }
    saveViewToCamReturns?: boolean
    sceneOk?: boolean
}

function buildCtx(opts: BuildCtxOpts = {}) {
    const startUndoTxn = vi.fn()
    const commitUndoTxn = vi.fn()
    const rollbackUndoTxn = vi.fn()

    const saveVisSettings = vi.fn()
    const loadVisSettings = vi.fn()
    const clearVisSettings = vi.fn()
    const camera = {
        vis_size: opts.camera?.vis_size ?? 0,
        saveVisSettings, loadVisSettings, clearVisSettings,
    }

    const saveViewToCam = vi.fn(() => opts.saveViewToCamReturns ?? true)
    const loadViewFromCam = vi.fn()
    const setCamera = vi.fn()
    const destroyCamera = vi.fn(() => true)
    const hasCamera = vi.fn((n: string) =>
        (opts.existingNames ?? []).includes(n),
    )
    const getCameraRef = vi.fn((_n: string) => camera)

    const scene = {
        startUndoTxn, commitUndoTxn, rollbackUndoTxn,
        saveViewToCam, loadViewFromCam, setCamera, destroyCamera,
        hasCamera, getCameraRef,
    }
    const getScene = vi.fn(() => (opts.sceneOk === false ? null : scene))
    const view = viewAnimStubs()
    const ctx = { sceMgr: { getScene, getView: () => view } } as unknown as WorkerContext

    return {
        ctx, scene, camera,
        saveViewToCam, loadViewFromCam, setCamera, destroyCamera,
        hasCamera, getCameraRef,
        saveVisSettings, loadVisSettings, clearVisSettings,
        startUndoTxn, commitUndoTxn,
    }
}

describe('cameraOps.createCamera', () => {
    it('rejects empty / whitespace names', () => {
        const { ctx, saveViewToCam } = buildCtx()
        expect(services.createCamera(ctx, { sceneId: 1, viewId: 7, name: '  ' }).ok).toBe(false)
        expect(saveViewToCam).not.toHaveBeenCalled()
    })

    // UXP `ws.createCamera` prompts with a suggestion but never checks the
    // answer: an existing name is overwritten in place (Scene::setCamera is an
    // upsert), under the "Change camera" label rather than "Create camera".
    it('saves a new name as "Create camera", and overwrites an existing one as "Change camera" instead of refusing it', () => {
        const fresh = buildCtx()
        const created = okOf(services.createCamera(fresh.ctx, { sceneId: 1, viewId: 7, name: 'cam0' }))
        expect(created.overwritten).toBe(false)
        expect(fresh.startUndoTxn).toHaveBeenCalledWith('Create camera: cam0')
        expect(fresh.saveViewToCam).toHaveBeenCalledWith(7, 'cam0')

        const { ctx, saveViewToCam, startUndoTxn } = buildCtx({ existingNames: ['cam0'] })
        const res = okOf(services.createCamera(ctx, { sceneId: 1, viewId: 7, name: 'cam0' }))
        expect(res.overwritten).toBe(true)
        expect(startUndoTxn).toHaveBeenCalledWith('Change camera cam0')
        expect(saveViewToCam).toHaveBeenCalledWith(7, 'cam0')
    })
})

describe('cameraOps.destroyCamera', () => {
    it('refuses an unknown name, and deletes a known one in a "Destroy camera" txn', () => {
        const none = buildCtx()
        expect(services.destroyCamera(none.ctx, { sceneId: 1, name: 'nope' }).ok).toBe(false)
        expect(none.destroyCamera).not.toHaveBeenCalled()
        expect(none.startUndoTxn).not.toHaveBeenCalled()

        const { ctx, destroyCamera, startUndoTxn } = buildCtx({ existingNames: ['cam0'] })
        const res = services.destroyCamera(ctx, { sceneId: 1, name: 'cam0' })
        expect(res.ok).toBe(true)
        expect(startUndoTxn).toHaveBeenCalledWith('Destroy camera: cam0')
        expect(destroyCamera).toHaveBeenCalledWith('cam0')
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
        expect(b.destroyCamera).not.toHaveBeenCalled()
        expect(b.saveViewToCam).not.toHaveBeenCalled()
        expect(b.setCamera).not.toHaveBeenCalled()
        expect(b.loadViewFromCam).not.toHaveBeenCalled()
        expect(b.startUndoTxn).not.toHaveBeenCalled()
    })
})

describe('cameraOps.renameCamera', () => {
    it('refuses an unchanged, an empty and an already taken name', () => {
        const { ctx, destroyCamera, setCamera } = buildCtx({ existingNames: ['cam0', 'cam1'] })
        for (const newName of ['cam0', '   ', 'cam1']) {
            expect(services.renameCamera(ctx, { sceneId: 1, oldName: 'cam0', newName }).ok).toBe(false)
        }
        expect(destroyCamera).not.toHaveBeenCalled()
        expect(setCamera).not.toHaveBeenCalled()
    })

    it('runs destroyCamera + setCamera atomically under "Rename camera" txn', () => {
        const { ctx, destroyCamera, setCamera, camera, startUndoTxn } = buildCtx({
            existingNames: ['cam0'],
        })
        const res = services.renameCamera(ctx, {
            sceneId: 1, oldName: 'cam0', newName: 'cam-new',
        })
        expect(res.ok).toBe(true)
        // Two mutations, one undo step.
        expect(startUndoTxn.mock.calls).toEqual([['Rename camera cam0']])
        expect(destroyCamera).toHaveBeenCalledWith('cam0')
        expect(setCamera).toHaveBeenCalledWith('cam-new', camera)
    })
})

describe('cameraOps.saveViewToCamera', () => {
    it('saves the view in a "Change camera" txn, with the visibility flags only when asked', () => {
        const plain = buildCtx()
        expect(services.saveViewToCamera(plain.ctx, {
            sceneId: 1, viewId: 7, name: 'cam0', withVisFlags: false,
        }).ok).toBe(true)
        expect(plain.startUndoTxn).toHaveBeenCalledWith('Change camera cam0')
        expect(plain.saveViewToCam).toHaveBeenCalledWith(7, 'cam0')
        expect(plain.saveVisSettings).not.toHaveBeenCalled()

        const vis = buildCtx()
        expect(services.saveViewToCamera(vis.ctx, {
            sceneId: 1, viewId: 7, name: 'cam0', withVisFlags: true,
        }).ok).toBe(true)
        expect(vis.saveVisSettings).toHaveBeenCalledWith(vis.scene)
        // The view and its flags are one undo step.
        expect(vis.startUndoTxn).toHaveBeenCalledTimes(1)
    })
})

describe('cameraOps.applyCameraToView', () => {
    it('rejects unknown camera', () => {
        const { ctx, loadViewFromCam } = buildCtx()
        const res = services.applyCameraToView(ctx, {
            sceneId: 1, viewId: 7, name: 'cam0', withVisFlags: false,
        })
        expect(res.ok).toBe(false)
        expect(loadViewFromCam).not.toHaveBeenCalled()
    })

    // A plain camera apply is a navigation, not a scene mutation (UXP), and a
    // camera with no flags has nothing to load: neither opens an undo txn.
    it.each([
        { name: 'withVisFlags=false', withVisFlags: false, vis_size: 3 },
        { name: 'a camera that holds no flags', withVisFlags: true, vis_size: 0 },
    ])('moves the view without a txn or a flag load for $name', ({ withVisFlags, vis_size }) => {
        const { ctx, loadViewFromCam, loadVisSettings, startUndoTxn } = buildCtx({
            existingNames: ['cam0'],
            camera: { vis_size },
        })
        const res = services.applyCameraToView(ctx, {
            sceneId: 1, viewId: 7, name: 'cam0', withVisFlags,
        })
        expect(res.ok).toBe(true)
        expect(loadViewFromCam).toHaveBeenCalledWith(7, 'cam0')
        expect(startUndoTxn).not.toHaveBeenCalled()
        expect(loadVisSettings).not.toHaveBeenCalled()
    })

    it('also loads vis settings under a separate txn when vis_size > 0 and withVisFlags=true', () => {
        const { ctx, loadVisSettings, scene, startUndoTxn } = buildCtx({
            existingNames: ['cam0'],
            camera: { vis_size: 3 },
        })
        const res = services.applyCameraToView(ctx, {
            sceneId: 1, viewId: 7, name: 'cam0', withVisFlags: true,
        })
        expect(res.ok).toBe(true)
        expect(startUndoTxn).toHaveBeenCalledWith('Load camera cam0 settings')
        expect(loadVisSettings).toHaveBeenCalledWith(scene)
    })
})

describe('cameraOps.clearCameraVisFlags', () => {
    it('refuses a camera that holds no flags', () => {
        const { ctx, clearVisSettings, startUndoTxn } = buildCtx({ camera: { vis_size: 0 } })
        const res = services.clearCameraVisFlags(ctx, { sceneId: 1, name: 'cam0' })
        expect(res.ok).toBe(false)
        expect(clearVisSettings).not.toHaveBeenCalled()
        expect(startUndoTxn).not.toHaveBeenCalled()
    })

    it('clears vis flags under undo txn when vis_size > 0', () => {
        const { ctx, clearVisSettings, startUndoTxn } = buildCtx({
            camera: { vis_size: 4 },
        })
        const res = services.clearCameraVisFlags(ctx, { sceneId: 1, name: 'cam0' })
        expect(res.ok).toBe(true)
        expect(startUndoTxn).toHaveBeenCalledWith('Clear visibility flags in cam0')
        expect(clearVisSettings).toHaveBeenCalled()
    })
})

// The action log replays these by name, so the op each camera service stands
// for, and its arguments, are a wire format. A create is a save_camera; only
// the flag load of an apply is recorded (the view move is not an edit).
describe('cameraOps: recorded ops', () => {
    it('records each service as its op', () => {
        const { ctx } = buildCtx({ existingNames: ['cam0'], camera: { vis_size: 2 } })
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
