/**
 * Object-common page wiring contract (UXP `object-propdlg` "Common" tab port).
 *
 * Pins the observable behaviour of the object-common inspector page (rows as
 * data now, mounted through PropertiesTab):
 *   - PropertiesTab shows this page, not the renderer one, for an object;
 *   - renders Name / Selection / Visible / Locked / Linked rows only for the
 *     properties present on the inspected object (Selection only on MolCoord);
 *   - Linked (`src`) is read-only.
 */

import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { mountTree } from '@renderer/__test__/helpers/testHarness'
import { entry, rowByLabel } from '@renderer/__test__/helpers/inspectorRows'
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

import { PropertiesTab } from '@renderer/features/inspector/PropertiesTab'

/** Object property entries: Name, Visible, Locked, Linked (read-only src). */
function objectEntries(): GenericPropEntry[] {
  return [
    entry({ key: 'name', type: 'string', value: '1CRN' }),
    entry({ key: 'visible', type: 'boolean', value: true }),
    entry({ key: 'locked', type: 'boolean', value: false }),
    entry({ key: 'src', type: 'string', value: '/data/1crn.pdb', readonly: true }),
  ]
}

describe('the object-common page', () => {
  it('renders Name / Visible / Locked / Linked (read-only) rows; no Selection without sel', () => {
    const { container, unmount } = mountTree(
      <PropertiesTab
        entries={objectEntries()}
        rendererType="MolCoord"
        isObject
        sceneId={1}
        onSet={vi.fn()}
        onReset={vi.fn()}
      />,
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
