import { describe, it, expect } from 'vitest'
import { services } from '@renderer/worker/server/services/rend/rend.service'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

const { getRendererChangeTypes } = services

function makeCtx(opts: {
    rendType?: string | null
    compatList?: string
    /** Throw from searchCompatibleRendererNames */
    listThrows?: boolean
}): WorkerContext {
    const obj = {
        searchCompatibleRendererNames: opts.listThrows
            ? () => { throw new Error('search failed') }
            : () => opts.compatList ?? '',
    }
    const rend = {
        type_name: opts.rendType ?? 'simple',
        getClientObj: () => obj,
    }
    const scene = {
        getRenderer: () => rend,
    }
    return {
        sceMgr: { getScene: () => scene },
    } as unknown as WorkerContext
}

describe('getRendererChangeTypes', () => {
    it('returns the comma-separated list filtered to non-current, non-synthetic, non-legacy types', () => {
        const ctx = makeCtx({
            rendType: 'simple',
            // gpu_mapmesh is the legacy type this service hides by hand.
            compatList: 'simple,ballstick,gpu_mapmesh,trace,*selection,atomintr,disorder, ',
        })
        expect(getRendererChangeTypes(ctx, { sceneId: 1, rendId: 2 })).toEqual({
            typeNames: ['ballstick', 'trace'],
        })
    })

    it('returns empty for a source renderer that cannot be converted', () => {
        for (const rendType of ['*selection', '*namelabel', 'atomintr', 'disorder']) {
            const ctx = makeCtx({ rendType, compatList: 'simple,ballstick' })
            expect(getRendererChangeTypes(ctx, { sceneId: 1, rendId: 2 }), rendType).toEqual({ typeNames: [] })
        }
    })

    it('swallows searchCompatibleRendererNames exceptions and returns empty', () => {
        const ctx = makeCtx({ rendType: 'simple', listThrows: true })
        expect(getRendererChangeTypes(ctx, { sceneId: 1, rendId: 2 })).toEqual({ typeNames: [] })
    })
})
