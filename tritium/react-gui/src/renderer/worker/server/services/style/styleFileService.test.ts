import { describe, it, expect, vi } from 'vitest'
import { services } from '@renderer/worker/server/services/style/style.service'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { fakeScene, makeWorkerCtx } from '@renderer/worker/testing'

vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    recordOp: vi.fn(),
}))

function buildCtx(opts: {
    loadReturns?: number
    saveReturns?: boolean
    src?: string
} = {}) {
    const loadStyleSetFromFile = vi.fn(() => opts.loadReturns ?? 42)
    const saveStyleSetToFile = vi.fn(() => opts.saveReturns ?? true)
    const firePendingEvents = vi.fn()
    const mgr = {
        loadStyleSetFromFile, saveStyleSetToFile, firePendingEvents,
        getStyleSetSource: () => opts.src ?? '',
    }
    const scene = fakeScene({ uid: 1 })
    const { ctx } = makeWorkerCtx({ scenes: [scene], getService: () => mgr })
    return { ctx, scene, loadStyleSetFromFile, saveStyleSetToFile, firePendingEvents }
}

describe('styleFile.loadStyleSetFromFile', () => {
    it('rejects empty path', () => {
        const { ctx, loadStyleSetFromFile } = buildCtx()
        const res = services.loadStyleSetFromFile(ctx, { sceneId: 1, path: '' })
        expect(res.ok).toBe(false)
        expect(loadStyleSetFromFile).not.toHaveBeenCalled()
    })

    it('always loads as read-only (UXP onStyLoadFile parity)', () => {
        const { ctx, loadStyleSetFromFile, firePendingEvents } = buildCtx()
        const res = services.loadStyleSetFromFile(ctx, {
            sceneId: 1, path: '/path/to/style.xml',
        })
        expect(res).toEqual({ ok: true, newId: 42 })
        expect(loadStyleSetFromFile).toHaveBeenCalledWith(1, '/path/to/style.xml', true)
        expect(firePendingEvents).toHaveBeenCalled()
    })

    it('returns ok:false when C++ returns -1', () => {
        const { ctx } = buildCtx({ loadReturns: -1 })
        const res = services.loadStyleSetFromFile(ctx, {
            sceneId: 1, path: '/path/to/style.xml',
        })
        expect(res).toMatchObject({ ok: false })
    })
})

describe('styleFile.saveStyleSetToFile (Save As)', () => {
    it('calls saveStyleSetToFile under "Change style\'s source" txn', () => {
        const { ctx, saveStyleSetToFile, scene } = buildCtx()
        const res = services.saveStyleSetToFile(ctx, {
            sceneId: 1, scopeId: 1, styleSetId: 23, path: '/foo.xml',
        })
        expect(res.ok).toBe(true)
        expect(scene.undo.committed).toEqual(["Change style's source"])
        expect(saveStyleSetToFile).toHaveBeenCalledWith(1, 23, '/foo.xml')
    })

    it('rejects empty path', () => {
        const { ctx, saveStyleSetToFile } = buildCtx()
        const res = services.saveStyleSetToFile(ctx, {
            sceneId: 1, scopeId: 1, styleSetId: 23, path: '',
        })
        expect(res.ok).toBe(false)
        expect(saveStyleSetToFile).not.toHaveBeenCalled()
    })
})

describe('styleFile.saveStyleSetToCurrentSrc', () => {
    it('returns ok:true,saved:false when there is no src (caller falls back to Save As)', () => {
        const { ctx, saveStyleSetToFile } = buildCtx({ src: '' })
        const res = services.saveStyleSetToCurrentSrc(ctx, {
            sceneId: 1, scopeId: 1, styleSetId: 23,
        })
        expect(res).toEqual({ ok: true, saved: false })
        expect(saveStyleSetToFile).not.toHaveBeenCalled()
    })

    it('writes to the existing src when present', () => {
        const { ctx, saveStyleSetToFile, scene } = buildCtx({
            src: '/x/existing.xml',
        })
        const res = services.saveStyleSetToCurrentSrc(ctx, {
            sceneId: 1, scopeId: 1, styleSetId: 23,
        })
        expect(res).toEqual({ ok: true, saved: true })
        expect(scene.undo.committed).toEqual(['Save style file'])
        expect(saveStyleSetToFile).toHaveBeenCalledWith(1, 23, '/x/existing.xml')
    })

    it('reports ok:false when the C++ save returns false', () => {
        const { ctx } = buildCtx({ src: '/x/existing.xml', saveReturns: false })
        const res = services.saveStyleSetToCurrentSrc(ctx, {
            sceneId: 1, scopeId: 1, styleSetId: 23,
        })
        expect(res).toMatchObject({ ok: false })
    })
})

describe('styleFile recorded ops', () => {
    // A style set is recorded by name, and only the scene's own: set 23 is
    // the scene's "mine", set 24 a global one.
    it('records load_style_file / save_style_file (path null for a save in place), nothing for a set that is not the scene\'s', () => {
        const { ctx } = buildCtx({ src: '/x/existing.xml' })
        Object.assign(ctx, {
            styleMgr: {
                getStyleSetsJSON: () => JSON.stringify([
                    { name: 'mine', uid: 23, scene_id: 1 },
                    { name: 'sys', uid: 24, scene_id: 0 },
                ]),
            },
        })
        vi.mocked(recordOp).mockClear()

        services.loadStyleSetFromFile(ctx, { sceneId: 1, path: '/path/to/style.xml' })
        services.saveStyleSetToFile(ctx, { sceneId: 1, scopeId: 1, styleSetId: 23, path: '/foo.xml' })
        services.saveStyleSetToCurrentSrc(ctx, { sceneId: 1, scopeId: 1, styleSetId: 23 })
        services.saveStyleSetToFile(ctx, { sceneId: 1, scopeId: 0, styleSetId: 24, path: '/bar.xml' })

        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [1, 'load_style_file', { path: '/path/to/style.xml' }],
            [1, 'save_style_file', { styleSet: 'mine', path: '/foo.xml' }],
            [1, 'save_style_file', { styleSet: 'mine', path: null }],
        ])
    })
})
