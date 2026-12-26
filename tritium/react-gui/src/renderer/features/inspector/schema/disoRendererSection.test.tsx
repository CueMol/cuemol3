/**
 * Disorder (DisoRenderer): what the parity snapshot does not cover.
 *
 * The rows, options, default gates and plain writes of every renderer page are
 * frozen by rendererSectionParity.test.tsx. This file adds:
 *   - the Target selector always offers "(none)" and keeps the current value
 *     selectable even when no sibling-renderer names are available;
 *   - unticking "Loop size 2" writes the -1 sentinel (C++ reads a non-positive
 *     value as "fall back to Loop size") and reticking restores the last size.
 */

import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { act } from 'react'
import { mountTree } from '@renderer/__test__/helpers/testHarness'
import type { GenericPropEntry } from '@renderer/worker/shared/genericProps'

void React

// DisoMainSection -> TargetRow uses useCueMol; null cm keeps the name list empty.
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
import { DISORDER_SECTIONS } from '@renderer/features/inspector/schema/disorder'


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

/** Find the property row whose label text matches. */
function rowByLabel(container: HTMLElement, label: string): HTMLElement | null {
  const lab = Array.from(container.querySelectorAll('.h3-form-field-label')).find(
    (l) => l.textContent === label,
  )
  return lab ? (lab.closest('.h3-form-prop-row') as HTMLElement) : null
}

function disoEntries(over?: { loopsize2?: number }): GenericPropEntry[] {
  return [
    entry({ key: 'target', type: 'string', value: 'tube1' }),
    entry({ key: 'detail', type: 'integer', value: 5 }),
    entry({ key: 'width', type: 'real', value: 0.3 }),
    entry({ key: 'dotsep', type: 'real', value: 1.0 }),
    entry({ key: 'loopsize', type: 'real', value: 2.0 }),
    entry({ key: 'loopsize2', type: 'real', value: over?.loopsize2 ?? -1.0 }),
    entry({ key: 'defaultcolor', type: 'object<AbstractColor>', value: '#ffffff' }),
  ]
}

describe('the disorder page', () => {

  it('offers "(none)" and keeps the current Target value selectable', () => {
    const onSet = vi.fn()
    const { container, unmount } = mountTree(
      <SchemaSection
        section={DISORDER_SECTIONS[0]}
        entries={disoEntries()}
        rendererType="disorder"
        sceneId={1}
        nodeId={2}
        onSet={onSet}
        onReset={vi.fn()}
      />,
    )
    const select = rowByLabel(container, 'Target')!.querySelector('select') as HTMLSelectElement
    const values = Array.from(select.options).map((o) => o.value)
    expect(values).toContain('')
    expect(values).toContain('tube1')
    expect(select.value).toBe('tube1')
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLSelectElement.prototype,
        'value',
      )!.set!
      setter.call(select, '')
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(onSet).toHaveBeenCalledWith('target', 'string', '')
    unmount()
  })

  it('unticking Loop size 2 writes the -1 sentinel, and reticking restores the last size', () => {
    const onSet = vi.fn()
    const { container, rerender, unmount } = mountTree(
      <SchemaSection
        section={DISORDER_SECTIONS[0]}
        entries={disoEntries({ loopsize2: 1.5 })}
        rendererType="disorder"
        sceneId={1}
        nodeId={2}
        onSet={onSet}
        onReset={vi.fn()}
      />,
    )
    const gate = () =>
      rowByLabel(container, 'Loop size 2')!.querySelector('input[type="checkbox"]') as HTMLInputElement
    expect(gate().checked).toBe(true)
    act(() => gate().click())
    expect(onSet).toHaveBeenCalledWith('loopsize2', 'real', -1)

    // The worker write comes back as a new entry list; the row now reads off.
    rerender(
      <SchemaSection
        section={DISORDER_SECTIONS[0]}
        entries={disoEntries()}
        rendererType="disorder"
        sceneId={1}
        nodeId={2}
        onSet={onSet}
        onReset={vi.fn()}
      />,
    )
    expect(gate().checked).toBe(false)
    onSet.mockClear()
    act(() => gate().click())
    // 1.5 is what it was before, not the 2 fallback.
    expect(onSet).toHaveBeenCalledWith('loopsize2', 'real', 1.5)
    unmount()
  })
})
