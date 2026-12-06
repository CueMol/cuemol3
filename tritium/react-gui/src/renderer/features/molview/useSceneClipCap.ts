/**
 * @file features/molview/useSceneClipCap.ts
 * @description The scene's slab cap switch (`clip_cap`) for the View pane.
 *
 * The cap closes the surfaces where the slab front plane cuts them (see
 * docs/architecture/slab-surface-cap.md). The switch is a property of the
 * scene; each surface renderer says how its cap is painted
 * (`clip_cap_mode`). The value is read from the worker and read again when
 * the scene reports a `clip_cap` change, so an undo or a console write shows
 * up here too. A write is one undo step.
 */

import { useCallback } from 'react'
import type { AsyncCueMol } from '@renderer/worker/client/AsyncCueMol'
import { useLiveFetch } from '@renderer/hooks/cuemol/useLiveFetch'
import { useLatestRef } from '@renderer/hooks/react/useLatestRef'
import { SEM_PROPCHG, SEM_SCENE } from '@renderer/event'
import { EVENT_BURST_DEBOUNCE_MS } from '@renderer/utils/timing'

/** The scene property the switch writes. */
const PROP = 'clip_cap'

/** Whether a scene event is a change of the switch. */
function isClipCapChange(args: unknown): boolean {
    const obj = (args as { obj?: { propname?: string } } | null)?.obj
    return obj?.propname === PROP
}

/**
 * Read and write the active scene's `clip_cap`.
 *
 * @param cm - the worker facade (null before it is ready)
 * @param sceneId - the active scene, or undefined with none
 * @returns on: the current value (null while unknown or without a scene);
 *   setOn: write it (one undo step)
 */
export function useSceneClipCap(
    cm: AsyncCueMol | null,
    sceneId: number | undefined,
): { on: boolean | null; setOn: (on: boolean) => void } {
    const sceneIdRef = useLatestRef(sceneId)
    const { state: on, refetch } = useLiveFetch<boolean | null>({
        cm,
        initial: null,
        fallback: null,
        fetch: () => {
            const sid = sceneIdRef.current
            if (!cm || sid === undefined) return null
            return cm
                .invokeService('getGenericProps', { sceneId: sid, nodeId: sid, nodeType: 'scene' })
                .then((r) => {
                    if (!r.ok) return null
                    const e = r.entries.find((x) => x.key === PROP)
                    return e ? e.value === true : null
                })
        },
        onError: (err) => console.warn('getGenericProps (clip_cap) failed:', err),
        fetchDeps: [sceneId],
        listeners: [
            {
                enabled: sceneId !== undefined,
                srcMask: SEM_SCENE,
                evtMask: SEM_PROPCHG,
                scopeId: sceneId ?? -1,
                debounceMs: EVENT_BURST_DEBOUNCE_MS,
                filter: isClipCapChange,
            },
        ],
    })

    const setOn = useCallback(
        (next: boolean) => {
            const sid = sceneIdRef.current
            if (!cm || sid === undefined) return
            void cm
                .invokeService('setGenericProp', {
                    sceneId: sid,
                    nodeId: sid,
                    nodeType: 'scene',
                    propName: PROP,
                    op: 'set',
                    valueType: 'boolean',
                    value: next,
                })
                .then((r) => {
                    if (!r.ok) console.warn('setGenericProp (clip_cap) failed:', r.error)
                })
                .finally(refetch)
        },
        [cm, sceneIdRef, refetch],
    )

    return { on, setOn }
}
