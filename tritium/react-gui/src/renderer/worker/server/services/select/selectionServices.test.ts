/**
 * Pin the Selection Builder backend contracts:
 *
 *   - getSelHitCount -> compiles the string and returns mol.getAtomSelSize.
 *     READ-ONLY: must never open an undo txn (no trace when counting).
 *   - saveSelDef -> stores a named selection under a "Define named selection"
 *     undo txn (scene mutation), picking / creating a writable scene set.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@renderer/worker/server/services/helpers/makeSel', () => ({
    makeSel: vi.fn(() => ({ __sel: true })),
}))

vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    recordOp: vi.fn(),
}))

import { services } from '@renderer/worker/server/services/select/select.service'
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { fakeObject, fakeScene, makeWorkerCtx } from '@renderer/worker/testing'

const { getSelHitCount, saveSelDef } = services

/** Scene 100 with molecule 11. */
function makeFixture(styleMgr: Record<string, unknown> = {}) {
    const getAtomSelSize = vi.fn(() => 42)
    const scene = fakeScene({ uid: 100, objects: [fakeObject({ uid: 11, extra: { getAtomSelSize } })] })
    // proposeUniqName asks the registry for the style manager, not ctx.styleMgr.
    const { ctx } = makeWorkerCtx({ scenes: [scene], extra: { styleMgr }, getService: () => styleMgr })
    return { ctx, scene, getAtomSelSize }
}

describe('getSelHitCount', () => {
    beforeEach(() => vi.clearAllMocks())

    it('returns the atom count and opens no undo txn', () => {
        const { ctx, scene, getAtomSelSize } = makeFixture()
        const result = getSelHitCount(ctx, { sceneId: 100, molId: 11, selStr: 'protein' })
        expect(result).toEqual({ count: 42 })
        expect(makeSel).toHaveBeenCalledWith(ctx, 'protein', 100)
        expect(getAtomSelSize).toHaveBeenCalledWith({ __sel: true })
        expect(scene.undo.started).toEqual([])
    })

    it('returns count:null for an empty string without touching the molecule', () => {
        const { ctx } = makeFixture()
        expect(getSelHitCount(ctx, { sceneId: 100, molId: 11, selStr: '  ' })).toEqual({
            count: null,
        })
        expect(makeSel).not.toHaveBeenCalled()
    })

    it('returns count:null when the string fails to compile', () => {
        ;(makeSel as ReturnType<typeof vi.fn>).mockReturnValueOnce(null)
        const { ctx } = makeFixture()
        expect(getSelHitCount(ctx, { sceneId: 100, molId: 11, selStr: 'bad(' })).toEqual({
            count: null,
        })
    })
})

describe('saveSelDef', () => {
    beforeEach(() => vi.clearAllMocks())

    it('stores the named selection inside the "Define named selection" undo txn', () => {
        const setStrData = vi.fn(() => true)
        const styleMgr = {
            getStyleSetsJSON: vi.fn(() =>
                JSON.stringify([{ name: 'user', scene_id: 100, uid: 7, readonly: false }]),
            ),
            createStyleSet: vi.fn(),
            setStrData,
        }
        const { ctx, scene } = makeFixture(styleMgr)
        const result = saveSelDef(ctx, { sceneId: 100, name: 'mysel', expr: 'chain A' })
        expect(result).toEqual({ ok: true })
        expect(scene.undo.committed).toEqual(['Define named selection'])
        expect(setStrData).toHaveBeenCalledWith('sel', 'mysel', 'chain A', 100, 7)
        expect(styleMgr.createStyleSet).not.toHaveBeenCalled()
    })

    // Recorded with the set it went to, by name, so a replay writes there too.
    it('records define_selection with the trimmed text and the set, and nothing when the write is refused', () => {
        const setStrData = vi.fn(() => true)
        const styleMgr = {
            getStyleSetsJSON: () => JSON.stringify([{ name: 'mine', scene_id: 100, uid: 7, readonly: false }]),
            setStrData,
        }
        const { ctx } = makeFixture(styleMgr)
        saveSelDef(ctx, { sceneId: 100, name: ' mysel ', expr: ' chain A ' })
        setStrData.mockReturnValueOnce(false)
        expect(saveSelDef(ctx, { sceneId: 100, name: 'other', expr: 'chain B' }).ok).toBe(false)
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'define_selection', { name: 'mysel', selection: 'chain A', styleSet: 'mine' }],
        ])
    })

    it('creates the scene set named "default"', () => {
        // Not `user`: that name belongs to the global scope, where the user's
        // own stylesheet is loaded, and a scene-scoped set by the same name
        // showed up as a second, unrelated `user` in the style list. The look
        // set is never written to, even when embedded (and so writable).
        const setStrData = vi.fn(() => true)
        const styleMgr = {
            getStyleSetsJSON: vi.fn(() =>
                JSON.stringify([
                    { name: 'builtin', scene_id: 100, uid: 1, readonly: true },
                    { name: 'cuemol3_look', scene_id: 100, uid: 2, readonly: false },
                ]),
            ),
            hasStyleSet: vi.fn(() => 0),
            createStyleSet: vi.fn(() => 9),
            setStrData,
        }
        const { ctx } = makeFixture(styleMgr)
        saveSelDef(ctx, { sceneId: 100, name: 'mysel', expr: 'chain A' })
        expect(styleMgr.createStyleSet).toHaveBeenCalledWith('default', 100)
        expect(setStrData).toHaveBeenCalledWith('sel', 'mysel', 'chain A', 100, 9)
    })

    it('steps past a scene set name already taken', () => {
        const styleMgr = {
            getStyleSetsJSON: vi.fn(() =>
                JSON.stringify([{ name: 'default', scene_id: 100, uid: 1, readonly: true }]),
            ),
            hasStyleSet: vi.fn((name: string) => (name === 'default' ? 1 : 0)),
            createStyleSet: vi.fn(() => 9),
            setStrData: vi.fn(() => true),
        }
        const { ctx } = makeFixture(styleMgr)
        saveSelDef(ctx, { sceneId: 100, name: 'mysel', expr: 'chain A' })
        expect(styleMgr.createStyleSet).toHaveBeenCalledWith('default_0', 100)
    })

    it('rejects empty name or expr', () => {
        const styleMgr = { getStyleSetsJSON: vi.fn(), createStyleSet: vi.fn(), setStrData: vi.fn() }
        const { ctx, scene } = makeFixture(styleMgr)
        expect(saveSelDef(ctx, { sceneId: 100, name: '  ', expr: 'chain A' })).toMatchObject({ ok: false })
        expect(saveSelDef(ctx, { sceneId: 100, name: 'x', expr: '  ' })).toMatchObject({ ok: false })
        expect(scene.undo.started).toEqual([])
    })
})
