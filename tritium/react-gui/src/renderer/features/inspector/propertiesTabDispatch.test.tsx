/**
 * @file features/inspector/propertiesTabDispatch.test.tsx
 * @description Which page PropertiesTab shows for a target, where the parity
 * snapshot (rendererSectionParity.test.tsx) has no fixture:
 *   - a renderer group (`*group`) inherits the whole Renderer property set in
 *     C++ but draws nothing, so only Name / Visible / Locked are shown and the
 *     inherited knobs stay hidden;
 *   - a renderer type without a page of its own shows the common page only: no
 *     placeholder, and no row borrowed from another type's page;
 *   - Scene.name is a read-only C++ property (the worker reports
 *     `readonly: true`), yet the Scene page presents it as editable (the write
 *     is routed through Scene::setName by setGenericProp). The override is
 *     scene-only: a non-scene node with a read-only name stays read-only.
 */

import React, { act } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { mountTree } from '@renderer/__test__/helpers/testHarness'
import type { GenericPropEntry } from '@renderer/worker/shared/genericProps'

void React

// The common page's Material row and the Scene page's Legacy mode switch read
// through useCueMol.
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

function mount(rendererType: string, entries: GenericPropEntry[]) {
  return mountTree(
    <PropertiesTab
      entries={entries}
      rendererType={rendererType}
      onSet={vi.fn()}
      onReset={vi.fn()}
      sceneId={1}
      nodeId={50}
    />,
  )
}

function labels(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('.h3-form-field-label')).map(
    (l) => l.textContent ?? '',
  )
}

function accordionTitles(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('.insp-accordion-title')).map(
    (t) => t.textContent ?? '',
  )
}

/**
 * Expand the named section if it is currently collapsed, so its body is
 * mounted. A no-op on the Scene page, whose sections are flat and always
 * expanded; the renderer pages still collapse all but the open one.
 */
function ensureExpanded(container: HTMLElement, title: string): void {
  const section = Array.from(container.querySelectorAll('.insp-accordion')).find(
    (s) => s.querySelector('.insp-accordion-title')?.textContent === title,
  )
  if (section && !section.classList.contains('expanded')) {
    act(() => (section.querySelector('.insp-accordion-header') as HTMLElement).click())
  }
}

/** A name entry carrying the honest C++ read-only flag of Scene.name. */
const readonlyName = (value: string) =>
  entry({ key: 'name', type: 'string', value, readonly: true })

/** Find the rendered Name <input> by its value. */
function nameInput(container: HTMLElement, value: string): HTMLInputElement | undefined {
  return Array.from(container.querySelectorAll('input')).find(
    (i) => (i as HTMLInputElement).value === value,
  ) as HTMLInputElement | undefined
}

describe('PropertiesTab page dispatch', () => {
  it('shows only Name / Visible / Locked for a renderer group; hides edge lines, opacity, material and the placeholder', () => {
    // The inherited-Renderer property dump a live `*group` produces.
    const { container, unmount } = mount('*group', [
      entry({ key: 'name', type: 'string', value: 'group1' }),
      entry({ key: 'visible', type: 'boolean', value: true }),
      entry({ key: 'locked', type: 'boolean', value: false }),
      // Dead inherited knobs that must stay hidden:
      entry({ key: 'alpha', type: 'real', value: 1 }),
      entry({ key: 'material', type: 'string', value: '' }),
      entry({ key: 'egtype', type: 'enum', value: 'none', enumdef: ['none', 'edges'] }),
      entry({ key: 'eglinew', type: 'real', value: 0.02 }),
      entry({ key: 'egcolor', type: 'object<AbstractColor>', value: '#000000' }),
      entry({ key: 'ui_collapsed', type: 'boolean', value: false }),
    ])
    expect(accordionTitles(container)).toEqual(['Basic settings'])
    const shown = labels(container)
    expect(shown).toContain('Name')
    expect(shown).toContain('Visible')
    expect(shown).toContain('Locked')
    for (const dead of ['Opacity', 'Material', 'Edge type', 'Width', 'Color']) {
      expect(shown).not.toContain(dead)
    }
    // No type-section placeholder either.
    expect(container.textContent).not.toContain('Renderer settings')
    expect(container.textContent).not.toContain('Not implemented yet')
    unmount()
  })

  it('shows no type-specific page for a renderer type that has none', () => {
    const { container, unmount } = mount('no_such_renderer', [
      entry({ key: 'width', type: 'real', value: 1.2 }),
    ])
    // The common page and nothing else: a placeholder would claim settings
    // exist that do not. The `width` here belongs to the simple page, so it
    // is not shown either.
    expect(accordionTitles(container)).not.toContain('Simple')
    expect(labels(container)).not.toContain('Line width')
    unmount()
  })

  it('renders the Scene Name field editable even though the entry is readonly', () => {
    const { container, unmount } = mount('Scene', [readonlyName('My Scene')])
    ensureExpanded(container, 'Basic settings')
    const input = nameInput(container, 'My Scene')
    expect(input).toBeDefined()
    expect(input!.readOnly).toBe(false)
    unmount()
  })

  it('leaves a non-scene readonly name field read-only (override is scene-only)', () => {
    const { container, unmount } = mount('ribbon', [readonlyName('rend1')])
    ensureExpanded(container, 'Basic settings')
    const input = nameInput(container, 'rend1')
    expect(input).toBeDefined()
    expect(input!.readOnly).toBe(true)
    unmount()
  })
})
