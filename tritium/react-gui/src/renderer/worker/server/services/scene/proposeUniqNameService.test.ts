import { describe, it, expect, vi } from 'vitest'
import { services } from '@renderer/worker/server/services/scene/scene.service'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

function makeCtx(options: {
    sceneNames?: string[];
    viewNames?: string[];
    objectNames?: string[];
    rendNames?: string[];
    sceneId?: number;
    molId?: number;
} = {}) {
    const { sceneNames = [], viewNames = [], objectNames = [], rendNames = [], sceneId = 1, molId = 10 } = options

    const mockMol = {
        getRendererByName: vi.fn((_name: string) => {
            return null
        }),
    }

    const mockScene = {
        getViewByName: vi.fn((name: string) => {
            return viewNames.includes(name) ? { uid: 99 } : null
        }),
        getObjectByName: vi.fn((name: string) => {
            return objectNames.includes(name) ? { uid: 99 } : null
        }),
        getRendByName: vi.fn((name: string) => {
            return rendNames.includes(name) ? { uid: 99 } : null
        }),
        getObject: vi.fn((uid: number) => {
            return uid === molId ? mockMol : null
        }),
    }

    const ctx = {
        sceMgr: {
            getSceneByName: vi.fn((name: string) => {
                return sceneNames.includes(name) ? { uid: 99 } : null
            }),
            getScene: vi.fn((uid: number) => {
                return uid === sceneId ? mockScene : null
            }),
        },
    } as unknown as WorkerContext

    return { ctx, mockScene, mockMol }
}

describe('proposeUniqName service', () => {
    // One counter rule (prefix + 1, 2, ... skipping taken names), probed
    // through a different lookup per kind.
    const COUNTER_CASES: {
        kind: 'scene' | 'view' | 'object' | 'sceneRenderer'
        prefix: string
        taken: Parameters<typeof makeCtx>[0]
    }[] = [
        { kind: 'scene', prefix: 'Scene_', taken: { sceneNames: ['Scene_1', 'Scene_2'] } },
        { kind: 'view', prefix: 'View_', taken: { viewNames: ['View_1', 'View_2'] } },
        { kind: 'object', prefix: 'Mol_', taken: { objectNames: ['Mol_1', 'Mol_2'] } },
        { kind: 'sceneRenderer', prefix: 'ribbon', taken: { rendNames: ['ribbon1', 'ribbon2'] } },
    ]
    it.each(COUNTER_CASES)('kind $kind: starts at prefix+1 and climbs past taken names', ({ kind, prefix, taken }) => {
        const args = { kind, prefix, sceneId: 1 }
        expect(services.proposeUniqName(makeCtx({ sceneId: 1 }).ctx, args)).toEqual({ name: `${prefix}1` })
        expect(services.proposeUniqName(makeCtx({ sceneId: 1, ...taken }).ctx, args)).toEqual({ name: `${prefix}3` })
    })

    it('falls back to prefix+1 when the scene is not found', () => {
        const { ctx } = makeCtx({ sceneId: 1 })
        expect(services.proposeUniqName(ctx, { kind: 'view', prefix: 'View_', sceneId: 999 })).toEqual({ name: 'View_1' })
        expect(services.proposeUniqName(ctx, {
            kind: 'sceneRenderer', prefix: 'ribbon', sceneId: 999,
        })).toEqual({ name: 'ribbon1' })
    })

    describe('kind: object, tryBare + suffix:parens', () => {
        it('returns the bare prefix when it is free', () => {
            const { ctx } = makeCtx({ sceneId: 1 })
            expect(services.proposeUniqName(ctx, {
                kind: 'object', prefix: '1mbn', sceneId: 1, tryBare: true, suffix: 'parens',
            })).toEqual({ name: '1mbn' })
        })

        it('falls through to the "(N)" format on a bare-name conflict and climbs to the next free index', () => {
            const args = { kind: 'object', prefix: '1mbn', sceneId: 1, tryBare: true, suffix: 'parens' } as const
            expect(services.proposeUniqName(
                makeCtx({ sceneId: 1, objectNames: ['1mbn'] }).ctx, args,
            )).toEqual({ name: '1mbn(1)' })
            expect(services.proposeUniqName(
                makeCtx({ sceneId: 1, objectNames: ['1mbn', '1mbn(1)', '1mbn(2)'] }).ctx, args,
            )).toEqual({ name: '1mbn(3)' })
        })
    })
})
