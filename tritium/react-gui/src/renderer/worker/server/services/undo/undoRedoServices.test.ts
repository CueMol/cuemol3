import { describe, it, expect, vi } from 'vitest'
import { services as undoServices } from '@renderer/worker/server/services/undo/undo.service'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

const { getUndoState: getUndoStateFn, clearUndoData: clearUndoDataFn } = undoServices


// undo / redo themselves: undoStepHistory.test.ts.

describe('getUndoState service', () => {
    function makeUndoStateCtx(opts: {
        undoDescs?: string[]
        redoDescs?: string[]
        undoable?: boolean
        redoable?: boolean
        sceneNull?: boolean
    } = {}) {
        const undoDescs = opts.undoDescs ?? []
        const redoDescs = opts.redoDescs ?? []
        const scene = {
            isUndoable: vi.fn(() => opts.undoable ?? undoDescs.length > 0),
            isRedoable: vi.fn(() => opts.redoable ?? redoDescs.length > 0),
            getUndoSize: vi.fn(() => undoDescs.length),
            getRedoSize: vi.fn(() => redoDescs.length),
            getUndoDesc: vi.fn((i: number) => undoDescs[i]),
            getRedoDesc: vi.fn((i: number) => redoDescs[i]),
        }
        const ctx = {
            sceMgr: { getScene: vi.fn(() => (opts.sceneNull ? null : scene)) },
        } as unknown as WorkerContext
        return { ctx, scene }
    }

    it('collects descriptions in index order (0 = most recent)', () => {
        const { ctx, scene } = makeUndoStateCtx({
            undoDescs: ['add obj', 'color', 'rename'],
            redoDescs: ['delete'],
        })
        const state = getUndoStateFn(ctx, { sceneId: 1 })
        expect(state).toEqual({
            canUndo: true,
            canRedo: true,
            undoDescs: ['add obj', 'color', 'rename'],
            redoDescs: ['delete'],
            undoTexts: ['add obj', 'color', 'rename'],
            redoTexts: ['delete'],
        })
        expect(scene.getUndoDesc).toHaveBeenNthCalledWith(1, 0)
        expect(scene.getUndoDesc).toHaveBeenNthCalledWith(3, 2)
    })

    it('returns the empty state for an empty stack and for a missing scene', () => {
        const empty = {
            canUndo: false,
            canRedo: false,
            undoDescs: [],
            redoDescs: [],
            undoTexts: [],
            redoTexts: [],
        }
        expect(getUndoStateFn(makeUndoStateCtx({}).ctx, { sceneId: 1 })).toEqual(empty)
        expect(getUndoStateFn(makeUndoStateCtx({ sceneNull: true }).ctx, { sceneId: 99 })).toEqual(empty)
    })
})

describe('clearUndoData service', () => {
    it('clears the scene\'s undo data, and returns { ok: false } when the scene is missing', () => {
        const clear = vi.fn()
        const ctx = {
            sceMgr: { getScene: vi.fn((id: number) => (id === 1 ? { clearUndoData: clear } : null)) },
        } as unknown as WorkerContext
        expect(clearUndoDataFn(ctx, { sceneId: 99 })).toMatchObject({ ok: false })
        expect(clear).not.toHaveBeenCalled()
        expect(clearUndoDataFn(ctx, { sceneId: 1 })).toEqual({ ok: true })
        expect(clear).toHaveBeenCalledTimes(1)
    })
})
