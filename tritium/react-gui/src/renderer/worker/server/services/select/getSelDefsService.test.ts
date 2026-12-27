import { describe, it, expect, vi } from 'vitest'
import { services } from '@renderer/worker/server/services/select/select.service'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

interface SceneStub {
    getObject: (id: number) => { sel: { toString: () => string } | null } | null
}

function makeCtx(
    defsImpl: (name: string, sceneUid: number) => string,
    sceneImpl?: (sceneId: number) => SceneStub | null,
) {
    return {
        styleMgr: {
            getStrDataDefsJSON: vi.fn(defsImpl),
        },
        sceMgr: {
            getScene: vi.fn(sceneImpl ?? (() => null)),
        },
    } as unknown as WorkerContext
}

describe('getSelDefs service', () => {
    it('returns parsed scene + global defs', () => {
        const ctx = makeCtx((name, sceneUid) => {
            expect(name).toBe('sel')
            if (sceneUid === 7) return JSON.stringify(['mySceneSel1', 'mySceneSel2'])
            if (sceneUid === 0) return JSON.stringify(['myGlobalSel'])
            return '[]'
        })
        const result = services.getSelDefs(ctx, { sceneId: 7 })
        expect(result.scene).toEqual(['mySceneSel1', 'mySceneSel2'])
        expect(result.global).toEqual(['myGlobalSel'])
    })

    it('reads the defs tolerantly: malformed JSON or a non-array root gives none, non-string entries are dropped', () => {
        const defsOf = (json: string) => services.getSelDefs(makeCtx(() => json), { sceneId: 1 })
        expect(defsOf('not-json')).toEqual({ scene: [], global: [] })
        expect(defsOf('{"not":"array"}')).toEqual({ scene: [], global: [] })
        expect(defsOf(JSON.stringify(['ok', 42, null, 'also-ok'])))
            .toEqual({ scene: ['ok', 'also-ok'], global: ['ok', 'also-ok'] })
    })

    it('returns currentSel from mol.sel when molId is provided', () => {
        const ctx = makeCtx(
            () => '[]',
            (sceneId) => sceneId === 7
                ? { getObject: (id) => id === 11 ? { sel: { toString: () => 'chain.A' } } : null }
                : null,
        )
        const result = services.getSelDefs(ctx, { sceneId: 7, molId: 11 })
        expect(result.currentSel).toBe('chain.A')
    })

    it('omits currentSel without a molId, and when the molecule is missing, has no sel, or an empty one', () => {
        const curSel = (getObject: SceneStub['getObject'] | null, molId?: number) => {
            const ctx = makeCtx(() => '[]', getObject ? () => ({ getObject }) : undefined)
            return services.getSelDefs(ctx, { sceneId: 1, molId })
        }
        expect(curSel(null)).not.toHaveProperty('currentSel')
        expect(curSel(() => null, 99)).not.toHaveProperty('currentSel')
        expect(curSel(() => ({ sel: null }), 11)).not.toHaveProperty('currentSel')
        expect(curSel(() => ({ sel: { toString: () => '' } }), 11)).not.toHaveProperty('currentSel')
    })
})
