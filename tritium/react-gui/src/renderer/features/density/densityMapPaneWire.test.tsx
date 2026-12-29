/**
 * Degrade-detection wire tests for DensityMapPane (UXP panel.density-map port).
 *
 * Pins the gates the pane itself decides, and one full write payload:
 *
 *   - the Level unit menu -> setMapRendererProp
 *       { propName: 'use_abslevel', value: true } for sigma / absolute, and
 *       no write at all for the mass unit (a display choice of the pane);
 *   - coloring scope: the pane edits the solid color only. No gradient editor
 *     is embedded (it lives in the Coloring panel), and the swatch is disabled
 *     outside solid colormode.
 *
 * The other controls pass a value straight to a service whose payload
 * `ServiceMap` types, so they have no test.
 *
 * Asserts wire + gating only -- no readout markup, class names, or state.
 */

import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act } from 'react'

void React

vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class {} }))

vi.mock('@renderer/hooks/cuemol/useCueMolEventListener', () => ({
    useCueMolEventListener: () => undefined,
}))
// The pane reads the bridge and the active scene from their providers.
vi.mock('@renderer/hooks/cuemol/useCueMol', async () => (await import('@renderer/__test__/helpers/paneEnv')).mockCueMolModule())
vi.mock('@renderer/state/workspace', async () => (await import('@renderer/__test__/helpers/paneEnv')).mockWorkspaceModule())

// Colour field seam: a button that fires onCommit with a fixed colour and
// surfaces `disabled` so the colormode gating can be asserted.
vi.mock('@renderer/h3-kit/colorpicker/CueColorField', () => ({
    CueColorField: ({
        onCommit,
        disabled,
    }: {
        onCommit: (v: string) => void
        disabled?: boolean
    }) => (
        <button
            type="button"
            data-testid="color-commit"
            disabled={disabled}
            onClick={() => onCommit('#445566')}
        />
    ),
}))
vi.mock('@renderer/h3-kit/colorpicker/ColorPickerContext', () => ({
    ColorPickerProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    useColorPickerCtx: () => ({ cm: null, sceneId: undefined }),
}))

// Level strip seam: jsdom lays nothing out, so its callbacks are called here.
type LevelProps = Pick<
    React.ComponentProps<typeof import('@renderer/h3-kit/gradient').LevelHistogramField>,
    'onDragStart' | 'onPreview' | 'onCommit' | 'onAbort' | 'valueField'
>
const level = vi.hoisted(() => ({ props: null as unknown }))
vi.mock('@renderer/h3-kit/gradient', async (original) => ({
    ...(await original<object>()),
    LevelHistogramField: (props: LevelProps) => {
        level.props = props
        return <>{props.valueField}</>
    },
}))

import { DensityMapPane } from '@renderer/features/density/DensityMapPane'
import { mountTree, flushPromises } from '@renderer/__test__/helpers/testHarness'
import { withPaneEnv } from '@renderer/__test__/helpers/paneEnv'

// jsdom has no ResizeObserver; the gradient stop bar observes its width.
class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
}
;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
    ResizeObserverStub

const SCENE_ID = 7
const VIEW_ID = 5
const REND_ID = 200
const OBJ_ID = 11

interface MockCm {
    invokeService: ReturnType<typeof vi.fn>
}

/**
 * cm mock: listMapRenderers exposes one renderer (auto-selected), and
 * getMapRendererState returns a full state with the chosen useAbsLevel /
 * colormode. The multigrad reads keep the inline MultiGradSection happy.
 */
function makeCm(useAbsLevel: boolean, colormode = 'solid', over: Record<string, unknown> = {}): MockCm {
    return {
        invokeService: vi.fn((name: string) => {
            if (name === 'listMapRenderers') {
                return Promise.resolve({
                    items: [
                        {
                            rendId: REND_ID,
                            objId: OBJ_ID,
                            objName: 'map1',
                            rendName: 'rend1',
                        },
                    ],
                })
            }
            if (name === 'getMapRendererState') {
                return Promise.resolve({
                    state: {
                        alpha: 1, color: '#ffffff', colormode, extent: 10,
                        siglevel: 1.5, useAbsLevel, level: 0.3, levelUnit: 'sigma', enclosedVolume: null,
                        maxLevel: 5, minLevel: -5, uiLevelRange: [-5, 5], uiAbsLevelRange: [-5, 5], maxExtent: 100, denSigma: 1,
                        regionResolved: 'box', mapType: 'xtal',
                        dust: null,
                        defaults: { alpha: false, siglevel: true, extent: false, dust_size: false },
                        ...over,
                    },
                })
            }
            if (name === 'getMultiGradState') {
                return Promise.resolve({
                    ok: true,
                    capable: true,
                    colormode,
                    colorMapName: 'map1',
                    nodes: [
                        { value: 0, color: '#FF0000', hex: '#FF0000' },
                        { value: 10, color: '#FFFFFF', hex: '#FFFFFF' },
                    ],
                    mapObjects: [
                        { objId: OBJ_ID, name: 'map1', className: 'DensityMap' },
                    ],
                    mapStats: { min: 0, max: 10, mean: 5, sigma: 1, quantStep: 0 },
                })
            }
            if (name === 'getMultiGradHistogram') {
                return Promise.resolve({ ok: true, histo: [], nmax: 0 })
            }
            return Promise.resolve({ ok: true })
        }),
    }
}

async function mountPane(useAbsLevel = false, colormode = 'solid', over: Record<string, unknown> = {}) {
    const cm = makeCm(useAbsLevel, colormode, over)
    const handle = mountTree(
        withPaneEnv(cm as never, SCENE_ID, VIEW_ID, <DensityMapPane />),
    )
    await flushPromises()
    return { cm, ...handle }
}

function mutationCalls(cm: MockCm): Array<[string, unknown]> {
    const reads = new Set(['listMapRenderers', 'getMapRendererState', 'getMapHistogramInfo', 'getMapHistogram', 'getMapLevelUnits'])
    return cm.invokeService.mock.calls.filter(
        (c) => !reads.has(c[0] as string),
    ) as Array<[string, unknown]>
}

describe('DensityMapPane wire', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('the unit menu writes use_abslevel for sigma / absolute, and nothing for the mass unit', async () => {
        const pick = async (container: HTMLElement, unit: string): Promise<void> => {
            const select = container.querySelector('select[aria-label="Level unit"]') as HTMLSelectElement
            expect(Array.from(select.options).map((o) => o.value)).toContain(unit)
            select.value = unit
            await act(async () => { select.dispatchEvent(new Event('change', { bubbles: true })) })
            await flushPromises()
        }
        const xtal = await mountPane(false)
        await pick(xtal.container, 'abs')
        // Full payload pinned with toEqual so a stray extra field would also fail.
        expect(mutationCalls(xtal.cm)).toEqual([['setMapRendererProp', {
            sceneId: SCENE_ID,
            rendId: REND_ID,
            propName: 'use_abslevel',
            value: true,
            mode: undefined,
            originalValue: undefined,
            originalWasDefault: undefined,
        }]])
        xtal.unmount()

        // Mass is the pane's own choice of display: the renderer is not written.
        const em = await mountPane(true, 'solid', { levelUnit: 'percent', enclosedVolume: 2.42e5 })
        await pick(em.container, 'mass')
        expect(mutationCalls(em.cm)).toEqual([])
        em.unmount()
    })

    // The swatch stays mounted outside solid colormode but goes inactive --
    // it must never write a color the renderer does not draw.
    it('the swatch is disabled outside solid colormode and never embeds a gradient editor', async () => {
        const mg = await mountPane(false, 'multigrad')
        const mgSwatch = mg.container.querySelector(
            '[data-testid="color-commit"]',
        ) as HTMLButtonElement
        expect(mgSwatch).not.toBeNull()
        expect(mgSwatch.disabled).toBe(true)
        expect(mg.container.querySelector('.mg-stopbar')).toBeNull()
        mg.unmount()

        const solid = await mountPane(false, 'solid')
        const solidSwatch = solid.container.querySelector(
            '[data-testid="color-commit"]',
        ) as HTMLButtonElement
        expect(solidSwatch.disabled).toBe(false)
        expect(solid.container.querySelector('.mg-stopbar')).toBeNull()
        solid.unmount()
    })

    /** The drag-related part of every property write, in order. */
    function writes(cm: MockCm): unknown[][] {
        return cm.invokeService.mock.calls
            .filter((c) => c[0] === 'setMapRendererProp')
            .map((c) => {
                const a = c[1] as Record<string, unknown>
                return [a.propName, a.value, a.mode, a.originalValue, a.originalWasDefault]
            })
    }

    it('a level drag commits one step from the value and default flag it started with', async () => {
        const { cm, unmount } = await mountPane(false)
        const props = (): Required<LevelProps> => level.props as Required<LevelProps>
        act(() => props().onDragStart())
        await act(async () => { props().onPreview(2); await flushPromises() })
        act(() => props().onCommit(3, 1.5))
        // A click on the strip commits with no drag: the live flag counts.
        act(() => props().onCommit(4, 1.5))
        act(() => props().onDragStart())
        act(() => props().onAbort(1.5))
        expect(writes(cm)).toEqual([
            ['level', 2, 'preview', undefined, undefined],
            ['level', 3, 'commit', 1.5, true],
            ['level', 4, 'commit', 1.5, true],
            ['level', 1.5, 'abort', undefined, true],
        ])
        unmount()
    })

    it('an extent drag writes once, on release (the map is marched anew each time)', async () => {
        const { cm, container, unmount } = await mountPane(false)
        const row = Array.from(container.querySelectorAll('.h3-form-drag')).find((el) =>
            el.querySelector('.h3-form-drag-value')?.textContent?.startsWith('10'),
        ) as HTMLElement
        const move = (px: number): void => {
            const ev = new MouseEvent('mousemove')
            Object.defineProperty(ev, 'movementX', { value: px })
            document.dispatchEvent(ev)
        }
        act(() => { row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })) })
        await act(async () => { move(4); move(80); await flushPromises() })
        act(() => { document.dispatchEvent(new MouseEvent('mouseup')) })
        expect(writes(cm)).toEqual([['extent', 20, undefined, undefined, undefined]])
        unmount()
    })
})
