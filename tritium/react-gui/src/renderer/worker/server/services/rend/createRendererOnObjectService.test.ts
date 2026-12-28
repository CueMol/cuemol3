import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeObject, fakeRenderer, fakeScene, makeWorkerCtx } from '@renderer/worker/testing'
import type { RendererOptions } from '@renderer/dialogs/fopen-opt-dlgs/types'

// Mock setupRenderer so the test isolates createRendererOnObject's
// resolution + undo-txn wiring from the actual renderer-creation code
// (which exercises C++ command objects out of scope for this unit).
vi.mock('@renderer/worker/server/services/rend/setupRenderer', () => ({
    setupRenderer: vi.fn(),
}))

// applyMapCenterPolicy reads a real DensityMap; the test only pins when it is called.
vi.mock('@renderer/worker/server/services/map/emDefaults', () => ({
    applyMapCenterPolicy: vi.fn(() => ({})),
}))

import { services } from '@renderer/worker/server/services/rend/rend.service'
import { applyMapCenterPolicy } from '@renderer/worker/server/services/map/emDefaults'
const applyPolicyMock = applyMapCenterPolicy as unknown as ReturnType<typeof vi.fn>
import { setupRenderer } from '@renderer/worker/server/services/rend/setupRenderer'
const setupMock = setupRenderer as unknown as ReturnType<typeof vi.fn>

function buildFixture() {
    const scene = fakeScene({ uid: 1, objects: [fakeObject({ uid: 10, name: 'mol1' })] })
    const { ctx } = makeWorkerCtx({ scenes: [scene] })
    return { ctx, scene }
}

const baseOpts: RendererOptions = {
    objectName: 'mol1',
    rendererType: 'cartoon',
    rendererName: 'cartoon1',
    selectionEnabled: false,
    selection: '*',
    centerView: true,
    mapCenterPolicy: 'auto' as const,
}

describe('createRendererOnObject.service', () => {
    beforeEach(() => {
        setupMock.mockReset()
        applyPolicyMock.mockClear()
        setupMock.mockImplementation((_ctx, _mol, opts: RendererOptions) =>
            fakeRenderer({ uid: 444, name: opts.rendererName }),
        )
    })

    it('wraps setupRenderer in a "Create new <type> renderer" undo txn', () => {
        const f = buildFixture()
        const res = services.createRendererOnObject(f.ctx, {
            sceneId: 1, objId: 10, rendOpts: baseOpts,
        })
        expect(res).toEqual({ ok: true, newRendId: 444, newName: 'cartoon1' })
        expect(f.scene.undo.committed).toEqual(['Create new cartoon renderer'])
        // The object already exists: its coloring must not be reset (newObj=false).
        expect(setupMock.mock.calls[0][3]).toBe(false)
    })

    it('applies the map center policy only when one is passed, never for a preset', () => {
        const f = buildFixture()
        services.createRendererOnObject(f.ctx, { sceneId: 1, objId: 10, rendOpts: baseOpts })
        expect(applyPolicyMock).not.toHaveBeenCalled()

        services.createRendererOnObject(f.ctx, {
            sceneId: 1, objId: 10, rendOpts: { ...baseOpts, presetName: 'P' }, mapCenterPolicy: 'setMapCenter',
        })
        expect(applyPolicyMock).not.toHaveBeenCalled()

        services.createRendererOnObject(f.ctx, {
            sceneId: 1, objId: 10, rendOpts: baseOpts, mapCenterPolicy: 'setMapCenter',
        })
        expect(applyPolicyMock).toHaveBeenCalledTimes(1)
        expect(applyPolicyMock.mock.calls[0][4]).toBe('setMapCenter')
    })

    it('assigns rend.group when groupName is provided', () => {
        const f = buildFixture()
        const rend = fakeRenderer({ uid: 444, name: 'cartoon1' })
        setupMock.mockReturnValueOnce(rend)
        const res = services.createRendererOnObject(f.ctx, {
            sceneId: 1, objId: 10, rendOpts: baseOpts, groupName: 'grpA',
        })
        expect(res.ok).toBe(true)
        expect(rend.sets.group).toHaveBeenCalledWith('grpA')
    })

    it('uses a "Create preset renderer <name>" txn label for preset options', () => {
        const f = buildFixture()
        const res = services.createRendererOnObject(f.ctx, {
            sceneId: 1, objId: 10,
            rendOpts: { ...baseOpts, presetName: 'Default1RendPreset', rendererName: 'default1_1' },
        })
        expect(res.ok).toBe(true)
        expect(f.scene.undo.committed).toEqual(['Create preset renderer Default1RendPreset'])
    })

    it('never assigns rend.group for a preset even when groupName is provided', () => {
        const f = buildFixture()
        const rend = fakeRenderer({ uid: 444, name: 'default1_1' })
        setupMock.mockReturnValueOnce(rend)
        const res = services.createRendererOnObject(f.ctx, {
            sceneId: 1, objId: 10,
            rendOpts: { ...baseOpts, presetName: 'Default1RendPreset' },
            groupName: 'grpA',
        })
        expect(res.ok).toBe(true)
        // A preset creates its own group; nesting is unsupported.
        expect(rend.sets.group).not.toHaveBeenCalled()
    })

    it('returns ok:false when setupRenderer returns null', () => {
        const f = buildFixture()
        setupMock.mockReturnValueOnce(null)
        const res = services.createRendererOnObject(f.ctx, {
            sceneId: 1, objId: 10, rendOpts: baseOpts,
        })
        expect(res.ok).toBe(false)
    })
})
