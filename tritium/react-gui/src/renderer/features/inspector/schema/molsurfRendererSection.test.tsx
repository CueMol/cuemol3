/**
 * MolSurf (MolSurfRenderer): what the parity snapshot does not cover.
 *
 * The rows, options, default gates and plain writes of every renderer page are
 * frozen by rendererSectionParity.test.tsx. This file adds:
 *   - `colormode` is present in the entry list but produces NO row -- coloring is
 *     owned by the Coloring panel (ColorPane), the only place that can edit the
 *     colors that go with the mode;
 *   - "Drawing mode" gates Line/Point size;
 *   - "Selection mol" keeps the current value selectable (no "(none)" entry);
 *   - the Selection picker is handed the reference molecule, which is what lets
 *     it report how many atoms the expression matches.
 */

import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { mountTree } from '@renderer/__test__/helpers/testHarness'
import type { GenericPropEntry } from '@renderer/worker/shared/genericProps'

void React

// Mutable cm holder; molsurf tests run with cm=null (the name list stays empty).
const state = vi.hoisted(() => ({ cm: null as unknown }))

vi.mock('@renderer/hooks/cuemol/useCueMol', () => ({
  useCueMol: () => ({ cm: state.cm, cueMolReady: !!state.cm }),
}))

vi.mock('@renderer/h3-kit/MolSelList/MolSelList', () => ({
  MolSelList: ({ selectedSel, onCommit, disabled, molID }: any) => (
    <button
      data-testid="sel"
      data-disabled={String(!!disabled)}
      data-molid={molID === undefined ? '' : String(molID)}
      onClick={() => onCommit?.('newsel')}
    >
      {selectedSel}
    </button>
  ),
}))

import { SchemaSection } from '@renderer/features/inspector/SchemaSection'
import { MOLSURF_SECTIONS } from '@renderer/features/inspector/schema/molsurf'


beforeEach(() => {
  state.cm = null
})
afterEach(() => {
  state.cm = null
})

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

function rowByLabel(container: HTMLElement, label: string): HTMLElement | null {
  const lab = Array.from(container.querySelectorAll('.h3-form-field-label')).find(
    (l) => l.textContent === label,
  )
  return lab ? (lab.closest('.h3-form-prop-row') as HTMLElement) : null
}

function selectValue(select: HTMLSelectElement, value: string): void {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLSelectElement.prototype,
      'value',
    )!.set!
    setter.call(select, value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

function molsurfEntries(over?: { drawmode?: string; target?: string }): GenericPropEntry[] {
  return [
    entry({ key: 'drawmode', type: 'enum', value: over?.drawmode ?? 'fill', enumdef: ['fill', 'line', 'point'] }),
    entry({ key: 'width', type: 'real', value: 1.2 }),
    entry({ key: 'target', type: 'string', value: over?.target ?? '' }),
    entry({ key: 'showsel', type: 'object<MolSelection>', value: '' }),
    entry({ key: 'colormode', type: 'enum', value: 'solid', enumdef: ['solid', 'molecule', 'potential'] }),
  ]
}

describe('the molsurf page', () => {

  it('does not surface a coloring-mode row even though colormode is in the entries', () => {
    // Coloring belongs to the Coloring panel (ColorPane): the Inspector row
    // could switch the mode but never edit the colors that go with it.
    const { container, unmount } = mountTree(
      <SchemaSection
        section={MOLSURF_SECTIONS[0]}
        entries={molsurfEntries()}
        rendererType="molsurf"
        sceneId={1}
        nodeId={2}
        onSet={vi.fn()}
        onReset={vi.fn()}
      />,
    )
    expect(molsurfEntries().some((e) => e.key === 'colormode')).toBe(true)
    expect(rowByLabel(container, 'Coloring mode')).toBeNull()
    unmount()
  })

  it('writes drawmode and gates Line/Point size by mode', () => {
    const onSet = vi.fn()
    const fill = mountTree(
      <SchemaSection
        section={MOLSURF_SECTIONS[0]}
        entries={molsurfEntries({ drawmode: 'fill' })}
        rendererType="molsurf"
        sceneId={1}
        nodeId={2}
        onSet={onSet}
        onReset={vi.fn()}
      />,
    )
    expect(rowByLabel(fill.container, 'Line/Point size')!.querySelector('.h3-form-drag-disabled')).not.toBeNull()
    const select = rowByLabel(fill.container, 'Drawing mode')!.querySelector('select') as HTMLSelectElement
    selectValue(select, 'line')
    expect(onSet).toHaveBeenCalledWith('drawmode', 'enum', 'line')
    fill.unmount()

    const line = mountTree(
      <SchemaSection
        section={MOLSURF_SECTIONS[0]}
        entries={molsurfEntries({ drawmode: 'line' })}
        rendererType="molsurf"
        sceneId={1}
        nodeId={2}
        onSet={vi.fn()}
        onReset={vi.fn()}
      />,
    )
    expect(rowByLabel(line.container, 'Line/Point size')!.querySelector('.h3-form-drag-disabled')).toBeNull()
    line.unmount()
  })

  it('commits the Selection mol target and keeps the current value selectable (no "(none)")', () => {
    const onSet = vi.fn()
    const { container, unmount } = mountTree(
      <SchemaSection
        section={MOLSURF_SECTIONS[0]}
        entries={molsurfEntries({ target: 'molA' })}
        rendererType="molsurf"
        sceneId={1}
        nodeId={2}
        onSet={onSet}
        onReset={vi.fn()}
      />,
    )
    const select = rowByLabel(container, 'Selection mol')!.querySelector('select') as HTMLSelectElement
    expect(select.value).toBe('molA')
    // No "(none)" label is offered (only the empty placeholder when the value is empty).
    expect(Array.from(select.options).some((o) => o.textContent === '(none)')).toBe(false)
    selectValue(select, '')
    expect(onSet).toHaveBeenCalledWith('target', 'string', '')
    unmount()
  })
  it('hands the Selection picker the molecule, so it can count matched atoms', () => {
    // A molsurf renderer is attached to a MolSurfObj, so the molecule its
    // `showsel` expression is about is resolved worker-side and arrives as
    // `molId`. Without it the picker still edits the string but shows no count.
    const { container, unmount } = mountTree(
      <SchemaSection
        section={MOLSURF_SECTIONS[0]}
        entries={molsurfEntries({ target: 'molA' })}
        rendererType="molsurf"
        sceneId={1}
        nodeId={2}
        molId={7}
        onSet={vi.fn()}
        onReset={vi.fn()}
      />,
    )
    const picker = rowByLabel(container, 'Selection')!.querySelector('[data-testid="sel"]')!
    expect(picker.getAttribute('data-molid')).toBe('7')
    unmount()
  })
})
