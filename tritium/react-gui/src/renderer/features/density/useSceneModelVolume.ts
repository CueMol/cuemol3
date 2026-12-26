/**
 * @file features/density/useSceneModelVolume.ts
 * @description The volume of the scene's molecules (heavy atoms, waters left
 * out), for the Density map pane's Model row: refetched when objects are
 * added, removed or changed.
 */
import { useRef } from 'react'
import type { AsyncCueMol } from '@renderer/worker/client/AsyncCueMol'
import { SEM_ANY, SEM_OBJECT, SEM_SCENE } from '@renderer/event'
import { useLiveFetch } from '@renderer/hooks/cuemol/useLiveFetch'
import { EVENT_BURST_DEBOUNCE_MS } from '@renderer/utils/timing'

export interface SceneModelVolume {
    /** Volume in A^3; 0 when the scene has no molecule. */
    volume: number
    /** Names of the molecules counted. */
    names: string[]
}

const NONE: SceneModelVolume = { volume: 0, names: [] }

/**
 * Fetch the scene's model volume (`getSceneModelVolume`) and keep it current.
 *
 * @param opts - the CueMol client and the scene
 * @returns the volume and the molecules it counts
 */
export function useSceneModelVolume(opts: { cm: AsyncCueMol | null; sceneId: number | undefined }): SceneModelVolume {
    const { cm, sceneId } = opts
    // The latest scene for event-driven refetches (useLiveFetch keeps the fetch it was given).
    const sceneIdRef = useRef(sceneId)
    sceneIdRef.current = sceneId
    const { state } = useLiveFetch<SceneModelVolume>({
        cm,
        initial: NONE,
        fallback: NONE,
        fetch: () => {
            const sid = sceneIdRef.current
            if (!cm || sid === undefined) return null
            return cm
                .invokeService('getSceneModelVolume', { sceneId: sid })
                .then((res) => (res.ok ? { volume: res.volume, names: res.names } : NONE))
                .catch(() => NONE)
        },
        fetchDeps: [sceneId],
        listeners: [
            {
                enabled: sceneId !== undefined,
                srcMask: SEM_OBJECT | SEM_SCENE,
                evtMask: SEM_ANY,
                scopeId: sceneId ?? -1,
                debounceMs: EVENT_BURST_DEBOUNCE_MS,
            },
        ],
    })
    return state
}
