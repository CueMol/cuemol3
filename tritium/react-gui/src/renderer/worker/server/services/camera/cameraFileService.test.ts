import { describe, it, expect, vi } from 'vitest'

vi.mock('@renderer/worker/server/actions/serviceOps', () => ({ recordOp: vi.fn() }))

import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { services } from '@renderer/worker/server/services/camera/camera.service'
import { okOf, fakeCamera, fakeScene, fakeView, makeWorkerCtx } from '@renderer/worker/testing'

/** Scene 1 with view 7; loading a file and every name lookup give the same `camera` ("cam0"). */
function buildCtx(opts: { visSize?: number; existingNames?: string[]; camSrc?: string } = {}) {
    const camera = fakeCamera({
        name: 'cam0', visSize: opts.visSize, src: opts.camSrc,
        extra: { loadVisSettings: vi.fn() },
    })
    const scene = fakeScene({
        uid: 1,
        views: [fakeView({ uid: 7 })],
        extra: {
            loadCamera: vi.fn(() => camera),
            saveCameraTo: vi.fn(() => true),
            hasCamera: (name: string) => (opts.existingNames ?? []).includes(name),
            getCameraRef: () => camera,
        },
    })
    const { ctx } = makeWorkerCtx({ scenes: [scene] })
    return { ctx, scene, camera }
}

describe('cameraFile.loadCameraFromFile', () => {
    it('an empty path is refused before the file is touched, on load and on Save As', () => {
        const { ctx, scene } = buildCtx()
        expect(services.loadCameraFromFile(ctx, { sceneId: 1, viewId: 7, path: '' }).ok).toBe(false)
        expect(services.saveCameraToFile(ctx, { sceneId: 1, name: 'cam0', path: '' }).ok).toBe(false)
        expect(scene.loadCamera).not.toHaveBeenCalled()
        expect(scene.saveCameraTo).not.toHaveBeenCalled()
    })

    it('loads + setCamera + applies to view under undo txn', () => {
        const { ctx, scene } = buildCtx()
        const res = okOf(services.loadCameraFromFile(ctx, {
            sceneId: 1, viewId: 7, path: '/cam.xml',
        }))
        expect(res.ok).toBe(true)
        expect(res.name).toBe('cam0')
        expect(scene.undo.committed).toEqual(['Load camera file cam0'])
        expect(scene.setCamera).toHaveBeenCalled()
        expect(scene.loadViewFromCam).toHaveBeenCalledWith(7, 'cam0')
    })

    it('uniquifies the name via copy{i}_<orig> on collision', () => {
        const { ctx, scene } = buildCtx({ existingNames: ['cam0'] })
        const res = okOf(services.loadCameraFromFile(ctx, {
            sceneId: 1, viewId: 7, path: '/cam.xml',
        }))
        expect(res.name).toBe('copy1_cam0')
        expect(scene.setCamera).toHaveBeenCalledWith('copy1_cam0', expect.anything())
    })

    it('also applies vis settings when the loaded camera has vis_size > 0', () => {
        const { ctx, camera, scene } = buildCtx({
            visSize: 5,
        })
        const res = services.loadCameraFromFile(ctx, {
            sceneId: 1, viewId: 7, path: '/cam.xml',
        })
        expect(res.ok).toBe(true)
        expect(camera.loadVisSettings).toHaveBeenCalledWith(scene)
    })
})

describe('cameraFile.saveCameraToFile (Save As)', () => {
    it('runs saveCameraTo under "Change camera\'s source" txn', () => {
        const { ctx, scene } = buildCtx()
        const res = services.saveCameraToFile(ctx, {
            sceneId: 1, name: 'cam0', path: '/c.xml',
        })
        expect(res.ok).toBe(true)
        expect(scene.undo.committed).toEqual(["Change camera's source"])
        expect(scene.saveCameraTo).toHaveBeenCalledWith('cam0', '/c.xml')
    })
})

describe('cameraFile.saveCameraToCurrentSrc', () => {
    it('returns ok:true,saved:false when src is empty (caller does Save As)', () => {
        const { ctx, scene } = buildCtx({ camSrc: '' })
        const res = services.saveCameraToCurrentSrc(ctx, {
            sceneId: 1, name: 'cam0',
        })
        expect(res).toEqual({ ok: true, saved: false })
        expect(scene.saveCameraTo).not.toHaveBeenCalled()
    })

    it('writes to the existing src when present', () => {
        const { ctx, scene } = buildCtx({
            camSrc: '/existing.xml',
        })
        const res = services.saveCameraToCurrentSrc(ctx, {
            sceneId: 1, name: 'cam0',
        })
        expect(res).toEqual({ ok: true, saved: true })
        expect(scene.undo.committed).toEqual(['Save camera file'])
        expect(scene.saveCameraTo).toHaveBeenCalledWith('cam0', '/existing.xml')
    })
})

describe('cameraFile.reloadCameraFromSrc', () => {
    it('rejects when camera has no src', () => {
        const { ctx, scene } = buildCtx({ camSrc: '' })
        const res = services.reloadCameraFromSrc(ctx, { sceneId: 1, name: 'cam0' })
        expect(res.ok).toBe(false)
        expect(scene.setCamera).not.toHaveBeenCalled()
    })

    it('reloads + re-registers under the existing name', () => {
        const { ctx, scene } = buildCtx({
            camSrc: '/existing.xml',
        })
        const res = services.reloadCameraFromSrc(ctx, { sceneId: 1, name: 'cam0' })
        expect(res.ok).toBe(true)
        expect(scene.undo.committed).toEqual(['Reload camera file cam0'])
        expect(scene.setCamera).toHaveBeenCalledWith('cam0', expect.anything())
    })
})

// The action log replays these by name, so the op each file service stands
// for is a wire format. Saving to the camera's own source records a null
// path: a replay writes wherever the camera then points.
describe('cameraFile: recorded ops', () => {
    it('records each service as its op', () => {
        const { ctx } = buildCtx({ camSrc: '/existing.xml' })
        vi.mocked(recordOp).mockClear()
        services.loadCameraFromFile(ctx, { sceneId: 1, viewId: 7, path: '/cam.xml' })
        services.saveCameraToFile(ctx, { sceneId: 1, name: 'cam0', path: '/c.xml' })
        services.saveCameraToCurrentSrc(ctx, { sceneId: 1, name: 'cam0' })
        services.reloadCameraFromSrc(ctx, { sceneId: 1, name: 'cam0' })
        expect(vi.mocked(recordOp).mock.calls.map((c) => [c[2], c[3]])).toEqual([
            ['load_camera_file', { path: '/cam.xml' }],
            ['save_camera_file', { name: 'cam0', path: '/c.xml' }],
            ['save_camera_file', { name: 'cam0', path: null }],
            ['reload_camera', { name: 'cam0' }],
        ])
    })
})
