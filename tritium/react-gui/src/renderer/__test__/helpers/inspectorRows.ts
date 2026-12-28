/**
 * @file __test__/helpers/inspectorRows.ts
 * @description What the inspector section tests share: a property entry with
 * neutral defaults, and how to find and drive a row on screen.
 */

import { act } from 'react'
import type { GenericPropEntry } from '@renderer/worker/shared/genericProps'

/** A property entry: an editable string with no default, unless told otherwise. */
export function entry(over: Partial<GenericPropEntry>): GenericPropEntry {
  return {
    key: '',
    type: 'string',
    value: '',
    readonly: false,
    hasdefault: false,
    isdefault: false,
    isContainer: false,
    depth: 0,
    ...over,
  } as GenericPropEntry
}

/** The property row whose label is exactly `label`, or null. */
export function rowByLabel(container: HTMLElement, label: string): HTMLElement | null {
  const lab = Array.from(container.querySelectorAll('.h3-form-field-label')).find(
    (l) => l.textContent === label,
  )
  return lab ? (lab.closest('.h3-form-prop-row') as HTMLElement) : null
}

/** The titles of the accordions on screen, top to bottom. */
export function accordionTitles(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('.insp-accordion-title')).map(
    (t) => t.textContent ?? '',
  )
}

/** The step-up arrow of a row's drag field. */
export function dragArrow(row: HTMLElement): HTMLButtonElement | null {
  return row.querySelector('.h3-form-drag-arrow-right') as HTMLButtonElement | null
}

/**
 * Choose an option as a user would. The native setter bypasses React's own
 * value tracking, without which the change event is ignored.
 */
export function selectValue(select: HTMLSelectElement, value: string): void {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLSelectElement.prototype,
      'value',
    )!.set!
    setter.call(select, value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

/** Type into an input (see `selectValue`); the caller wraps it in `act`. */
export function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  )!.set!
  setter.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
