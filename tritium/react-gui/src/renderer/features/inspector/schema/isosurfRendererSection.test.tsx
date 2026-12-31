/**
 * Isosurf (MapSurfRenderer): what the parity snapshot does not cover.
 *
 * The rows, options, default gates and plain writes of every renderer page are
 * frozen by rendererSectionParity.test.tsx. This file adds:
 *   - the region rows fall back to the raw `region_mode`;
 *   - "Map kind" is read-only text, dropped when it resolves to nothing.
 */

import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mountTree } from '@renderer/__test__/helpers/testHarness'
import { entry, rowByLabel } from '@renderer/__test__/helpers/inspectorRows'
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

// Opened: the page starts with it closed, and a closed section draws no rows.
const MAP_REGION = { ...ISOSURF_SECTIONS.find((s) => s.title === 'Map region')!, defaultExpanded: true }

beforeEach(() => {
  state.cm = null
})
afterEach(() => {
  state.cm = null
})

function isosurfEntries(over?: {
  bndryMol?: string
  regionMode?: string
  regionResolved?: string
  mapKind?: string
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
    entry({ key: 'drawmode', type: 'enum', value: 'fill', enumdef: ['fill', 'line', 'point'] }),
    entry({ key: 'width', type: 'real', value: 1.2 }),
    entry({ key: 'max_grids', type: 'real', value: 100 }),
    entry({ key: 'cap_mode', type: 'enum', value: 'auto', enumdef: ['auto', 'off', 'on'] }),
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
      <SchemaSection section={MAP_REGION} rendererType="isosurf" entries={entries} onSet={vi.fn()} onReset={vi.fn()} sceneId={1} nodeId={2} />,
    )
    expect(rowByLabel(container, 'Max grid size')).toBeNull()
    expect(rowByLabel(container, 'LoD budget')).not.toBeNull()
    unmount()
  })

  // The map kind comes from the parent DensityMap and is only ever read, so
  // it is static text rather than a disabled control.
  it('shows the resolved map kind as static text with no control', () => {
    const { container, unmount } = mountTree(
      <SchemaSection section={MAP_REGION} rendererType="isosurf" entries={isosurfEntries({ mapKind: 'em' })} onSet={vi.fn()} onReset={vi.fn()} sceneId={1} nodeId={2} />,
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
      <SchemaSection section={MAP_REGION} rendererType="isosurf" entries={isosurfEntries({ mapKind: '' })} onSet={vi.fn()} onReset={vi.fn()} sceneId={1} nodeId={2} />,
    )
    expect(rowByLabel(container, 'Map kind')).toBeNull()
    unmount()
  })
})
