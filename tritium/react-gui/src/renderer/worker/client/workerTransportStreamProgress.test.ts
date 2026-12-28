/**
 * Pin: WorkerTransport routes 'stream-progress' worker->renderer push events
 * to subscribed listeners with the (reqId, bytes) payload, and that
 * unsubscribing stops further calls.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({
    BaseWrapper: class { constructor() { } },
}))

import { AsyncCueMol } from '@renderer/worker/client/AsyncCueMol'
import { stubWorker, type StubbedWorker } from '@renderer/worker/testing'

describe('WorkerTransport — stream-progress push', () => {
    let cm: AsyncCueMol
    let worker: StubbedWorker
    beforeEach(() => {
        worker = stubWorker()
        cm = new AsyncCueMol()
    })
    afterEach(() => { vi.unstubAllGlobals() })

    it('forwards (reqId, bytes) to every subscribed listener, until it unsubscribes', () => {
        const cb1 = vi.fn()
        const cb2 = vi.fn()
        const u1 = cm.subscribeStreamProgress(cb1)
        const u2 = cm.subscribeStreamProgress(cb2)

        worker.receive(['stream-progress', 'req-C', 512])

        expect(cb1).toHaveBeenCalledWith('req-C', 512)
        expect(cb2).toHaveBeenCalledWith('req-C', 512)

        u1()
        worker.receive(['stream-progress', 'req-D', 2048])
        expect(cb1).toHaveBeenCalledTimes(1)
        expect(cb2).toHaveBeenLastCalledWith('req-D', 2048)
        u2()
    })
})
