/**
 * @file worker/shared/calls/color.ts
 * @description ServiceMap slice: colour compilation and the named-colour palette.
 *
 * One row per registered worker service.
 */

import type {
  CompileColorArgs,
  CompileColorResult,
  GetNamedColorsArgs,
  GetNamedColorsResult,
} from '@renderer/worker/server/services/colorPicker.service'

export interface ColorCalls {
  compileColor:               { args: CompileColorArgs; result: CompileColorResult }
  getNamedColors:             { args: GetNamedColorsArgs; result: GetNamedColorsResult }
}
