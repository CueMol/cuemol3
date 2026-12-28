import { describe, it, expect, vi, afterEach } from 'vitest'
import type { AsyncCueMol } from '@renderer/worker/client/AsyncCueMol'
import { fireService } from '@renderer/utils/fireService'

/**
 * Degrade-detection test for fireService -- the fire-and-forget worker-service
 * helper adopted by the mutation panes. Pins the observable policy:
 *   - it forwards (name, args) to cm.invokeService verbatim,
 *   - a rejection is reported via console.warn and never throws.
 *
 * The args/name typing is exercised by the call sites; here we use a loose
 * cast on the mock so the test does not depend on any specific ServiceMap row.
 */

type CmStub = Pick<AsyncCueMol, 'invokeService'>

function makeCm(impl: () => Promise<unknown>): CmStub {
    return { invokeService: vi.fn(impl) } as unknown as CmStub
}

afterEach(() => {
    vi.restoreAllMocks()
})

describe('fireService', () => {
    it('logs a warning on rejection and does not throw', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const reason = new Error('boom')
        const cm = makeCm(() => Promise.reject(reason))
        const args = { sceneId: 1, rendId: 2 }
        expect(() =>
            fireService(cm as unknown as AsyncCueMol, 'showSymmRenderer' as never, args as never),
        ).not.toThrow()
        expect(cm.invokeService).toHaveBeenCalledWith('showSymmRenderer', args)
        // Let the rejected promise settle so the .catch tail runs.
        await Promise.resolve()
        await Promise.resolve()
        expect(warn).toHaveBeenCalledTimes(1)
        expect(warn.mock.calls[0][0]).toBe('showSymmRenderer failed:')
        expect(warn.mock.calls[0][1]).toBe(reason)
    })
})
