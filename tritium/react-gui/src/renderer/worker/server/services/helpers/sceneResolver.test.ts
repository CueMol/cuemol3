import { describe, it, expect, vi } from 'vitest'
import {
    getSceneOrNull,
    getViewOrNull,
    getViewSceneOrNull,
    getViewSceneObjOrNull,
} from '@renderer/worker/server/services/helpers/sceneResolver'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

function makeCtx(opts: {
    scenes?: Record<number, unknown>
    views?: Record<number, unknown>
}): WorkerContext {
    const ctx = {
        sceMgr: {
            getScene: vi.fn((id: number) => opts.scenes?.[id] ?? null),
            getView: vi.fn((id: number) => opts.views?.[id] ?? null),
        },
    } as unknown as WorkerContext
    return ctx
}

describe('sceneResolver', () => {
    it('getSceneOrNull / getViewOrNull return the handle, or null for an unknown id', () => {
        const scene = { uid: 7 }
        const view = { id: 1 }
        const ctx = makeCtx({ scenes: { 7: scene }, views: { 1: view } })
        expect(getSceneOrNull(ctx, 7)).toBe(scene)
        expect(getSceneOrNull(ctx, 99)).toBeNull()
        expect(getViewOrNull(ctx, 1)).toBe(view)
        expect(getViewOrNull(ctx, 2)).toBeNull()
    })

    it('getViewSceneOrNull needs both the view and its scene', () => {
        const scene = { uid: 7 }
        const view = { getScene: () => scene }
        const sceneless = { getScene: () => null }
        const ctx = makeCtx({ views: { 1: view, 2: sceneless } })
        expect(getViewSceneOrNull(ctx, 1)).toEqual({ view, scene })
        expect(getViewSceneOrNull(ctx, 2)).toBeNull()
        expect(getViewSceneOrNull(ctx, 3)).toBeNull()
    })

    it('getViewSceneObjOrNull adds the object looked up on the view\'s scene, or is null without it', () => {
        const obj = { name: 'mol1' }
        const scene = { getObject: vi.fn((id: number) => (id === 42 ? obj : null)) }
        const view = { getScene: () => scene }
        const ctx = makeCtx({ views: { 1: view } })
        expect(getViewSceneObjOrNull(ctx, 1, 42)).toEqual({ view, scene, obj })
        expect(getViewSceneObjOrNull(ctx, 1, 43)).toBeNull()
        expect(getViewSceneObjOrNull(ctx, 9, 42)).toBeNull()
    })
})
