/**
 * @file worker/server/catalog/windowHost.test.ts
 * @description The worker's side of asking the window: the request goes out
 * on the push channel, and the reply that comes back through `windowReply`
 * resolves the request with the same id, and only that one.
 */

import { describe, expect, it, vi } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import { WINDOW_REQUEST_CHANNEL } from '@renderer/worker/shared/windowTypes'
import type { WindowRequest } from '@renderer/worker/shared/windowTypes'
import { deliverWindowReply, windowHost } from './windowHost'

describe('asking the window', () => {
  it('pushes the request and resolves it with the reply of the same id', async () => {
    const pushMessage = vi.fn()
    const ask = windowHost({ svc: { pushMessage } } as unknown as WorkerContext)

    const first = ask('switchScene', { sceneId: 3 })
    const second = ask('listScenes', {})
    const [channel, req1] = pushMessage.mock.calls[0] as [string, WindowRequest]
    const req2 = pushMessage.mock.calls[1][1] as WindowRequest
    expect(channel).toBe(WINDOW_REQUEST_CHANNEL)
    expect(req1).toMatchObject({ kind: 'switchScene', args: { sceneId: 3 } })

    deliverWindowReply({ reqId: req2.reqId, answer: { ok: true, data: { scenes: [] } } })
    deliverWindowReply({ reqId: req1.reqId, answer: { ok: false, error: 'No open scene has sceneId 3.' } })

    expect(await second).toEqual({ ok: true, data: { scenes: [] } })
    expect(await first).toEqual({ ok: false, error: 'No open scene has sceneId 3.' })
  })
})
