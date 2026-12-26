/**
 * Isosurf (MapSurfRenderer): what the parity snapshot does not cover.
 *
 * The rows, options, default gates and plain writes of every renderer page are
 * frozen by rendererSectionParity.test.tsx. This file adds:
 *   - the region rows fall back to the raw `region_mode`;
 *   - "Drawing mode" gates Line/Point size;
 *   - `cap_mode` is written as raw enum ids;
 *   - "Map kind" is read-only text, dropped when it resolves to nothing.
 */

import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { mountTree } from '@renderer/__test__/helpers/testHarness'
import type { GenericPropEntry } from '@renderer/worker/shared/genericProps'

void React

// Mutable cm holder; isosurf tests run with cm=null (the name list stays empty).
const state = vi.hoisted(() => ({ cm: null as unknown }))

vi.mock('@renderer/hooks/cuemol/useCueMol', () => ({
  useCueMol: () => ({ cm: state.cm, cueMolReady: !!state.cm }),
}))

vi.mock('@renderer/h3-kit/MolSelList/MolSelList', () => ({
  MolSelList: ({ selectedSel, onCommit, disabled }: any) => (
    <button data-testid="sel" data-disabled={String(!!disabled)} onClick={() => onCommit?.('newsel')}>
      {selectedSel}
    </button>
  ),
}))

import { SchemaSection } from '@renderer/features/inspector/SchemaSection'
import { ISOSURF_SECTIONS } from '@renderer/features/inspector/schema/map'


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

function isosurfEntries(over?: {
  drawmode?: string
  bndryMol?: string
  regionMode?: string
  regionResolved?: string
  mapKind?: string
  capMode?: string
}): GenericPropEntry[] {
  return [
    entry({ key: 'map_type_resolved', type: 'string', value: over?.mapKind ?? 'xtal', readonly: true }),
    entry({ key: 'autoupdate', type: 'boolean', value: true }),
    entry({ key: 'dragupdate', type: 'boolean', value: false }),
    entry({ key: 'region_mode', type: 'enum', value: over?.regionMode ?? 'auto', enumdef: ['auto', 'box', 'full'] }),
    entry({ key: 'region_mode_resolved', type: 'string', value: over?.regionResolved ?? 'box', readonly: true }),
    entry({ key: 'lod', type: 'enum', value: 'auto', enumdef: ['auto', 'step1', 'step2', 'step4', 'step8'] }),
    entry({ key: 'lod_budget', type: 'integer', value: 16 }),
    entry({ key: 'zoom_refine', type: 'boolean', value: true }),
    entry({ key: 'drawmode', type: 'enum', value: over?.drawmode ?? 'fill', enumdef: ['fill', 'line', 'point'] }),
    entry({ key: 'width', type: 'real', value: 1.2 }),
    entry({ key: 'max_grids', type: 'real', value: 100 }),
    entry({ key: 'cap_mode', type: 'enum', value: over?.capMode ?? 'auto', enumdef: ['auto', 'off', 'on'] }),
    entry({ key: 'cullface', type: 'boolean', value: false }),
    entry({ key: 'use_pbc', type: 'boolean', value: true }),
    entry({ key: 'bndry_molname', type: 'string', value: over?.bndryMol ?? '' }),
    entry({ key: 'bndry_sel', type: 'object<MolSelection>', value: '' }),
    entry({ key: 'bndry_rng', type: 'real', value: 5.0 }),
  ]
}

describe('the isosurf page', () => {

  it('falls back to the raw region_mode when the resolved prop is absent', () => {
    const entries = isosurfEntries({ regionMode: 'full' }).filter((e) => e.key !== 'region_mode_resolved')
    const { container, unmount } = mountTree(
      <SchemaSection section={ISOSURF_SECTIONS[0]} rendererType="isosurf" entries={entries} onSet={vi.fn()} onReset={vi.fn()} sceneId={1} nodeId={2} />,
    )
    expect(rowByLabel(container, 'Max grid size')).toBeNull()
    expect(rowByLabel(container, 'LoD budget')).not.toBeNull()
    unmount()
  })

  it('writes drawmode and gates Line/Point size by mode', () => {
    const onSet = vi.fn()
    const fill = mountTree(
      <SchemaSection section={ISOSURF_SECTIONS[0]} rendererType="isosurf" entries={isosurfEntries({ drawmode: 'fill' })} onSet={onSet} onReset={vi.fn()} sceneId={1} nodeId={2} />,
    )
    // fill -> Line/Point size disabled.
    expect(rowByLabel(fill.container, 'Line/Point size')!.querySelector('.h3-form-drag-disabled')).not.toBeNull()
    const select = rowByLabel(fill.container, 'Drawing mode')!.querySelector('select') as HTMLSelectElement
    selectValue(select, 'line')
    expect(onSet).toHaveBeenCalledWith('drawmode', 'enum', 'line')
    fill.unmount()

    const line = mountTree(
      <SchemaSection section={ISOSURF_SECTIONS[0]} rendererType="isosurf" entries={isosurfEntries({ drawmode: 'line' })} onSet={vi.fn()} onReset={vi.fn()} sceneId={1} nodeId={2} />,
    )
    // line -> Line/Point size enabled.
    expect(rowByLabel(line.container, 'Line/Point size')!.querySelector('.h3-form-drag-disabled')).toBeNull()
    line.unmount()
  })

  // The cap faces close the surface at the edge of the displayed region.
  // Auto keeps the historical coupling to the region policy (full closes, box
  // does not); On is the useful one for figures in the box region, where an
  // open edge shows the surface's back face through the hole.
  it('writes cap_mode as raw enum ids in Auto / On / Off order', () => {
    const onSet = vi.fn()
    const { container, unmount } = mountTree(
      <SchemaSection section={ISOSURF_SECTIONS[0]} rendererType="isosurf" entries={isosurfEntries()} onSet={onSet} onReset={vi.fn()} sceneId={1} nodeId={2} />,
    )
    const sel = rowByLabel(container, 'Seal boundary')!.querySelector('select') as HTMLSelectElement
    // The C++ enumdef is alphabetical (auto/off/on); the row fixes the order.
    expect(Array.from(sel.options).map((o) => o.value)).toEqual(['auto', 'on', 'off'])
    expect(Array.from(sel.options).map((o) => o.textContent)).toEqual(['Auto', 'On', 'Off'])
    expect(sel.value).toBe('auto')

    selectValue(sel, 'on')
    expect(onSet).toHaveBeenCalledWith('cap_mode', 'enum', 'on')
    unmount()
  })

  // The map kind comes from the parent DensityMap and is only ever read, so
  // it is static text rather than a disabled control.
  it('shows the resolved map kind as static text with no control', () => {
    const { container, unmount } = mountTree(
      <SchemaSection section={ISOSURF_SECTIONS[0]} rendererType="isosurf" entries={isosurfEntries({ mapKind: 'em' })} onSet={vi.fn()} onReset={vi.fn()} sceneId={1} nodeId={2} />,
    )
    const row = rowByLabel(container, 'Map kind')!
    expect(row.querySelector('.insp-prop-readonly')?.textContent).toBe('Cryo-EM')
    expect(row.querySelector('input, select, button')).toBeNull()
    unmount()
  })

  // A scalar object that is not a DensityMap (an ElePotMap) has no map kind
  // and reports an empty string; an empty row would read as a failed load.
  it('drops the Map kind row when nothing resolved', () => {
    const { container, unmount } = mountTree(
      <SchemaSection section={ISOSURF_SECTIONS[0]} rendererType="isosurf" entries={isosurfEntries({ mapKind: '' })} onSet={vi.fn()} onReset={vi.fn()} sceneId={1} nodeId={2} />,
    )
    expect(rowByLabel(container, 'Map kind')).toBeNull()
    unmount()
  })
})
