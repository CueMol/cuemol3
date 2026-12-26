/**
 * Direct-surface (DirectSurfRenderer): what the parity snapshot does not cover.
 *
 * The rows, options, default gates and plain writes of every renderer page are
 * frozen by rendererSectionParity.test.tsx. This file adds:
 *   - "Line/Point size" is enabled in the line / point draw modes.
 */

import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { mountTree } from '@renderer/__test__/helpers/testHarness'
import type { GenericPropEntry } from '@renderer/worker/shared/genericProps'

void React

// rendererPropSections imports sibling sections (e.g. the atomintr page)
// whose rows pull in useCueMol and the colour leaf; stub both so the registry
// import collects without the real worker / ColorPicker context.
vi.mock('@renderer/hooks/cuemol/useCueMol', () => ({
  useCueMol: () => ({ cm: null, cueMolReady: false }),
}))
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
import { DSURFACE_SECTIONS } from '@renderer/features/inspector/schema/dsurface'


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

function mainEntries(drawmode = 'line'): GenericPropEntry[] {
  return [
    entry({
      key: 'drawmode',
      type: 'enum',
      value: drawmode,
      enumdef: ['fill', 'line', 'point'],
    }),
    entry({ key: 'width', type: 'real', value: 1.2 }),
    entry({ key: 'surftype', type: 'enum', value: 'ses', enumdef: ['vdw', 'sas', 'ses'] }),
    entry({ key: 'detail', type: 'integer', value: 6 }),
  ]
}

describe('the direct-surface Surface section', () => {

  it('enables the Line/Point size row in line / point draw modes', () => {
    const { container, unmount } = mountTree(
      <SchemaSection
        section={DSURFACE_SECTIONS[0]}
        entries={mainEntries('line')}
        rendererType="dsurface"
        sceneId={1}
        nodeId={100}
        onSet={vi.fn()}
        onReset={vi.fn()}
      />,
    )
    const drag = rowByLabel(container, 'Line/Point size')!.querySelector('.h3-form-drag')!
    expect(drag.classList.contains('h3-form-drag-disabled')).toBe(false)
    unmount()
  })
})
