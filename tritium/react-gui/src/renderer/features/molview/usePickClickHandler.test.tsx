/**
 * @file features/molview/usePickClickHandler.test.tsx
 * @description The scaffold the left-click pick tools share (measure, bond
 * editor): which clicks reach `pick`, what a failed pick does, and when the
 * pick sequence is reset. A tool's own test covers only its service names and
 * payloads.
 */
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class {} }))

import * as event from '@renderer/event'
import { makeRenderHook, type RenderHookHandle } from '@renderer/__test__/helpers/testHarness'
import type { AsyncCueMol } from '@renderer/worker/client/AsyncCueMol'
import { INDEV_LBTN } from '@renderer/worker/shared/inDevModif'
import { usePickClickHandler, type ResetServiceResult } from './usePickClickHandler'

interface Subscription {
  category: string
  srcMask: number
  scopeId: number
  fire: (args: unknown) => void
}

function makeCm() {
  const subs: Subscription[] = []
  const cm = {
    addEventListener: vi.fn(
      async (category: string, srcMask: number, _evtMask: number, scopeId: number, fire: (a: unknown) => void) => {
        subs.push({ category, srcMask, scopeId, fire })
        return subs.length
      },
    ),
    removeEventListener: vi.fn(async () => {}),
  }
  return { cm: cm as unknown as AsyncCueMol, subs }
}

let hook: RenderHookHandle<void> | null = null

afterEach(() => {
  hook?.unmount()
  hook = null
  vi.restoreAllMocks()
})

function mount(opts: {
  cm: AsyncCueMol
  enabled: boolean
  pick?: (x: number, y: number) => Promise<{ statusMessage?: string } | null>
  reset?: () => Promise<ResetServiceResult>
  setStatusMessage?: (msg: string | null) => void
}) {
  hook = makeRenderHook(() =>
    usePickClickHandler({
      cm: opts.cm,
      enabled: opts.enabled,
      viewId: 7,
      setStatusMessage: opts.setStatusMessage ?? (() => {}),
      pick: opts.pick ?? (async () => null),
      reset: opts.reset ?? (async () => ({ ok: true, cleared: false })),
      escapeMessage: 'pick cancelled',
    }),
  )
  return hook
}

async function click(subs: Subscription[], obj: { x: number; y: number; mod: number }): Promise<void> {
  await act(async () => {
    subs[0].fire({ obj })
    await Promise.resolve()
    await Promise.resolve()
  })
}

async function pressEscape(): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('usePickClickHandler', () => {
  it('forwards a left click in the active view to pick, and survives a pick that fails', async () => {
    const { cm, subs } = makeCm()
    const setStatusMessage = vi.fn()
    const pick = vi.fn(async (): Promise<{ statusMessage?: string } | null> => ({ statusMessage: 'atom 1' }))
    const opts = { cm, enabled: true, pick, setStatusMessage }
    mount(opts)
    await act(async () => {})

    expect(subs).toHaveLength(1)
    expect(subs[0]).toMatchObject({ category: 'mouseClicked', srcMask: event.SEM_INDEV, scopeId: 7 })

    // A click of another button is not a pick.
    await click(subs, { x: 1, y: 2, mod: 0 })
    expect(pick).not.toHaveBeenCalled()

    await click(subs, { x: 12, y: 34, mod: INDEV_LBTN })
    expect(pick).toHaveBeenCalledWith(12, 34)
    expect(setStatusMessage).toHaveBeenCalledWith('atom 1')

    // The listener drops the handler's promise, so a rejection that escaped
    // would be an unhandled one. The object under the click may be gone.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    pick.mockRejectedValueOnce(new Error('object deleted'))
    await click(subs, { x: 5, y: 6, mod: INDEV_LBTN })
    expect(warn).toHaveBeenCalled()
    expect(setStatusMessage).toHaveBeenCalledTimes(1)
  })

  it('resets the pick sequence on Escape and on leaving the tool, and reports only a pick that was cleared', async () => {
    const { cm } = makeCm()
    const setStatusMessage = vi.fn()
    const reset = vi.fn(async (): Promise<ResetServiceResult> => ({ ok: true, cleared: false }))
    const opts = { cm, enabled: true, reset, setStatusMessage }
    const h = mount(opts)
    await act(async () => {})

    // Nothing was in progress: Escape resets, and says nothing.
    await pressEscape()
    expect(reset).toHaveBeenCalledTimes(1)
    expect(setStatusMessage).not.toHaveBeenCalled()

    reset.mockResolvedValueOnce({ ok: true, cleared: true })
    await pressEscape()
    expect(setStatusMessage).toHaveBeenCalledWith('pick cancelled')

    // Leaving the tool drops a first pick, so it cannot pair with a later one.
    reset.mockClear()
    opts.enabled = false
    h.rerender()
    expect(reset).toHaveBeenCalledTimes(1)

    // The tool no longer owns Escape.
    await pressEscape()
    expect(reset).toHaveBeenCalledTimes(1)
  })
})
