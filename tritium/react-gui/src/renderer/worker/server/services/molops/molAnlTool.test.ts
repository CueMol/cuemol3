/**
 * @file worker/server/services/molops/molAnlTool.test.ts
 * @description Pins `resolveMolTool`, the one place where the single-object
 * MolAnlManager tools (changeChainName / changeResidueIndex / deleteMolAtoms)
 * resolve their target. Each step that can fail has its own error, and the
 * three services return that failure as it is, so the guards are tested here
 * and not once more per service.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

vi.mock('@renderer/worker/server/services/helpers/makeSel', () => ({
    makeSel: vi.fn(() => ({ __sel: true })),
}))

import { resolveMolTool } from '@renderer/worker/server/services/molops/molAnlTool'
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel'

const MOL = { __mol: true }
const MGR = { __mgr: true }

/** A context in which every step resolves, minus the parts named in `missing`. */
function makeCtx(missing: { scene?: true; mol?: true; mgr?: true } = {}) {
    const scene = { uid: 100, getObject: vi.fn(() => (missing.mol ? null : MOL)) }
    const ctx = {
        sceMgr: { getScene: vi.fn((id: number) => (id === 100 && !missing.scene ? scene : null)) },
        svc: {
            getService: vi.fn((name: string) => (name === 'MolAnlManager' && !missing.mgr ? MGR : null)),
        },
    } as unknown as WorkerContext
    return { ctx, scene }
}

describe('resolveMolTool', () => {
    beforeEach(() => vi.clearAllMocks())

    it('returns the scene, the molecule, the selection compiled against the scene, and the manager', () => {
        const { ctx, scene } = makeCtx()

        expect(resolveMolTool(ctx, 100, 42, 'chain A')).toEqual({ scene, mol: MOL, sel: { __sel: true }, mgr: MGR })
        expect(scene.getObject).toHaveBeenCalledWith(42)
        expect(makeSel).toHaveBeenCalledWith(ctx, 'chain A', 100)
    })

    it('fails with "scene not found" for an unknown scene', () => {
        const { ctx } = makeCtx({ scene: true })
        expect(resolveMolTool(ctx, 100, 42, '*')).toEqual({ ok: false, error: 'scene not found', code: 'not-found' })
    })

    it('fails with "molecule not found" when the scene has no such object', () => {
        const { ctx } = makeCtx({ mol: true })
        expect(resolveMolTool(ctx, 100, 999, '*')).toEqual({ ok: false, error: 'molecule not found', code: 'not-found' })
    })

    it('fails with "invalid selection" when the selection does not compile', () => {
        vi.mocked(makeSel).mockReturnValueOnce(null)
        const { ctx } = makeCtx()
        expect(resolveMolTool(ctx, 100, 42, 'bogus(')).toEqual({ ok: false, error: 'invalid selection', code: 'invalid-args' })
    })

    it('fails with "MolAnlManager unavailable" when the manager service is missing', () => {
        const { ctx } = makeCtx({ mgr: true })
        expect(resolveMolTool(ctx, 100, 42, '*')).toEqual({ ok: false, error: 'MolAnlManager unavailable' })
    })
})
