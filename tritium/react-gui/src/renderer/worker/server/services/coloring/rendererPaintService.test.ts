import { describe, it, expect, vi, beforeEach } from 'vitest'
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
    const sel = { isEmpty }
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

    it('inserts a paint entry under "Insert paint entry" undo txn', () => {
        const { ctx, insertBefore, sel, compileColor, startUndoTxn, commitUndoTxn } =
            makeFixture()
        const res = services.paintRendererSelection(ctx, {
            sceneId: 1,
            rendId: 100,
            colorValue: 'hsb(0, 1.0, 1.0)',
        })
        expect(res).toEqual({ ok: true })
        expect(compileColor).toHaveBeenCalledWith('hsb(0, 1.0, 1.0)', 7)
        expect(insertBefore).toHaveBeenCalledWith(0, sel, { __color: 'hsb(0, 1.0, 1.0)' })
        expect(startUndoTxn).toHaveBeenCalledWith('Insert paint entry')
        expect(commitUndoTxn).toHaveBeenCalledTimes(1)
    })

    it('returns ok:false when coloring is not PaintColoring', () => {
        const { ctx, insertBefore, startUndoTxn } = makeFixture({
            coloringClass: 'CPKColoring',
        })
        const res = services.paintRendererSelection(ctx, {
            sceneId: 1, rendId: 100, colorValue: '#FFF',
        })
        expect(res).toMatchObject({ ok: false })
        expect(insertBefore).not.toHaveBeenCalled()
        expect(startUndoTxn).not.toHaveBeenCalled()
    })

    it('returns ok:false when sel is empty', () => {
        const { ctx, insertBefore } = makeFixture({ selIsEmpty: true })
        const res = services.paintRendererSelection(ctx, {
            sceneId: 1, rendId: 100, colorValue: '#FFF',
        })
        expect(res).toMatchObject({ ok: false })
        expect(insertBefore).not.toHaveBeenCalled()
    })
})

describe('getRendererPaintInfo', () => {
    beforeEach(() => vi.clearAllMocks())

    it('returns canPaint:true when coloring is PaintColoring and sel is non-empty', () => {
        const { ctx } = makeFixture({ coloringClass: 'PaintColoring', selIsEmpty: false })
        expect(services.getRendererPaintInfo(ctx, { sceneId: 1, rendId: 100 }))
            .toEqual({ canPaint: true })
    })

    it('returns canPaint:false when coloring is not PaintColoring', () => {
        const { ctx } = makeFixture({ coloringClass: 'CPKColoring' })
        expect(services.getRendererPaintInfo(ctx, { sceneId: 1, rendId: 100 }))
            .toEqual({ canPaint: false })
    })

    it('returns canPaint:false when sel is empty', () => {
        const { ctx } = makeFixture({ selIsEmpty: true })
        expect(services.getRendererPaintInfo(ctx, { sceneId: 1, rendId: 100 }))
            .toEqual({ canPaint: false })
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
    const sel = { isEmpty }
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

    it('inserts a paint entry under "Insert paint entry" undo txn', () => {
        const { ctx, insertBefore, sel, compileColor, startUndoTxn, commitUndoTxn } =
            makeObjFixture()
        const res = services.paintObjectSelection(ctx, {
            sceneId: 1, objId: 10, colorValue: 'hsb(120, 1.0, 1.0)',
        })
        expect(res).toEqual({ ok: true })
        expect(compileColor).toHaveBeenCalledWith('hsb(120, 1.0, 1.0)', 7)
        expect(insertBefore).toHaveBeenCalledWith(0, sel, { __color: 'hsb(120, 1.0, 1.0)' })
        expect(startUndoTxn).toHaveBeenCalledWith('Insert paint entry')
        expect(commitUndoTxn).toHaveBeenCalledTimes(1)
    })

    it('returns ok:false when object coloring is not PaintColoring', () => {
        const { ctx, insertBefore } = makeObjFixture({ coloringClass: 'CPKColoring' })
        const res = services.paintObjectSelection(ctx, {
            sceneId: 1, objId: 10, colorValue: '#FFF',
        })
        expect(res).toMatchObject({ ok: false })
        expect(insertBefore).not.toHaveBeenCalled()
    })
})

describe('getObjectPaintInfo', () => {
    beforeEach(() => vi.clearAllMocks())

    it('canPaint:true when sel is non-empty (regardless of coloring class)', () => {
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
    })

    it('canPaint:false when sel is empty', () => {
        const { ctx } = makeObjFixture({ selIsEmpty: true })
        expect(services.getObjectPaintInfo(ctx, { sceneId: 1, objId: 10 }))
            .toEqual({ canPaint: false })
    })
})
