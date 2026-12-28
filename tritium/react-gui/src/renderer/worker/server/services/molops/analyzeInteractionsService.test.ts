/**
 * Degrade-detection tests for `analyzeInteractions` (worker service backing the
 * UXP "Interaction analysis" tool dialog, `tools/intr-tool`).
 *
 * Pins the wire contract:
 *   - dispatches to calcAtomContactJSON / calcAtomContact2JSON /
 *     calcAtomContact3JSON depending on second molecule / second selection
 *   - parses the JSON pair list and registers each pair via appendById
 *     (aid1, objUid, aid2, false) under a single "Define Label(s)" undo txn
 *   - appendById references molecule 2's uid when a second molecule is used,
 *     else molecule 1's uid
 *   - reuses an existing atomintr renderer (by name+type), else creates one and
 *     applies the default styles
 *   - rejects min>=max, maxLabels<=0, and an empty/zero-result analysis
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@renderer/worker/server/services/helpers/makeSel', () => ({
    makeSel: vi.fn((_ctx: unknown, str: string) => ({ __sel: str })),
}))

// Spied on, not replaced: the fake scene's transactions reach the real action log.
vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@renderer/worker/server/actions/serviceOps')>()
    return { ...actual, recordOp: vi.fn(actual.recordOp) }
})

import { services } from '@renderer/worker/server/services/molops/molops.service'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { okOf, errorOf, fakeObject, fakeRenderer, fakeScene, makeWorkerCtx } from '@renderer/worker/testing'

const { analyzeInteractions } = services

/** Scene 100 with molecules 7 and 9, over a MolAnlManager whose contact searches all return `json`. */
function setup(json = '[[1,2]]', { existingRend = false } = {}) {
    const appendById = vi.fn()
    const mol1 = fakeObject({
        uid: 7,
        renderers: existingRend ? [fakeRenderer({ type: 'atomintr', name: 'measure', extra: { appendById } })] : [],
        rendererDefaults: { extra: { appendById } },
    })
    const mol2 = fakeObject({ uid: 9 })
    const scene = fakeScene({ uid: 100, objects: [mol1, mol2] })
    const mgr = {
        calcAtomContactJSON: vi.fn(() => json),
        calcAtomContact2JSON: vi.fn(() => json),
        calcAtomContact3JSON: vi.fn(() => json),
    }
    const { ctx } = makeWorkerCtx({
        scenes: [scene],
        getService: (name) => (name === 'MolAnlManager' ? mgr : null),
    })
    return { ctx, scene, mgr, mol1, mol2, appendById }
}

const BASE = {
    sceneId: 100, objId: 7, selStr: 'sel1',
    useMol2: false, useSel2: false,
    minDist: 2.5, maxDist: 3.5, maxLabels: 30, hbondOnly: false,
    rendName: 'measure',
}

describe('analyzeInteractions', () => {
    beforeEach(() => vi.clearAllMocks())

    it('single molecule: uses calcAtomContactJSON and appends pairs on mol1 uid', () => {
        const { ctx, scene, mgr, mol1, appendById } = setup('[[10,20],[11,21]]')

        const res = okOf(analyzeInteractions(ctx, { ...BASE }))

        expect(res.ok).toBe(true)
        expect(res.count).toBe(2)
        expect(mgr.calcAtomContactJSON).toHaveBeenCalledWith(
            mol1, { __sel: 'sel1' }, 2.5, 3.5, false, 30,
        )
        expect(mgr.calcAtomContact2JSON).not.toHaveBeenCalled()
        expect(scene.undo.committed).toEqual(['Define Label(s)'])
        // new renderer created + styles applied
        expect(mol1.createRenderer).toHaveBeenCalledWith('atomintr')
        const rend = mol1.renderers[0]
        expect(rend.applyStyles).toHaveBeenCalledWith('DefaultLabel,DefaultAtomIntr')
        expect(rend.name).toBe('measure')
        // appendById(aid1, mol1.uid, aid2, false)
        expect(appendById).toHaveBeenNthCalledWith(1, 10, 7, 20, false)
        expect(appendById).toHaveBeenNthCalledWith(2, 11, 7, 21, false)
    })

    it('records analyze_interactions with the second object and selection only when they are used', () => {
        const { ctx } = setup()

        analyzeInteractions(ctx, { ...BASE, hbondOnly: true, rendName: '  ' })
        analyzeInteractions(ctx, { ...BASE, rendName: 'contacts', useMol2: true, objId2: 9, useSel2: true, selStr2: 'sel2' })

        const common = { objId: 7, selection: 'sel1', maxDist: 3.5, minDist: 2.5, maxLabels: 30 }
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            // hbondOnly is recorded inverted; a blank name as the default label set, 'measure'.
            [100, 'analyze_interactions',
                { ...common, includeCarbon: false, labelSet: 'measure', obj2Id: null, selection2: null }, ['objId', 'obj2Id']],
            [100, 'analyze_interactions',
                { ...common, includeCarbon: true, labelSet: 'contacts', obj2Id: 9, selection2: 'sel2' }, ['objId', 'obj2Id']],
        ])
    })

    it('second selection only: uses calcAtomContact2JSON', () => {
        const { ctx, mgr, mol1, appendById } = setup()

        const res = analyzeInteractions(ctx, {
            ...BASE, useSel2: true, selStr2: 'sel2',
        })

        expect(res.ok).toBe(true)
        expect(mgr.calcAtomContact2JSON).toHaveBeenCalledWith(
            mol1, { __sel: 'sel1' }, { __sel: 'sel2' }, 2.5, 3.5, false, 30,
        )
        expect(appendById).toHaveBeenCalledWith(1, 7, 2, false)
    })

    it('second molecule: uses calcAtomContact3JSON and appends on mol2 uid', () => {
        const { ctx, mgr, mol1, mol2, appendById } = setup()

        const res = analyzeInteractions(ctx, {
            ...BASE, useMol2: true, objId2: 9, useSel2: true, selStr2: 'sel2',
        })

        expect(res.ok).toBe(true)
        expect(mgr.calcAtomContact3JSON).toHaveBeenCalledWith(
            mol1, { __sel: 'sel1' }, mol2, { __sel: 'sel2' }, 2.5, 3.5, false, 30,
        )
        // labels reference mol2's uid
        expect(appendById).toHaveBeenCalledWith(1, 9, 2, false)
    })

    it('reuses an existing atomintr renderer without re-applying styles', () => {
        const { ctx, mol1, appendById } = setup('[[1,2]]', { existingRend: true })
        const lookup = vi.spyOn(mol1, 'getRendererByNameType')

        const res = analyzeInteractions(ctx, { ...BASE })

        expect(res.ok).toBe(true)
        expect(lookup).toHaveBeenCalledWith('measure', 'atomintr')
        expect(mol1.createRenderer).not.toHaveBeenCalled()
        expect(mol1.renderers[0].applyStyles).not.toHaveBeenCalled()
        expect(appendById).toHaveBeenCalledWith(1, 7, 2, false)
    })

    it('reports a zero-result analysis without opening a txn', () => {
        const { ctx, scene } = setup('[]')

        const res = analyzeInteractions(ctx, { ...BASE })

        expect(res.ok).toBe(false)
        expect(errorOf(res)).toMatch(/No interaction/)
        expect(scene.startUndoTxn).not.toHaveBeenCalled()
    })

    it('rejects min >= max distance', () => {
        const { ctx, mgr } = setup()
        const res = analyzeInteractions(ctx, { ...BASE, minDist: 4, maxDist: 3 })
        expect(res.ok).toBe(false)
        expect(errorOf(res)).toMatch(/smaller/)
        expect(mgr.calcAtomContactJSON).not.toHaveBeenCalled()
    })

    it('rejects maxLabels <= 0', () => {
        const { ctx } = setup()
        const res = analyzeInteractions(ctx, { ...BASE, maxLabels: 0 })
        expect(res.ok).toBe(false)
        expect(errorOf(res)).toMatch(/max labels/)
    })

    it('ignores a second molecule identical to molecule 1 (falls back to single)', () => {
        const { ctx, mgr, appendById } = setup()

        const res = analyzeInteractions(ctx, {
            ...BASE, useMol2: true, objId2: 7, // same as objId
        })

        expect(res.ok).toBe(true)
        // mol2 collapses to null -> single-molecule path
        expect(mgr.calcAtomContactJSON).toHaveBeenCalled()
        expect(mgr.calcAtomContact3JSON).not.toHaveBeenCalled()
        expect(appendById).toHaveBeenCalledWith(1, 7, 2, false)
    })
})
