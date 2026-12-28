/**
 * Degrade-detection tests for `rectSelect` (worker service).
 *
 * Pins the UXP `rectSel()` parity contract:
 *   - `view.hitTestRect(left, top, width, height, false)` drives the hit test
 *     (bNearest=false -> all hits inside the rectangle)
 *   - hits are grouped by `obj_id` and their `sel` strings joined with `|`
 *     before being assigned to each molecule's `sel`
 *   - the `*selection` renderer is auto-created when missing
 *   - empty / unparsable hit results leave selections untouched
 *
 * The tail after the hit test (`applySelectionHits`) is shared with
 * `lassoSelect`; its rules are pinned here once, and
 * lassoSelectService.test.ts keeps only what the lasso adds.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

vi.mock('@renderer/worker/server/services/helpers/makeSel', () => ({
    makeSel: vi.fn((_ctx: unknown, selStr: string) => ({ __sel: selStr })),
}))
vi.mock('@renderer/worker/server/services/withUndoTxn', () => ({
    undoTxnResult: vi.fn((_scene: unknown, _label: string, fn: () => unknown) => fn()),
}))
vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    recordOp: vi.fn(),
}))

import { services } from '@renderer/worker/server/services/select/select.service'
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel'
import { undoTxnResult } from '@renderer/worker/server/services/withUndoTxn'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'

const { rectSelect } = services

interface MolFixture {
    mol: Record<string, unknown>
    setSel: ReturnType<typeof vi.fn>
    createRenderer: ReturnType<typeof vi.fn>
}

function makeMol(opts: { hasSelRend?: boolean; currentSel?: string } = {}): MolFixture {
    const setSel = vi.fn()
    const createRenderer = vi.fn()
    const cur = opts.currentSel ?? ''
    const mol: Record<string, unknown> = {
        getRendererByType: vi.fn((_t: string) => (opts.hasSelRend ? {} : null)),
        createRenderer,
        get sel() {
            return { toString: () => cur }
        },
        set sel(v: unknown) {
            setSel(v)
        },
    }
    return { mol, setSel, createRenderer }
}

function makeCtx(hitJson: string, mols: Record<number, Record<string, unknown>>) {
    const scene = {
        uid: 99,
        getObject: vi.fn((id: number) => mols[id] ?? null),
    }
    const view = {
        hitTestRect: vi.fn(() => hitJson),
        getScene: () => scene,
    }
    const ctx = {
        sceMgr: { getView: vi.fn(() => view) },
    } as unknown as WorkerContext
    return { ctx, view, scene }
}

const ARGS = { viewId: 1, left: 10, top: 20, width: 100, height: 80 }

describe('rectSelect — UXP rectSel parity', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('hit-tests the rectangle with bNearest=false, groups hits by obj_id, joins sel with "|", and assigns each mol.sel in one txn', () => {
        const m1 = makeMol({ hasSelRend: true })
        const m2 = makeMol({ hasSelRend: true })
        const hits = JSON.stringify([
            { obj_id: 1, sel: 'A' },
            { obj_id: 1, sel: 'B' },
            { obj_id: 2, sel: 'C' },
        ])
        const { ctx, view, scene } = makeCtx(hits, { 1: m1.mol, 2: m2.mol })

        const result = rectSelect(ctx, ARGS)

        expect(view.hitTestRect).toHaveBeenCalledWith(10, 20, 100, 80, false)
        expect(makeSel).toHaveBeenCalledWith(ctx, 'A|B', 99)
        expect(makeSel).toHaveBeenCalledWith(ctx, 'C', 99)
        expect(m1.setSel).toHaveBeenCalledWith({ __sel: 'A|B' })
        expect(m2.setSel).toHaveBeenCalledWith({ __sel: 'C' })
        expect(result).toEqual({ ok: true, selectedObjIds: [1, 2], selStrs: ['A|B', 'C'] })
        // Both molecules change in ONE undo step, recorded as one op each.
        expect(vi.mocked(undoTxnResult).mock.calls.map((c) => [c[0], c[1]])).toEqual([[scene, 'Select atom(s)']])
        expect(vi.mocked(recordOp).mock.calls.map((c) => [c[1], c[2], c[3], c[4]])).toEqual([
            [99, 'set_mol_selection', { objId: 1, selection: 'A|B' }, ['objId']],
            [99, 'set_mol_selection', { objId: 2, selection: 'C' }, ['objId']],
        ])
    })

    it('auto-creates the *selection renderer only when missing', () => {
        const withRend = makeMol({ hasSelRend: true })
        const without = makeMol({ hasSelRend: false })
        const hits = JSON.stringify([
            { obj_id: 1, sel: 'A' },
            { obj_id: 2, sel: 'B' },
        ])
        const { ctx } = makeCtx(hits, { 1: withRend.mol, 2: without.mol })

        rectSelect(ctx, ARGS)

        expect(withRend.createRenderer).not.toHaveBeenCalled()
        expect(without.createRenderer).toHaveBeenCalledWith('*selection')
    })

    it.each(['[]', 'not-json'])('returns ok=false and touches no selection when the hit JSON is %s', (hitJson) => {
        const m1 = makeMol({ hasSelRend: true })
        const { ctx } = makeCtx(hitJson, { 1: m1.mol })
        const result = rectSelect(ctx, ARGS)
        expect(m1.setSel).not.toHaveBeenCalled()
        expect(undoTxnResult).not.toHaveBeenCalled()
        expect(result).toMatchObject({ ok: false })
    })

    it('mode=add ORs the hits with an existing selection under its own label; the default mode replaces', () => {
        const selFor = (currentSel: string, mode?: 'add') => {
            vi.mocked(makeSel).mockClear()
            const m1 = makeMol({ hasSelRend: true, currentSel })
            const hits = JSON.stringify([{ obj_id: 1, sel: 'aid 5-7' }])
            const { ctx } = makeCtx(hits, { 1: m1.mol })
            rectSelect(ctx, { ...ARGS, mode })
            return vi.mocked(makeSel).mock.calls.at(-1)?.[1]
        }
        expect(selFor('chain A', 'add')).toBe('(chain A) or (aid 5-7)')
        expect(vi.mocked(undoTxnResult).mock.calls.at(-1)?.[1]).toBe('Add select atom(s)')
        // Nothing selected yet: the new selection alone, not "() or (...)".
        expect(selFor('', 'add')).toBe('aid 5-7')
        // Default mode does not read the existing selection.
        expect(selFor('chain A')).toBe('aid 5-7')
    })
})
