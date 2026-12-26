/**
 * NARenderer ("nucl"): what the parity snapshot does not cover.
 *
 * The rows, options, default gates and plain writes of every renderer page are
 * frozen by rendererSectionParity.test.tsx. This file adds:
 *   - Base size and Base thick are one pair: the thickness is shown as a
 *     percentage of the size and committed back as an absolute value, and
 *     resizing rescales it so that percentage holds.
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
import { NUCL_SECTIONS } from '@renderer/features/inspector/schema/nucl'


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

/** The six nucl-specific base-rendering properties. */
function baseEntries(over?: Partial<Record<string, unknown>>): GenericPropEntry[] {
  const v = (k: string, fallback: unknown) =>
    over && k in over ? over[k] : fallback
  return [
    entry({ key: 'show_tube', type: 'boolean', value: v('show_tube', true) as boolean }),
    entry({ key: 'show_basepair', type: 'boolean', value: true }),
    entry({
      key: 'base_type',
      type: 'enum',
      value: 'basepair',
      enumdef: ['basepair', 'simple1', 'detail1', 'detail2'],
    }),
    entry({ key: 'base_detail', type: 'integer', value: 3 }),
    entry({ key: 'base_size', type: 'real', value: v('base_size', 0.5) as number }),
    entry({ key: 'base_thick', type: 'real', value: v('base_thick', 0.5) as number }),
  ]
}

/** Find the property row (.h3-form-prop-row) whose label text matches. */
function rowByLabel(container: HTMLElement, label: string): HTMLElement | null {
  const lab = Array.from(container.querySelectorAll('.h3-form-field-label')).find(
    (l) => l.textContent === label,
  )
  return lab ? (lab.closest('.h3-form-prop-row') as HTMLElement) : null
}

describe('the nucl base page', () => {

  it('shows base_thick as a percentage of base_size', () => {
    const { container, unmount } = mountTree(
      <SchemaSection
        section={NUCL_SECTIONS[0]}
        rendererType="nucl"
        entries={baseEntries({ base_size: 1.0, base_thick: 0.5 })}
        onSet={vi.fn()}
        onReset={vi.fn()}
        sceneId={1}
      />,
    )
    const thickRow = rowByLabel(container, 'Base thick')!
    // 0.5 * 100 / 1.0 = 50.0 %
    expect(thickRow.querySelector('.h3-form-drag-value')!.textContent).toContain('50.0')
    expect(thickRow.querySelector('.h3-form-drag-unit')!.textContent).toBe('%')
    unmount()
  })

  it('rescales base_thick with base_size so its percentage stays put', () => {
    // base_thick is an absolute the row shows as a percentage of base_size, so
    // resizing the base without it would leave a thickness reading as more
    // than 100 % of a base it no longer fits.
    const onSetMany = vi.fn()
    const { container, unmount } = mountTree(
      <SchemaSection
        section={NUCL_SECTIONS[0]}
        rendererType="nucl"
        entries={baseEntries({ base_size: 1.0, base_thick: 0.5 })}
        onSet={vi.fn()}
        onSetMany={onSetMany}
        onReset={vi.fn()}
        sceneId={1}
      />,
    )
    const incr = rowByLabel(container, 'Base size')!.querySelector(
      '.h3-form-drag-arrow-right',
    ) as HTMLButtonElement
    pressStepArrow(incr)
    // 1.0 + step 0.1 -> 1.1, so the thickness scales 0.5 -> 0.55 and both
    // land in one undo step. 0.55 / 1.1 is still the 50 % it displayed.
    expect(onSetMany).toHaveBeenCalledTimes(1)
    const writes = onSetMany.mock.calls[0][0]
    expect(writes[0]).toMatchObject({ key: 'base_size', valueType: 'real' })
    expect(writes[0].value).toBeCloseTo(1.1, 5)
    expect(writes[1]).toMatchObject({ key: 'base_thick', valueType: 'real' })
    expect(writes[1].value).toBeCloseTo(0.55, 5)
    expect((writes[1].value * 100) / writes[0].value).toBeCloseTo(50, 5)
    unmount()
  })

  it('commits base_thick back as an absolute value (pct * size / 100)', () => {
    const onSet = vi.fn()
    const { container, unmount } = mountTree(
      <SchemaSection
        section={NUCL_SECTIONS[0]}
        rendererType="nucl"
        entries={baseEntries({ base_size: 1.0, base_thick: 0.5 })}
        onSet={onSet}
        onReset={vi.fn()}
        sceneId={1}
      />,
    )
    const incr = rowByLabel(container, 'Base thick')!.querySelector(
      '.h3-form-drag-arrow-right',
    ) as HTMLButtonElement
    pressStepArrow(incr)
    // 50 % + step 10 -> 60 %, written back as 60 * 1.0 / 100 = 0.6.
    expect(onSet).toHaveBeenCalledWith('base_thick', 'real', 0.6)
    unmount()
  })
})
