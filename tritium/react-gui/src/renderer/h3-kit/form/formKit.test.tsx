/**
 * Degrade-detection tests for the form-kit catalog
 * (`h3-kit/form/`) and the list-kit rows (`h3-kit/list/`).
 *
 * The catalog is the single source of control/row SIZING. These tests pin the
 * contract that future changes must not break:
 *  - components do NOT leak inline sizing (height/min-height/padding/margin) --
 *    sizing must come from CSS, never from per-instance style props
 *  - the controls report the new value (not the DOM event) through onChange
 *
 * If someone reintroduces a bespoke size as an inline style, the first test
 * fails.
 */
import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { act } from 'react'

void React

import {
    Field,
    FieldSection,
    TextField,
    SelectField,
    SwitchField,
    CheckboxField,
    ButtonRow,
    FormButton,
    TimeField,
} from '@renderer/h3-kit/form'
import { Listbox, ListRow } from '@renderer/h3-kit/list'
import { mountTree } from '@renderer/__test__/helpers/testHarness'

describe('form-kit catalog', () => {
    it('no catalog component carries inline sizing', () => {
        const { container, unmount } = mountTree(
            <FieldSection title="Term">
                <Field label="Name">
                    <TextField value="abc" onChange={() => undefined} />
                </Field>
                <Field label="Kind" inline>
                    <SelectField value="a" onChange={() => undefined}>
                        <option value="a">A</option>
                    </SelectField>
                </Field>
                <ButtonRow>
                    <FormButton text="Go" onClick={() => undefined} />
                </ButtonRow>
                <TimeField value={90500} onChange={() => undefined} />
                <Listbox>
                    <ListRow selected>row</ListRow>
                </Listbox>
            </FieldSection>,
        )
        // every component really mounted
        for (const sel of [
            '.h3-form-field-section', '.h3-form-field-row', '.h3-form-input',
            '.h3-form-select', '.h3-form-btn', '.h3-form-time', '.h3-list-row',
        ]) {
            expect(container.querySelector(sel), sel).not.toBeNull()
        }
        const all = Array.from(container.querySelectorAll<HTMLElement>('*'))
        for (const el of all) {
            const s = el.getAttribute('style') ?? ''
            expect(s).not.toMatch(/height|min-height|padding|margin|gap/i)
        }
        unmount()
    })

    it('controls report values, not events', () => {
        const onText = vi.fn()
        const onSelect = vi.fn()
        const onSwitch = vi.fn()
        const onCheck = vi.fn()
        const { container, unmount } = mountTree(
            <div>
                <TextField value="abc" onChange={onText} />
                <SelectField value="a" onChange={onSelect}>
                    <option value="a">A</option>
                    <option value="b">B</option>
                </SelectField>
                <SwitchField checked={false} onChange={onSwitch} />
                <CheckboxField checked={false} onChange={onCheck} />
            </div>,
        )
        const input = container.querySelector('.h3-form-input input') as HTMLInputElement
        const setInput = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
        act(() => {
            setInput.call(input, 'xyz')
            input.dispatchEvent(new Event('input', { bubbles: true }))
        })
        expect(onText).toHaveBeenCalledWith('xyz')

        const select = container.querySelector('.h3-form-select select') as HTMLSelectElement
        const setSelect = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!
        act(() => {
            setSelect.call(select, 'b')
            select.dispatchEvent(new Event('change', { bubbles: true }))
        })
        expect(onSelect).toHaveBeenCalledWith('b')

        act(() => { (container.querySelector('.h3-form-switch input') as HTMLInputElement).click() })
        expect(onSwitch).toHaveBeenCalledWith(true)
        act(() => { (container.querySelector('.h3-form-checkbox input') as HTMLInputElement).click() })
        expect(onCheck).toHaveBeenCalledWith(true)
        unmount()
    })
})
