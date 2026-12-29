/**
 * Contour (MapMeshRenderer): what the parity snapshot does not cover.
 *
 * The rows, options, default gates and plain writes of every renderer page are
 * frozen by rendererSectionParity.test.tsx. This file adds:
 *   - "Center update" maps the `autoupdate` / `dragupdate` pair both ways;
 *   - "Limit display by": turning it off clears `bndry_molname` + `bndry_sel`
 *     together, turning it on commits the first available molecule; Target /
 *     Selection / Distance follow it, and Target lists molecules only.
 *   - The isosurf page shares these rows, so they are tested here only.
 */

import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { mountTree, flushPromises } from '@renderer/__test__/helpers/testHarness'
import { entry, rowByLabel, selectValue } from '@renderer/__test__/helpers/inspectorRows'
import { SEM_ADDED, SEM_OBJECT, SEM_PROPCHG } from '@renderer/event'
import type { GenericPropEntry } from '@renderer/worker/shared/genericProps'

void React

// Mutable cm holder: most tests run with cm=null (the name list stays empty);
// the tests that exercise the molecule target set a stub cm that resolves
// `listSceneObjects` to one MolCoord object.
const state = vi.hoisted(() => ({ cm: null as unknown }))

vi.mock('@renderer/hooks/cuemol/useCueMol', () => ({
  useCueMol: () => ({ cm: state.cm, cueMolReady: !!state.cm }),
}))

// Stub MolSelList (used by the Selection SelRow) to avoid the real picker's
// ThemeProvider / hit-count dependencies.
vi.mock('@renderer/h3-kit/MolSelList/MolSelList', () => ({
  MolSelList: ({ selectedSel, onCommit, disabled }: any) => (
    <button data-testid="sel" data-disabled={String(!!disabled)} onClick={() => onCommit?.('newsel')}>
      {selectedSel}
    </button>
  ),
}))

import { SchemaSection } from '@renderer/features/inspector/SchemaSection'
import { CONTOUR_SECTIONS } from '@renderer/features/inspector/schema/map'


beforeEach(() => {
  state.cm = null
})
afterEach(() => {
  state.cm = null
})

/** Stub cm whose `listSceneObjects` resolves to one MolCoord object. Returns the event listeners it is given. */
function stubCmWithMol(name = 'molA') {
  const listeners: { srcMask: number; fire: (a: unknown) => void }[] = []
  state.cm = {
    invokeService: vi.fn((svc: string) =>
      svc === 'listSceneObjects'
        ? Promise.resolve({ objects: [{ uid: 1, name, className: 'MolCoord' }] })
        : Promise.resolve(undefined),
    ),
    addEventListener: vi.fn(async (_c: string, srcMask: number, _e: number, _s: number, fire: (a: unknown) => void) => {
      listeners.push({ srcMask, fire })
      return listeners.length
    }),
    removeEventListener: vi.fn(async () => undefined),
  }
  return listeners
}

/** The switch checkbox inside a labelled row. */
function switchIn(row: HTMLElement): HTMLInputElement {
  return row.querySelector('input[type="checkbox"]') as HTMLInputElement
}

function contourEntries(over?: {
  autoupdate?: boolean
  dragupdate?: boolean
  bndryMol?: string
  regionResolved?: string
}): GenericPropEntry[] {
  return [
    entry({ key: 'autoupdate', type: 'boolean', value: over?.autoupdate ?? true }),
    entry({ key: 'dragupdate', type: 'boolean', value: over?.dragupdate ?? false }),
    entry({ key: 'region_mode', type: 'enum', value: 'auto', enumdef: ['auto', 'box', 'full'] }),
    entry({ key: 'region_mode_resolved', type: 'string', value: over?.regionResolved ?? 'box', readonly: true }),
    entry({ key: 'lod', type: 'enum', value: 'auto', enumdef: ['auto', 'step1', 'step2', 'step4', 'step8'] }),
    entry({ key: 'lod_budget', type: 'integer', value: 2 }),
    entry({ key: 'zoom_refine', type: 'boolean', value: true }),
    entry({ key: 'width', type: 'real', value: 1.0 }),
    entry({ key: 'bufsize', type: 'integer', value: 100 }),
    entry({ key: 'use_pbc', type: 'boolean', value: true }),
    entry({ key: 'bndry_molname', type: 'string', value: over?.bndryMol ?? '' }),
    entry({ key: 'bndry_sel', type: 'object<MolSelection>', value: '' }),
    entry({ key: 'bndry_rng', type: 'real', value: 5.0 }),
  ]
}

describe('the contour page', () => {

  it('resets the autoupdate/dragupdate pair in one step', () => {
    const onSetMany = vi.fn()
    const onReset = vi.fn()
    const { container, unmount } = mountTree(
      <SchemaSection
        section={CONTOUR_SECTIONS[0]}
        rendererType="contour"
        entries={contourEntries().map((e) => ({ ...e, hasdefault: true, isdefault: false }))}
        onSet={vi.fn()}
        onSetMany={onSetMany}
        onReset={onReset}
        sceneId={1}
        nodeId={2}
      />,
    )
    const row = rowByLabel(container, 'Center update')!
    act(() => row.querySelector<HTMLButtonElement>('button')!.click())
    expect(onSetMany.mock.calls).toEqual([[[
      { key: 'autoupdate', op: 'reset' },
      { key: 'dragupdate', op: 'reset' },
    ]]])
    expect(onReset).not.toHaveBeenCalled()
    unmount()
  })

  it('lists a molecule loaded while the page is open, and ignores other property writes', async () => {
    const listeners = stubCmWithMol()
    const cm = state.cm as { invokeService: ReturnType<typeof vi.fn> }
    const { container, unmount } = mountTree(
      <SchemaSection
        section={CONTOUR_SECTIONS[0]}
        rendererType="contour"
        entries={contourEntries({ bndryMol: 'molA' })}
        onSet={vi.fn()}
        onSetMany={vi.fn()}
        onReset={vi.fn()}
        sceneId={1}
        nodeId={2}
      />,
    )
    await act(async () => { await flushPromises() })
    cm.invokeService.mockResolvedValue({ objects: [{ uid: 2, name: 'molB', className: 'MolCoord' }] })
    const onObject = listeners.find((l) => l.srcMask === SEM_OBJECT)!
    const fire = (args: unknown) =>
      act(async () => { onObject.fire(args); await new Promise((r) => setTimeout(r, 60)) })
    const names = () =>
      [...rowByLabel(container, 'Target')!.querySelectorAll('option')].map((o) => o.value)

    await fire({ evtType: SEM_PROPCHG, obj: { propname: 'sel' } })
    expect(names()).toEqual(['molA'])
    await fire({ evtType: SEM_ADDED, obj: {} })
    expect(names()).toEqual(['molA', 'molB'])
    unmount()
  })

  it('writes the autoupdate/dragupdate pair in one step for each Center-update choice', () => {
    const onSetMany = vi.fn()
    const { container, unmount } = mountTree(
      <SchemaSection
        section={CONTOUR_SECTIONS[0]}
        rendererType="contour"
        entries={contourEntries({ autoupdate: true, dragupdate: false })}
        onSet={vi.fn()}
        onSetMany={onSetMany}
        onReset={vi.fn()}
        sceneId={1}
        nodeId={2}
      />,
    )
    const select = rowByLabel(container, 'Center update')!.querySelector('select') as HTMLSelectElement
    expect(select.value).toBe('auto')

    selectValue(select, 'drag')
    expect(onSetMany).toHaveBeenLastCalledWith([
      { key: 'autoupdate', valueType: 'boolean', value: true },
      { key: 'dragupdate', valueType: 'boolean', value: true },
    ])

    selectValue(select, 'none')
    expect(onSetMany).toHaveBeenLastCalledWith([
      { key: 'autoupdate', valueType: 'boolean', value: false },
      { key: 'dragupdate', valueType: 'boolean', value: false },
    ])
    unmount()
  })

  it('derives the Center-update display from the boolean pair (drag)', () => {
    const { container, unmount } = mountTree(
      <SchemaSection
        section={CONTOUR_SECTIONS[0]}
        rendererType="contour"
        entries={contourEntries({ autoupdate: true, dragupdate: true })}
        onSet={vi.fn()}
        onSetMany={vi.fn()}
        onReset={vi.fn()}
        sceneId={1}
        nodeId={2}
      />,
    )
    const select = rowByLabel(container, 'Center update')!.querySelector('select') as HTMLSelectElement
    expect(select.value).toBe('drag')
    unmount()
  })

  it('clears target + selection in one step when "Limit display by" is turned off', () => {
    const onSetMany = vi.fn()
    const { container, unmount } = mountTree(
      <SchemaSection
        section={CONTOUR_SECTIONS[0]}
        rendererType="contour"
        entries={contourEntries({ bndryMol: 'molX' })}
        onSet={vi.fn()}
        onSetMany={onSetMany}
        onReset={vi.fn()}
        sceneId={1}
        nodeId={2}
      />,
    )
    act(() => switchIn(rowByLabel(container, 'Limit display by')!).click())
    expect(onSetMany).toHaveBeenCalledWith([
      { key: 'bndry_molname', valueType: 'string', value: '' },
      { key: 'bndry_sel', valueType: 'object<MolSelection>', value: '' },
    ])
    unmount()
  })

  it('commits the first molecule as the target when "Limit display by" is turned on', async () => {
    stubCmWithMol('molA')
    const onSet = vi.fn()
    const { container, unmount } = mountTree(
      <SchemaSection
        section={CONTOUR_SECTIONS[0]}
        rendererType="contour"
        entries={contourEntries({ bndryMol: '' })}
        onSet={onSet}
        onReset={vi.fn()}
        sceneId={1}
        nodeId={2}
      />,
    )
    await act(async () => {
      await flushPromises()
    })
    act(() => switchIn(rowByLabel(container, 'Limit display by')!).click())
    expect(onSet).toHaveBeenCalledWith('bndry_molname', 'string', 'molA')
    unmount()
  })

  it('lets the Limit toggle turn on even with no molecule available (no dead-lock)', () => {
    // cm is null -> the molecule list is empty; the toggle must still turn on so
    // the Target selector becomes usable once a molecule appears.
    const { container, unmount } = mountTree(
      <SchemaSection section={CONTOUR_SECTIONS[0]} rendererType="contour" entries={contourEntries({ bndryMol: '' })} onSet={vi.fn()} onReset={vi.fn()} sceneId={1} nodeId={2} />,
    )
    const toggle = switchIn(rowByLabel(container, 'Limit display by')!)
    expect(toggle.checked).toBe(false)
    expect((rowByLabel(container, 'Target')!.querySelector('select') as HTMLSelectElement).disabled).toBe(true)
    act(() => toggle.click())
    expect(switchIn(rowByLabel(container, 'Limit display by')!).checked).toBe(true)
    expect((rowByLabel(container, 'Target')!.querySelector('select') as HTMLSelectElement).disabled).toBe(false)
    unmount()
  })

  it('enables Target / Selection / Distance when a target is set', () => {
    const { container, unmount } = mountTree(
      <SchemaSection
        section={CONTOUR_SECTIONS[0]}
        rendererType="contour"
        entries={contourEntries({ bndryMol: 'molX' })}
        onSet={vi.fn()}
        onReset={vi.fn()}
        sceneId={1}
        nodeId={2}
      />,
    )
    expect((rowByLabel(container, 'Target')!.querySelector('select') as HTMLSelectElement).disabled).toBe(false)
    expect(
      (rowByLabel(container, 'Selection')!.querySelector('[data-testid="sel"]') as HTMLElement).getAttribute('data-disabled'),
    ).toBe('false')
    expect(rowByLabel(container, 'Distance')!.querySelector('.h3-form-drag-disabled')).toBeNull()
    unmount()
  })

  it('lists molecules in the Target selector with no "(none)" entry', async () => {
    stubCmWithMol('molA')
    const { container, unmount } = mountTree(
      <SchemaSection
        section={CONTOUR_SECTIONS[0]}
        rendererType="contour"
        entries={contourEntries({ bndryMol: 'molA' })}
        onSet={vi.fn()}
        onReset={vi.fn()}
        sceneId={1}
        nodeId={2}
      />,
    )
    await act(async () => {
      await flushPromises()
    })
    const select = rowByLabel(container, 'Target')!.querySelector('select') as HTMLSelectElement
    const values = Array.from(select.options).map((o) => o.value)
    expect(values).toEqual(['molA'])
    expect(select.value).toBe('molA')
    unmount()
  })
})
