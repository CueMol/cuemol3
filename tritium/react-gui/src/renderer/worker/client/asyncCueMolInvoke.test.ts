/**
 * Degrade-detection test for AsyncCueMol invokeWorker contract.
 *
 * Refactor target: C (ServiceMap + MethodMap typing). After C, invokeWorker
 * becomes generic over a ServiceMap. The runtime wire format
 * (postMessage payload, response shape [method, seqno, ok, ...result]) must
 * stay identical so that the worker side is unaffected.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class { constructor() {} } }))

import { AsyncCueMol } from '@renderer/worker/client/AsyncCueMol'
import { stubWorker, type StubbedWorker } from '@renderer/worker/testing'

describe('AsyncCueMol.invokeWorker -- wire contract', () => {
  let cm: AsyncCueMol
  let worker: StubbedWorker

  beforeEach(() => {
    worker = stubWorker()
    cm = new AsyncCueMol()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('postMessage payload is [method, seqno, ...args]', () => {
    cm.invokeWorker('myService', { foo: 1 }, 42)
    const sent = worker.lastSent()
    expect(sent.method).toBe('myService')
    expect(typeof sent.seqno).toBe('number')
    expect(sent.args).toEqual([{ foo: 1 }, 42])
  })

  it('invokeService sends [name, seqno, argsObject] with the args object unchanged', () => {
    void cm.invokeService('naviHitTest', { viewId: 1, x: 10, y: 20 })
    const sent = worker.lastSent()
    expect(sent.method).toBe('naviHitTest')
    expect(sent.args).toEqual([{ viewId: 1, x: 10, y: 20 }])
  })

  it('successful response resolves with the full result tail array', async () => {
    const promise = cm.invokeWorker('svc')
    const sent = worker.lastSent()
    worker.respond(sent, true, 'a', 'b', 3)
    const result = await promise
    expect(result).toEqual(['a', 'b', 3])
  })

  it('failed response rejects with the error message', async () => {
    const promise = cm.invokeWorker('svc')
    const sent = worker.lastSent()
    worker.respond(sent, false, 'boom')
    await expect(promise).rejects.toBeDefined()
  })

  it('seqno increments per call', () => {
    cm.invokeWorker('a')
    const s1 = worker.lastSent().seqno
    cm.invokeWorker('b')
    const s2 = worker.lastSent().seqno
    expect(s2).toBeGreaterThan(s1)
  })

  it('concurrent calls resolve independently in any order', async () => {
    const p1 = cm.invokeWorker('first')
    const sent1 = worker.lastSent()
    const p2 = cm.invokeWorker('second')
    const sent2 = worker.lastSent()

    worker.respond(sent2, true, 'second-result')
    worker.respond(sent1, true, 'first-result')

    expect(await p1).toEqual(['first-result'])
    expect(await p2).toEqual(['second-result'])
  })

  it('invokeWorkerWithTransfer routes the same wire format with transfer list', () => {
    const buf = new ArrayBuffer(8)
    // Per WorkerTransport.postMessage, the `transfer` arg is a single
    // transferable that the implementation wraps as [transfer] for postMessage.
    cm.invokeWorkerWithTransfer('bind', buf, buf, 1)
    const sent = worker.lastSent()
    expect(sent.method).toBe('bind')
    expect(typeof sent.seqno).toBe('number')
    expect(sent.args).toEqual([buf, 1])
    // second arg to postMessage is the transfer list (always [xfer]).
    expect(worker.postMessage.mock.lastCall![1]).toEqual([buf])
  })
})
