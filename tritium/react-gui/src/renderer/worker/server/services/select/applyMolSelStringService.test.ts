/**
 * Pin the contracts of `applyMolSelString.service`:
 *
 *   - applyMolSelString -> assigns mol.sel under "Change mol selection"
 *     undo txn, auto-creates the *selection renderer.
 *   - selectAndFocusMol -> applies sel, then frames the view on it, in
 *     one txn recorded as set_mol_selection then focus_selection.
 *   - focusMolSelection with no selection given uses the object's current
 *     one and never writes mol.sel; an empty one is refused, not taken as
 *     every atom.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@renderer/worker/server/services/helpers/makeSel', () => ({
    makeSel: vi.fn(() => ({ __sel: true })),
}))
vi.mock('@renderer/worker/server/actions/serviceOps', () => ({ recordOp: vi.fn() }))

import { services } from '@renderer/worker/server/services/select/select.service'
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { fakeObject, fakeRenderer, fakeScene, fakeView, makeWorkerCtx } from '@renderer/worker/testing'

const { applyMolSelString, selectAndFocusMol, focusMolSelection } = services

/** Molecule 11, selecting `current`, in view 7 of scene 100. */
function makeFixture({ current = '', hasSelRend = true }: { current?: string; hasSelRend?: boolean } = {}) {
    const fitView2 = vi.fn()
    const mol = fakeObject({
        uid: 11,
        renderers: hasSelRend ? [fakeRenderer({ type: '*selection' })] : [],
        extra: { getAtomSelSize: () => 5, fitView2 },
    })
    mol.sel = { toString: () => current }
    mol.sets.sel.mockClear()
    const view = fakeView({ uid: 7 })
    const scene = fakeScene({ uid: 100, objects: [mol], views: [view] })
    const { ctx } = makeWorkerCtx({ scenes: [scene] })
    return { ctx, mol, setSel: mol.sets.sel, fitView2, view, scene }
}

describe('applyMolSelString', () => {
    beforeEach(() => vi.clearAllMocks())

    it('assigns mol.sel inside an undo txn labelled "Change mol selection"', () => {
        const { ctx, scene, setSel } = makeFixture()
        const result = applyMolSelString(ctx, { sceneId: 100, molId: 11, selStr: 'protein' })
        expect(result).toEqual({ ok: true })
        expect(makeSel).toHaveBeenCalledWith(ctx, 'protein', 100)
        expect(setSel).toHaveBeenCalledWith({ __sel: true })
        expect(scene.undo.committed).toEqual(['Change mol selection'])
    })

    it('auto-creates the *selection renderer when missing', () => {
        const { ctx, mol } = makeFixture({ hasSelRend: false })
        applyMolSelString(ctx, { sceneId: 100, molId: 11, selStr: 'protein' })
        expect(mol.createRenderer).toHaveBeenCalledWith('*selection')
    })

    it('returns ok:false when makeSel fails to compile', () => {
        ;(makeSel as ReturnType<typeof vi.fn>).mockReturnValueOnce(null)
        const { ctx, setSel } = makeFixture()
        expect(
            applyMolSelString(ctx, { sceneId: 100, molId: 11, selStr: 'bad(syntax' }),
        ).toMatchObject({ ok: false })
        expect(setSel).not.toHaveBeenCalled()
    })
})

describe('selectAndFocusMol', () => {
    beforeEach(() => vi.clearAllMocks())

    it('sets the selection, fits the view to it, and records both ops on one step', () => {
        const { ctx, setSel, fitView2, view, scene } = makeFixture()
        const res = selectAndFocusMol(ctx, { sceneId: 100, viewId: 7, molId: 11, selStr: 'resid 1:5', zoom: true })
        expect(res).toEqual({ ok: true })
        expect(setSel).toHaveBeenCalledWith({ __sel: true })
        // Framed on the selection just set, not compiled again.
        expect(fitView2).toHaveBeenCalledWith(view, { __sel: true })
        expect(scene.startUndoTxn).toHaveBeenCalledTimes(1)
        expect(vi.mocked(recordOp).mock.calls.map((c) => [c[2], c[3]])).toEqual([
            ['set_mol_selection', { objId: 11, selection: 'resid 1:5' }],
            ['focus_selection', { objId: 11, selection: null, zoom: true }],
        ])
    })
})

describe('focusMolSelection', () => {
    beforeEach(() => vi.clearAllMocks())

    it('frames the current selection without writing it, and refuses an empty one', () => {
        const { ctx, mol, setSel, fitView2, view } = makeFixture({ current: 'resid 1:5' })
        const current = mol.sel
        expect(focusMolSelection(ctx, { sceneId: 100, viewId: 7, molId: 11, selStr: null, zoom: true }).ok).toBe(true)
        expect(fitView2).toHaveBeenCalledWith(view, current)
        expect(setSel).not.toHaveBeenCalled()

        // C++ iterates an empty selection as every atom: that must not
        // become a fit to the whole molecule.
        const empty = makeFixture()
        const res = focusMolSelection(empty.ctx, { sceneId: 100, viewId: 7, molId: 11, selStr: null, zoom: true })
        expect(res.ok).toBe(false)
        expect(empty.fitView2).not.toHaveBeenCalled()
    })
})
