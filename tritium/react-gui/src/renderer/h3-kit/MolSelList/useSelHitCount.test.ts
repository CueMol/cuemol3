/**
 * @file h3-kit/MolSelList/useSelHitCount.test.ts
 * @description Pins that typing counts once, after a pause, and that the count
 * of an earlier expression never replaces that of the current one.
 */

import { act } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, makeRenderHook } from '@renderer/__test__/helpers/testHarness'
import { useSelHitCount } from './useSelHitCount'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('useSelHitCount', () => {
  it('counts the last expression typed and drops a late count of an earlier one', async () => {
    const replies = new Map<string, (n: number) => void>()
    const getHitCount = vi.fn((sel: string) =>
      new Promise<number | null>((resolve) => { replies.set(sel, resolve) }))
    let expr = 'resn A'
    const h = makeRenderHook(() => useSelHitCount(getHitCount, expr))
    const type = (next: string): void => { expr = next; h.rerender() }
    const pause = (ms: number): void => act(() => { vi.advanceTimersByTime(ms) })

    pause(100)
    type('resn AL')
    pause(1000)
    expect(getHitCount.mock.calls).toEqual([['resn AL']])

    type('resn ALA')
    pause(1000)
    replies.get('resn ALA')!(3)
    await flushPromises()
    replies.get('resn AL')!(7)
    await flushPromises()
    expect(h.result).toBe(3)
    h.unmount()
  })
})
