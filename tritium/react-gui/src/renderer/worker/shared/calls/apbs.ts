/**
 * @file worker/shared/calls/apbs.ts
 * @description ServiceMap slice: APBS electrostatic potential jobs.
 *
 * One row per registered worker service.
 */

import type {
  CalcApbsCancelArgs,
  CalcApbsCancelResult,
  CalcApbsStartArgs,
  CalcApbsStartResult,
  ProposeElepotNameArgs,
  ProposeElepotNameResult,
  SetApbsDefaultsArgs,
} from '@renderer/worker/shared/apbsTypes'

export interface ApbsCalls {
  calcApbsStart:              { args: CalcApbsStartArgs; result: CalcApbsStartResult }
  calcApbsCancel:             { args: CalcApbsCancelArgs; result: CalcApbsCancelResult }
  proposeElepotName:          { args: ProposeElepotNameArgs; result: ProposeElepotNameResult }
  setApbsDefaults:            { args: SetApbsDefaultsArgs; result: { ok: true } }
}
