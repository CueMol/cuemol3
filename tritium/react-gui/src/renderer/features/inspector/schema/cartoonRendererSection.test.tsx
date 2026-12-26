/**
 * Cartoon (Ribbon2Renderer): what the parity snapshot does not cover.
 *
 * The rows, options, default gates and plain writes of every renderer page are
 * frozen by rendererSectionParity.test.tsx. This file adds:
 *   - gates the fixtures do not reach: anchor weight, "wavy" width smooth,
 *     "roundsquare" sharpness, and the arrow size without an arrow cap;
 *   - "Arrow height" shows the inverted basw percentage and commits it back, to
 *     both `ribhelix_head` / `ribhelix_tail` or to the single `sheethead`.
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

// Stub MolSelList (used by the anchor SelRow) to avoid the real picker's
// ThemeProvider / popover contexts in these unit tests.
vi.mock('@renderer/h3-kit/MolSelList/MolSelList', () => ({
  MolSelList: ({ selectedSel, onCommit, disabled }: any) => (
    <button data-disabled={String(!!disabled)} onClick={() => onCommit?.('newsel')}>
      {selectedSel}
    </button>
  ),
}))

import { SchemaSection } from '@renderer/features/inspector/SchemaSection'
import { CARTOON_SECTIONS } from '@renderer/features/inspector/schema/cartoon'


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

/** The right step arrow of a drag-numeric row (present only for DragNumericField). */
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

describe('the cartoon main page', () => {
  function mainEntries(anchorSelValue = ''): GenericPropEntry[] {
    return [
      entry({ key: 'axialdetail', type: 'integer', value: 8 }),
      entry({ key: 'smoothcolor', type: 'boolean', value: false }),
      entry({ key: 'pivotatom', type: 'string', value: '' }),
      entry({ key: 'start_captype', type: 'enum', value: 'flat', enumdef: ['sphere', 'flat', 'none'] }),
      entry({ key: 'end_captype', type: 'enum', value: 'flat', enumdef: ['sphere', 'flat', 'none'] }),
      entry({ key: 'anchor_sel', type: 'object<MolSelection>', value: anchorSelValue }),
      entry({ key: 'anchor_weight', type: 'real', value: 10 }),
    ]
  }

  it('disables the anchor weight when no anchor selection is set, enables it otherwise', () => {
    const off = mountTree(
      <SchemaSection section={CARTOON_SECTIONS[0]} rendererType="cartoon" entries={mainEntries('')} onSet={vi.fn()} onReset={vi.fn()} sceneId={1} />,
    )
    expect(dragArrow(rowByLabel(off.container, 'Anchor weight')!)!.disabled).toBe(true)
    off.unmount()

    const on = mountTree(
      <SchemaSection section={CARTOON_SECTIONS[0]} rendererType="cartoon" entries={mainEntries('A.*')} onSet={vi.fn()} onReset={vi.fn()} sceneId={1} />,
    )
    expect(dragArrow(rowByLabel(on.container, 'Anchor weight')!)!.disabled).toBe(false)
    on.unmount()
  })
})

describe('the cartoon helix page (cylinder deck)', () => {
  function cylEntries(opts: { mode?: string; sectType?: string } = {}): GenericPropEntry[] {
    return [
      entry({ key: 'helix_ribbon', type: 'boolean', value: false }),
      entry({ key: 'helix_smooth', type: 'real', value: 3 }),
      entry({ key: 'helix_extend', type: 'real', value: 0.5 }),
      sectEntry('helix.type', opts.sectType ?? 'elliptical'),
      entry({ key: 'helix.detail', type: 'integer', value: 16 }),
      entry({ key: 'helix.tuber', type: 'real', value: 1 }),
      entry({ key: 'helix.sharp', type: 'real', value: 0.4 }),
      entry({
        key: 'helix_width_mode',
        type: 'enum',
        value: opts.mode ?? 'average',
        enumdef: ['const', 'average', 'wavy'],
      }),
      entry({ key: 'helix_wplus', type: 'real', value: 0.2 }),
      entry({ key: 'helix_wsmooth', type: 'real', value: 2 }),
    ]
  }
  const render = (opts = {}) =>
    mountTree(
      <SchemaSection section={CARTOON_SECTIONS[1]} rendererType="cartoon" entries={cylEntries(opts)} onSet={vi.fn()} onReset={vi.fn()} sceneId={1} />,
    )

  it('does not gate Add width, gates Width smooth to "wavy" only', () => {
    const avg = render({ mode: 'average' })
    expect(dragArrow(rowByLabel(avg.container, 'Add width')!)!.disabled).toBe(false)
    expect(dragArrow(rowByLabel(avg.container, 'Width smooth')!)!.disabled).toBe(true)
    avg.unmount()

    const wavy = render({ mode: 'wavy' })
    expect(dragArrow(rowByLabel(wavy.container, 'Width smooth')!)!.disabled).toBe(false)
    wavy.unmount()
  })

  it('enables Sharpness only for the "roundsquare" section type', () => {
    const ell = render({ sectType: 'elliptical' })
    expect(dragArrow(rowByLabel(ell.container, 'Sharpness')!)!.disabled).toBe(true)
    ell.unmount()

    const rs = render({ sectType: 'roundsquare' })
    expect(dragArrow(rowByLabel(rs.container, 'Sharpness')!)!.disabled).toBe(false)
    rs.unmount()
  })
})

describe('the cartoon helix page (ribbon deck)', () => {
  function ribEntries(headType = 'arrow'): GenericPropEntry[] {
    return [
      entry({ key: 'helix_ribbon', type: 'boolean', value: true }),
      sectEntry('ribhelix.type', 'elliptical'),
      entry({ key: 'ribhelix.detail', type: 'integer', value: 8 }),
      entry({ key: 'ribhelix.width', type: 'real', value: 1.2 }),
      entry({ key: 'ribhelix.tuber', type: 'real', value: 1 }),
      entry({ key: 'ribhelix.sharp', type: 'real', value: 0.4 }),
      jctTypeEntry('ribhelix_head.type', headType),
      entry({ key: 'ribhelix_head.gamma', type: 'real', value: 2.2 }),
      entry({ key: 'ribhelix_head.basw', type: 'real', value: 0.5 }),
      entry({ key: 'ribhelix_head.arrow', type: 'real', value: 1.8 }),
      jctTypeEntry('ribhelix_tail.type', headType),
      entry({ key: 'ribhelix_tail.gamma', type: 'real', value: 2.2 }),
      entry({ key: 'ribhelix_tail.basw', type: 'real', value: 0.5 }),
      entry({ key: 'ribhelix_tail.arrow', type: 'real', value: 1.8 }),
    ]
  }

  it('shows the inverted basw percentage for Arrow height and commits it back (both head+tail)', () => {
    const onSetMany = vi.fn()
    const { container, unmount } = mountTree(
      <SchemaSection section={CARTOON_SECTIONS[1]} rendererType="cartoon" entries={ribEntries('arrow')} onSet={vi.fn()} onSetMany={onSetMany} onReset={vi.fn()} sceneId={1} />,
    )
    const row = rowByLabel(container, 'Arrow height')!
    // basw 0.5 -> (1 - 0.5) * 100 = 50 %
    expect(row.querySelector('.h3-form-drag-value')!.textContent).toContain('50')
    pressStepArrow(dragArrow(row)!)
    // 50 + 10 = 60 % -> basw = (100 - 60) / 100 = 0.4 for both head and tail
    expect(onSetMany).toHaveBeenCalledWith([
      { key: 'ribhelix_head.basw', valueType: 'real', value: 0.4 },
      { key: 'ribhelix_tail.basw', valueType: 'real', value: 0.4 },
    ])
    unmount()
  })

  it('disables Arrow height/width unless the cap type is "arrow"', () => {
    const { container, unmount } = mountTree(
      <SchemaSection section={CARTOON_SECTIONS[1]} rendererType="cartoon" entries={ribEntries('smooth')} onSet={vi.fn()} onSetMany={vi.fn()} onReset={vi.fn()} sceneId={1} />,
    )
    expect(dragArrow(rowByLabel(container, 'Arrow height')!)!.disabled).toBe(true)
    expect(dragArrow(rowByLabel(container, 'Arrow width')!)!.disabled).toBe(true)
    unmount()
  })
})

describe('the cartoon sheet page', () => {
  function sheetEntries(): GenericPropEntry[] {
    return [
      entry({ key: 'sheet_smooth', type: 'real', value: 2 }),
      sectEntry('sheet.type', 'elliptical'),
      entry({ key: 'sheet.detail', type: 'integer', value: 8 }),
      entry({ key: 'sheet.tuber', type: 'real', value: 1 }),
      entry({ key: 'sheet.sharp', type: 'real', value: 0.4 }),
      entry({ key: 'sheet.width', type: 'real', value: 1.2 }),
      entry({ key: 'sheet_wsmooth', type: 'real', value: 5 }),
      jctTypeEntry('sheethead.type', 'arrow'),
      entry({ key: 'sheethead.gamma', type: 'real', value: 2.2 }),
      entry({ key: 'sheethead.basw', type: 'real', value: 0.5 }),
      entry({ key: 'sheethead.arrow', type: 'real', value: 1.8 }),
    ]
  }

  it('commits the single sheethead.basw via onSet (not onSetMany)', () => {
    const onSet = vi.fn()
    const { container, unmount } = mountTree(
      <SchemaSection section={CARTOON_SECTIONS[2]} rendererType="cartoon" entries={sheetEntries()} onSet={onSet} onSetMany={vi.fn()} onReset={vi.fn()} sceneId={1} />,
    )
    pressStepArrow(dragArrow(rowByLabel(container, 'Arrow height')!)!)
    // 50 % + 10 -> 60 % -> basw 0.4
    expect(onSet).toHaveBeenCalledWith('sheethead.basw', 'real', 0.4)
    unmount()
  })
})
