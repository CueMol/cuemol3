/**
 * @file h3-kit/gradient/useRebinnedHistogram.test.tsx
 * @description When the histogram strip refetches: not for a pan inside one
 * bin, not while paused, and never with the answer of an earlier view.
 */

import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeRenderHook } from '@renderer/__test__/helpers/testHarness'
import {
  useRebinnedHistogram, type RebinnedHistogramData, type UseRebinnedHistogramOptions,
} from './useRebinnedHistogram'

const settle = (): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(200) })
const data = (nmax: number): RebinnedHistogramData => ({ histo: [nmax], nmax, globalNmax: nmax })

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('useRebinnedHistogram', () => {
  it('refetches when the bin grid moves, not inside one bin and not while paused', async () => {
    const fetch = vi.fn(async () => data(1))
    const opts: UseRebinnedHistogramOptions = { fetch, sourceKey: 'a', domain: { min: 0, max: 100 }, widthPx: 300 }
    const h = makeRenderHook(() => useRebinnedHistogram({ ...opts }))
    await settle()
    expect(fetch).toHaveBeenCalledTimes(1)

    opts.domain = { min: 0.01, max: 100 }
    h.rerender()
    await settle()
    expect(fetch).toHaveBeenCalledTimes(1)

    opts.paused = true
    opts.domain = { min: 50, max: 150 }
    h.rerender()
    await settle()
    expect(fetch).toHaveBeenCalledTimes(1)

    opts.paused = false
    h.rerender()
    await settle()
    expect(fetch).toHaveBeenCalledTimes(2)
    h.unmount()
  })

  it('drops an answer that arrives after the view or the source it was for is gone', async () => {
    const answers: ((d: RebinnedHistogramData) => void)[] = []
    const fetch = (): Promise<RebinnedHistogramData> => new Promise((resolve) => { answers.push(resolve) })
    const opts: UseRebinnedHistogramOptions = { fetch, sourceKey: 'a', domain: { min: 0, max: 100 }, widthPx: 300 }
    const h = makeRenderHook(() => useRebinnedHistogram({ ...opts }))
    await settle()
    opts.sourceKey = 'b'
    h.rerender()
    await settle()
    await act(async () => { answers[1](data(2)) })
    await act(async () => { answers[0](data(1)) })
    expect(h.result?.nmax).toBe(2)

    opts.domain = { min: 500, max: 600 }
    h.rerender()
    await settle()
    opts.sourceKey = null
    h.rerender()
    await act(async () => { answers[2](data(3)) })
    expect(h.result).toBeNull()
    h.unmount()
  })
})
