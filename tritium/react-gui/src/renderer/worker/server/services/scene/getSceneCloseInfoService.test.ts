import { describe, it, expect, vi } from 'vitest'
import { services } from '@renderer/worker/server/services/scene/scene.service'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

function makeScene(overrides: Partial<{ modified: boolean; viewCount: number; name: string; uid: number }> = {}) {
    return {
        modified: overrides.modified ?? false,
        getViewCount: vi.fn(() => overrides.viewCount ?? 1),
        name: overrides.name ?? 'Scene_1',
        uid: overrides.uid ?? 42,
    }
}

function makeCtx(scene: ReturnType<typeof makeScene> | null, viewExists = true) {
    const mockView = viewExists ? { getScene: vi.fn(() => scene) } : null
    const ctx = {
        sceMgr: { getView: vi.fn(() => mockView) },
    } as unknown as WorkerContext
    return { ctx, mockView }
}

describe('getSceneCloseInfo service', () => {
    it('returns ok:false when the view, or the scene behind it, is not found', () => {
        expect(services.getSceneCloseInfo(makeCtx(null, false).ctx, { viewId: 99 })).toMatchObject({ ok: false })
        expect(services.getSceneCloseInfo(makeCtx(null, true).ctx, { viewId: 1 })).toMatchObject({ ok: false })
    })

    it('reports the modified flag, view count, name and uid of the scene that owns the view', () => {
        const clean = makeScene({ modified: false, viewCount: 1, name: 'MyScene', uid: 10 })
        expect(services.getSceneCloseInfo(makeCtx(clean).ctx, { viewId: 5 }))
            .toEqual({ ok: true, modified: false, viewCount: 1, sceneName: 'MyScene', sceneId: 10 })

        // A modified, unnamed scene shown in three views.
        const dirty = makeScene({ modified: true, viewCount: 3, name: '', uid: 11 })
        expect(services.getSceneCloseInfo(makeCtx(dirty).ctx, { viewId: 5 }))
            .toEqual({ ok: true, modified: true, viewCount: 3, sceneName: '', sceneId: 11 })
    })
})
