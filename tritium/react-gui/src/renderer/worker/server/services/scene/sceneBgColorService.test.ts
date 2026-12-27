import { describe, it, expect, vi } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    recordOp: vi.fn(),
    recordPropWrite: vi.fn(),
}))

import { services } from '@renderer/worker/server/services/scene/scene.service'
import { recordOp, recordPropWrite } from '@renderer/worker/server/actions/serviceOps'

interface MakeCtxOpts {
    r?: number
    g?: number
    b?: number
    use_colproof?: boolean
    icc_filename?: string
    /** When true, ctx.sceMgr.getScene returns null. */
    sceneMissing?: boolean
}

function makeCtx(opts: MakeCtxOpts | number = {}, g = 0, b = 0) {
    // Back-compat with positional (r, g, b) signature used by existing tests.
    const o: MakeCtxOpts =
        typeof opts === 'number' ? { r: opts, g, b } : opts
    const {
        r = 0, g: gg = 0, b: bb = 0,
        use_colproof = false,
        icc_filename = '',
        sceneMissing = false,
    } = o
    const mockColor = { r: vi.fn(() => r), g: vi.fn(() => gg), b: vi.fn(() => bb) }
    const mockScene = {
        bgcolor: mockColor,
        uid: 1,
        use_colproof,
        icc_filename,
        startUndoTxn: vi.fn(),
        commitUndoTxn: vi.fn(),
        rollbackUndoTxn: vi.fn(),
    }
    const mockCompileColor = vi.fn((str: string) => ({ _colorStr: str }))
    const getScene = vi.fn(() => (sceneMissing ? null : mockScene))
    const ctx = {
        sceMgr: { getScene },
        styleMgr: { compileColor: mockCompileColor },
    } as unknown as WorkerContext
    return { ctx, mockScene, mockColor, mockCompileColor, getScene }
}

describe('sceneBgColor service', () => {
    it('getSceneBgColor classifies the RGB as black, white or other', () => {
        const get = (r: number, g: number, b: number) =>
            services.getSceneBgColor(makeCtx(r, g, b).ctx, { sceneId: 10 })
        expect(get(0, 0, 0)).toEqual({ ok: true, bgColor: 'black' })
        expect(get(255, 255, 255)).toEqual({ ok: true, bgColor: 'white' })
        expect(get(128, 64, 32)).toEqual({ ok: true, bgColor: 'other' })
    })

    it('setSceneBgColor compiles the named color in the scene scope, in a "Set background color" txn, and records set_node_prop', () => {
        const { ctx, mockScene, mockCompileColor } = makeCtx(0, 0, 0)
        expect(services.setSceneBgColor(ctx, { sceneId: 10, colorName: 'white' }))
            .toEqual({ ok: true, bgColor: 'white' })
        expect(mockCompileColor).toHaveBeenCalledWith('white', 1)
        expect(mockScene.bgcolor).toEqual({ _colorStr: 'white' })
        expect(mockScene.startUndoTxn).toHaveBeenCalledWith('Set background color')
        // Recorded as a scene property write (the scene has no node id).
        expect(vi.mocked(recordOp).mock.calls.map((c) => [c[1], c[2], c[3]])).toEqual([
            [1, 'set_node_prop', { nodeType: 'scene', nodeId: null, prop: 'bgcolor', value: 'white' }],
        ])

        expect(services.setSceneBgColor(ctx, { sceneId: 10, colorName: 'black' }))
            .toEqual({ ok: true, bgColor: 'black' })
        expect(mockCompileColor).toHaveBeenLastCalledWith('black', 1)
    })

    it('getSceneColorProofing is enabled only when use_colproof is set AND an ICC profile is configured', () => {
        const get = (use_colproof: boolean, icc_filename: string) =>
            services.getSceneColorProofing(makeCtx({ use_colproof, icc_filename }).ctx, { sceneId: 10 })
        expect(get(true, 'sRGB.icm')).toEqual({ ok: true, enabled: true })
        expect(get(false, 'sRGB.icm')).toEqual({ ok: true, enabled: false })
        expect(get(true, '')).toEqual({ ok: true, enabled: false })
    })

    describe('toggleSceneColorProofing', () => {
        it('turn-on: sets use_colproof=true and assigns default ICC profile when empty', () => {
            const { ctx, mockScene } = makeCtx({ use_colproof: false, icc_filename: '' })
            vi.mocked(recordPropWrite).mockClear()
            const res = services.toggleSceneColorProofing(ctx, { sceneId: 10 })
            expect(mockScene.use_colproof).toBe(true)
            expect(mockScene.icc_filename).toBe('GenericCMYK.icm')
            expect(mockScene.startUndoTxn).toHaveBeenCalledWith('Toggle color proofing')
            expect(res).toEqual({ ok: true, enabled: true })
            // Recorded as the scene property values it set, not as a toggle.
            expect(vi.mocked(recordPropWrite).mock.calls.map((c) => c.slice(1))).toEqual([
                [1, { nodeType: 'scene', nodeId: 1, propName: 'use_colproof', op: 'set', value: true }],
                [1, { nodeType: 'scene', nodeId: 1, propName: 'icc_filename', op: 'set', value: 'GenericCMYK.icm' }],
            ])
        })

        it('turn-on: preserves a previously configured ICC profile', () => {
            const { ctx, mockScene } = makeCtx({ use_colproof: false, icc_filename: 'Custom.icm' })
            services.toggleSceneColorProofing(ctx, { sceneId: 10 })
            expect(mockScene.use_colproof).toBe(true)
            expect(mockScene.icc_filename).toBe('Custom.icm')
        })

        it('turn-off: only flips use_colproof; icc_filename retained for next turn-on', () => {
            const { ctx, mockScene } = makeCtx({ use_colproof: true, icc_filename: 'sRGB.icm' })
            const res = services.toggleSceneColorProofing(ctx, { sceneId: 10 })
            expect(mockScene.use_colproof).toBe(false)
            expect(mockScene.icc_filename).toBe('sRGB.icm')
            expect(res).toEqual({ ok: true, enabled: false })
        })
    })

    it('every entry returns ok:false (not-found) when the scene lookup fails', () => {
        const { ctx } = makeCtx({ sceneMissing: true })
        const notFound = { ok: false, code: 'not-found' }
        expect(services.getSceneBgColor(ctx, { sceneId: 10 })).toMatchObject(notFound)
        expect(services.setSceneBgColor(ctx, { sceneId: 10, colorName: 'white' })).toMatchObject(notFound)
        expect(services.getSceneColorProofing(ctx, { sceneId: 10 })).toMatchObject(notFound)
        expect(services.toggleSceneColorProofing(ctx, { sceneId: 10 })).toMatchObject(notFound)
    })
})
