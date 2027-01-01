/**
 * Pin contracts for `densityMapPanelOps.service`:
 *   - listMapRenderers: walks the scene tree, filters by renderer type
 *     (contour | isosurf | gpu_mapmesh | gpu_mapvol), surfaces parent
 *     obj id/name, recurses into renderer groups.
 *   - getMapRendererState: returns null on missing scene/renderer;
 *     populates all 9 driven fields; falls back gracefully when
 *     getClientObj() / den_sigma throw.
 *   - setMapRendererProp: "color" path routes through makeColor and
 *     assigns the AbstractColor wrapper to setProp("color", ...); the
 *     other prop names pass through setProp(name, value) verbatim; all
 *     mutations are wrapped in a "Change map renderer prop" undo txn.
 *   - redrawMapCenter: small-movement guard (< 0.1 A) skips the
 *     mutation; large movement assigns view center under a "Change map
 *     renderer center" undo txn.
 *   - showFullMapRegion: the region and the dropped atom limit are one undo
 *     step, none when the map is already shown in full; the view follows
 *     either way, outside the undo step.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeObject, fakeRenderer, fakeScene, fakeView, makeWorkerCtx } from '@renderer/worker/testing'

vi.mock('@renderer/worker/server/services/helpers/makeColor', () => ({
    makeColor: vi.fn((_ctx, value: string, _uid: number) => ({
        __color: value,
    })),
}))

// Replaced whole: the real module imports the op catalogue, which imports
// these services back, so a partial mock would hand them the original.
vi.mock('@renderer/worker/server/actions/serviceOps', () => ({
    recordOp: vi.fn(),
    recordPropWrite: vi.fn(),
}))

import { services } from '@renderer/worker/server/services/map/map.service'
import { recordOp, recordPropWrite } from '@renderer/worker/server/actions/serviceOps'
import { makeColor } from '@renderer/worker/server/services/helpers/makeColor'

const {
    listMapRenderers,
    getMapRendererState,
    setMapRendererProp,
    redrawMapCenter,
    showFullMapRegion,
} = services

/** Scene 100 with view 7 and map renderer 11, `extra` merged onto the renderer. */
function setup(extra: Record<string, unknown> = {}, viewCenter?: unknown) {
    const log: string[] = []
    const rend = fakeRenderer({ uid: 11, type: 'isosurf', extra, log })
    const map = fakeObject({ className: 'DensityMap', renderers: [rend] })
    const view = fakeView({ uid: 7, center: viewCenter })
    const scene = fakeScene({ uid: 100, objects: [map], views: [view], log })
    const { ctx } = makeWorkerCtx({ scenes: [scene] })
    return { ctx, scene, rend, log }
}

// --- listMapRenderers ---

describe('listMapRenderers', () => {
    beforeEach(() => vi.clearAllMocks())

    it('collects only renderers whose type is in the map filter', () => {
        const { ctx } = makeWorkerCtx({ scenes: [fakeScene({ uid: 100, objects: [
            fakeObject({ uid: 1, className: 'DensityMap', name: 'mtz1', renderers: [
                fakeRenderer({ uid: 11, type: 'isosurf', name: 'isosurf1' }),
                fakeRenderer({ uid: 12, type: 'mesh', name: 'mesh1' }), // not in filter
            ] }),
            fakeObject({ uid: 2, name: 'mol1', renderers: [fakeRenderer({ uid: 21, type: 'cartoon' })] }),
            fakeObject({ uid: 3, className: 'DensityMap', name: 'mtz2', renderers: [
                fakeRenderer({ uid: 31, type: 'contour' }),
                fakeRenderer({ uid: 32, type: 'gpu_mapvol' }),
            ] }),
        ] })] })
        const res = listMapRenderers(ctx, { sceneId: 100 })
        expect(res.items).toHaveLength(3)
        expect(res.items.map((e) => e.rendId).sort()).toEqual([11, 31, 32])
        const first = res.items.find((e) => e.rendId === 11)!
        expect(first.type).toBe('isosurf')
        expect(first.objId).toBe(1)
        expect(first.objName).toBe('mtz1')
        expect(first.rendName).toBe('isosurf1')
    })

    it('recurses into renderer groups (childNodes)', () => {
        const map = fakeObject({ uid: 1, className: 'DensityMap', name: 'm', renderers: [
            fakeRenderer({ uid: 50, type: '*group', name: 'g' }),
            fakeRenderer({ uid: 51, type: 'gpu_mapmesh', name: 'inner', group: 'g' }),
        ] })
        const { ctx } = makeWorkerCtx({ scenes: [fakeScene({ uid: 100, objects: [map] })] })
        const res = listMapRenderers(ctx, { sceneId: 100 })
        expect(res.items).toHaveLength(1)
        expect(res.items[0]).toEqual({
            rendId: 51,
            rendName: 'inner',
            type: 'gpu_mapmesh',
            objId: 1,
            objName: 'm',
        })
    })
})

// --- getMapRendererState ---

describe('getMapRendererState', () => {
    beforeEach(() => vi.clearAllMocks())

    it('returns state=null when scene or renderer missing', () => {
        expect(
            getMapRendererState(makeWorkerCtx().ctx, { sceneId: 100, rendId: 1 }),
        ).toEqual({ state: null })

        expect(
            getMapRendererState(setup().ctx, { sceneId: 100, rendId: 1 }),
        ).toEqual({ state: null })
    })

    it('populates all driven fields from the renderer + parent ScalarObject', () => {
        const parent = { den_sigma: 0.42 }
        const { ctx } = setup({
            alpha: 0.8,
            color: { toString: () => '#FF0000' },
            colormode: 'multigrad',
            extent: 25,
            siglevel: 1.5,
            level: 0.63,
            use_abslevel: false,
            maxLevel: 5,
            minLevel: -5,
            // the level as drawn and the range the Level field offers
            siglevel_effective: 1.4,
            ui_level_min: -3,
            ui_level_max: 12,
            ui_abslevel_min: -1.26,
            ui_abslevel_max: 5.04,
            maxExtent: 60,
            getClientObj: () => parent,
            // getPropsJSON drives the per-prop default flags surfaced for the
            // drag restore: alpha is still default, siglevel was modified,
            // extent has no default flag (-> treated as non-default).
            getPropsJSON: () => JSON.stringify([
                { name: 'alpha', type: 'real', value: 0.8, hasdefault: true, isdefault: true },
                { name: 'siglevel', type: 'real', value: 1.5, hasdefault: true, isdefault: false },
                { name: 'extent', type: 'real', value: 25 },
            ]),
        })
        const { state } = getMapRendererState(ctx, { sceneId: 100, rendId: 11 })
        expect(state).toEqual({
            alpha: 0.8,
            color: '#FF0000',
            colormode: 'multigrad',
            extent: 25,
            siglevel: 1.4,
            useAbsLevel: false,
            level: 0.63,
            // no map kind exposed -> the native unit falls back to sigma
            levelUnit: 'sigma',
            enclosedVolume: null,
            maxLevel: 5,
            minLevel: -5,
            uiLevelRange: [-3, 12],
            uiAbsLevelRange: [-1.26, 5.04],
            maxExtent: 60,
            denSigma: 0.42,
            // neither the renderer nor the parent expose the resolved
            // region / map kind here (older addon shape) -> empty strings
            regionResolved: '',
            mapType: '',
            // a renderer without the dust props (contour / gpu_mapmesh)
            dust: null,
            // the parent object of this fixture is not a DensityMap
            filter: null,
            defaults: { alpha: true, siglevel: false, extent: false, dust_size: false },
        })
    })

    it('surfaces the resolved region policy and map kind when exposed', () => {
        const parent = { den_sigma: 1, map_type_resolved: 'em' }
        const { ctx } = setup({
            alpha: 1, extent: 15, siglevel: 1.1, use_abslevel: true,
            maxLevel: 5, minLevel: -5, maxExtent: 100,
            region_mode_resolved: 'full',
            color: { toString: () => '#0000FF' },
            getClientObj: () => parent,
        })
        const { state } = getMapRendererState(ctx, { sceneId: 100, rendId: 11 })
        expect(state?.regionResolved).toBe('full')
        expect(state?.mapType).toBe('em')
    })

    it('falls back to denSigma=1 when getClientObj() throws', () => {
        const { ctx } = setup({
            alpha: 1, extent: 0, siglevel: 0, use_abslevel: false,
            maxLevel: 1, minLevel: -1, maxExtent: 10,
            color: { toString: () => '' },
            getClientObj: () => { throw new Error('no client') },
        })
        const { state } = getMapRendererState(ctx, { sceneId: 100, rendId: 11 })
        expect(state?.denSigma).toBe(1)
    })

    it('falls back to color="" when accessing rend.color throws', () => {
        const { ctx, rend } = setup({
            alpha: 1, extent: 0, siglevel: 0, use_abslevel: false,
            maxLevel: 1, minLevel: -1, maxExtent: 10,
            getClientObj: () => ({ den_sigma: 1 }),
        })
        Object.defineProperty(rend, 'color', { get: () => { throw new Error('no color') } })
        const { state } = getMapRendererState(ctx, { sceneId: 100, rendId: 11 })
        expect(state?.color).toBe('')
    })
})

// --- setMapRendererProp ---

describe('setMapRendererProp', () => {
    beforeEach(() => vi.clearAllMocks())

    it('writes any prop but "color" as it is given, in a "Change map renderer prop" txn', () => {
        const { ctx, scene, rend } = setup()

        const writes = [
            ['alpha', 0.5], ['use_abslevel', true], ['colormode', 'solid'],
        ] as const
        for (const [propName, value] of writes) {
            expect(setMapRendererProp(ctx, { sceneId: 100, rendId: 11, propName, value })).toEqual({ ok: true })
        }
        expect(rend.setProp.mock.calls).toEqual(writes)
        expect(scene.undo.committed).toEqual(writes.map(() => 'Change map renderer prop'))
        expect(makeColor).not.toHaveBeenCalled()
    })

    it('"color" path compiles via makeColor and assigns via the typed setter (not setProp)', () => {
        const { ctx, scene, rend } = setup()

        const res = setMapRendererProp(ctx, {
            sceneId: 100, rendId: 11, propName: 'color', value: '#00FF00',
        })
        expect(res).toEqual({ ok: true })
        expect(makeColor).toHaveBeenCalledWith(ctx, '#00FF00', scene.uid)
        // Typed setter receives the AbstractColor wrapper -- the wrapper
        // layer unwraps it for the C++ side and fires the PROPCHG that
        // drives the redraw.
        expect(rend.color).toEqual({ __color: '#00FF00' })
        expect(rend.setProp).not.toHaveBeenCalled()
    })

    it('preview writes a numeric prop without an undo txn', () => {
        const { ctx, scene, rend } = setup()

        const res = setMapRendererProp(ctx, {
            sceneId: 100, rendId: 11, propName: 'alpha', value: 0.5, mode: 'preview',
        })
        expect(res).toEqual({ ok: true })
        expect(scene.startUndoTxn).not.toHaveBeenCalled()
        expect(rend.setProp).toHaveBeenCalledWith('alpha', 0.5)
    })

    it('realtime commit restores the original (txn-free) then commits the final inside the txn', () => {
        const { ctx, log } = setup()

        const res = setMapRendererProp(ctx, {
            sceneId: 100, rendId: 11, propName: 'alpha', value: 0.7,
            mode: 'commit', originalValue: 0.2,
        })
        expect(res).toEqual({ ok: true })
        // The restore precedes opening the txn; the final write happens inside.
        expect(log).toEqual([
            'rend.setProp(alpha,0.2)',
            'scene.startUndoTxn(Change map renderer prop)',
            'rend.setProp(alpha,0.7)',
            'scene.commitUndoTxn',
        ])
    })

    it('realtime commit of a default prop restores via resetProp before the txn', () => {
        const { ctx, log } = setup()

        const res = setMapRendererProp(ctx, {
            sceneId: 100, rendId: 11, propName: 'alpha', value: 0.7,
            mode: 'commit', originalValue: 0.2, originalWasDefault: true,
        })
        expect(res).toEqual({ ok: true })
        expect(log).toEqual([
            'rend.resetProp(alpha)',
            'scene.startUndoTxn(Change map renderer prop)',
            'rend.setProp(alpha,0.7)',
            'scene.commitUndoTxn',
        ])
    })

    it('aborts without an undo txn: resetProp for a default prop, setProp(original) otherwise', () => {
        const { ctx, scene, rend } = setup()

        expect(setMapRendererProp(ctx, {
            sceneId: 100, rendId: 11, propName: 'alpha', value: 0.2,
            mode: 'abort', originalWasDefault: true,
        })).toEqual({ ok: true })
        expect(rend.resetProp).toHaveBeenCalledWith('alpha')
        expect(rend.setProp).not.toHaveBeenCalled()

        rend.resetProp.mockClear()
        expect(setMapRendererProp(ctx, {
            sceneId: 100, rendId: 11, propName: 'alpha', value: 0.2,
            mode: 'abort', originalWasDefault: false,
        })).toEqual({ ok: true })
        expect(rend.setProp).toHaveBeenCalledWith('alpha', 0.2)
        expect(rend.resetProp).not.toHaveBeenCalled()
        expect(scene.startUndoTxn).not.toHaveBeenCalled()
    })

    it('records the commit of a drag only, not its previews nor an abort', () => {
        const { ctx } = setup()
        const write = (mode: 'preview' | 'abort' | 'commit') =>
            setMapRendererProp(ctx, { sceneId: 100, rendId: 11, propName: 'alpha', value: 0.5, mode })

        expect([write('preview'), write('abort')]).toEqual([{ ok: true }, { ok: true }])
        expect(recordPropWrite).not.toHaveBeenCalled()
        expect(write('commit')).toEqual({ ok: true })
        expect(recordPropWrite).toHaveBeenCalledTimes(1)
    })

    // `level` is the absolute-unit view of siglevel (no default of its own):
    // the flag a restore puts back is siglevel's.
    it('restores a default `level` write through resetProp("siglevel")', () => {
        const { ctx, scene, rend } = setup()
        const res = setMapRendererProp(ctx, {
            sceneId: 100, rendId: 11, propName: 'level', value: 0.02,
            mode: 'abort', originalWasDefault: true,
        })
        expect(res.ok).toBe(true)
        expect(rend.resetProp).toHaveBeenCalledWith('siglevel')
        expect(rend.setProp).not.toHaveBeenCalled()
        expect(scene.startUndoTxn).not.toHaveBeenCalled()
    })
})

// --- redrawMapCenter ---

describe('redrawMapCenter', () => {
    beforeEach(() => vi.clearAllMocks())

    /** A renderer centre `distance` away from any view centre. */
    const centerAt = (distance: number) => ({ sub: () => ({ length: () => distance }) })

    it('skips the mutation when the view center is within 0.1 A (moved=false)', () => {
        const center = centerAt(0.05)
        const { ctx, scene, rend } = setup({ center }, { wrapped: { __vec: 'live' } })

        const res = redrawMapCenter(ctx, { sceneId: 100, rendId: 11, viewId: 7 })
        expect(res).toEqual({ ok: true, moved: false })
        expect(scene.startUndoTxn).not.toHaveBeenCalled()
        expect(rend.center).toBe(center)
    })

    it('assigns the view-center wrapper in a "Change map renderer center" txn, recorded as recenter_map', () => {
        const vector = { wrapped: { __vec: 'native' } }
        const { ctx, scene, rend } = setup({ center: centerAt(5) }, vector)

        const res = redrawMapCenter(ctx, { sceneId: 100, rendId: 11, viewId: 7 })
        expect(res).toEqual({ ok: true, moved: true })
        expect(scene.undo.committed).toEqual(['Change map renderer center'])
        // Typed setter receives the Vector wrapper itself; wrapper
        // layer unwraps for the C++ side.
        expect(rend.center).toBe(vector)
        // The action log replays the op by name, so this is a wire format:
        // no centre in it, a replay takes the view's own.
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'recenter_map', { rendId: 11 }, ['rendId']],
        ])
    })
})

// --- showFullMapRegion ---

describe('showFullMapRegion', () => {
    beforeEach(() => vi.clearAllMocks())

    it('shows the full region without the atom limit in one undo step, and only fits the view when it is so already', () => {
        const fitView = vi.fn()
        const { ctx, scene, rend } = setup({
            region_mode_resolved: 'box', bndry_molname: 'mol', getClientObj: () => ({ fitView }),
        })
        const args = { sceneId: 100, rendId: 11, viewId: 7 }

        expect(showFullMapRegion(ctx, args).ok).toBe(true)
        expect(rend.setProp.mock.calls).toEqual([['region_mode', 'full'], ['bndry_molname', '']])
        expect(scene.undo.committed).toEqual(['Show the whole map'])
        expect(fitView).toHaveBeenCalledTimes(1)
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'show_full_map', { rendId: 11 }, ['rendId']],
        ])

        Object.assign(rend, { region_mode_resolved: 'full', bndry_molname: '' })
        expect(showFullMapRegion(ctx, args).ok).toBe(true)
        expect(scene.undo.committed).toHaveLength(1)
        expect(fitView).toHaveBeenCalledTimes(2)
    })
})
