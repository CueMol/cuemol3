/**
 * CPKRenderer: what the parity snapshot does not cover.
 *
 * The rows, options, default gates and plain writes of every renderer page are
 * frozen by rendererSectionParity.test.tsx. This file adds:
 *   - a realtime commit carries whether the property was at its default before the
 *     edit, so undo can restore that.
 */

import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { mountTree, pressStepArrow } from '@renderer/__test__/helpers/testHarness'
import type { GenericPropEntry } from '@renderer/worker/shared/genericProps'

void React

// The common page's Material row fetches names through useCueMol.
vi.mock('@renderer/hooks/cuemol/useCueMol', () => ({
  useCueMol: () => ({ cm: null, cueMolReady: false }),
}))

import { SchemaSection } from '@renderer/features/inspector/SchemaSection'
import { CPK_SECTIONS } from '@renderer/features/inspector/schema/cpk'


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

/** Find the property row (.h3-form-prop-row) whose label text matches. */
function rowByLabel(container: HTMLElement, label: string): HTMLElement | null {
  const lab = Array.from(container.querySelectorAll('.h3-form-field-label')).find(
    (l) => l.textContent === label,
  )
  return lab ? (lab.closest('.h3-form-prop-row') as HTMLElement) : null
}

describe('the CPK Atom radii section', () => {

  it('threads the pre-edit default flag into a realtime commit', () => {
    const onSet = vi.fn()
    const { container, unmount } = mountTree(
      <SchemaSection
        section={CPK_SECTIONS[0]}
        entries={[
          entry({ key: 'vdwr_C', type: 'real', value: 1.7, hasdefault: true, isdefault: true }),
        ]}
        rendererType="cpk"
        sceneId={1}
        nodeId={100}
        onSet={onSet}
        onReset={vi.fn()}
      />,
    )
    const incr = rowByLabel(container, 'Carbon')!.querySelector(
      '.h3-form-drag-arrow-right',
    ) as HTMLButtonElement
    pressStepArrow(incr)
    // The prop was default before the edit; the commit carries that so undo
    // reverts the default state, not just the value.
    expect(onSet).toHaveBeenCalledWith('vdwr_C', 'real', 1.75, {
      mode: 'commit',
      originalValue: 1.7,
      originalWasDefault: true,
    })
    unmount()
  })
})
