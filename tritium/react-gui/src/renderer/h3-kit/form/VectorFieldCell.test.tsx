/**
 * @file h3-kit/form/VectorFieldCell.test.tsx
 * @description One cell of a VectorField writes its own axis, and an emptied
 * one writes nothing: `Number('')` is 0, so clearing a cell and tabbing away
 * once put 0 into that axis.
 */

import React from 'react'
import { it, expect, vi } from 'vitest'
import { mountTree } from '@renderer/__test__/helpers/testHarness'
import { VectorField } from './VectorField'

void React

function edit(input: HTMLInputElement, text: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
}

it('writes the edited axis only, and nothing for an emptied cell', () => {
  const onCommit = vi.fn()
  const { container, unmount } = mountTree(<VectorField value="(1, 2, 3)" onCommit={onCommit} />)
  const cell = container.querySelectorAll('input')[1] as HTMLInputElement
  edit(cell, '   ')
  expect(onCommit).not.toHaveBeenCalled()
  edit(cell, '7')
  expect(onCommit.mock.calls).toEqual([['(1,7,3)']])
  unmount()
})
