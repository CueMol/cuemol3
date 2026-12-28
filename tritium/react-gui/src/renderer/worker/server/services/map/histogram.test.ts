/**
 * @file worker/server/services/map/histogram.test.ts
 * @description The getMapHistogram wire shape: the map renderer's parent map
 * is rebinned and returned as { histo, nmax, globalNmax }.
 */
import { describe, expect, it, vi } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import { getMapHistogram } from './histogram'

describe('getMapHistogram', () => {
    it("rebins the renderer's parent map into { histo, nmax, globalNmax }", () => {
        const getHistogramJSON = vi.fn((min: number, max: number, nbins: number) =>
            JSON.stringify({ histo: Array.from({ length: nbins }, (_, i) => i + 1), nmax: nbins, min, max }),
        )
        const map = { den_min: 0, den_max: 4, den_mean: 1, den_sigma: 1, getHistogramJSON }
        const rend = { getClientObj: () => map }
        const scene = { getRenderer: (id: number) => (id === 7 ? rend : null) }
        const ctx = { sceMgr: { getScene: (id: number) => (id === 1 ? scene : null) } } as unknown as WorkerContext

        const res = getMapHistogram(ctx, { sceneId: 1, rendId: 7, min: 1, max: 2, nbins: 2 })

        expect(getHistogramJSON).toHaveBeenCalledWith(1, 2, 2)
        // Full range [0, 4] on the same 0.5-wide grid: 8 bins, max 8.
        expect(res).toEqual({ ok: true, histo: [1, 2], nmax: 2, globalNmax: 8 })
        expect(getMapHistogram(ctx, { sceneId: 1, rendId: 99, min: 1, max: 2, nbins: 2 }).ok).toBe(false)
    })
})
