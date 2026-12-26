/**
 * Renderer types without a page of their own: what the parity snapshot does not cover.
 *
 * The rows, options, default gates and plain writes of every renderer page are
 * frozen by rendererSectionParity.test.tsx. This file adds:
 *   - PropertiesTab shows the common page and nothing else: no placeholder, and no
 *     row borrowed from another type's page.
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

import { PropertiesTab } from '@renderer/features/inspector/PropertiesTab'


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

describe('PropertiesTab type-specific section dispatch', () => {
  const commonProps: Omit<
    React.ComponentProps<typeof PropertiesTab>,
    'rendererType' | 'entries'
  > = {
    onSet: vi.fn(),
    onReset: vi.fn(),
    sceneId: 1,
  }

  /** Accordion section header titles, in order. */
  function accordionTitles(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll('.insp-accordion-title')).map(
      (t) => t.textContent ?? '',
    )
  }

  it('shows no type-specific page for a renderer type that has none', () => {
    const { container, unmount } = mountTree(
      <PropertiesTab
        entries={[entry({ key: 'width', type: 'real', value: 1.2 })]}
        rendererType="no_such_renderer"
        {...commonProps}
      />,
    )
    // The common page and nothing else: a placeholder would claim settings
    // exist that do not. The `width` here belongs to the simple page, so it
    // is not shown either.
    expect(accordionTitles(container)).not.toContain('Simple')
    expect(rowByLabel(container, 'Line width')).toBeNull()
    unmount()
  })
})
