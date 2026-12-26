import { describe, it, expect, vi } from 'vitest'
import { services as changeServices } from '@renderer/worker/server/services/rend/rend.service'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

interface ChangeFixtureOpts {
    oldType?: string
    newType?: string
    /** Mock the XML round-trip -- set to null to simulate toXML2 failure. */
    fromXMLReturns?: unknown
    toXML2Returns?: unknown
}

function makeChangeFixture(opts: ChangeFixtureOpts = {}) {
    const {
        oldType = 'simple',
        newType = 'cartoon',
        fromXMLReturns,
        toXML2Returns,
    } = opts

    const oldRend = {
        uid: 100,
        name: 'rend1',
        type_name: oldType,
        ui_order: 42,
        getClientObj: vi.fn(() => obj),
    }

    const applyStyles = vi.fn()
    const setUiOrder = vi.fn()
    const newRend = {
        uid: 200,
        name: 'rend1',
        type_name: newType,
        applyStyles,
        get ui_order() { return 200 },
        set ui_order(v: number) { setUiOrder(v) },
    }
    const restored = fromXMLReturns === undefined ? newRend : fromXMLReturns

    const destroyRenderer = vi.fn()
    const attachRenderer = vi.fn()
    const obj = { destroyRenderer, attachRenderer }

    const startUndoTxn = vi.fn()
    const commitUndoTxn = vi.fn()
    const rollbackUndoTxn = vi.fn()

    const scene = {
        getRenderer: vi.fn(() => oldRend),
        startUndoTxn, commitUndoTxn, rollbackUndoTxn,
    }

    const toXML2 = vi.fn(() =>
        toXML2Returns === undefined ? { __xml: true } : toXML2Returns,
    )
    const fromXML = vi.fn(() => restored)

    const ctx = {
        sceMgr: { getScene: vi.fn(() => scene) },
        strMgr: { toXML2, fromXML },
    } as unknown as WorkerContext

    return {
        ctx, scene, oldRend, newRend,
        obj, destroyRenderer, attachRenderer, applyStyles, setUiOrder,
        toXML2, fromXML,
        startUndoTxn, commitUndoTxn, rollbackUndoTxn,
    }
}

describe('changeRendererType.service', () => {
    it('happy path: toXML2 → fromXML → applyStyles → destroy + attach under undo txn', () => {
        const f = makeChangeFixture({ oldType: 'simple', newType: 'cartoon' })
        const res = changeServices.changeRendererType(f.ctx, {
            sceneId: 1, rendId: 100, newType: 'cartoon',
        })
        expect(res).toEqual({ ok: true, newRendId: 200, newName: 'rend1' })
        expect(f.toXML2).toHaveBeenCalledWith(f.oldRend, 'cartoon')
        expect(f.fromXML).toHaveBeenCalledWith({ __xml: true }, 1)
        expect(f.applyStyles).toHaveBeenCalledWith('DefaultCartoon,DefaultHSCPaint')
        expect(f.startUndoTxn).toHaveBeenCalledWith('Change rend type')
        expect(f.destroyRenderer).toHaveBeenCalledWith(100)
        expect(f.attachRenderer).toHaveBeenCalledWith(f.newRend)
        expect(f.commitUndoTxn).toHaveBeenCalledTimes(1)
    })

    it('carries the old renderer ui_order over to the new renderer', () => {
        // ui_order is (nopersist) so the XML round-trip drops it; without
        // an explicit copy the new renderer sorts to the end of the list
        // and the type change visibly moves the row.
        const f = makeChangeFixture({ oldType: 'simple', newType: 'cartoon' })
        changeServices.changeRendererType(f.ctx, {
            sceneId: 1, rendId: 100, newType: 'cartoon',
        })
        expect(f.setUiOrder).toHaveBeenCalledWith(42)
    })

    it('rejects synthetic source renderer (*selection)', () => {
        const f = makeChangeFixture({ oldType: '*selection' })
        const res = changeServices.changeRendererType(f.ctx, {
            sceneId: 1, rendId: 100, newType: 'cartoon',
        })
        expect(res.ok).toBe(false)
        expect(f.toXML2).not.toHaveBeenCalled()
        expect(f.destroyRenderer).not.toHaveBeenCalled()
    })

    it('rejects when new type matches current type', () => {
        const f = makeChangeFixture({ oldType: 'cartoon' })
        const res = changeServices.changeRendererType(f.ctx, {
            sceneId: 1, rendId: 100, newType: 'cartoon',
        })
        expect(res.ok).toBe(false)
        expect(f.toXML2).not.toHaveBeenCalled()
    })

    it('rejects when new type is synthetic / atomintr / disorder', () => {
        const f = makeChangeFixture({ oldType: 'simple' })
        for (const bad of ['*group', 'atomintr', 'disorder', '']) {
            const res = changeServices.changeRendererType(f.ctx, {
                sceneId: 1, rendId: 100, newType: bad,
            })
            expect(res.ok).toBe(false)
        }
        expect(f.toXML2).not.toHaveBeenCalled()
    })

    it('rejects when fromXML returns null (deserialize fail)', () => {
        const f = makeChangeFixture({ fromXMLReturns: null })
        const res = changeServices.changeRendererType(f.ctx, {
            sceneId: 1, rendId: 100, newType: 'cartoon',
        })
        expect(res.ok).toBe(false)
        expect(f.destroyRenderer).not.toHaveBeenCalled()
    })
})
