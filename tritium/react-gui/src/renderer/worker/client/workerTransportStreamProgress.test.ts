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

let capturedWorker: MockWorker | null = null

class MockWorker {
    onmessage: ((ev: MessageEvent) => any) | null = null
    postMessage = vi.fn()
    terminate = vi.fn()
    constructor(_url: any) { capturedWorker = this }
}

import { AsyncCueMol } from '@renderer/worker/client/AsyncCueMol'

describe('WorkerTransport — stream-progress push', () => {
    let cm: AsyncCueMol
    beforeEach(() => {
        capturedWorker = null
        vi.stubGlobal('Worker', MockWorker)
        cm = new AsyncCueMol()
    })
    afterEach(() => { vi.unstubAllGlobals() })

    it('forwards (reqId, bytes) to every subscribed listener, until it unsubscribes', () => {
        const cb1 = vi.fn()
        const cb2 = vi.fn()
        const u1 = cm.subscribeStreamProgress(cb1)
        const u2 = cm.subscribeStreamProgress(cb2)

        capturedWorker!.onmessage?.({
            data: ['stream-progress', 'req-C', 512],
        } as MessageEvent)

        expect(cb1).toHaveBeenCalledWith('req-C', 512)
        expect(cb2).toHaveBeenCalledWith('req-C', 512)

        u1()
        capturedWorker!.onmessage?.({
            data: ['stream-progress', 'req-D', 2048],
        } as MessageEvent)
        expect(cb1).toHaveBeenCalledTimes(1)
        expect(cb2).toHaveBeenLastCalledWith('req-D', 2048)
        u2()
    })
})
