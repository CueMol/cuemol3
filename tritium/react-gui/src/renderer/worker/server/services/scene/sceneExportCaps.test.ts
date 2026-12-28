/**
 * @file worker/server/services/scene/sceneExportCaps.test.ts
 * @description The worker probe behind the scene-export capability gate: it
 * lists the category-2 exporters this build has. What the menu does with the
 * list is held by shared/menuStateApply.test.ts.
 */
import { describe, it, expect, vi } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import { services } from '@renderer/worker/server/services/scene/scene.service'
import { okOf } from '@renderer/worker/testing'

/** Build a ctx whose StreamManager.getInfoJSON2 returns the given JSON string. */
function makeCtx(infoJSON: string): WorkerContext {
    return {
        strMgr: { getInfoJSON2: vi.fn(() => infoJSON) },
    } as unknown as WorkerContext
}

describe('getAvailableSceneExporters', () => {
    it('returns only the category-2 (IOH_CAT_RENDTOFILE) exporter names', () => {
        const info = JSON.stringify([
            { name: 'pdb', category: 0 }, // obj reader -- excluded
            { name: 'png', category: 2 },
            { name: 'umbreon', category: 2 },
            { name: 'pov', category: 2 },
            { name: 'qdfmol', category: 1 }, // obj writer -- excluded
        ])
        const res = okOf(services.getAvailableSceneExporters(makeCtx(info)))
        expect(res.ok).toBe(true)
        expect(res.names).toEqual(['png', 'umbreon', 'pov'])
    })

    it('fails closed (ok:false, empty names) when the JSON cannot be parsed', () => {
        const res = services.getAvailableSceneExporters(makeCtx('not json'))
        expect(res.ok).toBe(false)
    })
})
