/**
 * Ribbon (RibbonRenderer): what the parity snapshot does not cover.
 *
 * The rows, options, default gates and plain writes of every renderer page are
 * frozen by rendererSectionParity.test.tsx. This file adds:
 *   - section sharpness is enabled for roundsquare / fancy1 only;
 *   - "Head arrow height" shows the inverted basw percentage and commits it back.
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
// Stub the colour field's picker (ThemeProvider / popover contexts) in unit tests.
vi.mock('@renderer/h3-kit/colorpicker/CueColorField', () => ({
  CueColorField: ({ value, disabled }: any) => (
    <button data-disabled={String(!!disabled)}>{value}</button>
  ),
}))

import { SchemaSection } from '@renderer/features/inspector/SchemaSection'
import { RIBBON_SECTIONS } from '@renderer/features/inspector/schema/ribbon'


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

function dragArrow(row: HTMLElement): HTMLButtonElement | null {
  return row.querySelector('.h3-form-drag-arrow-right') as HTMLButtonElement | null
}

const sectEntry = (key: string, value: string) =>
  entry({
    key,
    type: 'enum',
    value,
    enumdef: ['elliptical', 'roundsquare', 'rectangle', 'fancy1'],
  })
const jctTypeEntry = (key: string, value: string) =>
  entry({ key, type: 'enum', value, enumdef: ['smooth', 'arrow', 'flat'] })

describe('the ribbon helix page', () => {
  function helixEntries(opts: { sectType?: string; useBack?: boolean; headType?: string } = {}): GenericPropEntry[] {
    return [
      sectEntry('helix.type', opts.sectType ?? 'elliptical'),
      entry({ key: 'helix_usebackcol', type: 'boolean', value: opts.useBack ?? false }),
      entry({ key: 'helix_backcol', type: 'object<AbstractColor>', value: '#ffffff' }),
      entry({ key: 'helix.width', type: 'real', value: 0.2 }),
      entry({ key: 'helix.tuber', type: 'real', value: 6 }),
      entry({ key: 'helix.sharp', type: 'real', value: 0.4 }),
      entry({ key: 'helix_smooth', type: 'real', value: 0 }),
      jctTypeEntry('helixhead.type', opts.headType ?? 'arrow'),
      entry({ key: 'helixhead.gamma', type: 'real', value: 2.2 }),
      entry({ key: 'helixhead.basw', type: 'real', value: 0.5 }),
      entry({ key: 'helixhead.arrow', type: 'real', value: 1.8 }),
      jctTypeEntry('helixtail.type', 'smooth'),
      entry({ key: 'helixtail.gamma', type: 'real', value: 2.2 }),
      entry({ key: 'helixtail.basw', type: 'real', value: 0.5 }),
      entry({ key: 'helixtail.arrow', type: 'real', value: 1.8 }),
    ]
  }
  const render = (opts = {}) =>
    mountTree(
      <SchemaSection section={RIBBON_SECTIONS[1]} rendererType="ribbon" entries={helixEntries(opts)} onSet={vi.fn()} onReset={vi.fn()} sceneId={1} />,
    )

  it('enables Sharpness only for roundsquare / fancy1', () => {
    const ell = render({ sectType: 'elliptical' })
    expect(dragArrow(rowByLabel(ell.container, 'Sharpness')!)!.disabled).toBe(true)
    ell.unmount()
    const fancy = render({ sectType: 'fancy1' })
    expect(dragArrow(rowByLabel(fancy.container, 'Sharpness')!)!.disabled).toBe(false)
    fancy.unmount()
  })

  it('shows the inverted basw percentage for Head arrow height and commits it back', () => {
    const onSet = vi.fn()
    const { container, unmount } = mountTree(
      <SchemaSection section={RIBBON_SECTIONS[1]} rendererType="ribbon" entries={helixEntries({ headType: 'arrow' })} onSet={onSet} onReset={vi.fn()} sceneId={1} />,
    )
    const row = rowByLabel(container, 'Head arrow height')!
    // basw 0.5 -> (1 - 0.5) * 100 = 50 %
    expect(row.querySelector('.h3-form-drag-value')!.textContent).toContain('50')
    pressStepArrow(dragArrow(row)!)
    // 50 + 10 = 60 % -> basw = (100 - 60) / 100 = 0.4
    expect(onSet).toHaveBeenCalledWith('helixhead.basw', 'real', 0.4)
    unmount()
  })
})
