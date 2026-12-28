/**
 * @file h3-kit/form/NumericField.test.tsx
 * @description How NumericField is wired to the shared typing rules
 * (useNumericDraft.test.tsx): the range it applies and the two callbacks.
 */

import React, { act } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'

import { NumericField } from '@renderer/h3-kit/form'

void React

let container: HTMLDivElement
let root: Root

beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
})

function setInputValue(el: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype, 'value',
    )?.set
    setter?.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
}

function getNumberInput(): HTMLInputElement {
    const el = container.querySelector('input.h3-form-numeric')
    if (!el) throw new Error('number input not found')
    return el as HTMLInputElement
}

// React 18 tracks focus via delegated focusin/focusout; the element must be
// focused first for `focusout` to map to onBlur.
function blurInput(el: HTMLInputElement) {
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
}

describe('NumericField', () => {
    it('takes a value outside 0-100 when no range is given', () => {
        const onChange = vi.fn()
        act(() => { root.render(<NumericField value={5} onChange={onChange} slider={false} />) })
        const input = getNumberInput()
        act(() => { input.focus() })
        act(() => { setInputValue(input, '-5') })
        act(() => { setInputValue(input, '500') })
        expect(onChange.mock.calls).toEqual([[-5], [500]])
    })

    it('hands the clamped number to both onChange and onRelease', () => {
        const onChange = vi.fn()
        const onRelease = vi.fn()
        act(() => {
            root.render(
                <NumericField value={5} min={0} max={50} slider={false} onChange={onChange} onRelease={onRelease} />,
            )
        })
        const input = getNumberInput()
        act(() => { input.focus() })
        act(() => { setInputValue(input, '999') })
        expect(onChange).not.toHaveBeenCalled()
        act(() => { blurInput(input) })
        expect(onChange.mock.calls).toEqual([[50]])
        expect(onRelease.mock.calls).toEqual([[50]])
    })
})
