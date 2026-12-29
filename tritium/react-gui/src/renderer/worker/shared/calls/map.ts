/**
 * @file worker/shared/calls/map.ts
 * @description ServiceMap slice: the density-map panel.
 *
 * One row per registered worker service.
 */

import type {
  GetMapHistogramArgs,
  GetMapHistogramInfoArgs,
  GetMapHistogramInfoResult,
  GetMapHistogramResult,
  GetMapLevelUnitsArgs,
  GetMapLevelUnitsResult,
  GetMapRendererStateArgs,
  GetMapRendererStateResult,
  ListMapRenderersArgs,
  ListMapRenderersResult,
  RedrawMapCenterArgs,
  RedrawMapCenterResult,
  SetMapLevelByVolumeArgs,
  SetMapRendererPropArgs,
  SetMapRendererPropResult,
} from '@renderer/worker/server/services/map/map.service'

export interface MapCalls {
  listMapRenderers:           { args: ListMapRenderersArgs; result: ListMapRenderersResult }
  getMapRendererState:        { args: GetMapRendererStateArgs; result: GetMapRendererStateResult }
  setMapRendererProp:         { args: SetMapRendererPropArgs; result: SetMapRendererPropResult }
  setMapLevelByVolume:        { args: SetMapLevelByVolumeArgs; result: SetMapRendererPropResult }
  getMapLevelUnits:           { args: GetMapLevelUnitsArgs; result: GetMapLevelUnitsResult }
  redrawMapCenter:            { args: RedrawMapCenterArgs; result: RedrawMapCenterResult }
  getMapHistogram:            { args: GetMapHistogramArgs; result: GetMapHistogramResult }
  getMapHistogramInfo:        { args: GetMapHistogramInfoArgs; result: GetMapHistogramInfoResult }
}
