/**
 * @file h3-kit/form/SliderField.test.tsx
 * @description Pins the stepper's commit timing: a press moves the number in
 * the box, and the consumer hears about it once, on release -- so a held
 * button can run the value without a commit (a redraw, an undo step) per step.
 */

import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi } from 'vitest'

import { SliderField } from './SliderField'

void React

describe('SliderField stepper', () => {
    it('steps the shown value on press and commits once on release', () => {
        const onCommit = vi.fn()
        const container = document.createElement('div')
        document.body.appendChild(container)
        const root = createRoot(container)
        act(() => root.render(
            <SliderField label="Level" hideLabel slider={false} value={1} min={0} max={5} step={0.1} onCommit={onCommit} />,
        ))
        const up = container.querySelector('[aria-label="Increment"]') as HTMLButtonElement
        const box = container.querySelector('input') as HTMLInputElement

        act(() => { up.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })) })
        expect(box.value).toBe('1.1')
        expect(onCommit).not.toHaveBeenCalled()

        act(() => { document.dispatchEvent(new MouseEvent('mouseup')) })
        // the click that follows a mouse press is the tail of the same run
        act(() => { up.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
        expect(onCommit).toHaveBeenCalledTimes(1)
        expect(onCommit).toHaveBeenCalledWith(1.1)

        act(() => root.unmount())
        container.remove()
    })
})
