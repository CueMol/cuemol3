import { describe, it, expect, vi } from 'vitest'
import { services as changeServices } from '@renderer/worker/server/services/rend/rend.service'
import { fakeObject, fakeRenderer, fakeScene, makeWorkerCtx } from '@renderer/worker/testing'

interface ChangeFixtureOpts {
    oldType?: string
    newType?: string
    /** What the XML round-trip restores; null simulates a failure. */
    fromXMLReturns?: unknown
}

function makeChangeFixture(opts: ChangeFixtureOpts = {}) {
    const oldRend = fakeRenderer({ uid: 100, name: 'rend1', type: opts.oldType ?? 'simple', ui_order: 42 })
    const newRend = fakeRenderer({ uid: 200, name: 'rend1', type: opts.newType ?? 'cartoon', ui_order: 200 })
    const obj = fakeObject({ renderers: [oldRend] })
    const scene = fakeScene({ uid: 1, objects: [obj] })
    const toXML2 = vi.fn(() => ({ __xml: true }))
    const fromXML = vi.fn(() => (opts.fromXMLReturns === undefined ? newRend : opts.fromXMLReturns))
    const { ctx } = makeWorkerCtx({ scenes: [scene], extra: { strMgr: { toXML2, fromXML } } })
    return { ctx, scene, oldRend, newRend, obj, toXML2, fromXML }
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
        expect(f.newRend.applyStyles).toHaveBeenCalledWith('DefaultCartoon,DefaultHSCPaint')
        expect(f.obj.destroyRenderer).toHaveBeenCalledWith(100)
        expect(f.obj.renderers).toEqual([f.newRend])
        expect(f.scene.undo.committed).toEqual(['Change rend type'])
    })

    it('carries the old renderer ui_order over to the new renderer', () => {
        // ui_order is (nopersist) so the XML round-trip drops it; without
        // an explicit copy the new renderer sorts to the end of the list
        // and the type change visibly moves the row.
        const f = makeChangeFixture({ oldType: 'simple', newType: 'cartoon' })
        changeServices.changeRendererType(f.ctx, {
            sceneId: 1, rendId: 100, newType: 'cartoon',
        })
        expect(f.newRend.sets.ui_order).toHaveBeenCalledWith(42)
    })

    it('rejects synthetic source renderer (*selection)', () => {
        const f = makeChangeFixture({ oldType: '*selection' })
        const res = changeServices.changeRendererType(f.ctx, {
            sceneId: 1, rendId: 100, newType: 'cartoon',
        })
        expect(res.ok).toBe(false)
        expect(f.toXML2).not.toHaveBeenCalled()
        expect(f.obj.destroyRenderer).not.toHaveBeenCalled()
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
        expect(f.obj.destroyRenderer).not.toHaveBeenCalled()
    })
})
