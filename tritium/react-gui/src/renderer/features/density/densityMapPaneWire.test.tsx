/**
 * Degrade-detection wire tests for DensityMapPane (UXP panel.density-map port).
 *
 * Pins the gates the pane itself decides, and one full write payload:
 *
 *   - "Use absolute contour level" menu -> setMapRendererProp
 *       { propName: 'use_abslevel', value: true } (and the no-op guard:
 *       picking the already-active mode fires NOTHING);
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
function makeCm(useAbsLevel: boolean, colormode = 'solid'): MockCm {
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
                        siglevel: 1.5, useAbsLevel,
                        maxLevel: 5, minLevel: -5, uiLevelRange: [-5, 5], uiAbsLevelRange: [-5, 5], maxExtent: 100, denSigma: 1,
                        regionResolved: 'box', mapType: 'xtal',
                        dust: null,
                        defaults: { alpha: false, siglevel: false, extent: false, dust_size: false },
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

async function mountPane(useAbsLevel = false, colormode = 'solid') {
    const cm = makeCm(useAbsLevel, colormode)
    const handle = mountTree(
        withPaneEnv(cm as never, SCENE_ID, VIEW_ID, <DensityMapPane />),
    )
    await flushPromises()
    return { cm, ...handle }
}

function mutationCalls(cm: MockCm): Array<[string, unknown]> {
    const reads = new Set(['listMapRenderers', 'getMapRendererState', 'getMapHistogramInfo', 'getMapHistogram'])
    return cm.invokeService.mock.calls.filter(
        (c) => !reads.has(c[0] as string),
    ) as Array<[string, unknown]>
}

describe('DensityMapPane wire', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('"Use absolute contour level" menu fires setMapRendererProp use_abslevel=true', async () => {
        // Current mode is sigma (useAbsLevel false); switching to absolute commits.
        const { cm, container, unmount } = await mountPane(false)
        const caret = container.querySelector(
            'button[aria-label="Level mode"]',
        ) as HTMLButtonElement
        await act(async () => { caret.click() })
        await flushPromises()
        const items = Array.from(
            document.querySelectorAll('.bp5-menu-item'),
        ) as HTMLElement[]
        const absItem = items.find((el) =>
            el.textContent?.includes('Use absolute contour level'),
        )
        expect(absItem).toBeTruthy()
        await act(async () => { absItem!.click() })
        await flushPromises()
        // Full payload pinned with toEqual (not objectContaining) so a stray
        // extra field would also fail. The level-mode toggle carries no write
        // opts, so mode/originalValue/originalWasDefault are explicitly
        // undefined.
        expect(cm.invokeService).toHaveBeenCalledWith(
            'setMapRendererProp',
            {
                sceneId: SCENE_ID,
                rendId: REND_ID,
                propName: 'use_abslevel',
                value: true,
                mode: undefined,
                originalValue: undefined,
                originalWasDefault: undefined,
            },
        )
        unmount()
    })

    it('no-op guard: picking the already-active level mode fires no service', async () => {
        // Already in sigma mode; picking "Use sigma contour level" is a no-op.
        const { cm, container, unmount } = await mountPane(false)
        const caret = container.querySelector(
            'button[aria-label="Level mode"]',
        ) as HTMLButtonElement
        await act(async () => { caret.click() })
        await flushPromises()
        const items = Array.from(
            document.querySelectorAll('.bp5-menu-item'),
        ) as HTMLElement[]
        const sigmaItem = items.find((el) =>
            el.textContent?.includes('Use sigma contour level'),
        )
        await act(async () => { sigmaItem!.click() })
        await flushPromises()
        expect(mutationCalls(cm)).toEqual([])
        unmount()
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
})
