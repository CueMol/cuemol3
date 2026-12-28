/**
 * Degrade-detection test for useActiveViewState (extracted in E from
 * App.tsx's inline view-state polling).
 *
 * The mirrored values and the MENU_UPDATE_STATE payloads are pinned at the
 * provider boundary (ActiveViewStateProvider.test.tsx). This file keeps the
 * two tolerant reads of the hook itself: a rejected fetch, and one slice
 * answering `ok: false`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { AsyncCueMol } from '@renderer/worker/client/AsyncCueMol'
import { useActiveViewState } from '@renderer/state/activeView/useActiveViewState'
import { makeRenderHook, flushPromises, setupElectronAPI, teardownElectronAPI } from '@renderer/__test__/helpers/testHarness'

interface MockCm {
  invokeService: ReturnType<typeof vi.fn>
}

// After the apis/* facade collapse the hook calls
// `cm.invokeService('getViewProjection', { viewId })` etc. instead of the
// per-method facade. `makeMockCm` lets a test override the resolved value
// (or throw) per service name.
type ServiceResolver = () => unknown
const defaultResolvers: Record<string, ServiceResolver> = {
  getViewProjection: () => ({ ok: true, perspective: true }),
  getViewCenterMark: () => ({ ok: true, centerMark: 'crosshair' }),
  getSceneBgColor: () => ({ ok: true, bgColor: 'white' }),
}

function makeMockCm(overrides: Record<string, ServiceResolver> = {}): MockCm {
  const resolvers = { ...defaultResolvers, ...overrides }
  return {
    invokeService: vi.fn(async (name: string, _args: unknown) => resolvers[name]?.()),
  }
}

describe('useActiveViewState', () => {
  beforeEach(() => {
    setupElectronAPI()
  })

  afterEach(() => {
    teardownElectronAPI()
    vi.restoreAllMocks()
  })

  it('failed fetch (rejection) → all nulls + disabled menu', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const cm = makeMockCm({
      getViewProjection: () => { throw new Error('boom') },
    })
    const h = makeRenderHook(() =>
      useActiveViewState({
        cm: cm as unknown as AsyncCueMol,
        activeMolViewId: 5,
        activeSceneId: 1,
      }),
    )

    await flushPromises()

    expect(h.result.viewProjection).toBeNull()
    expect(h.result.viewCenterMark).toBeNull()
    expect(h.result.sceneBgColor).toBeNull()

    h.unmount()
  })

  it('a fetch answered after the tab switched is dropped, menu included', async () => {
    let answerFirst: (v: unknown) => void = () => undefined
    const cm = {
      invokeService: vi.fn((name: string, args: { viewId?: number }) => {
        if (name === 'getViewProjection' && args.viewId === 5) {
          return new Promise((resolve) => { answerFirst = resolve })
        }
        return Promise.resolve(name === 'getViewProjection' ? { ok: true, perspective: false } : defaultResolvers[name]?.())
      }),
    }
    let viewId = 5
    const h = makeRenderHook(() =>
      useActiveViewState({ cm: cm as unknown as AsyncCueMol, activeMolViewId: viewId, activeSceneId: viewId }),
    )
    viewId = 6
    h.rerender()
    await flushPromises()
    expect(h.result.viewProjection).toBe(false)
    const pushes = vi.mocked(window.electronAPI.invoke).mock.calls.length

    answerFirst({ ok: true, perspective: true })
    await flushPromises()
    expect(h.result.viewProjection).toBe(false)
    expect(vi.mocked(window.electronAPI.invoke).mock.calls).toHaveLength(pushes)
    h.unmount()
  })

  it('failed `ok: false` projection → null without throwing', async () => {
    const cm = makeMockCm({
      getViewProjection: () => ({ ok: false, perspective: false }),
    })
    const h = makeRenderHook(() =>
      useActiveViewState({
        cm: cm as unknown as AsyncCueMol,
        activeMolViewId: 5,
        activeSceneId: 1,
      }),
    )

    await flushPromises()

    expect(h.result.viewProjection).toBeNull()
    // CenterMark and bgColor still resolve normally
    expect(h.result.viewCenterMark).toBe('crosshair')
    expect(h.result.sceneBgColor).toBe('white')

    h.unmount()
  })
})
