import { describe, it, expect, vi, beforeEach } from 'vitest'

// Replaced whole: the real module imports the op catalogue, which imports
// these services back, so a partial mock would hand them the original.
vi.mock('@renderer/worker/server/actions/serviceOps', () => ({ recordOp: vi.fn() }))

import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { services } from '@renderer/worker/server/services/coloring/coloring.service'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

interface FixtureOpts {
    /** Coloring class name returned by rend.coloring.getClassName(). */
    coloringClass?: string
    /** When true, mol.sel.isEmpty() returns true. */
    selIsEmpty?: boolean
}

function makeFixture(opts: FixtureOpts = {}) {
    const {
        coloringClass = 'PaintColoring',
        selIsEmpty = false,
    } = opts

    const insertBefore = vi.fn()
    const coloring = {
        getClassName: () => coloringClass,
        insertBefore,
    }

    const isEmpty = vi.fn(() => selIsEmpty)
    const sel = { isEmpty, toString: () => 'chain A' }
    const mol = { sel }

    const rend = {
        coloring,
        getClientObj: vi.fn(() => mol),
    }

    const startUndoTxn = vi.fn()
    const commitUndoTxn = vi.fn()
    const rollbackUndoTxn = vi.fn()

    const scene = {
        uid: 7,
        getRenderer: vi.fn(() => rend),
        startUndoTxn,
        commitUndoTxn,
        rollbackUndoTxn,
    }

    const compileColor = vi.fn((str: string, _uid: number) => ({ __color: str }))

    const ctx = {
        sceMgr: { getScene: vi.fn(() => scene) },
        styleMgr: { compileColor },
    } as unknown as WorkerContext

    return {
        ctx, rend, coloring, sel, mol, scene, insertBefore, compileColor,
        startUndoTxn, commitUndoTxn, rollbackUndoTxn, isEmpty,
    }
}

describe('paintRendererSelection', () => {
    beforeEach(() => vi.clearAllMocks())

    it('inserts the molecule\'s selection at the top in an "Insert paint entry" txn, recorded as add_paint', () => {
        const { ctx, insertBefore, sel, compileColor, startUndoTxn } = makeFixture()
        const res = services.paintRendererSelection(ctx, {
            sceneId: 1,
            rendId: 100,
            colorValue: 'hsb(0, 1.0, 1.0)',
        })
        expect(res).toEqual({ ok: true })
        expect(compileColor).toHaveBeenCalledWith('hsb(0, 1.0, 1.0)', 7)
        expect(insertBefore).toHaveBeenCalledWith(0, sel, { __color: 'hsb(0, 1.0, 1.0)' })
        expect(startUndoTxn).toHaveBeenCalledWith('Insert paint entry')
        // The action log replays the op by name, so this is a wire format:
        // the selection goes in as its expression, not as "the current one".
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(2))).toEqual([
            ['add_paint', { nodeId: 100, nodeType: 'renderer', selection: 'chain A', color: 'hsb(0, 1.0, 1.0)' }, ['nodeId']],
        ])
    })

    it.each([
        { name: 'the coloring is not PaintColoring', opts: { coloringClass: 'CPKColoring' } },
        { name: 'the selection is empty', opts: { selIsEmpty: true } },
    ])('refuses, with no txn, when $name', ({ opts }) => {
        const { ctx, insertBefore, startUndoTxn } = makeFixture(opts)
        const res = services.paintRendererSelection(ctx, {
            sceneId: 1, rendId: 100, colorValue: '#FFF',
        })
        expect(res).toMatchObject({ ok: false })
        expect(insertBefore).not.toHaveBeenCalled()
        expect(startUndoTxn).not.toHaveBeenCalled()
    })
})

describe('getRendererPaintInfo', () => {
    it('canPaint only for a PaintColoring renderer whose molecule has a selection', () => {
        const info = (opts: FixtureOpts) =>
            services.getRendererPaintInfo(makeFixture(opts).ctx, { sceneId: 1, rendId: 100 })
        expect(info({ coloringClass: 'PaintColoring', selIsEmpty: false })).toEqual({ canPaint: true })
        expect(info({ coloringClass: 'CPKColoring' })).toEqual({ canPaint: false })
        expect(info({ selIsEmpty: true })).toEqual({ canPaint: false })
    })
})

// --- paintObjectSelection / getObjectPaintInfo ---
//
// Mirrors `paintRendererSelection` but operates on a MolCoord directly
// rather than walking from renderer -> parent mol. UXP `ws.onPaintMol`
// object branch.

interface ObjFixtureOpts {
    coloringClass?: string
    selIsEmpty?: boolean
}

function makeObjFixture(opts: ObjFixtureOpts = {}) {
    const {
        coloringClass = 'PaintColoring',
        selIsEmpty = false,
    } = opts

    const insertBefore = vi.fn()
    const coloring = { getClassName: () => coloringClass, insertBefore }
    const isEmpty = vi.fn(() => selIsEmpty)
    const sel = { isEmpty, toString: () => 'chain A' }
    const mol = { sel, coloring }

    const startUndoTxn = vi.fn()
    const commitUndoTxn = vi.fn()
    const rollbackUndoTxn = vi.fn()

    const scene = {
        uid: 7,
        getObject: vi.fn(() => mol),
        startUndoTxn, commitUndoTxn, rollbackUndoTxn,
    }

    const compileColor = vi.fn((str: string, _uid: number) => ({ __color: str }))
    const ctx = {
        sceMgr: { getScene: vi.fn(() => scene) },
        styleMgr: { compileColor },
    } as unknown as WorkerContext

    return { ctx, mol, sel, coloring, insertBefore, compileColor, startUndoTxn, commitUndoTxn }
}

describe('paintObjectSelection', () => {
    beforeEach(() => vi.clearAllMocks())

    it('paints the object\'s own coloring the same way, recorded against the object, and refuses a non-paint coloring', () => {
        const { ctx, insertBefore, sel, compileColor, startUndoTxn } = makeObjFixture()
        const res = services.paintObjectSelection(ctx, {
            sceneId: 1, objId: 10, colorValue: 'hsb(120, 1.0, 1.0)',
        })
        expect(res).toEqual({ ok: true })
        expect(compileColor).toHaveBeenCalledWith('hsb(120, 1.0, 1.0)', 7)
        expect(insertBefore).toHaveBeenCalledWith(0, sel, { __color: 'hsb(120, 1.0, 1.0)' })
        expect(startUndoTxn).toHaveBeenCalledWith('Insert paint entry')
        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(2))).toEqual([
            ['add_paint', { nodeId: 10, nodeType: 'object', selection: 'chain A', color: 'hsb(120, 1.0, 1.0)' }, ['nodeId']],
        ])

        const cpk = makeObjFixture({ coloringClass: 'CPKColoring' })
        expect(services.paintObjectSelection(cpk.ctx, {
            sceneId: 1, objId: 10, colorValue: '#FFF',
        })).toMatchObject({ ok: false })
        expect(cpk.insertBefore).not.toHaveBeenCalled()
    })
})

describe('getObjectPaintInfo', () => {
    beforeEach(() => vi.clearAllMocks())

    it('canPaint follows the selection alone, whatever the coloring class', () => {
        // UXP shows wspcPnlObjPaintMenu unconditionally; selection emptiness
        // is the only menu-level gate. Default coloring is SolidColoring
        // which won't accept insertBefore -- the worker rejects safely.
        const { ctx } = makeObjFixture()
        expect(services.getObjectPaintInfo(ctx, { sceneId: 1, objId: 10 }))
            .toEqual({ canPaint: true })

        const solid = makeObjFixture({ coloringClass: 'SolidColoring' })
        expect(services.getObjectPaintInfo(solid.ctx, { sceneId: 1, objId: 10 }))
            .toEqual({ canPaint: true })

        const cpk = makeObjFixture({ coloringClass: 'CPKColoring' })
        expect(services.getObjectPaintInfo(cpk.ctx, { sceneId: 1, objId: 10 }))
            .toEqual({ canPaint: true })

        const empty = makeObjFixture({ selIsEmpty: true })
        expect(services.getObjectPaintInfo(empty.ctx, { sceneId: 1, objId: 10 }))
            .toEqual({ canPaint: false })
    })
})
