/**
 * @file worker/shared/calls/view.ts
 * @description ServiceMap slice: per-view attributes: projection, transform, input params, labels.
 *
 * One row per registered worker service. `VIEW_KEYS` lists the same keys
 * as a value, so `calls/index.test.ts` can check the slices against the
 * services the worker actually registers.
 */

import type { Result } from '@renderer/worker/shared/result';
import type {
  LabelDefaultsResult,
  SetLabelDefaultsArgs,
} from '@renderer/worker/server/services/view/labelDefaults'
import type {
  SetGpuPickEnabledArgs,
  SetViewInputParamsArgs,
  ViewInputParamsResult,
} from '@renderer/worker/server/services/view/viewInputParams'
import type {
  ViewCenterMarkArgs,
  ViewCenterMarkResult,
  ViewProjectionArgs,
  ViewProjectionResult,
} from '@renderer/worker/server/services/view/viewProjection'
import type {
  GetViewXformArgs,
  NudgeViewXformArgs,
  NudgeViewXformResult,
  RotateViewArgs,
  RotateViewResult,
  SetViewXformArgs,
  SetViewXformResult,
  TranslateViewArgs,
  TranslateViewResult,
  ViewXformResult,
} from '@renderer/worker/server/services/view/viewXform'

import type { SimulateDeviceLossResult } from '@renderer/worker/server/services/view/deviceLoss'

export interface ViewCalls {
  getLabelDefaults:           { args: Record<string, never>; result: LabelDefaultsResult }
  setLabelDefaults:           { args: SetLabelDefaultsArgs; result: Result }
  getViewInputParams:         { args: Record<string, never>; result: ViewInputParamsResult }
  setViewInputParams:         { args: SetViewInputParamsArgs; result: Result }
  setGpuPickEnabled:          { args: SetGpuPickEnabledArgs; result: Result }
  getViewProjection:          { args: ViewProjectionArgs; result: ViewProjectionResult }
  setViewProjection:          { args: ViewProjectionArgs; result: ViewProjectionResult }
  getViewCenterMark:          { args: ViewCenterMarkArgs; result: ViewCenterMarkResult }
  setViewCenterMark:          { args: ViewCenterMarkArgs; result: ViewCenterMarkResult }
  getViewXform:               { args: GetViewXformArgs; result: ViewXformResult }
  setViewXform:               { args: SetViewXformArgs; result: SetViewXformResult }
  nudgeViewXform:             { args: NudgeViewXformArgs; result: NudgeViewXformResult }
  rotateView:                 { args: RotateViewArgs; result: RotateViewResult }
  translateView:              { args: TranslateViewArgs; result: TranslateViewResult }
  simulateDeviceLoss:         { args: Record<string, never>; result: SimulateDeviceLossResult }
}

export const VIEW_KEYS = [
  'getLabelDefaults',
  'setLabelDefaults',
  'getViewInputParams',
  'setViewInputParams',
  'setGpuPickEnabled',
  'getViewProjection',
  'setViewProjection',
  'getViewCenterMark',
  'setViewCenterMark',
  'getViewXform',
  'setViewXform',
  'nudgeViewXform',
  'rotateView',
  'translateView',
  'simulateDeviceLoss',
] as const satisfies readonly (keyof ViewCalls)[]
