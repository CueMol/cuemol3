/**
 * @file worker/shared/calls/props.ts
 * @description ServiceMap slice: the generic property bridge behind the Inspector.
 *
 * One row per registered worker service.
 */

import type {
  GetGenericPropsArgs,
  GetGenericPropsResult,
  ResetGenericPropsArgs,
  SetGenericPropArgs,
  SetGenericPropResult,
  SetGenericPropsArgs,
} from '@renderer/worker/server/services/props/props.service'

export interface PropsCalls {
  getGenericProps:            { args: GetGenericPropsArgs; result: GetGenericPropsResult }
  setGenericProp:             { args: SetGenericPropArgs; result: SetGenericPropResult }
  setGenericProps:            { args: SetGenericPropsArgs; result: SetGenericPropResult }
  resetGenericProps:          { args: ResetGenericPropsArgs; result: SetGenericPropResult }
}
