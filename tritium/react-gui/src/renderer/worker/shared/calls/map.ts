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
  GetMapRendererStateArgs,
  GetMapRendererStateResult,
  ListMapRenderersArgs,
  ListMapRenderersResult,
  RedrawMapCenterArgs,
  RedrawMapCenterResult,
  SetMapRendererPropArgs,
  SetMapRendererPropResult,
} from '@renderer/worker/server/services/map/map.service'

export interface MapCalls {
  listMapRenderers:           { args: ListMapRenderersArgs; result: ListMapRenderersResult }
  getMapRendererState:        { args: GetMapRendererStateArgs; result: GetMapRendererStateResult }
  setMapRendererProp:         { args: SetMapRendererPropArgs; result: SetMapRendererPropResult }
  redrawMapCenter:            { args: RedrawMapCenterArgs; result: RedrawMapCenterResult }
  getMapHistogram:            { args: GetMapHistogramArgs; result: GetMapHistogramResult }
  getMapHistogramInfo:        { args: GetMapHistogramInfoArgs; result: GetMapHistogramInfoResult }
}
