/**
 * Object-common page wiring contract (UXP `object-propdlg` "Common" tab port).
 *
 * Pins the observable behaviour of the object-common inspector page (rows as
 * data now, mounted through the schema engine):
 *   - renders Name / Selection / Visible / Locked / Linked rows only for the
 *     properties present on the inspected object (Selection only on MolCoord);
 *   - Linked (`src`) is read-only.
 * That PropertiesTab shows this page for an object is pinned in
 * densityMapObjectSection.test.tsx.
 */

import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { mountTree } from '@renderer/__test__/helpers/testHarness'
import type { GenericPropEntry } from '@renderer/worker/shared/genericProps'

void React

vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class {} }))
// The Material row fetches names through useCueMol -- no backend in test.
vi.mock('@renderer/hooks/cuemol/useCueMol', () => ({
  useCueMol: () => ({ cm: null, cueMolReady: false }),
}))
// SelRow embeds MolSelList; stub it so a `sel` entry renders without the
// full selection widget (its own contract is covered elsewhere).
vi.mock('@renderer/h3-kit/MolSelList/MolSelList', () => ({
  MolSelList: ({ selectedSel }: { selectedSel: string }) => (
    <input data-testid="molsel" defaultValue={selectedSel} readOnly />
  ),
}))

import { SchemaSection } from '@renderer/features/inspector/SchemaSection'
import { OBJECT_COMMON_SECTIONS } from '@renderer/features/inspector/schema/common'

/** The object-common page, as PropertiesTab composes it for an Object node. */
function ObjectCommonPage({
  entries,
  onSet = vi.fn(),
  onReset = vi.fn(),
}: {
  entries: GenericPropEntry[]
  onSet?: (key: string, type: string, value: string | number | boolean) => void
  onReset?: (key: string) => void
}) {
  return (
    <>
      {OBJECT_COMMON_SECTIONS.map((section) => (
        <SchemaSection
          key={section.key}
          section={section}
          entries={entries}
          rendererType="MolCoord"
          sceneId={1}
          onSet={onSet}
          onReset={onReset}
        />
      ))}
    </>
  )
}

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

/** Object property entries: Name, Visible, Locked, Linked (read-only src). */
function objectEntries(): GenericPropEntry[] {
  return [
    entry({ key: 'name', type: 'string', value: '1CRN' }),
    entry({ key: 'visible', type: 'boolean', value: true }),
    entry({ key: 'locked', type: 'boolean', value: false }),
    entry({ key: 'src', type: 'string', value: '/data/1crn.pdb', readonly: true }),
  ]
}

function rowByLabel(container: HTMLElement, label: string): HTMLElement | null {
  const lab = Array.from(container.querySelectorAll('.h3-form-field-label')).find(
    (l) => l.textContent === label,
  )
  return lab ? (lab.closest('.h3-form-prop-row') as HTMLElement) : null
}

describe('the object-common page', () => {
  it('renders Name / Visible / Locked / Linked (read-only) rows; no Selection without sel', () => {
    const { container, unmount } = mountTree(
      <ObjectCommonPage entries={objectEntries()} />,
    )
    expect(rowByLabel(container, 'Name')).not.toBeNull()
    expect(rowByLabel(container, 'Visible')).not.toBeNull()
    expect(rowByLabel(container, 'Locked')).not.toBeNull()
    expect(rowByLabel(container, 'Linked')).not.toBeNull()
    expect(rowByLabel(container, 'Selection')).toBeNull()
    const input = rowByLabel(container, 'Linked')!.querySelector('input') as HTMLInputElement
    expect(input.readOnly).toBe(true)
    unmount()
  })
})
