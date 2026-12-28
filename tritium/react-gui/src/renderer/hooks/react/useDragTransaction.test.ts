import { describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@renderer/__test__/helpers/testHarness'
import { createDragTransaction } from './useDragTransaction'

/** A worker that answers when told to; records the frames it was sent. */
function slowWorker() {
  const sent: number[] = []
  const answers: ((ok: boolean) => void)[] = []
  const send = (v: number) => () => {
    sent.push(v)
    return new Promise<void>((resolve, reject) => {
      answers.push((ok) => (ok ? resolve() : reject(new Error('refused'))))
    })
  }
  return { sent, answers, send }
}

describe('createDragTransaction', () => {
  it('keeps one preview in flight and sends only the latest frame after it, a refused one included', async () => {
    const { sent, answers, send } = slowWorker()
    const tx = createDragTransaction<string>()
    tx.begin('start')
    for (const v of [1, 2, 3]) tx.preview(send(v))
    expect(sent).toEqual([1])
    answers[0](false)
    await flushPromises()
    expect(sent).toEqual([1, 3])
  })

  it('sends nothing after the end, and tells what the drag started from', async () => {
    const { sent, answers, send } = slowWorker()
    const tx = createDragTransaction<string>()
    tx.begin('start')
    tx.preview(send(1))
    tx.preview(send(2))
    expect(tx.end()).toEqual({ original: 'start', previewed: true })
    answers[0](true)
    await flushPromises()
    expect(sent).toEqual([1])

    tx.begin('again')
    expect(tx.end()).toEqual({ original: 'again', previewed: false })
  })

  it('without a drag there is nothing to preview or to end', () => {
    const send = vi.fn()
    const tx = createDragTransaction<string>()
    tx.preview(send)
    expect(send).not.toHaveBeenCalled()
    expect(tx.end()).toBeNull()
  })
})
