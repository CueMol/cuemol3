/**
 * @file features/density/useConvertedLevels.ts
 * @description The ends of the Level histogram's view range in the units that
 * depend on the map's distribution (top percent, enclosed volume), for the
 * labels under the strip. Asked from the worker only while such a unit is
 * shown, and again when the view range or the map's samples change.
 */

import { useEffect, useState } from 'react'
import type { AsyncCueMol } from '@renderer/worker/client/AsyncCueMol'
import type { ValueDomain } from '@renderer/h3-kit/gradient'
import { useStaleGuard } from '@renderer/hooks/react/useStaleGuard'
import type { ConvertedLevels } from './levelControl'

/**
 * The view range's ends converted by the map.
 *
 * @param enabled - false keeps the worker out of it (the unit needs no map)
 * @param dataKey - changes when the map's samples do (its filter)
 * @returns the conversions, or null until the map has answered
 */
export function useConvertedLevels(
    cm: AsyncCueMol | null,
    sceneId: number | undefined,
    rendId: number | undefined,
    domain: ValueDomain | null,
    enabled: boolean,
    dataKey: string,
): ConvertedLevels | null {
    const [converted, setConverted] = useState<ConvertedLevels | null>(null)
    const guard = useStaleGuard()
    const min = domain?.min
    const max = domain?.max
    useEffect(() => {
        const token = guard.next()
        if (!cm || sceneId === undefined || rendId === undefined || !enabled || min === undefined || max === undefined) {
            setConverted(null)
            return
        }
        const levels = [min, max]
        cm.invokeService('getMapLevelUnits', { sceneId, rendId, levels }, { quiet: true })
            .then((res) => {
                if (!guard.isCurrent(token)) return
                setConverted(res.ok ? {
                    percent: new Map(levels.map((lv, i) => [lv, res.percent[i]])),
                    volume: new Map(levels.map((lv, i) => [lv, res.volume[i]])),
                } : null)
            })
            .catch(() => {})
    }, [cm, sceneId, rendId, min, max, enabled, dataKey, guard])
    return converted
}
