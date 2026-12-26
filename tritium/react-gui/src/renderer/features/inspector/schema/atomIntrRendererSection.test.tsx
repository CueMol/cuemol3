/**
 * AtomIntrRenderer: what the parity snapshot does not cover.
 *
 * The rows, options, default gates and plain writes of every renderer page are
 * frozen by rendererSectionParity.test.tsx. This file adds:
 *   - the "Dashed line" block, a custom row the snapshot does not see: the
 *     "Dashed" toggle is synthetic. It reads dashed-ness from the stipple values
 *     and rewrites all six in one `onSetMany` call (on -> a single dash/gap pair,
 *     off -> all -1); the per-segment fields are disabled while the line is solid.
 */

import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { act } from 'react'
import { mountTree } from '@renderer/__test__/helpers/testHarness'
import type { GenericPropEntry } from '@renderer/worker/shared/genericProps'

void React

// The common page's Material row fetches names through useCueMol.
vi.mock('@renderer/hooks/cuemol/useCueMol', () => ({
  useCueMol: () => ({ cm: null, cueMolReady: false }),
}))

// Stub the colour leaf so ColorField renders without the ColorPicker context.
vi.mock('@renderer/h3-kit/colorpicker/CueColorField', () => ({
  CueColorField: ({ value, onCommit, disabled }: any) => (
    <button
      data-testid="color"
      data-disabled={String(!!disabled)}
      onClick={() => onCommit('red')}
    >
      {value}
    </button>
  ),
}))

import { SchemaSection } from '@renderer/features/inspector/SchemaSection'
import { ATOMINTR_SECTIONS } from '@renderer/features/inspector/schema/atomintr'


function entry(over: Partial<GenericPropEntry>): GenericPropEntry {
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

/** Set a controlled input's value via the native setter, then fire `input`. */
function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  )!.set!
  setter.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

/** Full atomintr property list at C++ defaults. */
function fullEntries(over: Record<string, GenericPropEntry> = {}): GenericPropEntry[] {
  const base: Record<string, GenericPropEntry> = {
    mode: entry({ key: 'mode', type: 'enum', value: 'fancy', enumdef: ['simple', 'fancy'] }),
    showlabel: entry({ key: 'showlabel', type: 'boolean', value: false }),
    width: entry({ key: 'width', type: 'real', value: 0.1 }),
    color: entry({ key: 'color', type: 'object<AbstractColor>', value: 'rgb(255,255,0)' }),
    stipple0: entry({ key: 'stipple0', type: 'real', value: 1 }),
    stipple1: entry({ key: 'stipple1', type: 'real', value: 1 }),
    stipple2: entry({ key: 'stipple2', type: 'real', value: -1 }),
    stipple3: entry({ key: 'stipple3', type: 'real', value: -1 }),
    stipple4: entry({ key: 'stipple4', type: 'real', value: -1 }),
    stipple5: entry({ key: 'stipple5', type: 'real', value: -1 }),
    detail: entry({ key: 'detail', type: 'integer', value: 5 }),
    captype_start: entry({
      key: 'captype_start',
      type: 'enum',
      value: 'sphere',
      enumdef: ['flat', 'sphere', 'arrow'],
    }),
    captype_end: entry({
      key: 'captype_end',
      type: 'enum',
      value: 'sphere',
      enumdef: ['flat', 'sphere', 'arrow'],
    }),
    arrowheight: entry({ key: 'arrowheight', type: 'real', value: 1.0 }),
    arrowwidth: entry({ key: 'arrowwidth', type: 'real', value: 2.0 }),
    font_size: entry({ key: 'font_size', type: 'real', value: 12.0 }),
    font_name: entry({ key: 'font_name', type: 'string', value: 'sans-serif' }),
    font_style: entry({ key: 'font_style', type: 'string', value: 'normal' }),
    font_weight: entry({ key: 'font_weight', type: 'string', value: 'normal' }),
  }
  return Object.values({ ...base, ...over })
}

describe('the atomintr dashed-line page', () => {

  it('shows blank cells for unused (negative) segments and the value otherwise', () => {
    const { container, unmount } = mountTree(
      <SchemaSection
        section={ATOMINTR_SECTIONS[1]}
        rendererType="atomintr"
        entries={fullEntries()}
        onSet={vi.fn()}
        onSetMany={vi.fn()}
        onReset={vi.fn()}
        sceneId={1}
      />,
    )
    const cells = Array.from(
      container.querySelectorAll('.atomintr-stipple-row .h3-form-number-cell'),
    ) as HTMLInputElement[]
    // stipple0=1, stipple1=1, stipple2..5 = -1 -> blank.
    expect(cells.map((c) => c.value)).toEqual(['1', '1', '', '', '', ''])
    unmount()
  })

  it('disables the stipple cells while the line is solid', () => {
    const off = fullEntries({
      stipple0: entry({ key: 'stipple0', type: 'real', value: -1 }),
      stipple1: entry({ key: 'stipple1', type: 'real', value: -1 }),
    })
    const { container, unmount } = mountTree(
      <SchemaSection
        section={ATOMINTR_SECTIONS[1]}
        rendererType="atomintr"
        entries={off}
        onSet={vi.fn()}
        onSetMany={vi.fn()}
        onReset={vi.fn()}
        sceneId={1}
      />,
    )
    const toggle = container.querySelector('input[type="checkbox"]') as HTMLInputElement
    expect(toggle.checked).toBe(false)
    const cells = Array.from(
      container.querySelectorAll('.atomintr-stipple-row .h3-form-number-cell'),
    ) as HTMLInputElement[]
    expect(cells.every((c) => c.disabled)).toBe(true)
    unmount()
  })

  it('commits an edited stipple cell as a parsed number, blank as -1', () => {
    const onSet = vi.fn()
    const { container, unmount } = mountTree(
      <SchemaSection
        section={ATOMINTR_SECTIONS[1]}
        rendererType="atomintr"
        entries={fullEntries()}
        onSet={onSet}
        onSetMany={vi.fn()}
        onReset={vi.fn()}
        sceneId={1}
      />,
    )
    const cells = Array.from(
      container.querySelectorAll('.atomintr-stipple-row .h3-form-number-cell'),
    ) as HTMLInputElement[]
    // Type a value into the third cell (stipple2, currently -1 -> blank).
    act(() => typeInto(cells[2], '0.5'))
    act(() =>
      cells[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
    )
    expect(onSet).toHaveBeenCalledWith('stipple2', 'real', 0.5)
    unmount()
  })

  it('turning Dashed off rewrites all six stipples to -1 in one onSetMany', () => {
    const onSetMany = vi.fn()
    const { container, unmount } = mountTree(
      <SchemaSection
        section={ATOMINTR_SECTIONS[1]}
        rendererType="atomintr"
        entries={fullEntries()}
        onSet={vi.fn()}
        onSetMany={onSetMany}
        onReset={vi.fn()}
        sceneId={1}
      />,
    )
    const toggle = container.querySelector('input[type="checkbox"]') as HTMLInputElement
    expect(toggle.checked).toBe(true)
    act(() => toggle.click())
    expect(onSetMany).toHaveBeenCalledTimes(1)
    expect(onSetMany.mock.calls[0][0]).toEqual([
      { key: 'stipple0', valueType: 'real', value: -1 },
      { key: 'stipple1', valueType: 'real', value: -1 },
      { key: 'stipple2', valueType: 'real', value: -1 },
      { key: 'stipple3', valueType: 'real', value: -1 },
      { key: 'stipple4', valueType: 'real', value: -1 },
      { key: 'stipple5', valueType: 'real', value: -1 },
    ])
    unmount()
  })

  it('turning Dashed on restores a single dash/gap pair in one onSetMany', () => {
    const onSetMany = vi.fn()
    const solid = fullEntries({
      stipple0: entry({ key: 'stipple0', type: 'real', value: -1 }),
      stipple1: entry({ key: 'stipple1', type: 'real', value: -1 }),
    })
    const { container, unmount } = mountTree(
      <SchemaSection
        section={ATOMINTR_SECTIONS[1]}
        rendererType="atomintr"
        entries={solid}
        onSet={vi.fn()}
        onSetMany={onSetMany}
        onReset={vi.fn()}
        sceneId={1}
      />,
    )
    const toggle = container.querySelector('input[type="checkbox"]') as HTMLInputElement
    act(() => toggle.click())
    expect(onSetMany.mock.calls[0][0]).toEqual([
      { key: 'stipple0', valueType: 'real', value: 1 },
      { key: 'stipple1', valueType: 'real', value: 1 },
      { key: 'stipple2', valueType: 'real', value: -1 },
      { key: 'stipple3', valueType: 'real', value: -1 },
      { key: 'stipple4', valueType: 'real', value: -1 },
      { key: 'stipple5', valueType: 'real', value: -1 },
    ])
    unmount()
  })
})
