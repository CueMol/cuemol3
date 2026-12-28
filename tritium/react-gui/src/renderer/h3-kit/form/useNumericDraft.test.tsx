/**
 * @file h3-kit/form/useNumericDraft.test.tsx
 * @description The typed-number rules of the form-kit, pinned once here. The
 * widgets' own tests cover only how each one is wired to them.
 */

import React, { act } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mountTree } from '@renderer/__test__/helpers/testHarness'
import { useNumericDraft, type NumericDraftOptions } from './useNumericDraft'

const onCommit = vi.fn()
let unmount: () => void

/** Mount one box; `keyPassed` tells whether Escape reached the parent. */
function mount(opts: Partial<NumericDraftOptions> = {}): { box: HTMLInputElement; keyPassed: ReturnType<typeof vi.fn> } {
  const keyPassed = vi.fn()
  const Box = (): React.JSX.Element => {
    const { inputProps } = useNumericDraft({ text: '5', min: 0, max: 100, onCommit, ...opts })
    return <input {...inputProps} />
  }
  const m = mountTree(<div onKeyDown={keyPassed}><Box /></div>)
  unmount = m.unmount
  const box = m.container.querySelector('input') as HTMLInputElement
  act(() => box.focus())
  return { box, keyPassed }
}

function type(box: HTMLInputElement, text: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, text)
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const blur = (box: HTMLInputElement): void => act(() => { box.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
const press = (box: HTMLInputElement, key: string, init: KeyboardEventInit = {}): void =>
  act(() => { box.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init })) })

beforeEach(() => onCommit.mockClear())
afterEach(() => unmount())

describe('useNumericDraft', () => {
  it('commits once: on Enter, not again on the blur after it, nor on a blur without an edit', () => {
    const { box } = mount()
    blur(box)
    type(box, '8')
    press(box, 'Enter', { isComposing: true })
    expect(onCommit).not.toHaveBeenCalled()
    press(box, 'Enter')
    blur(box)
    expect(onCommit.mock.calls).toEqual([[8]])
    expect(box.value).toBe('8')
  })

  it('clamps or rejects a number out of range when the edit ends', () => {
    const { box } = mount()
    type(box, '999')
    expect(box.value).toBe('999')
    blur(box)
    expect(onCommit.mock.calls).toEqual([[100]])
    unmount()

    const rejecting = mount({ policy: 'reject' })
    type(rejecting.box, '999')
    blur(rejecting.box)
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(rejecting.box.value).toBe('5')
  })

  it('puts the value back when the text is empty or no number', () => {
    const { box } = mount()
    for (const text of ['', '12abc']) {
      type(box, text)
      expect(box.value).toBe(text)
      blur(box)
      expect(box.value).toBe('5')
    }
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('Escape gives the edit up and is not passed on; the next one is', () => {
    const { box, keyPassed } = mount()
    type(box, '8')
    press(box, 'Escape')
    expect(box.value).toBe('5')
    expect(keyPassed).not.toHaveBeenCalled()
    press(box, 'Escape')
    expect(keyPassed).toHaveBeenCalledTimes(1)
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('a live parent hears numbers in range, the clamped one, and its own back after an edit given up', () => {
    const onChange = vi.fn()
    const { box } = mount({ live: { value: 5, onChange } })
    for (const text of ['-', '60', '600']) type(box, text)
    expect(onChange.mock.calls).toEqual([[60]])
    blur(box)
    expect(onChange.mock.calls).toEqual([[60], [100]])
    expect(onCommit.mock.calls).toEqual([[100]])

    onChange.mockClear()
    type(box, '7')
    type(box, '')
    blur(box)
    type(box, '9')
    press(box, 'Escape')
    expect(onChange.mock.calls).toEqual([[7], [5], [9], [5]])
    expect(onCommit).toHaveBeenCalledTimes(1)
  })
})
