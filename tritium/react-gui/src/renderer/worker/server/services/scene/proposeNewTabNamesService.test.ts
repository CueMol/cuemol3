import { describe, it, expect, vi } from 'vitest'
import { services } from '@renderer/worker/server/services/scene/scene.service'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

function makeCtx(options: {
  sceneNames?: string[]
  viewNamesBySceneId?: Record<number, string[]>
  scenesById?: Record<number, { name: string }>
} = {}) {
  const { sceneNames = [], viewNamesBySceneId = {}, scenesById = {} } = options

  const ctx = {
    sceMgr: {
      getSceneByName: vi.fn((name: string) => {
        return sceneNames.includes(name) ? { uid: 99 } : null
      }),
      getScene: vi.fn((uid: number) => {
        const meta = scenesById[uid]
        if (!meta) return null
        const viewNames = viewNamesBySceneId[uid] ?? []
        return {
          name: meta.name,
          getUID: () => uid,
          getViewByName: vi.fn((vname: string) => (viewNames.includes(vname) ? { uid: 999 } : null)),
        }
      }),
    },
  } as unknown as WorkerContext

  return { ctx }
}

describe('proposeNewTabNames service', () => {
  // The counter rule itself (skip taken names) is pinned in
  // proposeUniqNameService.test.ts; here only what this service adds.
  it('proposes "Untitled 1" / "1" with no current scene, both without a sceneId and for an unknown one', () => {
    const expected = {
      currentSceneName: null,
      defaultSceneName: 'Untitled 1',
      defaultViewName: '1',
    }
    expect(services.proposeNewTabNames(makeCtx().ctx, {})).toEqual(expected)
    expect(services.proposeNewTabNames(makeCtx({ scenesById: {} }).ctx, { sceneId: 999 })).toEqual(expected)
  })

  it('returns null currentSceneName when scene exists but has no name (no Scene_uid fallback)', () => {
    const { ctx } = makeCtx({
      scenesById: { 1: { name: '' } },
      viewNamesBySceneId: { 1: [] },
    })
    const result = services.proposeNewTabNames(ctx, { sceneId: 1 })
    expect(result.currentSceneName).toBeNull()
    expect(result.defaultViewName).toBe('1')
  })

  it('returns the scene name and the next free bare-number view name within that scene', () => {
    const { ctx } = makeCtx({
      scenesById: { 1: { name: 'Untitled 1' } },
      viewNamesBySceneId: { 1: ['0', '1', '2'] },
    })
    const result = services.proposeNewTabNames(ctx, { sceneId: 1 })
    expect(result.currentSceneName).toBe('Untitled 1')
    expect(result.defaultViewName).toBe('3')
  })
})
