/**
 * AnIsoURenderer: what the parity snapshot does not cover.
 *
 * The rows, options, default gates and plain writes of every renderer page are
 * frozen by rendererSectionParity.test.tsx. This file adds:
 *   - the inherited clip-cap rows do not show on anisou;
 *   - disc scale / thickness are disabled while `drawdisc` is off.
 */

import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { mountTree } from '@renderer/__test__/helpers/testHarness'
import type { GenericPropEntry } from '@renderer/worker/shared/genericProps'

void React

// The common page's Material row fetches names through useCueMol.
vi.mock('@renderer/hooks/cuemol/useCueMol', () => ({
  useCueMol: () => ({ cm: null, cueMolReady: false }),
}))

import { SchemaSection } from '@renderer/features/inspector/SchemaSection'
import { ANISOU_SECTIONS } from '@renderer/features/inspector/schema/anisou'
import { RENDERER_COMMON_SECTIONS } from '@renderer/features/inspector/schema/common'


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

describe('the clip cap rows of Basic settings', () => {
  // anisou inherits both cap properties from BallStickRenderer but draws no
  // cap. The mode is `solid`, so a gate on the mode row alone would still let
  // the colour row through.
  it('show on ballstick and not on anisou, which exposes the same properties', () => {
    const capEntries = [
      entry({ key: 'clip_cap_mode', type: 'enum', value: 'solid', enumdef: ['surface', 'solid', 'off'] }),
      entry({ key: 'clip_cap_color', type: 'object<AbstractColor>', value: '#FFFFFF' }),
    ]
    const labels = (rendererType: string) => {
      const { container, unmount } = mountTree(
        <SchemaSection
          section={RENDERER_COMMON_SECTIONS[0]}
          entries={capEntries}
          rendererType={rendererType}
          sceneId={1}
          nodeId={100}
          onSet={vi.fn()}
          onReset={vi.fn()}
        />,
      )
      const found = ['Clip cap', 'Clip cap color'].filter((l) => rowByLabel(container, l) !== null)
      unmount()
      return found
    }
    expect(labels('ballstick')).toEqual(['Clip cap', 'Clip cap color'])
    expect(labels('anisou')).toEqual([])
  })
})

describe('the anisotropic-displacement section', () => {

  it('disables scale and thickness while drawdisc is off', () => {
    const off = [
      entry({ key: 'drawdisc', type: 'boolean', value: false }),
      entry({ key: 'discscale', type: 'real', value: 1.1 }),
      entry({ key: 'discthick', type: 'real', value: 0.1 }),
    ]
    const { container, unmount } = mountTree(
      <SchemaSection
        section={ANISOU_SECTIONS[1]}
        entries={off}
        rendererType="anisou"
        sceneId={1}
        nodeId={100}
        onSet={vi.fn()}
        onReset={vi.fn()}
      />,
    )
    const scaleArrow = rowByLabel(container, 'Disc scale')!.querySelector(
      '.h3-form-drag-arrow-right',
    ) as HTMLButtonElement
    expect(scaleArrow.disabled).toBe(true)
    const thickArrow = rowByLabel(container, 'Disc thickness')!.querySelector(
      '.h3-form-drag-arrow-right',
    ) as HTMLButtonElement
    expect(thickArrow.disabled).toBe(true)
    unmount()
  })
})
