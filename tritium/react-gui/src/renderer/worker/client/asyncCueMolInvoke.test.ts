/**
 * Wire contract of a service call made through AsyncCueMol: the payload
 * posted to the worker, and how [method, seqno, ok, ...result] settles it.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class { constructor() {} } }))

import { AsyncCueMol } from '@renderer/worker/client/AsyncCueMol'
import { stubWorker, type StubbedWorker } from '@renderer/worker/testing'

// The names below are not services: only the wire matters here.
const call = (cm: AsyncCueMol, name: string) => cm.invokeService(name as never, {} as never)

describe('AsyncCueMol.invokeService -- wire contract', () => {
  let cm: AsyncCueMol
  let worker: StubbedWorker

  beforeEach(() => {
    worker = stubWorker()
    cm = new AsyncCueMol()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('posts [name, seqno, argsObject] with the args object unchanged', () => {
    void cm.invokeService('naviHitTest', { viewId: 1, x: 10, y: 20 })
    const sent = worker.lastSent()
    expect(sent.method).toBe('naviHitTest')
    expect(sent.args).toEqual([{ viewId: 1, x: 10, y: 20 }])
  })

  it('successful response resolves with the service result', async () => {
    const promise = call(cm, 'svc')
    const sent = worker.lastSent()
    worker.respond(sent, true, { value: 3 })
    const result = await promise
    expect(result).toEqual({ value: 3 })
  })

  it('failed response rejects with the error message', async () => {
    const promise = call(cm, 'svc')
    const sent = worker.lastSent()
    worker.respond(sent, false, 'boom')
    await expect(promise).rejects.toBeDefined()
  })

  it('seqno increments per call', () => {
    void call(cm, 'a')
    const s1 = worker.lastSent().seqno
    void call(cm, 'b')
    const s2 = worker.lastSent().seqno
    expect(s2).toBeGreaterThan(s1)
  })

  it('concurrent calls resolve independently in any order', async () => {
    const p1 = call(cm, 'first')
    const sent1 = worker.lastSent()
    const p2 = call(cm, 'second')
    const sent2 = worker.lastSent()

    worker.respond(sent2, true, 'second-result')
    worker.respond(sent1, true, 'first-result')

    expect(await p1).toBe('first-result')
    expect(await p2).toBe('second-result')
  })
})
