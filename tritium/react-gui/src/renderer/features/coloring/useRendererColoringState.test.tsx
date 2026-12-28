/**
 * @file features/coloring/useRendererColoringState.test.tsx
 * @description Degrade-detection test for features/coloring/useRendererColoringState.ts.
 *
 * Pins the observable wire contract: the fetch arguments, the event
 * subscription with the right mask, which PROPCHG names refetch, and two past
 * bugs in how the hook uses the shared fetch / listener hooks.
 *
 * THE BURST BUG: one coloring change fires several CueMol events, and the
 * listener debounce is leading-edge -- the FIRST event of a burst opens the
 * window and is the one the handler is given; the rest are dropped. With the
 * propname whitelist applied AFTER the debounce, a burst that opens with an
 * unrelated event (a `visible` PROPCHG, say) had its window consumed by that
 * event, the whitelist then rejected it, and the `coloring` event that arrived
 * inside the window was gone. The deck went on showing Solid after a switch to
 * Paint until the target was changed and changed back. The whitelist therefore
 * has to be the listener's PRE-debounce filter.
 *
 * THE RACE: when the selected renderer switches (ColorPane changes `rendId`
 * from A to B), an in-flight fetch for the OLD rendId A can resolve AFTER the
 * newer fetch for B. Without the stale-fetch guard A's result overwrites B's
 * state, leaving the deck showing the wrong renderer's coloring.
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { act } from 'react'
import { flushPromises, makeRenderHook } from '@renderer/__test__/helpers/testHarness'
import { useRendererColoringState } from '@renderer/features/coloring/useRendererColoringState'
import { SEM_OBJECT, SEM_RENDERER, SEM_SCENE, SEM_ANY } from '@renderer/event'

vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class {} }))

const SCENE_ID = 7
const REND_ID = 100

function coloringState(className: string) {
    return {
        ok: true,
        className,
        defaultColor: '#000000',
        paintEntries: [],
        surfaceType: '',
        colormode: '',
    }
}

/**
 * A cm that answers the fetch through `reply`, records the subscription and
 * lets the test deliver events to it.
 */
function makeCm(
    reply: (args: { rendId: number }) => unknown = () => coloringState('PaintColoring'),
) {
    let fire: ((args: unknown) => void) | null = null
    const invokeService = vi.fn((_name: string, args: { rendId: number }) =>
        Promise.resolve(reply(args)),
    )
    const addEventListener = vi.fn(
        (
            _cat: string,
            _src: number,
            _evt: number,
            _scope: number,
            cb: (args: unknown) => void,
        ) => {
            fire = cb
            return Promise.resolve(42)
        },
    )
    return {
        invokeService,
        addEventListener,
        removeEventListener: vi.fn().mockResolvedValue(undefined),
        /** Deliver one PROPCHG to the subscription, as the worker bridge would. */
        emit(propname: string) {
            fire?.({ srcUID: SCENE_ID, obj: { propname } })
        },
    }
}

function mountHook(cm: ReturnType<typeof makeCm>, rendId: () => number = () => REND_ID) {
    return makeRenderHook(() =>
        useRendererColoringState({
            cm: cm as unknown as Parameters<typeof useRendererColoringState>[0]['cm'],
            sceneId: SCENE_ID,
            rendId: rendId(),
        }),
    )
}

/** Let the listener's debounce window elapse. */
async function settleDebounce(): Promise<void> {
    await act(async () => {
        await new Promise((r) => setTimeout(r, 80))
    })
    await flushPromises()
}

afterEach(() => vi.clearAllMocks())

describe('useRendererColoringState', () => {
    it('fetches as a renderer target by default and subscribes with the SEM_OBJECT|SEM_RENDERER|SEM_SCENE mask scoped to the scene', async () => {
        // SEM_SCENE covers the bulk-load path: after a slow qsc load only the
        // scene-level sceneLoaded event fires, and the deck must refetch on it.
        const cm = makeCm()
        const h = mountHook(cm)
        await flushPromises()
        expect(cm.invokeService).toHaveBeenCalledWith(
            'getRendererColoringState',
            { sceneId: SCENE_ID, rendId: REND_ID, targetKind: 'renderer' },
        )
        expect(cm.addEventListener).toHaveBeenCalledWith(
            '',
            SEM_OBJECT | SEM_RENDERER | SEM_SCENE,
            SEM_ANY,
            SCENE_ID,
            expect.any(Function),
        )
        h.unmount()
    })

    it('refetches on Elepot renderer-level and coloring PROPCHG', async () => {
        // The Elepot deck's props live on the surface renderer (not on a
        // ColoringScheme), so their PROPCHG events surface with the
        // renderer-side propname. The hook must whitelist them; otherwise
        // committing a slider, swatch, or selector silently no-ops in the UI
        // (reported as a regression after the coloring wiring landed).
        for (const propname of [
            'coloring', 'defaultcolor',
            'colormode', 'elepot', 'ramp_above',
            'lowcol', 'midcol', 'highcol',
            'lowpar', 'midpar', 'highpar',
        ]) {
            const cm = makeCm()
            const h = mountHook(cm)
            await flushPromises()
            cm.invokeService.mockClear()
            act(() => cm.emit(propname))
            await settleDebounce()
            expect(cm.invokeService, propname).toHaveBeenCalled()
            h.unmount()
        }
    })

    it('refetches on a coloring event that arrives behind an unrelated one', async () => {
        let className = 'SolidColoring'
        const cm = makeCm(() => coloringState(className))
        const h = mountHook(cm)
        await flushPromises()
        expect(h.result.state).toMatchObject({ className: 'SolidColoring' })
        const fetchesAfterMount = cm.invokeService.mock.calls.length

        // The switch to Paint lands, and the burst opens with an unrelated
        // PROPCHG -- exactly the case that used to swallow the coloring event.
        className = 'PaintColoring'
        act(() => {
            cm.emit('visible')
            cm.emit('coloring')
        })
        await settleDebounce()

        expect(cm.invokeService.mock.calls.length).toBeGreaterThan(fetchesAfterMount)
        expect(h.result.state).toMatchObject({ className: 'PaintColoring' })
        h.unmount()
    })

    it('does not refetch for a burst of unrelated events alone', async () => {
        const cm = makeCm()
        const h = mountHook(cm)
        await flushPromises()
        const fetchesAfterMount = cm.invokeService.mock.calls.length

        act(() => {
            cm.emit('visible')
            cm.emit('locked')
        })
        await settleDebounce()

        expect(cm.invokeService.mock.calls.length).toBe(fetchesAfterMount)
        h.unmount()
    })

    it('a stale fetch for the OLD rendId resolving LAST must not overwrite the NEW selection', async () => {
        const REND_B = 200
        // One controllable reply per rendId, so the test picks the resolution order.
        const resolvers = new Map<number, (v: unknown) => void>()
        const cm = makeCm(
            ({ rendId }) => new Promise((resolve) => resolvers.set(rendId, resolve)),
        )
        let rendId = REND_ID
        const h = mountHook(cm, () => rendId)
        await flushPromises()
        // The fetch for A is now in flight. Switch to B: a second fetch goes out.
        rendId = REND_B
        h.rerender()
        await flushPromises()

        // B resolves first (the user's current selection).
        act(() => resolvers.get(REND_B)!(coloringState('Coloring-B')))
        await flushPromises()
        expect(h.result.state).toMatchObject({ className: 'Coloring-B' })

        // The stale A fetch resolves LAST and must be dropped.
        act(() => resolvers.get(REND_ID)!(coloringState('Coloring-A')))
        await flushPromises()
        expect(h.result.state).toMatchObject({ className: 'Coloring-B' })
        h.unmount()
    })
})
