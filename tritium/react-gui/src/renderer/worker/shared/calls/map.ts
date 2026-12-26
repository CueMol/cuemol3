/**
 * @file worker/shared/calls/map.ts
 * @description ServiceMap slice: the density-map panel.
 *
 * One row per registered worker service. `MAP_KEYS` lists the same keys
 * as a value, so `calls/index.test.ts` can check the slices against the
 * services the worker actually registers.
 */

import type {
  GetMapHistogramArgs,
  GetMapHistogramInfoArgs,
  GetMapHistogramInfoResult,
  GetMapHistogramResult,
  GetMapRendererStateArgs,
  GetMapRendererStateResult,
  GetSceneModelVolumeArgs,
  GetSceneModelVolumeResult,
  ListMapRenderersArgs,
  ListMapRenderersResult,
  RedrawMapCenterArgs,
  RedrawMapCenterResult,
  SetMapRendererPropArgs,
  SetMapRendererPropResult,
  SetMapLevelByVolumeArgs,
  SetMapLevelByVolumeResult,
  ShowFullMapRegionArgs,
  ShowFullMapRegionResult,
  SetMapZoneArgs,
  SetMapZoneResult,
  SetMapAtomColorArgs,
  SetMapAtomColorResult,
} from '@renderer/worker/server/services/map/map.service'

export interface MapCalls {
  listMapRenderers:           { args: ListMapRenderersArgs; result: ListMapRenderersResult }
  getMapRendererState:        { args: GetMapRendererStateArgs; result: GetMapRendererStateResult }
  setMapRendererProp:         { args: SetMapRendererPropArgs; result: SetMapRendererPropResult }
  redrawMapCenter:            { args: RedrawMapCenterArgs; result: RedrawMapCenterResult }
  getMapHistogram:            { args: GetMapHistogramArgs; result: GetMapHistogramResult }
  getMapHistogramInfo:        { args: GetMapHistogramInfoArgs; result: GetMapHistogramInfoResult }
  getSceneModelVolume:        { args: GetSceneModelVolumeArgs; result: GetSceneModelVolumeResult }
  setMapLevelByVolume:        { args: SetMapLevelByVolumeArgs; result: SetMapLevelByVolumeResult }
  showFullMapRegion:          { args: ShowFullMapRegionArgs; result: ShowFullMapRegionResult }
  setMapZone:                 { args: SetMapZoneArgs; result: SetMapZoneResult }
  setMapAtomColor:            { args: SetMapAtomColorArgs; result: SetMapAtomColorResult }
}

export const MAP_KEYS = [
  'listMapRenderers',
  'getMapRendererState',
  'setMapRendererProp',
  'redrawMapCenter',
  'getMapHistogram',
  'getMapHistogramInfo',
  'getSceneModelVolume',
  'setMapLevelByVolume',
  'showFullMapRegion',
  'setMapZone',
  'setMapAtomColor',
] as const satisfies readonly (keyof MapCalls)[]
